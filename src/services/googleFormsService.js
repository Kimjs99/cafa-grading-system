const { google } = require('googleapis');
const db = require('../config/database');
const logger = require('../utils/logger');

class GoogleFormsService {
  constructor() {
    this.auth = new google.auth.GoogleAuth({
      keyFile: process.env.GOOGLE_APPLICATION_CREDENTIALS,
      scopes: ['https://www.googleapis.com/auth/forms.responses.readonly']
    });
    this.forms = google.forms({ version: 'v1', auth: this.auth });
  }

  async getFormResponses(formId) {
    try {
      const response = await this.forms.forms.responses.list({
        formId: formId
      });
      
      return response.data.responses || [];
    } catch (error) {
      logger.error('Google Forms API 에러:', error);
      throw error;
    }
  }

  async processFormResponse(formId, responseId) {
    try {
      const response = await this.forms.forms.responses.get({
        formId: formId,
        responseId: responseId
      });

      const formData = this.parseFormResponse(response.data);
      
      const studentSubmission = await db('student_submissions')
        .insert({
          form_id: formId,
          response_id: responseId,
          student_email: formData.email,
          student_name: formData.name,
          answers: JSON.stringify(formData.answers),
          submitted_at: new Date(formData.timestamp),
          status: 'pending'
        })
        .returning('*');

      return studentSubmission[0];
    } catch (error) {
      logger.error('폼 응답 처리 에러:', error);
      throw error;
    }
  }

  parseFormResponse(responseData) {
    const answers = {};
    let email = '';
    let name = '';

    if (responseData.answers) {
      Object.entries(responseData.answers).forEach(([questionId, answer]) => {
        if (answer.textAnswers && answer.textAnswers.answers) {
          const answerText = answer.textAnswers.answers[0].value;
          
          if (questionId.includes('email') || answerText.includes('@')) {
            email = answerText;
          } else if (questionId.includes('name') || questionId.includes('이름')) {
            name = answerText;
          } else {
            answers[questionId] = answerText;
          }
        }
      });
    }

    return {
      email,
      name,
      answers,
      timestamp: responseData.lastSubmittedTime
    };
  }

  async setupWebhook(formId, webhookUrl) {
    try {
      const watchRequest = {
        eventType: 'RESPONSES',
        target: {
          topic: `projects/${process.env.GOOGLE_CLOUD_PROJECT_ID}/topics/form-responses`
        }
      };

      const response = await this.forms.forms.watches.create({
        formId: formId,
        requestBody: watchRequest
      });

      logger.info(`웹훅 설정 완료: ${formId}`);
      return response.data;
    } catch (error) {
      logger.error('웹훅 설정 에러:', error);
      throw error;
    }
  }

  async batchProcessResponses(formId, batchSize = 100) {
    try {
      const responses = await this.getFormResponses(formId);
      const batches = [];
      
      for (let i = 0; i < responses.length; i += batchSize) {
        batches.push(responses.slice(i, i + batchSize));
      }

      const results = [];
      for (const batch of batches) {
        const batchPromises = batch.map(response => 
          this.processFormResponse(formId, response.responseId)
        );
        
        const batchResults = await Promise.allSettled(batchPromises);
        results.push(...batchResults);
      }

      return results;
    } catch (error) {
      logger.error('배치 처리 에러:', error);
      throw error;
    }
  }
}

module.exports = GoogleFormsService;