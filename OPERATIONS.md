# 🛠️ 운영 가이드 (OPERATIONS)

> 슈퍼관리자 및 운영 담당자를 위한 서비스 운영 매뉴얼

---

## 0. 인수인계 한 페이지

담당자가 바뀌거나 자리를 비워도 서비스가 멈추지 않도록, **사람이 쥐고 있는 것**만 모았다. 절차의 상세는 아래 각 절과 [ROLLBACK.md](ROLLBACK.md)에 있다.
이 저장소는 공개이므로 계정 이메일·비밀값 내용은 여기에 적지 않는다. **이름과 위치만** 적는다.

### 0.1 권한을 가진 사람이 최소 두 명이어야 하는 곳

| 대상 | 필요한 권한 | 없으면 막히는 일 |
|---|---|---|
| GitHub 저장소 `dreamworker0/vehicle-drive-log` | Admin 또는 Maintain | PR 머지 = 프로덕션 배포, Actions Secrets 교체 |
| GCP·Firebase 프로젝트 `vehicle-drive-log` | 소유자(Owner) | 비밀값 교체, 함수·Rules 긴급 조치, 로그·사용량 확인 |
| 결제 계정 `차량운행일지` | 결제 계정 관리자 | 결제 수단 만료 시 **서비스 전체 중단**, 예산 알림 수신 |
| 도메인 `socialprism.co.kr` DNS | DNS 레코드 수정 | 대표 주소 `drivelog.socialprism.co.kr` 연결 유지·인증서 갱신 |
| Google OAuth 동의 화면(GCP 콘솔) | 프로젝트 소유자 | 로그인 화면 심사·정책 변경 대응 |
| Sentry · Discord 알림 채널 | 조직 멤버 | 장애 알림을 아무도 받지 못함 |

> 두 번째 권한자를 추가하면 이 표 옆에 날짜만 적어 둔다(누구인지는 적지 않는다).

### 0.2 비밀값이 있는 곳 (값은 각 콘솔에서만 본다)

| 위치 | 이름 | 교체 절차 |
|---|---|---|
| GCP Secret Manager | `GEMINI_API_KEY` · `ANTHROPIC_API_KEY` · `GMAIL_APP_PASSWORD` · `EMAILJS_PRIVATE_KEY` · `ALIMTALK_PROXY_TOKEN` · `SLACK_CLIENT_ID` · `SLACK_CLIENT_SECRET` · `SLACK_SIGNING_SECRET` · `SLACK_STATE_SECRET` · `SLACK_TOKEN_ENC_KEY` | 새 버전 추가 → master에 아무 변경이나 머지해 재배포(함수는 배포 시점의 최신 버전을 쓴다) → 옛 버전 비활성화 → 하루 뒤 삭제. 비활성 버전도 삭제 전까지는 보관 요금이 나올 수 있다 |
| GitHub Actions Secrets | `ENV_FILE`(프론트 `.env`) · `FUNCTIONS_ENV_FILE`(`functions/.env`) · `FIREBASE_SERVICE_ACCOUNT` · `SENTRY_AUTH_TOKEN` · `ANTHROPIC_API_KEY`(PR 리뷰용) | 저장소 Settings → Secrets에서 교체. 다음 배포부터 반영 |
| `functions/.env` 값 | `DISCORD_WEBHOOK_URL` · `TMAP_API_KEY` · `HOLIDAY_API_KEY` 등 (목록은 `functions/.env.example`) | `FUNCTIONS_ENV_FILE` Secret을 고친다 — 로컬 파일은 배포에 쓰이지 않는다 |

### 0.3 외부 서비스 — 키를 발급한 곳

Gemini(Google AI Studio, OCR·증빙 심사·도움말) · TMAP(SK open API, 경로·거리) · 공공데이터포털(공휴일) · 카카오 알림톡(Cafe24 프록시 경유) · EmailJS · Gmail 앱 비밀번호 · Slack 앱 · reCAPTCHA(App Check) · Sentry · Discord 웹훅.
키가 만료되거나 발급 계정이 사라지면 해당 기능만 조용히 멈춘다 — **발급 계정도 개인이 아닌 기관 계정**이어야 한다.
Google 캘린더 연동은 키가 아니라 **Functions 서비스 계정에 캘린더를 공유**하는 방식이다(§5.3).

### 0.4 비용 점검 (월 1회, 10분)

1. **결제 → 보고서**에서 그룹화를 `SKU`, 기간 `지난 30일`, 절감액 `없음`으로 본다. 2026-09-25 기준 상위는 Cloud Run CPU 시간 · Firestore 읽기 · Hosting 전송량 · Gemini 순이었다.
2. Firestore 읽기가 늘었으면 시간대부터 본다 — Cloud Monitoring 측정항목 `firestore.googleapis.com/document/read_count`를 1시간 단위로 보면 **새벽 배치인지 사용자 화면인지** 바로 갈린다.
3. 함수 비용은 측정항목 `run.googleapis.com/container/billable_instance_time`을 **서비스별로** 묶어 가장 긴 함수를 찾는다.
4. 캘린더 역동기화는 실행마다 `[CalendarSyncReads]` 로그(읽기 수·캘린더 조회 수)를 남긴다.
5. 무료 한도 기준: Firestore 읽기 5만/일, 쓰기 2만/일, Hosting 전송 10 GiB/월.

