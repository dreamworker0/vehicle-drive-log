/**
 * params — Cloud Functions 시크릿 파라미터 중앙 정의
 *
 * 실제 크리덴셜(외부 서비스 인증 정보)은 defineString/.env 평문이 아닌
 * Google Secret Manager(defineSecret)로 관리한다 (2026-07-11 평가 지적 대응).
 *
 * 배포 전제: 각 시크릿이 미리 등록되어 있어야 배포가 성공한다.
 *   firebase functions:secrets:set <NAME>
 * 그리고 functions/.env에서 동일 키를 제거해야 한다 (이름 충돌 시 배포 거부).
 *
 * 사용 규칙: 이 시크릿을 (간접적으로라도) 읽는 함수는 정의 옵션에
 * `secrets: [...]`를 선언해야 런타임 환경변수(process.env)로 주입된다.
 */
import { defineSecret } from "firebase-functions/params";

/**
 * Gemini API 키 — core/gemini를 (간접적으로라도) 쓰는 함수 전부:
 * ocrDashboard·ocrDocument·askAI·autoVerifyDocument·
 * submitOrgApplication(documentScreen 프리스크린)·onSlackTaskCreated(어시스턴트 parseIntent·answerDataQuestion).
 *
 * 2026-09-02 이관. 과금 LLM 키인데 defineString(functions/.env 평문)으로 남아 있어 위 정책과 어긋났다.
 * 함께 지적된 TMAP_API_KEY·HOLIDAY_API_KEY는 이관하지 않는다 — 같은 키가 프론트 번들에
 * VITE_TMAP_API_KEY·VITE_HOLIDAY_API_KEY로 이미 공개돼 있어 서버 사본만 감춰도 얻는 것이 없고,
 * DISCORD_WEBHOOK_URL은 선택 항목(셀프호스팅 §4-2)이라 시크릿으로 강제하면 값이 없는 배포가 막힌다.
 */
export const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

/**
 * Anthropic Claude API 키 — core/aiRoute를 거치는 AI 함수 전부(askAI·ocrDashboard·ocrDocument·autoVerifyDocument·
 * submitOrgApplication·onSlackTaskCreated)와 apiHealthCheck (2026-12-01·02).
 * 시스템관리자가 AI 설정에서 Claude를 고른 기능만 이 키로 부른다. 기본은 Gemini라 평소에는 쓰지 않는다.
 * 배포 전에 Secret Manager에 있어야 한다(`firebase functions:secrets:set ANTHROPIC_API_KEY`).
 */
export const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");

/** Gmail SMTP 앱 비밀번호 — core/mailer 사용 함수 전부 */
export const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");

/** EmailJS 프라이빗 키 — 기관 자동 검증 승인 메일 (verifyHelpers) */
export const EMAILJS_PRIVATE_KEY = defineSecret("EMAILJS_PRIVATE_KEY");

/** 알림톡 Cafe24 프록시 인증 토큰 — services/alimtalk 사용 함수 전부 */
export const ALIMTALK_PROXY_TOKEN = defineSecret("ALIMTALK_PROXY_TOKEN");

/** Slack 앱 서명 시크릿 — slackEvents 수신 요청의 v0 HMAC 서명 검증 */
export const SLACK_SIGNING_SECRET = defineSecret("SLACK_SIGNING_SECRET");

// SLACK_BOT_TOKEN(전역 봇 토큰) 제거됨 (2026-07-18, 멀티테넌트 전환 완료):
// 기관별 봇 토큰을 integrations/slack_{teamId}.tokenCipher에 암호화 저장하고
// 워커가 복호화해 쓴다(services/slack/tokenCrypto). Secret Manager의 SLACK_BOT_TOKEN은 폐기 대상.

/** Slack 봇 토큰 암호화 마스터 키 — base64 인코딩된 32바이트(AES-256) 키.
 *  integrations/slack_{teamId} 문서의 tokenCipher 복호화(services/slack/tokenCrypto)에 사용.
 *  생성 예: `openssl rand -base64 32` → firebase functions:secrets:set SLACK_TOKEN_ENC_KEY */
export const SLACK_TOKEN_ENC_KEY = defineSecret("SLACK_TOKEN_ENC_KEY");

/** Slack 앱 OAuth 클라이언트 ID — 셀프서비스 설치 URL 생성 + code 교환 (배포형 앱 1개, 비밀 아님이지만 일관성 위해 시크릿) */
export const SLACK_CLIENT_ID = defineSecret("SLACK_CLIENT_ID");

/** Slack 앱 OAuth 클라이언트 시크릿 — oauth.v2.access code 교환 전용 */
export const SLACK_CLIENT_SECRET = defineSecret("SLACK_CLIENT_SECRET");

/** OAuth state 서명 키 — 설치 흐름의 CSRF/변조 방지 HMAC. 아무 랜덤값(예: openssl rand -base64 32) */
export const SLACK_STATE_SECRET = defineSecret("SLACK_STATE_SECRET");

// GOOGLE_OAUTH_CLIENT_SECRET은 이관 대상 아님 (2026-07-11 확인):
// 배포 환경에 값이 없었고, 이를 쓰던 개인 캘린더 동기화 기능은 한 번도
// 완성·동작한 적 없는 미완성 코드라 같은 날 제거했다(예약 트리거 잔재 정리).
// users/{uid}/private/oauth 잠금 규칙은 보안 방어라 유지한다.
