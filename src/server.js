const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const GradingController = require('./controllers/gradingController');
const logger = require('./utils/logger');

const app = express();
const port = process.env.PORT || 3000;

app.use(helmet());
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: {
    success: false,
    message: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.'
  }
});

app.use('/api/', limiter);

const gradingController = new GradingController();

app.post('/api/webhooks/form-submission', async (req, res) => {
  await gradingController.handleFormSubmission(req, res);
});

app.post('/api/grading/batch', async (req, res) => {
  await gradingController.batchProcessSubmissions(req, res);
});

app.get('/api/submissions/:submissionId', async (req, res) => {
  await gradingController.getSubmissionStatus(req, res);
});

app.get('/api/exams/:examId/statistics', async (req, res) => {
  await gradingController.getGradingStatistics(req, res);
});

app.post('/api/exams/:examId/retry-failed', async (req, res) => {
  await gradingController.retryFailedGrading(req, res);
});

app.get('/api/queue/status', async (req, res) => {
  await gradingController.getQueueStatus(req, res);
});

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'CAFA 자동채점시스템이 정상 작동 중입니다.',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});

app.use((err, req, res, next) => {
  logger.error('서버 에러:', err);
  res.status(500).json({
    success: false,
    message: '서버 내부 오류가 발생했습니다.'
  });
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: '요청한 엔드포인트를 찾을 수 없습니다.'
  });
});

app.listen(port, () => {
  logger.info(`CAFA 자동채점시스템이 포트 ${port}에서 시작되었습니다.`);
  logger.info('Environment:', process.env.NODE_ENV || 'development');
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception:', err);
  process.exit(1);
});

module.exports = app;