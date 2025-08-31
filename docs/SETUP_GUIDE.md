# CAFA 자동채점시스템 설정 가이드

## 🎯 시스템 개요

이 시스템은 Google Forms로 수집된 시험 답안을 Claude AI(CAFA)를 통해 자동으로 채점하고, 결과를 학생 개별 이메일로 전송하는 대용량 데이터 처리 플랫폼입니다.

## 🛠️ 필요한 서비스

1. **PostgreSQL** - 메인 데이터베이스
2. **Redis** - 작업 큐 및 캐시
3. **Google Forms API** - 설문지 데이터 수집
4. **Claude API** - AI 기반 채점
5. **Gmail SMTP** - 이메일 전송

## 📋 설치 및 설정

### 1. 프로젝트 설치

```bash
npm install
```

### 2. 환경변수 설정

`.env.example`을 `.env`로 복사하고 필요한 값들을 설정하세요:

```bash
cp .env.example .env
```

### 3. 데이터베이스 마이그레이션

```bash
npm run migrate
```

### 4. Google Forms API 설정

1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트 생성
2. Google Forms API 활성화
3. 서비스 계정 생성 및 JSON 키 파일 다운로드
4. 환경변수에 키 파일 경로 설정

### 5. Claude API 키 설정

1. [Anthropic Console](https://console.anthropic.com/)에서 API 키 발급
2. 환경변수에 API 키 설정

### 6. 이메일 설정

Gmail 앱 비밀번호를 생성하여 설정:

1. Google 계정에서 2단계 인증 활성화
2. 앱 비밀번호 생성
3. 환경변수에 설정

## 🚀 사용법

### 1. 서버 시작

```bash
npm start
# 또는 개발 모드
npm run dev
```

### 2. Google Forms 웹훅 설정

```javascript
// Google Forms 제출 시 다음 엔드포인트로 POST 요청
POST /api/webhooks/form-submission
{
  "formId": "1FAIpQLSe...",
  "responseId": "ACYDBNj..."
}
```

### 3. 배치 처리

대량의 기존 응답 처리:

```bash
curl -X POST http://localhost:3000/api/grading/batch \
  -H "Content-Type: application/json" \
  -d '{"formId": "1FAIpQLSe...", "batchSize": 50}'
```

### 4. 처리 상태 확인

```bash
# 큐 상태 확인
curl http://localhost:3000/api/queue/status

# 특정 제출물 상태 확인
curl http://localhost:3000/api/submissions/{submissionId}

# 시험 통계 확인
curl http://localhost:3000/api/exams/{examId}/statistics
```

## 📊 대용량 데이터 처리 최적화

### 1. 배치 처리

- 기본 배치 크기: 50개
- 동시 처리 작업: 3개 (채점), 5개 (이메일)
- 재시도 메커니즘: 지수 백오프

### 2. 큐 시스템

```javascript
// Redis 기반 Bull Queue 사용
const Queue = require('bull');

const gradingQueue = new Queue('grading queue');
const emailQueue = new Queue('email queue');
```

### 3. 성능 모니터링

```javascript
// 처리량 통계
{
  "grading": {
    "waiting": 150,
    "active": 3,
    "completed": 2847,
    "failed": 12
  },
  "email": {
    "waiting": 45,
    "active": 5,
    "completed": 2835,
    "failed": 8
  }
}
```

### 4. 에러 핸들링

- 자동 재시도 (최대 3회)
- 실패한 작업 별도 큐 관리
- 상세한 에러 로깅

## 🔧 운영 가이드

### 1. 모니터링

```bash
# 로그 확인
tail -f logs/combined.log

# 큐 상태 모니터링
curl http://localhost:3000/api/queue/status
```

### 2. 성능 튜닝

- **데이터베이스 인덱스**: 주요 검색 컬럼에 인덱스 설정
- **연결 풀 설정**: PostgreSQL 연결 풀 최적화
- **Redis 메모리**: 큐 데이터 크기에 따른 Redis 메모리 설정

### 3. 확장성

- **수평 확장**: 여러 서버 인스턴스 실행
- **로드밸런싱**: Nginx 또는 HAProxy 사용
- **데이터베이스 샤딩**: 대용량 데이터 분산

## 📈 성능 지표

### 예상 처리량

- **채점 속도**: 분당 60-100개 답안 (Claude API 제한에 따라)
- **이메일 전송**: 분당 200-300개 이메일
- **동시 처리**: 최대 1000개 제출물 대기열 처리

### 리소스 요구사항

- **메모리**: 최소 2GB, 권장 4GB
- **CPU**: 최소 2코어, 권장 4코어
- **디스크**: SSD 권장 (로그 및 임시 파일)
- **네트워크**: 안정적인 인터넷 연결 (API 호출용)

## 🔒 보안 고려사항

1. **API 키 보안**: 환경변수로만 관리
2. **데이터베이스 연결**: SSL 연결 사용
3. **Rate Limiting**: API 엔드포인트 요청 제한
4. **입력 검증**: 모든 입력 데이터 검증

## 🐛 문제 해결

### 일반적인 문제들

1. **채점 실패**
   ```bash
   # 실패한 채점 재시도
   curl -X POST http://localhost:3000/api/exams/{examId}/retry-failed
   ```

2. **이메일 전송 실패**
   - Gmail 앱 비밀번호 확인
   - SMTP 설정 검증

3. **큐 처리 지연**
   - Redis 연결 상태 확인
   - 서버 리소스 모니터링

### 로그 분석

```bash
# 에러 로그만 확인
grep "ERROR" logs/combined.log

# 특정 시간대 로그 확인
grep "2024-12-01 14:" logs/combined.log
```