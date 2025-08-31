const nodemailer = require('nodemailer');
const db = require('../config/database');
const logger = require('../utils/logger');

class EmailService {
  constructor() {
    this.transporter = nodemailer.createTransporter({
      service: 'gmail',
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASSWORD
      },
      pool: true,
      maxConnections: 5,
      maxMessages: 100
    });
  }

  async sendGradingResult(submissionId) {
    try {
      const result = await db('grading_results')
        .join('student_submissions', 'grading_results.submission_id', 'student_submissions.id')
        .join('exam_templates', 'student_submissions.exam_id', 'exam_templates.id')
        .select([
          'student_submissions.student_email',
          'student_submissions.student_name',
          'exam_templates.title as exam_title',
          'exam_templates.subject',
          'grading_results.*'
        ])
        .where('grading_results.submission_id', submissionId)
        .first();

      if (!result) {
        throw new Error('채점 결과를 찾을 수 없습니다.');
      }

      const emailContent = this.generateEmailContent(result);
      
      const mailOptions = {
        from: `"CAFA 자동채점시스템" <${process.env.EMAIL_USER}>`,
        to: result.student_email,
        subject: `[채점완료] ${result.exam_title} - ${result.student_name}님`,
        html: emailContent.html,
        text: emailContent.text
      };

      const info = await this.transporter.sendMail(mailOptions);
      
      await this.logEmailSent(submissionId, result.student_email, info.messageId);
      
      logger.info(`이메일 전송 완료: ${result.student_email}`);
      return info;
    } catch (error) {
      logger.error('이메일 전송 에러:', error);
      throw error;
    }
  }

  generateEmailContent(gradingResult) {
    const detailedFeedback = JSON.parse(gradingResult.detailed_feedback || '[]');
    const scorePercentage = Math.round((gradingResult.total_score / gradingResult.max_score) * 100);
    
    const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .header { background: #4CAF50; color: white; padding: 20px; text-align: center; }
        .content { padding: 20px; }
        .score-box { background: #f0f8ff; border-left: 4px solid #4CAF50; padding: 15px; margin: 20px 0; }
        .question { margin-bottom: 20px; border-bottom: 1px solid #eee; padding-bottom: 15px; }
        .question-header { font-weight: bold; color: #2c5aa0; }
        .feedback { margin-top: 8px; }
        .strengths { color: #2e7d32; }
        .improvements { color: #d32f2f; }
        .footer { background: #f5f5f5; padding: 15px; text-align: center; font-size: 12px; color: #666; }
    </style>
</head>
<body>
    <div class="header">
        <h1>📊 시험 채점 결과</h1>
    </div>
    
    <div class="content">
        <h2>안녕하세요, ${gradingResult.student_name}님!</h2>
        
        <div class="score-box">
            <h3>📈 전체 점수</h3>
            <p><strong>${gradingResult.total_score}점 / ${gradingResult.max_score}점 (${scorePercentage}%)</strong></p>
            <p><strong>등급: ${gradingResult.grade}</strong></p>
        </div>

        <h3>📝 문제별 상세 피드백</h3>
        ${detailedFeedback.map(question => `
            <div class="question">
                <div class="question-header">문제 ${question.question_id}</div>
                <p><strong>점수:</strong> ${question.score}/${question.max_score}점</p>
                <div class="feedback">
                    <p><strong>피드백:</strong> ${question.feedback}</p>
                    ${question.strengths && question.strengths.length > 0 ? `
                        <p class="strengths"><strong>잘한 점:</strong> ${question.strengths.join(', ')}</p>
                    ` : ''}
                    ${question.improvements && question.improvements.length > 0 ? `
                        <p class="improvements"><strong>개선점:</strong> ${question.improvements.join(', ')}</p>
                    ` : ''}
                </div>
            </div>
        `).join('')}

        <div class="score-box">
            <h3>💬 종합 피드백</h3>
            <p>${gradingResult.overall_feedback}</p>
        </div>

        <p><strong>과목:</strong> ${gradingResult.subject}</p>
        <p><strong>시험명:</strong> ${gradingResult.exam_title}</p>
        <p><strong>채점일:</strong> ${new Date(gradingResult.graded_at).toLocaleDateString('ko-KR')}</p>
    </div>

    <div class="footer">
        <p>이 메일은 CAFA 자동채점시스템에서 발송되었습니다.</p>
        <p>문의사항이 있으시면 담당 교수님께 연락해주세요.</p>
    </div>
</body>
</html>
    `;

    const text = `
시험 채점 결과

안녕하세요, ${gradingResult.student_name}님!

전체 점수: ${gradingResult.total_score}점 / ${gradingResult.max_score}점 (${scorePercentage}%)
등급: ${gradingResult.grade}

문제별 피드백:
${detailedFeedback.map(q => 
  `문제 ${q.question_id}: ${q.score}/${q.max_score}점
   피드백: ${q.feedback}
   ${q.strengths ? '잘한 점: ' + q.strengths.join(', ') : ''}
   ${q.improvements ? '개선점: ' + q.improvements.join(', ') : ''}
  `
).join('\n')}

종합 피드백: ${gradingResult.overall_feedback}

과목: ${gradingResult.subject}
시험명: ${gradingResult.exam_title}
채점일: ${new Date(gradingResult.graded_at).toLocaleDateString('ko-KR')}

이 메일은 CAFA 자동채점시스템에서 발송되었습니다.
    `;

    return { html, text };
  }

  async batchSendEmails(submissionIds, concurrency = 5) {
    const results = [];
    
    for (let i = 0; i < submissionIds.length; i += concurrency) {
      const batch = submissionIds.slice(i, i + concurrency);
      
      const batchPromises = batch.map(async (id) => {
        try {
          await this.sendGradingResult(id);
          return { success: true, submissionId: id };
        } catch (error) {
          logger.error(`이메일 전송 실패 (ID: ${id}):`, error);
          return { success: false, submissionId: id, error: error.message };
        }
      });

      const batchResults = await Promise.allSettled(batchPromises);
      results.push(...batchResults.map(r => r.value || r.reason));
      
      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    return results;
  }

  async logEmailSent(submissionId, recipientEmail, messageId) {
    try {
      await db('email_logs').insert({
        submission_id: submissionId,
        recipient_email: recipientEmail,
        message_id: messageId,
        sent_at: new Date(),
        status: 'sent'
      });
    } catch (error) {
      logger.error('이메일 로그 저장 에러:', error);
    }
  }

  async sendBulkNotification(examId, subject, message) {
    try {
      const students = await db('student_submissions')
        .select('student_email', 'student_name')
        .where('exam_id', examId)
        .distinct('student_email');

      const results = [];
      
      for (const student of students) {
        try {
          const mailOptions = {
            from: `"CAFA 자동채점시스템" <${process.env.EMAIL_USER}>`,
            to: student.student_email,
            subject: subject,
            html: `
              <div style="font-family: Arial, sans-serif; padding: 20px;">
                <h2>안녕하세요, ${student.student_name}님!</h2>
                <p>${message}</p>
                <hr>
                <p style="font-size: 12px; color: #666;">
                  이 메일은 CAFA 자동채점시스템에서 발송되었습니다.
                </p>
              </div>
            `
          };

          await this.transporter.sendMail(mailOptions);
          results.push({ success: true, email: student.student_email });
        } catch (error) {
          results.push({ success: false, email: student.student_email, error: error.message });
        }
      }

      return results;
    } catch (error) {
      logger.error('벌크 이메일 전송 에러:', error);
      throw error;
    }
  }
}

module.exports = EmailService;