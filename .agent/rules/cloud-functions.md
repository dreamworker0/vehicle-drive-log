---
description: Cloud Functions 코딩 컨벤션. functions/ 디렉터리의 코드를 작성하거나 수정할 때 반드시 따른다.
---

# ☁️ Cloud Functions 코딩 컨벤션

이 문서는 `functions/` 디렉터리의 Cloud Functions 백엔드 코드를 작성할 때 따라야 할 규칙이다.

> 프론트엔드(React) 코드 규칙은 `coding-conventions.md`를 참고한다.

---

## 1. 기술 스택

- **런타임**: Node.js 22 (`engines.node: "22"`) — 개발·CI는 Node 24지만 Functions 런타임만 22다. Gen1 함수 `onUserDelete`(auth.user().onDelete — Gen2 대체 트리거 없음)가 nodejs24를 지원하지 않는다(2026-12-05 #664 배포 실패). nodejs22는 2027-10-31 폐기라 그 전에 Gen1을 없애고 24로 올린다
- **모듈 시스템**: 소스는 `import`/`export`로 쓰지만 **빌드 산출물과 런타임은 CommonJS**다 (`functions/tsconfig.json`의 `module: "commonjs"`). top-level await와 `import.meta`는 컴파일 단계에서 막힌다(TS1378·TS1343). `require()`는 쓸 수 있으나 `@typescript-eslint/no-require-imports`가 켜져 있어 사유를 적은 disable 주석이 필요하다 (`functions/src/core/sentry.ts`)
  - ⛔ `functions/package.json`에 `"type": "module"`을 **추가하지 않는다.** Node는 가장 가까운 package.json을 보므로 루트의 `"type": "module"`은 functions로 전파되지 않는다 — 루트에 맞춘답시고 추가하면 CJS 산출물이 통째로 깨진다
- **Firebase**: `firebase-admin` 14, `firebase-functions` 7 (2nd gen)
- **주요 라이브러리**: `googleapis`, `@google/genai`, `@emailjs/nodejs`, `@sentry/node`

---

## 2. 파일 구조 규칙

### 2.1 모듈 분리 원칙

- **1개 파일 = 1개 기능 영역**: 파일 이름이 기능을 대표 (예: `ocrDocument.ts`, `tmapProxy.ts`)
- **index.ts는 등록만**: 비즈니스 로직 없이 `import` + `export` 만 작성
- **헬퍼 모듈**: 여러 함수에서 공유하는 로직은 별도 파일로 분리 (예: `calendarSync.ts`, `helpers.ts`)

### 2.2 index.ts 등록 패턴

```ts
// 섹션 주석으로 그룹핑
// ========================
// 기능 이름 (한글)
// ========================
export { functionName } from "./fileName";
```

### 2.3 Firebase Admin 초기화

```ts
// index.ts에서 최초 1회만 호출
import { initializeApp } from "firebase-admin/app";
initializeApp();

// 개별 모듈에서는 서비스만 가져옴
import { getFirestore } from "firebase-admin/firestore";
const db = getFirestore();
```

---

## 3. 함수 유형별 필수 설정

> 상세 코드 템플릿은 [add-cloud-function 스킬](../skills/add-cloud-function/SKILL.md)을 참고한다.

### 3.1 공통 필수 설정

| 설정 | 값 | 이유 |
|------|-----|------|
| `region` | `asia-northeast3` (서울) | 사용자가 한국에 집중, 지연 최소화 |
| `cors` | `true` (HTTP 함수) | 프론트엔드에서 직접 호출 시 CORS 필요 |
| `timeZone` | `Asia/Seoul` (스케줄 함수) | 한국 시간 기준으로 실행 |
| `retryCount` | `0` (스케줄 함수) | 중복 실행 방지 |

### 3.2 무거운 작업

기본값(`256MiB`, `60s`)으로 부족한 경우에만 명시한다:
- OCR/AI 함수: `memory: "512MiB"`, `timeoutSeconds: 120`
- **Google API는 전체 패키지 `googleapis`를 쓰지 않고 API별 패키지(`@googleapis/calendar` 등)를 쓴다.** `googleapis`는 300여 개 API를 한꺼번에 올려 로드만으로 메모리 +118MiB·require ~1.8초가 든다(전용 패키지는 +1.7MiB·~0.2초, 2026-11-24 실측). 2026-10-25~11-24에 예약 트리거·`testCalendarAccess`가 이 때문에 256MiB에서 메모리 초과로 죽어, 예약 상당수가 캘린더에 올라가지 않고 연결 테스트가 500을 냈다(#614에서 512MiB로 막았다가, 전용 패키지로 바꾸며 256MiB로 되돌림). 전용 패키지도 호출 시점에 동적 import한다 — `calendarSync.ts` 참고.
- 백업/아카이빙: `memory: "1GiB"`, `timeoutSeconds: 540`

### 3.3 Firestore 트리거 무한 루프 방지

트리거가 같은 문서를 수정하는 경우 반드시 제어 장치를 둔다:
- `syncSource` 플래그: 외부 동기화(캘린더 등)로 인한 업데이트를 구별
- 변경 필드 비교: `before.data()` vs `after.data()`에서 실제 변경이 있을 때만 동작

### 3.4 데이터 무결성 및 동시성 제어 활용

- **트랜잭션(Transaction) 필수 적용**: `createReservationSafe` 등 데이터 정합성이 중요하거나, 동시에 여러 접근이 일어나 중복/충돌 오류(Race Condition)가 발생할 가능성이 있는 데이터 기능(예: 중복 예약 방지, 차량 누적 거리 계산 등)은 반드시 `db.runTransaction` 내부에서 락(Lock)을 획득하고 업데이트 해야 한다.
- **예외 처리와 Lock**: Transaction 실패나 무한 재시도 시의 회피를 대비하여, 트랜잭션 구문 내부에서 최신 문서를 읽고 조건(잔여 수량, 기 예약 여부 등)을 검증하는 로직을 반드시 포함한다.

---

### 3.5 되돌릴 수 없는 대량 발송 — 순서와 안전장치

전체 기관 일괄 공지처럼 **되돌릴 수 없는 대량 행위**는 기능보다 "실수하기 어렵게 만드는 것"이 설계의 핵심이다(구현이력 Phase 134).

**순서가 안전장치다.**

1. 앱 내 알림을 **먼저** 커밋한다
2. 그 다음 푸시를 보낸다

뒤집으면 **푸시를 받고 들어온 사용자의 알림함이 비어 있을 수 있다.** 이 순서는 테스트로 고정한다(커밋 2회 → 푸시 2회).

**그 밖의 필수 장치:**

- **2단계 강제** — `dryRun`이 대상 수만 반환하고 화면이 그 인원을 표시한 뒤에만 발송 버튼이 열린다. "몇 명에게 가는지 모르고" 누르는 상황을 없앤다
- **확인한 문안 = 보내는 문안** — 제목·본문을 고치면 확인 결과를 버린다. **A를 확인하고 B를 보내는 것이 이 화면의 최대 위험이다**
- **중복 차단** — 문서 ID를 `broadcast_{noticeId}_{uid}`로 고정해 재클릭·재시도가 같은 사람에게 두 번 띄우지 않는다. 화면이 발송마다 새 `noticeId`를 만들므로 **의도적 재발송은 막지 않는다**
- **부분 실패를 되돌리지 않는다** — 푸시 청크 실패는 삼키고 성공/실패 수만 반환한다. 전체를 되돌리면 일부만 받은 상태에서 재발송해야 한다
- **500건 상한** — Firestore 배치·FCM `sendEach` 모두. 실측으로 고정한다(1,201명 → 500·500·201)
- **읽기 N+1 제거** — 기관 단위 헬퍼를 200여 기관에 반복하면 users 쿼리가 기관 수만큼 돈다. users를 한 번만 훑고 그때 얻은 `fcmToken`으로 `sendEach`를 쓴다
- 비활성·기관 미소속 계정은 제외하되, `status` 없는 구 문서는 활성으로 간주한다

## 4. 에러 처리

로그는 `import * as logger from "firebase-functions/logger"`로 남긴다 — `console.*`는 ESLint `no-console`이 막는다
(2026-11-24 전수 이관). logger는 심각도(INFO·WARNING·ERROR)를 정확히 붙이고, **마지막 인자가 평범한 객체면
Cloud Logging 검색 필드**(jsonPayload)가 된다: `logger.warn("동기화 건너뜀", { orgId, vehicleId })`.
- `logger.error`는 **로그만** 남긴다. 운영자 알림(Sentry·Discord)까지 필요하면 `captureError` 또는 `log("ERROR", …)`(utils/helpers)를 쓴다 — 항목마다 실패하는 반복문에서 쓰면 알림이 폭주하니 요약 한 건만 올린다.
- 테스트에서는 `jest.moduleNameMapper`가 logger를 `console` 전달 모듈(`functions/test-support/consoleLogger.ts`)로 바꾸므로 `jest.spyOn(console, …)` 검사가 그대로 동작한다.

```ts
try {
    // 비즈니스 로직
    logger.info("성공 메시지:", docId);
} catch (err: unknown) {
    logger.error("실패 설명:", (err as Error).message);
    // HTTP 함수: res.status(500).json({ error: (err as Error).message });
    // 트리거/스케줄: 에러를 로그만 남기고 throw 하지 않음 (재시도 방지)
}
```

### 에러 처리 규칙

1. **HTTP 함수**: try-catch로 감싸고 `res.status(500).json()`으로 응답
2. **트리거/스케줄 함수**: 개별 항목 처리 실패 시 로그만 남기고 계속 진행 (전체 실패 방지)
3. **로그 언어**: 영문 + 한글 혼용 허용 (Firebase 로그에서 검색 용이)

---

## 5. 환경변수

```bash
# functions/.env (배포 시 자동 적용)
TMAP_API_KEY=...
GOOGLE_GENAI_API_KEY=...
```

```ts
// 사용
const apiKey = process.env.TMAP_API_KEY;
```

> ⚠️ `.env` 파일은 `.gitignore`에 등록되어 있다. 새 환경변수 추가 시 팀원에게 공유 필요.

---

## 6. 푸시 알림 (sendNotification)

```ts
import { sendPushToOrg } from "./sendNotification";

// 특정 사용자 제외하고 기관 전체에 푸시
await sendPushToOrg(
    organizationId,
    { title: '알림 제목', body: '알림 내용' },
    excludeUid  // 선택: 이 UID는 알림에서 제외
);
```

---

## 7. 알림톡 발송 (sendAlimtalk)

카카오 알림톡은 Cafe24 PHP 프록시를 경유하여 알리고 API로 전송한다.

```ts
import { sendApprovalAlimtalk, sendReminderAlimtalk } from "./sendAlimtalk";

// 기관 승인 시 알림톡
await sendApprovalAlimtalk(phoneNumber, inviteCode);

// 미활성 기관 리마인드 알림톡
await sendReminderAlimtalk(phoneNumber, inviteCode);
```

### 환경변수

```bash
# functions/.env
ALIMTALK_PROXY_URL=https://example.cafe24.com/send_alimtalk_vehicle_drive_log_proxy.php
ALIMTALK_PROXY_TOKEN=your-api-token
```

### 주의사항

1. PHP 프록시 호출 시 `X-API-Token` 헤더 필수
2. 전화번호는 하이픈 제거 후 전송 (헬퍼 내부에서 자동 처리)
3. 알리고 템플릿과 메시지 본문이 정확히 일치해야 함 (줄바꿈 LF 기준)
4. `tpl_code` 파라미터로 템플릿 지정

---

## 8. 배포 및 빌드 최적화

배포는 로컬에서 직접 하지 않는다 — **master 푸시 시 CI(Deploy 워크플로)가 수행한다.** 로컬 `firebase deploy`를 병행하면 동일 함수 동시 업데이트 충돌이 발생한다. 긴급 시에만 CI 미실행을 확인하고 [/deploy-emergency 워크플로우](../workflows/deploy-emergency.md)를 따른다 (Node 24 필수).

### 8.1 빌드 최적화 규칙
Cloud Build에서의 이중 빌드로 인한 메모리 부족(OOM) 및 스택 오버플로우를 막기 위해 다음 규칙을 준수한다.
1. **gcp-build 무효화**: `functions/package.json`의 `"scripts": { "gcp-build": "" }` 를 유지한다.
2. **사전 빌드**: GitHub Actions나 로컬 배포 스크립트 실행 시, Firebase deploy를 호출하기 직전에 반드시 `cd functions && npm run build`(tsc 트랜스파일링)를 선행한다.
3. **진입점**: `functions/package.json`의 `"main"` 속성은 컴파일된 결과물 경로인 `"lib/functions/src/index.js"`를 유지한다.
4. **Node 버전**: 배포 전 반드시 Node 24를 확인한다 (`fnm use 24 && node --version`).
