const Anthropic = require('@anthropic-ai/sdk');
const db = require('../config/database');
const logger = require('../utils/logger');

class CAFAGradingService {
  constructor() {
    this.anthropic = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  async gradeSubmission(submissionId) {
    try {
      const submission = await db('student_submissions')
        .join('exam_templates', 'student_submissions.exam_id', 'exam_templates.id')
        .select('*')
        .where('student_submissions.id', submissionId)
        .first();

      if (!submission) {
        throw new Error('제출물을 찾을 수 없습니다.');
      }

      const gradingPrompt = this.buildGradingPrompt(submission);
      
      const message = await this.anthropic.messages.create({
        model: "claude-3-5-sonnet-20241022",
        max_tokens: 4000,
        system: "당신은 전문적인 교육 평가 전문가입니다. 학생의 답안을 정확하고 공정하게 채점하며, 건설적인 피드백을 제공합니다.",
        messages: [{
          role: "user",
          content: gradingPrompt
        }]
      });

      const gradingResult = this.parseGradingResult(message.content[0].text);
      
      await this.saveGradingResult(submissionId, gradingResult);
      
      return gradingResult;
    } catch (error) {
      logger.error('채점 처리 에러:', error);
      throw error;
    }
  }

  buildGradingPrompt(submission) {
    const answers = JSON.parse(submission.answers);
    const rubric = JSON.parse(submission.grading_rubric || '{}');
    
    return `
다음 시험 답안을 채점해주세요:

## 시험 정보
- 과목: ${submission.subject}
- 시험 제목: ${submission.title}
- 총점: ${submission.total_score}점

## 채점 기준
${Object.entries(rubric).map(([criterion, description]) => 
  `- ${criterion}: ${description}`
).join('\n')}

## 학생 답안
${Object.entries(answers).map(([question, answer]) => 
  `**문제 ${question}:** ${answer}`
).join('\n\n')}

## 채점 요구사항
각 문제별로 다음 형식으로 채점해주세요:

\`\`\`json
{
  "total_score": 85,
  "max_score": 100,
  "questions": [
    {
      "question_id": "1",
      "score": 18,
      "max_score": 20,
      "feedback": "답안의 핵심 내용은 정확하나, 구체적인 예시가 부족합니다.",
      "strengths": ["개념 이해 우수", "논리적 구성"],
      "improvements": ["구체적 예시 추가 필요", "결론 보강"]
    }
  ],
  "overall_feedback": "전반적으로 개념 이해도가 높으나, 실제 적용 능력을 더 키워야 합니다.",
  "grade": "B+",
  "completion_time": "${new Date().toISOString()}"
}
\`\`\`

정확하고 공정한 채점을 해주세요.
    `;
  }

  parseGradingResult(claudeResponse) {
    try {
      const jsonMatch = claudeResponse.match(/```json\n([\s\S]*?)\n```/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[1]);
      }
      
      const jsonStart = claudeResponse.indexOf('{');
      const jsonEnd = claudeResponse.lastIndexOf('}') + 1;
      if (jsonStart !== -1 && jsonEnd > jsonStart) {
        return JSON.parse(claudeResponse.slice(jsonStart, jsonEnd));
      }
      
      throw new Error('JSON 형식을 찾을 수 없습니다.');
    } catch (error) {
      logger.error('채점 결과 파싱 에러:', error);
      throw new Error('채점 결과를 파싱할 수 없습니다.');
    }
  }

  async saveGradingResult(submissionId, gradingResult) {
    try {
      const grading = await db('grading_results')
        .insert({
          submission_id: submissionId,
          total_score: gradingResult.total_score,
          max_score: gradingResult.max_score,
          grade: gradingResult.grade,
          detailed_feedback: JSON.stringify(gradingResult.questions),
          overall_feedback: gradingResult.overall_feedback,
          graded_at: new Date(),
          grading_version: '1.0'
        })
        .returning('*');

      await db('student_submissions')
        .where('id', submissionId)
        .update({
          status: 'graded',
          graded_at: new Date()
        });

      return grading[0];
    } catch (error) {
      logger.error('채점 결과 저장 에러:', error);
      throw error;
    }
  }

  async batchGradeSubmissions(submissionIds, concurrency = 3) {
    const results = [];
    
    for (let i = 0; i < submissionIds.length; i += concurrency) {
      const batch = submissionIds.slice(i, i + concurrency);
      
      const batchPromises = batch.map(async (id) => {
        try {
          const result = await this.gradeSubmission(id);
          return { success: true, submissionId: id, result };
        } catch (error) {
          logger.error(`채점 실패 (ID: ${id}):`, error);
          return { success: false, submissionId: id, error: error.message };
        }
      });

      const batchResults = await Promise.allSettled(batchPromises);
      results.push(...batchResults.map(r => r.value || r.reason));
      
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    return results;
  }

  async getGradingStatistics(examId) {
    try {
      const stats = await db('grading_results')
        .join('student_submissions', 'grading_results.submission_id', 'student_submissions.id')
        .where('student_submissions.exam_id', examId)
        .select(
          db.raw('COUNT(*) as total_submissions'),
          db.raw('AVG(total_score) as average_score'),
          db.raw('MAX(total_score) as highest_score'),
          db.raw('MIN(total_score) as lowest_score'),
          db.raw('STDDEV(total_score) as standard_deviation')
        )
        .first();

      const gradeDistribution = await db('grading_results')
        .join('student_submissions', 'grading_results.submission_id', 'student_submissions.id')
        .where('student_submissions.exam_id', examId)
        .select('grade')
        .groupBy('grade')
        .count('* as count');

      return {
        ...stats,
        grade_distribution: gradeDistribution
      };
    } catch (error) {
      logger.error('채점 통계 조회 에러:', error);
      throw error;
    }
  }
}

module.exports = CAFAGradingService;