> Windows PowerShell에서 `gcloud`가 "스크립트를 실행할 수 없으므로"로 막히면 실행 정책을 바꾸지 말고 **`gcloud.cmd`** 로 실행한다.

### 0.5 비상시 먼저 볼 곳

| 상황 | 할 일 |
|---|---|
| 배포 직후 앱이 깨졌다 | [ROLLBACK.md](ROLLBACK.md) — Hosting은 Firebase 콘솔에서 이전 버전으로 되돌리는 것이 가장 빠르다 |
| 배포가 실패한다 | GitHub Actions → Deploy 로그를 본다. 재실행은 Deploy → Run workflow(§5.2). 로컬 `firebase deploy`는 CI와 충돌하므로 CI가 돌지 않는 것을 확인한 뒤의 최후 수단이다(`/deploy-emergency`) |
| 결제 수단 오류·예산 초과 알림 | 결제 계정 관리자가 즉시 처리한다 — 결제 계정이 비활성화되면 Functions 등 유료 요금제 기능이 멈춘다 |
| 특정 기능만 안 된다 | §3.2 외부 API 장애 · [API_FALLBACK.md](docs/API_FALLBACK.md) |

---

## 1. 일상 운영 체크리스트

### 매일 확인

| 항목 | 확인 방법 | 정상 기준 |
|------|----------|----------|
| Functions 에러 | `npm run health` 또는 Firebase Console → Functions → 로그 | ERROR 0건 (⚠️ 최근 로그 300줄 범위의 0건이다 — 그 구간에 로그가 없는 함수는 점검되지 않는다) |
| Firestore 백업 | Cloud Storage → `backups/firestore/YYYY-MM-DD/` | 어제 폴더에 `<날짜>.overall_export_metadata` 존재 (폴더만 있는 것은 **시작만 되고 끝나지 않은** 상태다 — §4.1). 오늘 폴더는 아직 export 진행 중일 수 있어 완료 판정 대상이 아니다 |
| Sentry 에러 | [Sentry 대시보드](https://sentry.io) | 새 이슈 없음 |

> **관련 문서** — 이 매뉴얼은 진입점이고, 세부는 아래에 있습니다.
> [모니터링·알림 정책](docs/MONITORING_GUIDE.md) · [아카이빙 정책](docs/ARCHIVE_POLICY.md) ·
> [Firestore 비용 분석](docs/FIRESTORE_COST_ANALYSIS.md) · [롤백 절차](ROLLBACK.md) ·
> [정기 점검 일정표](OPERATIONS_SCHEDULE.md) · [외부 API 폴백](docs/API_FALLBACK.md)
>
> 스케줄 함수의 생존 확인은 `npx tsx scripts/check-health-heartbeats.ts`가
> `_health/*` 하트비트를 읽어 `apiHealthCheck`의 활성 창 판정을 그대로 재현합니다(읽기 전용).
>
> 슈퍼관리자 대시보드 헬스 체크의 **외부 연동 API** 칸은 기관용 `/api/v1/vehicles`를 키 없이
> 불러 401 거절이 오는지 봅니다. 그래서 헬스 체크를 돌릴 때마다 `vehicleStatusApi`에 401 요청 로그가
> 한 줄씩 남고, `npm run health`는 이를 요청 에러로 셉니다. 이 줄은 장애가 아닙니다. 키 보유 기관이
> 0곳이면 고장이어도 노랑으로만 표시합니다.

### 주간 확인

| 항목 | 확인 방법 |
|------|----------|
| Dependabot 알림 | GitHub → Security → Dependabot alerts |
| npm 보안 감사 | `npm run audit` |
| Functions 사용량 | Firebase Console → Functions → 사용량 탭 |
| Firestore 읽기/쓰기 | Firebase Console → Firestore → Usage 탭 |

---

## 2. 기관 관리 절차

### 2.1 기관 신청 승인

```
1. 슈퍼관리자 로그인 → 기관 신청 관리
2. "대기 중" 탭에서 신청 확인
3. AI 검증 결과 확인:
   - ✅ aiVerified: true → 이미 자동 승인됨
   - ⚠️ aiVerified: false → 수동 검토 필요
     → 고유번호증 사본 이미지 확인
     → 기관명 일치 여부, 문서 유형 확인
4. "승인" 클릭 → 초대 코드 자동 생성 + 이메일 발송
5. 이메일 발송 실패 시 → 수동으로 초대 코드 전달
```

**가입 뒤 실제로 쓰고 있는지 확인**: 기관 관리 → 기관 카드를 펼치면 멤버 표의 "마지막 접속" 칸에 사람마다 앱을 마지막으로 연 시각이 나온다(Firebase Auth의 로그인·토큰 갱신 기록, 1시간 단위). "기록 없음"이나 30일 넘은 값은 주황색으로 표시된다. 슈퍼관리자에게만 보이고, 기관 관리자 화면에는 없다.

### 2.2 기관 삭제

```
1. 기관 관리 → 대상 기관 → "삭제" 클릭
2. soft delete 적용 (status: 'deleted')
3. 소속 직원은 즉시 로그인 불가 (실시간 감지)
4. 30일 이내: "삭제된 기관" 탭에서 복구 가능
5. 30일 경과: 주간 배치(weeklyMaintenanceBatch, 일요일 03:00)의 purgeOrgs가 기관 데이터 전체를 파기
   ("삭제된 기관" 탭의 [영구 삭제]는 같은 파기를 purgeOrganization 콜러블로 즉시 실행)
```

파기 범위는 `functions/src/services/organization/purgeOrganizationData.ts`가 정본이다 — 운행일지·예약·차량·
주유·정비·하이패스·알림·즐겨찾기·의견·Slack/캘린더 연동·월별 통계·기관 하위 컬렉션·증빙 이미지
(`organizations/{orgId}/`)를 지우고 **기관 문서를 마지막에** 지운다. 중간에 실패하면 기관 문서가 남아
다음 실행이 이어서 지우며, 실패는 Discord 경고로 온다. **남는 것**: 접속기록(auditLogs, 1년 TTL — 법정 보관),
Firestore 백업(90일 수명 주기), 3년 지난 운행일지 GCS 아카이브(전 기관 통합 파일), uid로만 묶인 일부 데이터.

### 2.3 기관 복구

```
1. 기관 관리 → "삭제된 기관" 탭
2. 대상 기관 → "복구" 클릭
3. status가 'approved'로 복원
4. 소속 직원이 다시 로그인 가능
```

### 2.4 의견 확인과 답장

의견 관리 화면에서 답장하는 것이 기본이다. 운영자가 승인한 답장을 명령으로 보낼 수도 있다.

```bash
# 답하지 않은 의견 (문서 ID·작성자·내용)
npx tsx scripts/check-feedbacks.ts --open

# 미리보기 → 발송 (답장 파일은 커밋되지 않는 scratch/ 에 둔다)
npx tsx scripts/send-feedback-reply.ts --id=<의견 ID> --file=scratch/답변_예시.md
npx tsx scripts/send-feedback-reply.ts --id=<의견 ID> --file=scratch/답변_예시.md --send
```

앱 알림·푸시·이메일이 바로 나가고 되돌릴 수 없다. 같은 의견에는 한 번만 보낼 수 있다. `--send`는 운영자가 그 답장을 승인했을 때만 쓴다.

---

## 3. 장애 대응

### 3.1 Cloud Functions 에러 발생 시

```bash
# 최근 에러 로그 조회
npm run health

# 또는 Firebase CLI로 직접 확인
firebase functions:log --only ocrDashboard,autoVerifyDocument
```

**자주 발생하는 에러:**

| 에러 | 원인 | 조치 |
|------|------|------|
| `Gemini API quota exceeded` | AI API 일일 한도 초과 | Google Cloud Console → API 할당량 확인/증가 |
| `messaging/registration-token-not-registered` | FCM 토큰 만료 | 자동 삭제됨 (조치 불필요) |
| `EMAILJS: 401 Unauthorized` | EmailJS 키 만료 | GitHub Secret을 갱신한 뒤 GitHub Actions의 Deploy 워크플로를 수동 실행 |

### 3.2 외부 API 장애 시

> 자세한 내용: [API_FALLBACK.md](docs/API_FALLBACK.md)

| API | 영향 | 대응 |
|-----|------|------|
| 티맵 API | 경로 탐색 불가 (수동 입력은 가능) | 티맵 개발자센터 상태 확인 |
| 공휴일 API | 신규 공휴일 미반영 (기존 캐시는 유지) | Firestore `system/holidays` 수동 입력 |
| Google Calendar API | 예약↔캘린더 동기화 중단 | Google Cloud Console → API 상태/할당량 확인 |

### 3.3 서비스 전체 장애 시

1. [Firebase Status](https://status.firebase.google.com/) 확인
2. Firebase Console → Hosting → 최근 배포 롤백 검토
3. Sentry 대시보드에서 에러 패턴 확인
4. 즉시 복구가 필요하면 GitHub Actions → Deploy → Run workflow에서 이전 정상 커밋을 기준으로 실행

---

## 4. 데이터 관리

### 4.1 백업 확인

- **자동 백업**: `dailyNightlyBatch` 함수(매일 02:20 KST)의 첫 단계에서 Firestore 전체 export 실행
- **저장 위치**: **백업 전용 버킷** `vehicle-drive-log-backups`(asia-northeast3) → `backups/firestore/YYYY-MM-DD/`
  - ⚠️ **기본 버킷을 쓰면 안 된다.** Firestore 관리형 export는 데이터베이스와 **같은 위치의
    버킷만** 받는데, Firestore는 `asia-northeast3`이고 Firebase 기본 버킷
    (`vehicle-drive-log.firebasestorage.app`)은 **`us-east1`**이다. 기본 버킷으로 걸면
    `400 ... is in location us-east1. This database can only operate on buckets spanning
    location asia or asia-northeast3`로 즉시 실패한다. 버킷 위치는 생성 후 못 바꾼다.
  - 버킷 이름은 `FIRESTORE_BACKUP_BUCKET` 환경변수로 덮어쓸 수 있고, 없으면
    `{projectId}-backups`를 쓴다. 버킷이 없으면 export 전에 "백업 버킷이 없다"고
    명시적으로 실패한다(PERMISSION_DENIED로 오독되지 않게).
  - 같은 배치의 아카이빙·인증서 정리는 위치 제약이 없어 기본 버킷을 그대로 쓴다.
  - 과거 이력: 한때 `${projectId}.appspot.com`이 박혀 있었는데 이 프로젝트에는 그 버킷이
    아예 없어서 export가 `PERMISSION_DENIED`로 매일 실패했다. 그것을 기본 버킷으로
    고쳤더니 이번엔 위치 불일치가 드러났다
    ([troubleshoot-deployment §2.6](.agent/skills/troubleshoot-deployment/SKILL.md)).
- **포함 컬렉션**: **전체** (`collectionIds: []` — 특정 컬렉션 목록을 지정하지 않는다)
  - 한때 이 자리에 "organizations, users, vehicles, driveLogs, reservations, notifications" 6개가
    적혀 있었다. 실제보다 **좁게** 적힌 오기여서, 복구 시 "이 컬렉션은 백업에 없겠구나"라고
    잘못 판단할 수 있었다.
- **하루 한 번만 건다**: export 전에 오늘 폴더(`backups/firestore/YYYY-MM-DD/`)에 객체가 있는지
  보고, 있으면 건너뛴다. 배치는 같은 날 두 번 돌 수 있는데(스케줄 함수의 Pub/Sub 전달이
  at-least-once, `retryCount: 1` 재실행, 수동 재실행) 대상 경로가 날짜로 고정돼 있어 두 번째
  export가 `3 INVALID_ARGUMENT: Path already exists`로 떨어졌고, 그 실패가 매일 밤 알림으로
  나갔다(2026-08-15). 중복 사본을 만들지 않는 쪽으로 푼 것은 관리형 export가 전체 문서를 읽어
  **읽기 비용이 그대로 청구**되기 때문이다.
  - 대신 스킵할 때 **주황색 `⚠️ Cloud Functions Warning`**을 보낸다. 백업은 정상이라는 뜻이지만,
    배치가 하루 두 번 돌았다는 신호이므로 조용히 넘기지 않는다. 원인은 대개 1차 실행이 OOM이나
    타임아웃으로 죽은 것이다([troubleshoot-deployment §2.8](.agent/skills/troubleshoot-deployment/SKILL.md)).
    빨간 `🚨 Cloud Functions Exception`과 달리 **즉시 조치가 필요한 장애는 아니다.**
- **실패 시**: 백업 스텝이 실패하면 `captureError`가 Sentry·Discord로 알린다. `PERMISSION_DENIED`면
  알림 본문에 원인 판정(IAM)과 조치 명령이 함께 실린다(`describeExportFailure`).
- **완료 확인은 하루 뒤에 한다** (`verifyPreviousBackup` 스텝, 2026-09-06 추가):
  - 백업 스텝은 export를 걸고 "시작됨"만 남긴 뒤 끝난다 — 관리형 export는 장기 실행 작업이라
    완료를 그 자리에서 기다릴 수 없다. 그래서 **호출이 성공해도 나중에 실패하면 알림이 없었다.**
    예전에는 사람이 버킷을 눈으로 봐야만 알 수 있었다.
  - 이제 매일 배치가 **어제 폴더**에 완료 표식(`<날짜>.overall_export_metadata`)이 있는지 본다.
    이 표식은 export가 **끝날 때** 쓰이므로, 출력 파일만 있고 표식이 없으면 시작만 되고 끝나지
    않은 것이다. 폴링으로 함수를 붙잡아 두는 대신 목록 조회 1회로 끝낸다 — 발견이 최대 24시간
    늦지만, "영영 모른다"를 "하루 안에 안다"로 바꾸는 것이 실질적인 이득이다.
  - 판정은 셋이다. **없음**(배치가 안 돌았거나 export 호출 자체가 거부) · **미완료**(시작 후
    실패) · **완료**. 앞의 둘은 `captureError`로 Sentry·Discord에 올라가고, 메시지에 어느
    쪽인지와 다음에 볼 곳이 함께 실린다.
  - 헛경보를 내지 않는 두 경우: 백업 이력이 아예 없으면(첫 배포 직후) 건너뛰고, 목록 조회가
    실패하면(권한 등) 판정하지 않는다 — 확인 못 한 것을 백업 부재로 단정하지 않는다.
  - 보관 90일 · 매일 02:20 실행이라 어제 폴더가 수명 주기로 지워질 일은 없다.

```bash
# Firebase Console에서 확인
# Cloud Storage → 버킷 → backups/firestore/ 폴더
```

### 4.2 데이터 아카이빙

- `weeklyMaintenanceBatch` 함수(매주 일요일 03:00 KST)의 아카이빙 단계에서 실행
- 3년 이상 된 운행 기록 → Cloud Storage로 이동 후 Firestore에서 삭제
- 아카이빙된 데이터 위치: Cloud Storage → `archives/driveLogs/`

### 4.3 데이터 복구 (수동)

Firestore 백업에서 복구가 필요한 경우:

1. Cloud Storage에서 해당 날짜의 백업 JSON 다운로드
2. Firebase Console → Firestore → 수동으로 문서 생성
3. 또는 Firebase Admin SDK 스크립트로 일괄 복원

### 4.4 하이패스 잔액 검산

카드 잔액은 서버 트리거가 **증분으로** 굴린다(Phase 227 — 충전 기록이 생기면 더하고,
운행일지에 하이패스 사용이 적히면 뺀다). 증분 회계는 한 번 어긋나면 스스로 복구되지
않으므로, 밖에서 대조할 수 있어야 한다.

**배포 직후 1회 — 기준점 박기.** 기준점은 "그 시점의 잔액"이라 **지나가면 복원할 수 없다.**
오늘 박아 두면 그 이후로는 영원히 대조할 수 있고, 안 박으면 영원히 못 한다.

```bash
npx tsx scripts/backfillHipassBalanceBaseline.ts --dry-run
npx tsx scripts/backfillHipassBalanceBaseline.ts
```

멱등이라 다시 돌려도 안전하다(이미 기준점이 있는 카드는 건너뛴다). 새로 등록되는 카드는
등록 시점에 스스로 박으므로 대상이 아니다.

**수시 — 대조.** 읽기 전용이고 **고치지 않는다**. 차이의 원인이 트리거 누락인지 사람이
실물과 맞춘 것인지는 기록만으로 판정되지 않아, 자동 보정은 오히려 위험하다.

```bash
npx tsx scripts/check-hipass-balance-drift.ts
npx tsx scripts/check-hipass-balance-drift.ts --org=<organizationId>
npx tsx scripts/check-hipass-balance-drift.ts --csv=drift.csv
```

계산식은 `잔액 == 기준점 + Σ(이후 충전) − Σ(이후 하이패스 사용)`이다. 차이가 나면 흔한
원인은 넷이다 — ① 한 차량에 카드가 둘 이상 연결돼 트리거가 반영을 건너뜀(서버 로그 WARNING)
② 같은 카드를 두 사람이 동시에 써서 '사용 전 잔액' 기준값이 겹침 ③ 잔액이 0에서 잘림
④ 트리거 실행 실패(Sentry "하이패스 잔액 반영 실패").

실물 카드를 확인한 뒤 **[하이패스 관리]에서 잔액을 맞추면 그 값이 새 기준점이 된다** —
손으로 고친 값은 실물을 보고 맞춘 것이므로 그 시점부터 다시 세는 것이 옳다.

### 4.5 월별 통계 소급 재집계

야간 배치는 당월(월초에는 전월까지)과, 고친 기록 때문에 "재집계 필요"로 표시된 달만 다시
계산한다. 아래 경우에는 표시가 닿지 않으므로 과거 달을 한꺼번에 다시 계산한다.

- 집계 방식(공식)을 바꿨을 때
- 1년보다 오래된 달의 기록을 고쳤거나, 주유·하이패스·정비 기록을 지웠을 때

```bash
cd functions
npx tsx ../scripts/backfillMonthlyStats.ts                      # 대상 프로젝트·개월 수만 출력
npx tsx ../scripts/backfillMonthlyStats.ts --apply --months=12  # 최근 12개월 재집계 (1~24, 기본 6)
```

멱등이라 중간에 끊겨도 같은 명령으로 다시 돌리면 된다. 예전에는 슈퍼관리자 콜러블
`backfillMonthlyStats`였는데, 화면에서 부르지 않는 일회성 도구라 2026-11-25에 이 스크립트로 옮겼다.

---

## 5. 보안 관리

### 5.1 환경변수 갱신

| 키 | 갱신 주기 | 갱신 방법 |
|----|----------|----------|
| `GEMINI_API_KEY` | API 키 변경 시 | `firebase functions:secrets:set GEMINI_API_KEY`(Secret Manager) → 다음 배포에서 반영 (2026-09-02부터 `functions/.env`에 두지 않는다 — 같은 키가 있으면 이름 충돌로 배포 거부) |
| `ANTHROPIC_API_KEY` | API 키 변경·크레딧 계정 변경 시 | `firebase functions:secrets:set ANTHROPIC_API_KEY` → 다음 배포에서 반영. AI를 쓰는 함수(askAI·ocrDashboard·ocrDocument·autoVerifyDocument·submitOrgApplication·onSlackTaskCreated·apiHealthCheck)가 이 값을 선언하므로 **Claude를 쓰지 않아도 시크릿은 있어야 배포된다**(2026-12-01·02). 처음 만들 때는 런타임 계정(`…-compute@developer.gserviceaccount.com`)에 이 시크릿의 `roles/secretmanager.secretAccessor`를 직접 붙인다 — CI 배포 계정은 IAM을 바꿀 수 없어 배포가 `setIamPolicy` 403으로 멈춘다(GEMINI_API_KEY 이관 때와 같은 일). 기능마다 Claude를 쓸지는 시스템관리자 › 헬스 체크 › AI 사용 설정에서 고른다(기본 Gemini) |
| `EMAILJS_*` | 키 만료 시 | EmailJS 대시보드에서 재발급 → `.env` 수정 |
| `VITE_TMAP_API_KEY` | 키 만료 시 | 티맵 개발자센터에서 재발급 → `.env` 수정 → 빌드+배포 (⚠️ 이름이 `..._APP_KEY`가 아니다 — 틀리면 경로 탐색이 **에러 없이** 죽는다) |
| `VITE_SENTRY_DSN` | 프로젝트 변경 시 | Sentry 대시보드 → `.env` 수정 → 빌드+배포 |
| `SENTRY_AUTH_TOKEN` | 토큰 만료 시 | Sentry → Settings → Auth Tokens에서 `project:releases` 권한으로 재발급 → GitHub Secrets 갱신 |

### 5.1.1 Sentry 릴리즈 추적

배포 워크플로가 **배포 커밋 SHA를 릴리즈 버전으로** 삼아 프런트(`VITE_SENTRY_RELEASE`)에 넣는다.
Functions(`functions/.env`의 `SENTRY_RELEASE`)에는 **함수 코드(`functions/`·`shared/`)를 마지막으로
바꾼 커밋**을 넣는다 — 배포 커밋을 넣으면 화면만 고친 배포에서도 함수 81개를 전부 다시 올리게 된다.
그래서 Sentry의 각 이슈에 "어느 배포(함수는 어느 함수 코드)에서 났는지"가 붙고, 이슈를
**Resolved in next release**로 닫을 수 있다.

> ⚠️ 릴리즈가 하나도 없는 프로젝트에서는 "Resolved in next release"가 `Unable to update issues`로
> 실패한다. 2026-08-26에 실제로 겪은 문제이고, 이 파이프라인이 그 원인을 없앤다.

추가로 GitHub Secret `SENTRY_AUTH_TOKEN`이 있으면 배포 성공 후 소스맵 업로드와 커밋 연결까지 한다.

| 설정 | 종류 | 없으면 |
|---|---|---|
| `SENTRY_AUTH_TOKEN` | Secret (필수: 소스맵·커밋 연결) | 릴리즈 태깅은 그대로 동작(이벤트로 자동 생성), 스택트레이스는 압축된 번들 그대로 |
| `SENTRY_ORG` | Variable (기본 `socialprism`) | 기본값 사용 |
| `SENTRY_PROJECT` | Variable (기본 `javascript-react`) | 기본값 사용 |
| `SENTRY_PROJECT_FUNCTIONS` | Variable (선택) | Functions가 프런트와 같은 프로젝트로 보고한다고 가정 |

소스맵은 `sourcemap: 'hidden'`으로 만들어 Sentry에만 올리고, `firebase.json`의 `hosting.ignore`가
`**/*.map`을 제외해 **프로덕션에는 배포되지 않는다**(원본 코드가 공개되지 않는다).

### 5.2 Firebase 보안 규칙

```bash
# 현재 규칙 확인
cat firestore.rules
cat storage.rules
```

규칙 변경은 브랜치 커밋과 PR을 거쳐 `master`에 반영한다. CI가 성공하면 Deploy 워크플로가
Functions·Rules·Hosting을 같은 커밋 기준으로 배포한다. 긴급 수동 실행도 GitHub Actions →
Deploy → Run workflow를 사용하고 실행 결과를 확인한다. 셀프호스터만
[셀프호스팅 가이드](docs/SELF_HOSTING.md)의 Firebase CLI 절차를 사용한다.

**핵심 원칙:**
- 슈퍼관리자: 모든 organizations 읽기/쓰기
- 기관관리자: 자기 기관 데이터만
- 직원: 자기 기관 읽기, 자기 기록만 쓰기
- 기관 간 데이터 완전 격리 (`organizationId` 기반)

### 5.3 캘린더 ID ↔ 기관 바인딩 (1회 시딩 필요)

캘린더 동기화는 모든 기관이 **같은 서비스 계정**에 자기 캘린더를 공유하는 구조다. 그래서 차량의
`googleCalendarId`(관리자 자유 입력)에 남의 캘린더 ID를 적으면 그 기관의 일정이 우리 예약으로
유입되고, 우리가 그 예약을 지우면 원본 일정이 지워졌다([2026-08-23 감사 발견 1](docs/security-reports/2026-08-23.md)).

이제 `calendarBindings` 컬렉션이 "이 캘린더는 어느 기관 것인가"의 정본이고, 서버가 캘린더 API를
호출하기 전에 대조한다. **미등록 ID는 처음 쓰는 기관이 선점하므로, 이미 연동 중인 기관의 현재
상태를 배포 직후 1회 굳혀야 한다:**

```bash
# 먼저 변경 없이 대상 확인 (권장)
npx tsx scripts/seed-calendar-bindings.ts --dry-run

# 실제 등록
npx tsx scripts/seed-calendar-bindings.ts
```

- 한 캘린더를 **둘 이상의 기관**이 가리키고 있으면 스크립트가 등록하지 않고 목록으로 남긴다.
  정당한 소유 기관을 확인한 뒤 `calendarBindings` 문서를 만들고, 잘못 등록된 차량의 캘린더 ID를
  비운다. (진행 중인 유출의 흔적일 수 있으므로 반드시 확인할 것)
- 기관이 캘린더를 정당하게 교체했는데 옛 ID의 바인딩이 남아 다른 기관의 등록을 막는 경우,
  Firebase Console에서 해당 `calendarBindings` 문서를 삭제하면 다시 선점 가능해진다.
- 동기화가 조용히 멈춘 차량이 있으면 Cloud Logging에서
  `"다른 기관에 귀속된 캘린더 ID"`로 검색한다(디스코드에도 경고가 1회 올라온다).

**잘못 입력된 캘린더 ID 정리** — 시딩이 두 종류의 오입력을 보고한다:

| 유형 | 뜻 | 조치 | 위험 |
|---|---|---|---|
| 공유 대상 서비스 계정 주소 | FAQ의 "이 주소와 공유하세요"를 ID 칸에 붙여 넣은 것. 여러 기관이 같은 곳을 가리키게 된다 | 비움 | 서버가 이미 거절(`*.gserviceaccount.com`) — 없음 |
| 캘린더 화면 URL | `?src=…%40group.calendar.google.com`처럼 **URL 안에 진짜 ID가 인코딩돼 있다** | **고침**(URL에서 ID 추출) | 동기화가 건너뜀 — 없음 |
| 그 밖의 값 | `/r/month/2026/8/1`처럼 캘린더 ID가 아예 없는 URL·문자열 | 비움 | 동기화가 건너뜀 — 없음 |

셋 다 보안 위험은 서버 가드로 닫혀 있으나, 값이 남아 있으면 관리자 화면에 **'연동됨'으로 보이고
'동기화 실패' 배지가 계속 붙어** 기관이 무엇을 고쳐야 할지 알 수 없다. 아래로 정리한다:

```bash
# 대상 조회 (쓰기 없음 — 기본 동작). 차량별로 '고칠 값' / '비운다'를 표시한다
npx tsx scripts/clear-invalid-calendar-ids.ts

# 확인 후 적용 (캘린더 ID 수정·비움 + 누적 실패 카운터 초기화)
npx tsx scripts/clear-invalid-calendar-ids.ts --apply

# 유형별로 나눠서 적용하려면
npx tsx scripts/clear-invalid-calendar-ids.ts --apply --only=url
```

**URL에서 ID를 뽑는 규칙은 보수적이다** — 구글 캘린더 호스트가 아니거나 ID 모양이 아니면
고치지 않고 비운다(`scripts/lib/calendarIdFromUrl.ts`, 회귀 테스트
`scripts/__tests__/calendarIdFromUrl.test.ts`). 잘못 뽑은 값을 심으면 그 기관이 남의 캘린더를
가리키게 되므로, 애초에 만들지 않는 쪽을 택했다.

비운 차량이 있는 기관에는 안내한다 — "서비스 계정 주소는 캘린더 **공유** 대상에만 넣고,
차량의 **캘린더 ID** 칸에는 구글 캘린더 설정 → 캘린더 통합의 *캘린더 ID*를 넣어주세요."
고친 차량은 다음 동기화에서 자동으로 바인딩이 선점 등록된다(캘린더를 서비스 계정과 공유해
두었다면 그때부터 정상 동작한다).

---

## 6. 모니터링 도구

| 도구 | 대상 | URL |
|------|------|-----|
| Firebase Console | Firestore, Auth, Functions, Hosting | [console.firebase.google.com](https://console.firebase.google.com) |
| Sentry | 프론트엔드 런타임 에러 | Sentry 프로젝트 대시보드 |
| GitHub Actions | CI/CD 파이프라인 상태 | GitHub → Actions 탭 |
| Cloud Storage | 백업 데이터 | Firebase Console → Storage |

### 6.0 TMAP 하루 한도 감시 (2026-12-02)

TMAP은 하루 한도를 넘으면 **그날 자동 차단**된다. 한도는 [TMAP 요금 페이지](https://openapi.sk.com/products/calc?svcSeq=4&menuSeq=5)(자바스크립트 화면 — 브라우저로 연다)의 무료 요금제 값으로, POI 검색·지오코딩 하루 2만 건, **자동차 경로안내 하루 1천 건**이다. 2026-11 최대일은 POI 740 · 경로 350 · 지오코딩 18건으로, 병목은 경로안내다.

- **어디서 보나**: 시스템관리자 › 헬스 체크 › 내부 서비스의 'TMAP 오늘 사용량' 카드. 경로 70% 이상 노랑, 90% 이상 빨강.
- **알림**: 경로안내가 오늘 700건·900건에 닿는 순간 Discord로 한 번씩 알린다.
- **세는 곳**: 앱의 모든 TMAP 요청이 지나는 `tmapProxy`와 서버가 직접 부르는 `routeEstimate`(메신저·종료 시각 계산). Firestore `tmapUsage/{KST 날짜}`에 API별·출처별(`poi_autocomplete`·`poi_lookup`·`route_app`·`route_server` 등)로 남고 90일 뒤 지워진다. TMAP에 보낸 **시도** 건수라 TMAP 콘솔의 '완료건수'보다 조금 많을 수 있다. 기관 가입 심사의 주소 검색(`verifyHelpers`)·좌표 일괄 채우기(`backfillOrgCoords`)는 세지 않는다 — POI·지오코딩이라 한도에 영향이 없다.
- **한도에 가까우면**: 출처별 건수로 무엇이 늘었는지 본다. 요금제를 바꾸면 `functions/src/services/tmap/usageCounter.ts`의 `TMAP_DAILY_LIMITS`도 함께 고친다.

### 6.1 TMAP 캐시 적중률 확인

메신저 봇이 예약 종료 시간을 자동 계산할 때 쓰는 TMAP 호출은 2단 캐시(인스턴스 메모리 → Firestore `tmapCache`)를 탄다. **캐시가 실제로 값을 하는지는 추정 1회마다 남는 로그로 집계한다.** 인스턴스 메모리 카운터는 인스턴스가 재활용되면 사라지고, 그 재활용 빈도가 애초에 알고 싶은 값이라 쓸 수 없다.

Cloud Logging(Firebase Console → Functions → 로그, 또는 Logs Explorer)에서:

```
jsonPayload.function="routeEstimate"
```

각 로그의 필드가 그 호출이 어디서 답을 받았는지 말한다.

| 필드 | 값 | 뜻 |
|---|---|---|
| `origin` | `coord` | 기관 문서의 `lat`/`lng`를 써서 출발지 조회를 아예 건너뜀 (정상 상태) |
| | `l1` / `l2` / `api` | 좌표가 없는 기관이라 주소로 조회 — 각각 메모리·Firestore·TMAP |
| `destination` | `l1` / `l2` / `api` | 목적지 좌표를 받은 곳 |
| `route` | `l1` / `l2` / `api` | 경로 소요시간을 받은 곳 |
| `tmapCalls` | 숫자 | **그 추정이 실제로 쓴 TMAP 호출 수.** 이 값의 평균이 절감 효과다 |

보는 법:
- `route`·`destination`이 `api`인 비율이 곧 미스율이다. 캐시가 없다면 추정마다 `tmapCalls`가 3(좌표 없는 기관은 지오코딩 폴백까지 4)이다.
- **`l2` 비율이 L2의 존재 가치다.** 이 값이 0에 가깝다면 인스턴스가 계속 웜이라는 뜻이므로 L2를 걷어내도 된다. 반대로 높다면 콜드 스타트가 잦아 L2가 실제로 사이를 잇고 있다.
- `origin`이 `coord`가 아닌 기관이 보이면 그 기관에 좌표가 없다는 신호다 — `backfillOrgCoords` 콜러블로 채운다.

주소·목적지 문자열은 로그에 남기지 않는다(기관 주소·방문지는 개인정보에 준해 다룬다). 그래서 "어느 기관이 미스를 내는지"는 이 로그로 알 수 없고, 분포만 본다.

### 6.2 어시스턴트 차량 목록 캐시 적중률

봇은 메시지 한 통마다 기관의 차량 목록이 필요하다(차량 이름으로 의도를 파싱한다). 그래서 차량 N대면 메시지 1건에 N 읽기가 나가던 자리에 2단 캐시(인스턴스 메모리 → Firestore `assistantVehicleCache`, TTL 5분)를 두었다. 같은 방식으로 호출마다 로그 한 줄을 남긴다:

```
jsonPayload.function="assistantVehicleCache"
```

| 필드 | 값 | 뜻 |
|---|---|---|
| `source` | `l1` | 인스턴스 메모리 적중 — 읽기 0 |
| | `l2` | 캐시 문서 1건만 읽음 (차량 N대 대신) |
| | `query` | 캐시 미스 — 차량 컬렉션을 실제로 읽음(N 읽기) |
| `count` | 숫자 | 그 목록의 차량 수 |

보는 법: `query` 비율 × 평균 `count`가 남아 있는 읽기다. `query`가 계속 높다면 TTL(5분)이 대화 간격보다 짧다는 뜻이므로 늘릴지 검토한다. 반대로 **차량 등록·정비 등록이 봇에 반영되기까지 최대 5분이 걸린다** — 이 지연이 문제가 되면 TTL을 줄인다. 오래된 목록으로 예약이 새지는 않는다. 예약 생성 트랜잭션이 차량 문서를 다시 읽어 퇴역·정비·사용 제한을 재검증한다.

---

## 7. 유용한 명령어 모음

```bash
# 개발 서버 실행
npm run dev

# 전체 검증
fnm exec --using=24 npm.cmd run verify:full

# 배포 상태 확인·긴급 재실행
# GitHub Actions → Deploy 워크플로에서 실행 결과를 확인하거나 Run workflow를 사용

# Functions 로그 확인
firebase functions:log -n 50

# 보안 감사
npm run audit

# Functions 상태 점검
npm run health

# 단위 테스트
npm test

# E2E 테스트
npm run test:e2e
```
