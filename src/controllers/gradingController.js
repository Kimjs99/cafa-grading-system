const CAFAGradingService = require('../services/cafaGradingService');
const EmailService = require('../services/emailService');
const GoogleFormsService = require('../services/googleFormsService');
const db = require('../config/database');
const logger = require('../utils/logger');
const Queue = require('bull');

const gradingQueue = new Queue('grading queue', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379
  }
});

const emailQueue = new Queue('email queue', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379
  }
});

class GradingController {
  constructor() {
    this.cafaService = new CAFAGradingService();
    this.emailService = new EmailService();
    this.formsService = new GoogleFormsService();
    
    this.setupQueues();
  }

  setupQueues() {
    gradingQueue.process('grade-submission', async (job) => {
      const { submissionId } = job.data;
      
      try {
        await db('student_submissions')
          .where('id', submissionId)
          .update({ status: 'processing' });

        const result = await this.cafaService.gradeSubmission(submissionId);
        
        emailQueue.add('send-result', { submissionId }, {
          delay: 1000,
          attempts: 3,
          backoff: 'exponential'
        });

        return result;
      } catch (error) {
        await db('student_submissions')
          .where('id', submissionId)
          .update({ status: 'failed' });
        
        throw error;
      }
    });

    emailQueue.process('send-result', async (job) => {
      const { submissionId } = job.data;
      return await this.emailService.sendGradingResult(submissionId);
    });

    gradingQueue.on('completed', (job, result) => {
      logger.info(`채점 완료: Job ${job.id}`);
    });

    gradingQueue.on('failed', (job, err) => {
      logger.error(`채점 실패: Job ${job.id}`, err);
    });
  }

  async handleFormSubmission(req, res) {
    try {
      const { formId, responseId } = req.body;

      if (!formId || !responseId) {
        return res.status(400).json({
          success: false,
          message: '필수 매개변수가 누락되었습니다.'
        });
      }

      const submission = await this.formsService.processFormResponse(formId, responseId);
      
      gradingQueue.add('grade-submission', {
        submissionId: submission.id
      }, {
        attempts: 3,
        backoff: 'exponential',
        removeOnComplete: 100,
        removeOnFail: 50
      });

      res.json({
        success: true,
        message: '제출물이 처리 대기열에 추가되었습니다.',
        submissionId: submission.id
      });

    } catch (error) {
      logger.error('폼 제출 처리 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }

  async batchProcessSubmissions(req, res) {
    try {
      const { formId, batchSize = 50 } = req.body;

      if (!formId) {
        return res.status(400).json({
          success: false,
          message: 'formId가 필요합니다.'
        });
      }

      const responses = await this.formsService.batchProcessResponses(formId, batchSize);
      
      const submissionIds = responses
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value.id);

      for (const submissionId of submissionIds) {
        gradingQueue.add('grade-submission', {
          submissionId
        }, {
          attempts: 3,
          backoff: 'exponential',
          delay: Math.random() * 5000
        });
      }

      res.json({
        success: true,
        message: `${submissionIds.length}개의 제출물이 처리 대기열에 추가되었습니다.`,
        processedCount: submissionIds.length,
        totalResponses: responses.length
      });

    } catch (error) {
      logger.error('배치 처리 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }

  async getSubmissionStatus(req, res) {
    try {
      const { submissionId } = req.params;

      const submission = await db('student_submissions')
        .leftJoin('grading_results', 'student_submissions.id', 'grading_results.submission_id')
        .select([
          'student_submissions.*',
          'grading_results.total_score',
          'grading_results.grade',
          'grading_results.overall_feedback'
        ])
        .where('student_submissions.id', submissionId)
        .first();

      if (!submission) {
        return res.status(404).json({
          success: false,
          message: '제출물을 찾을 수 없습니다.'
        });
      }

      res.json({
        success: true,
        submission
      });

    } catch (error) {
      logger.error('제출물 상태 조회 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }

  async getGradingStatistics(req, res) {
    try {
      const { examId } = req.params;

      const stats = await this.cafaService.getGradingStatistics(examId);

      res.json({
        success: true,
        statistics: stats
      });

    } catch (error) {
      logger.error('채점 통계 조회 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }

  async retryFailedGrading(req, res) {
    try {
      const { examId } = req.params;

      const failedSubmissions = await db('student_submissions')
        .select('id')
        .where('exam_id', examId)
        .where('status', 'failed');

      for (const submission of failedSubmissions) {
        gradingQueue.add('grade-submission', {
          submissionId: submission.id
        }, {
          attempts: 2,
          backoff: 'exponential'
        });
      }

      res.json({
        success: true,
        message: `${failedSubmissions.length}개의 실패한 제출물을 재처리 대기열에 추가했습니다.`,
        retryCount: failedSubmissions.length
      });

    } catch (error) {
      logger.error('재처리 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }

  async getQueueStatus(req, res) {
    try {
      const [gradingWaiting, gradingActive, gradingCompleted, gradingFailed] = await Promise.all([
        gradingQueue.getWaiting(),
        gradingQueue.getActive(),
        gradingQueue.getCompleted(),
        gradingQueue.getFailed()
      ]);

      const [emailWaiting, emailActive, emailCompleted, emailFailed] = await Promise.all([
        emailQueue.getWaiting(),
        emailQueue.getActive(),
        emailQueue.getCompleted(),
        emailQueue.getFailed()
      ]);

      res.json({
        success: true,
        queues: {
          grading: {
            waiting: gradingWaiting.length,
            active: gradingActive.length,
            completed: gradingCompleted.length,
            failed: gradingFailed.length
          },
          email: {
            waiting: emailWaiting.length,
            active: emailActive.length,
            completed: emailCompleted.length,
            failed: emailFailed.length
          }
        }
      });

    } catch (error) {
      logger.error('큐 상태 조회 에러:', error);
      res.status(500).json({
        success: false,
        message: '서버 오류가 발생했습니다.'
      });
    }
  }
}

module.exports = GradingController;