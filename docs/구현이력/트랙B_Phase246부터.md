# 트랙 B — 운영 고도화 로그 (Phase 246~)

> 2026-10-15 ~ . 열린 구간. **새 Phase는 이 파일 끝에 append한다.**
>
> 직전 구간(Phase 212~245)은 [트랙B_Phase212-245.md](트랙B_Phase212-245.md),
> 전체 목차는 [구현이력.md](../구현이력.md) 참고.
>
> 이 파일이 200KB에 가까워지면 최종 범위명(`트랙B_Phase246-NNN.md`)으로 **한 번만** 리네임하고
> 새 `…부터` 파일을 만든 뒤 색인에 한 줄 추가한다. 200KB를 이미 넘겼다면 리네임만으로는
> 기준을 지킬 수 없어 내용을 갈라야 하므로, **넘기기 전에** 닫는다
> (직전 분할은 247KB까지 방치해 Phase 246부터를 옮겨야 했다 — 그 전은 184KB에서 리네임만으로 끝났다).

---

### Phase 246: 서버 Sentry도 같은 문을 닫고, 화면 복귀 순간을 한 번 더 훑었다 🛡️🔁

> 2026-10-15. Phase 245 뒤 "이제 무엇을 해야 해?"에 추천 순서(① functions `@sentry/node` 11 → ② 화면 복귀 계기의 다른 가정 점검)를 제시했고, 운영자가 *"추천대로 진행해주세요."*

| 항목 | 내용 |
|------|------|
| **functions Sentry 11** (#491) | `@sentry/node` 10.75 → 11.8(Node >=22.12, node22 런타임 충족). 프론트(#486)와 같은 함정이 서버에서는 더 컸다 — `dataCollection`을 비워 두면 **들어온 요청의 본문·헤더·쿠키·IP**를 오류 이벤트에 붙인다(core `requestdata.js`). 실제 SDK에 넣어 확인한 기본값: `httpBodies`에 `incomingRequest` 포함, `userInfo: true`. 콜러블 본문에는 예약 목적지·탑승자, 헤더에는 ID 토큰·App Check 토큰이 실린다. `SENTRY_DATA_COLLECTION`으로 모두 끔(지역 변수 `stackFrameVariables` 포함 — 지금은 `includeLocalVariables` 기본 꺼짐으로도 막혀 있지만 옵션 하나로 열리는 경로). 스팬은 `tracesSampleRate: 0`이라 `beforeSendSpan` 이관은 불필요 |
| **키 오타 방지 테스트** (#491) | 목으로는 설정 키 이름이 틀려도 통과한다 — 틀리면 SDK는 조용히 기본값(전부 수집)을 쓴다. **진짜 SDK**에 설정을 넣고 `getDataCollectionOptions()`가 "모두 끔"으로 해석되는지 본다(전송 없음) |
| **배포 확인** (#491) | 함수 81개·Hosting. 배포 뒤 40분 Cloud Run ERROR 로그 0건. (PowerShell 5.1은 native 인자 안쪽 큰따옴표를 지워 `gcloud logging read` 필터가 깨진다 — `--freshness`와 따옴표 없는 필터로) |
| **화면 복귀 점검** (#492) | 6N(#489)은 #473이 넣은 "화면 복귀" 순간에 기존 가정(IDB 연결이 살아 있음)이 깨진 경우였다. 같은 순간에 도는 핸들러 6곳을 점검 — 큐 3곳은 #489로 해결, 토큰 선갱신(네트워크 오류 백오프·실패 삼킴)·구독 재개(`isFirestoreTerminated` 확인)·SW 업데이트 확인(실패 잡음)·알림 구독(로그아웃이 `signOut` → `terminate` 순서)은 문제 없음. **고칠 코드는 없었다** |
| **새로 안 것** (#492) | #489는 **로그아웃의 개인정보 경로**도 막고 있었다. 큐 항목에는 사용자 식별자가 없어 로그아웃의 `clearQueue`가 유일한 방어선인데, 죽은 연결로 실패하면 `auth.ts`는 경고만 남기고 넘어간다 — 공용 기기에서 다음 사용자의 flush가 앞사람의 오프라인 쓰기를 보낸다. 그 계약을 테스트로 고정. 또 Chromium용 노이즈 필터 `/Connection is closing/`이 대소문자를 구분해 우리 큐 메시지("database **c**onnection is closing")를 삼키지 않았다 — 그래서 6N이 드러났다 |
| **부하성 플래키** | #491 pre-push에서 Vitest 처리되지 않은 오류 4건(2,399건만 실행) — 재실행 200파일·2,500건 무오류. 변경은 functions뿐이라 기존 jsdom 부하 문제(`pool: 'vmThreads'` 미착수)로 판단 |
| **검증** | functions jest 1,269 · Vitest 2,501 · tsc·eslint·build · `npm@10 ci` · 보안 감사 |
| **남는 것** | ① Sentry 스트림 전환(Web Vitals 확인 후, v12 전) ② jsdom 환경 생성 비용(`pool: 'vmThreads'`) — pre-push 실패로 체감되기 시작 ③ Sentry Inbound Filter(localhost)·6N Resolved in next release — 운영자 |

### Phase 247: 테스트 시간의 60%는 jsdom을 다시 만드는 데 쓰이고 있었다 — 그리고 테스트가 Google에 접속하고 있었다 ⚡🧪🚫

> 2026-10-15~16. Phase 246 "남는 것" ②(jsdom 환경 생성 비용). 10-15 pre-push가 부하성 플래키로 막혀 체감 문제가 됐다. 운영자 *"다음 진행해줘."*

| 항목 | 내용 |
|------|------|
| **측정** | 파일마다 jsdom을 새로 만드는 비용이 실행 시간의 59~64%(200파일, 누적 227초). 같은 조건에서 `--pool=vmThreads`는 106초 → 24초지만 4개 파일 17건 실패 + 처리되지 않은 오류 2건 |
| **VM에서 안 되는 것** | ① jsdom 창이 곧 전역이라 `window.location`·`document` 재정의 불가(`Cannot redefine property`) — auth·inAppBrowser·staleChunk ② fake-indexeddb가 돌려준 값이 바깥 영역 객체라 `instanceof Date`·`FieldValue` 거짓 — syncQueue ③ 늦게 온 gRPC 응답이 **다음 파일**이 도는 중에 `process is not defined`로 터짐 — 오류가 엉뚱한 파일(tmap·FeatureToggleSection)에 찍혔고, 파일을 하나씩 돌리면 재현되지 않았으며, hooks만 돌리면 워커가 죽었다 |
| **원인 추적** | `http2.connect` 가로채기는 ESM 네임스페이스라 실패. 파일마다 `afterAll`에서 **열린 소켓**(`process._getActiveHandles`)을 찍어 찾았다 — Firestore를 목으로 두지 않아 **실제 gRPC로 접속**하는 테스트(VehicleFormSite·useAnalytics·FeatureToggleSection) |
| **분할** (#494) | `vitest.config.js` projects — vm(`vmThreads`) + threads(`THREADS_ONLY_TESTS` 7개 + Rules 테스트). 앱의 `location` 사용을 감싸야 하는 전면 이관 대신 목록으로 격리하고, write-test 스킬에 VM에서 피할 패턴을 적었다(목록은 줄어야 한다) |
| **효과** | 로컬 106~152초 → 26~45초(3회, 오류 0), coverage 포함 157초 → 44초, pre-push 약 150초 → 29초. **CI 단위 테스트+커버리지 게이트 135초 → 45초.** 커버리지 동일(stmts 56.90 → 56.91, lines 57.96 → 57.98) |
| **새로 안 것** | 열린 소켓 실측에서 **테스트가 실제 Google에 접속**하고 있었다(기존 풀에서도 같다). 처음엔 9개 파일로 셌으나 **과대 추정이었다** — 파일 끝의 열린 소켓 목록에는 앞 파일이 연 연결이 섞인다(FeatureToggleSection은 접속하지 않았다). 별도 세션으로 분리 |
| **접속 차단** (#496) | 연결을 **연 순간**(`net.Socket.connect`·`dns.lookup`)을 가로채 파일을 특정: useAnalytics는 `lib/holidayApi`의 캐시 조회가 실제 Firestore로, VehicleFormSite는 목 없는 `lib/firebase`가 App Check를 초기화. App Check 접속은 **개발자 PC의 `.env.local`(디버그 토큰)에 따라 달라** 워크트리·CI에서는 재현되지 않았다. `setup.ts`에 `firebase/app-check` 전역 목, holidayApi 목 → THREADS_ONLY 7개 → **4개** |
| **영구 가드** (#498) | `setup.ts`가 루프백이 아닌 `net.Socket.connect`를 그 자리에서 던지고 해당 테스트를 실패시킨다(catch로 삼켜도 `afterEach`가 잡음, 시도한 파일·테스트 이름을 남김). 가드가 master에 남아 있던 접속을 더 잡았다 — PDF·엑셀 내보내기 테스트 4개의 `recordExport` 콜러블과 ServiceDashboard의 `listSlackIntegrations`가 `test-project.cloudfunctions.net`으로 나가고 있었다(101개 테스트) |
| **E2E 경쟁** (#495) | #494 CI에서 초대 링크 e2e(#483)가 mobile-safari에서 3회 연속 `Execution context was destroyed`. 첫 방문의 추가 페이지 이동과 localStorage 읽기가 겹친 것 — 코드는 이미 보관된 상태라 앱이 아니라 읽는 쪽 문제. `expect.poll` 콜백이 던지면 재시도하지 않으므로 읽기 실패를 `null`로 받아 다시 읽게 함. #495를 먼저 배포해 #494의 master e2e가 같은 이유로 막히지 않게 했다 |
| **로컬 E2E** | #485(Playwright 1.64) 뒤 이 PC에 브라우저가 없어 실행 불가였다 — 운영자가 `npx playwright install`. 단독 3회 통과. 두 브라우저 동시 실행 시 랜딩 10초 초과는 dev 서버의 첫 변환 지연(CI는 `vite preview`) |
| **검증** | Vitest 2,501 · 커버리지 게이트 · harness·sync 검사 · e2e(CI) |
| **남는 것** | ① THREADS_ONLY 4개(location 재정의 3·fake-indexeddb instanceof 1) — 앱의 `location` 사용을 감싸면 줄어든다 ② Sentry 스트림 전환 ③ Sentry Inbound Filter(localhost)·6N Resolved — 운영자 |

### Phase 248: 앱을 쓰지 않는 기관에 차를 빌려줄 때 — 명의자 없는 예약과 운행일지 한 건 🤝🚐

> 2026-10-16. Sentry 화면을 보던 운영자가 6M·6K를 *"노이즈 필터 진행해줘"*, 이어 *"타 기관에 차를 대여하는 기능이 필요하다고 연락을 받았어. 어떻게 만들면 좋을까?"* — 곧 *"여기서 타 기관이라는 것은 이 프로그램에 등록되지 않은 기관이야."* 기간은 몇 시간~며칠, 출력물·요금 없음, 관리자 등록, 보험은 기관 몫.

| 항목 | 내용 |
|------|------|
| **Sentry 노이즈** (#499) | 6M `Analytics: Dynamic config fetch failed`(이용자 0명)·6K `Failed to fetch (firebase.googleapis.com)`. 필터 전에 **API 키 제한을 먼저 의심**해 운영 번들의 공개 웹 키로 `…/webConfig`를 두 도메인 리퍼러로 직접 호출 — 모두 200. 광고 차단·네트워크 쪽이라 Analytics만 빠진다. 호스트를 `firebase.googleapis.com`으로 묶어 Firestore·Auth 실패와 6N은 계속 보이게 테스트로 고정 |
| **전제 정리** | "타 기관"이 등록 기관이면 기관 간 격리(Rules·organizationId)를 여는 큰 일이었다. 앱을 쓰지 않는 기관이라 **빌려주는 기관 안의 기록**이 되었다 — 격리는 건드리지 않는다 |
| **설계 — 다일 예약 재사용** | 예약은 하루 단위이고 여러 날은 `groupId`로 묶인 날짜별 문서다(운영자 지적 "날짜별로 끊어서 기록하게 되어 있지 않나요?"가 맞았다). 겹침 검사·캘린더·그룹 취소가 그대로 대여 기간을 막는다. 운행일지는 이미 여러 날 한 건(`startDate`)을 지원 — 날짜별로 쪼개면 받을 수 없는 자정 계기판 값을 지어내야 한다 |
| **명의자를 비운다** | 관리자 명의면 ① 관리자 오늘 화면에 '운행 시작' ② 리마인더·노쇼가 관리자에게 ③ '한 사람 한 대'가 관리자 본인 예약을 막는다. `reservedByUid: ''`(캘린더 동기화 예약에 선례), 표시 이름 "(외부) 기관명 운전자"는 서버가 만든다. 오늘 화면(명의자 필터)·리마인더(빈 명의자 제외)는 그대로 성립하고 명시적 제외도 더했다 |
| **서버** (#500) | 생성 코어: 관리자만·1~50자·사람 겹침/명의자/차량 사용 제한 생략·승인제여도 확정, 차량 겹침·정비·폐차는 그대로. 수정 코어: 대여의 명의자를 비운 채 고정·표시 이름 덮어쓰기 차단(수정 화면이 관리자 uid를 실어 보내면 명의가 넘어갈 뻔했다). 생성 푸시 생략(여러 날이면 날짜마다 쏟아짐), 캘린더 제목 "외부 대여 · 기관" |
| **반납** (#500) | 관리자용 [반납 처리](대여 시작 뒤만) → 출발 km 자동(대여 시작 시점 직전 도착 km)·도착 km·반납 시각 → 운행일지 한 건(`driverUid ''`, `driveOrigin 'external_loan'`, 여러 날이면 `startDate`, 지난 날이면 `isRetroactive`). 출발 km 불일치는 작성 화면과 같은 확인. 저장 뒤 묶음 마감 — 일찍 반납하면 뒤 날짜 취소. 월간 집계는 운전자 통계를 '외부 대여'로 따로 모으고 운행 방식은 사전 예약으로 센다 |
| **덤으로 고친 것** | 다일 예약이 "종료 시각 > 시작 시각"을 검사해 **14시 출발 → 이튿날 11시 반납을 만들 수 없었다** — 직원 다일 예약에도 있던 제약. 여러 날이면 검사를 빼고(날짜별 구간은 각각 유효, 서버가 재검증) 공지 |
| **PR 한 건으로** | 계획은 등록·반납 두 PR이었으나 등록만 먼저 나가면 대여 기간 km를 적을 곳이 없어 다음 직원의 출발 km가 어긋난다 — 한 PR(세 커밋)로 배포 |
| **머지 직전 발견** | CI 초록·리뷰 "지적 없음" 뒤 자체 점검에서 **달을 넘긴 대여**(9/30 → 10/2)를 10월 화면에서 반납하면 첫날이 빠져 대여 시작을 10/1 00:00으로 잡는 것을 찾았다(예약 화면은 그 달만 읽는다). 반납 모달이 묶음을 `getReservationsByGroupId`로 다시 읽고 그동안 저장을 막는다 |
| **하지 않은 것** | 연락처 저장 — 비회원 연락처는 처리방침 수집 항목에 없고, 늘리면 `PRIVACY_VERSION` 상향 → 전 기관 관리자 재동의 |
| **검증** | functions jest 1,285 · Vitest 2,530(커버리지 57.07) · Rules 37(관리자의 driverUid 빈 운행일지 허용·작성자 위조 차단) · tsc·eslint·build·번들 예산·check:faq. 배포: 함수 81개·Hosting, 운영 사이트 공지 확인 |
| **남는 것** | ① 운영 화면에서 등록 → 직원 예약 거부 → 반납 → 다음 운행일지 출발 km 확인(운영자) ② THREADS_ONLY 4개 ③ Sentry 스트림 전환 |

### Phase 249: 관리자가 남의 일지를 고친 뒤 자기 기록으로 떨어지던 것 — 돌아갈 곳과 주소에 담은 필터 📋↩️

> 2026-10-16. 운영자가 받은 의견 — *"일지관리에서 차량·기간을 골라 수정하면 다른 화면(내 기록)으로 넘어갑니다."* 같은 차량·기간의 여러 직원 일지를 이어서 고치려면 매번 처음부터 다시 골라야 했다.

| 항목 | 내용 |
|------|------|
| **원인 ①** | 일지관리의 ✏️는 직원 작성 화면(`/employee/drive-log`)을 수정 모드로 열고, 그 화면은 저장 뒤 **무조건 '내 기록'**으로 간다. 관리자가 남의 일지를 고치면 관리자 **본인의** 기록으로 떨어져 방금 고친 일지를 확인할 수조차 없었다 |
| **원인 ②** | 목록 필터가 화면 안 상태(`useDriveLogList`)라 돌아가면 이번 달·전체 차량으로 초기화됐다 |
| **돌아갈 곳** (#502) | 행의 수정이 `returnTo`(현재 경로+쿼리)를 실어 보내고 저장 뒤 그리로 돌아간다. 화면 이동 상태로 들어온 값이라 `safeAdminReturnPath`로 **앱 안 `/admin` 경로만** 받는다(외부 주소·`//host`·역슬래시 거부 — 열린 리디렉트 방지). 직원이 자기 일지를 고치면 지금처럼 '내 기록' |
| **필터를 주소에** (#502) | `?vehicle=&driver=&q=&from=&to=` — 수정 뒤 복귀·뒤로 가기·새로고침에서 같은 조건. 기본값(전체·이번 달)은 적지 않고 날짜 형식이 아닌 값은 버리며 다른 쿼리는 보존. 주소 갱신은 `replace`라 필터를 바꿀 때마다 방문 기록이 쌓이지 않는다 |
| **검증** | 테스트 추가: `returnPath` 7 · 주소 필터 3(기존 11개는 라우터 안에서 띄우도록) · 관리자 복귀 1. Vitest 2,541 · tsc · eslint · e2e(CI). 배포: 함수 81개·Hosting, 운영 사이트 공지 확인 |
| **남는 것** | ① 의견 주신 선생님의 실사용 확인 ② 외부 대여 운영 확인(Phase 248) ③ THREADS_ONLY 4개 ④ Sentry 스트림 전환 |

### Phase 250: 테스트가 `window.location`을 바꿔 끼우지 않게 — browserNav, 그리고 Sentry 스트림 전환 보류 🧭

> 2026-10-16. Phase 247에서 남긴 THREADS_ONLY 4개 중 "앱의 `location` 사용을 감싸면 줄어든다"던 3개를 처리하고, 오래 남은 "Sentry 스트림 전환"을 다시 따져 보았다.

| 항목 | 내용 |
|------|------|
| **browserNav** (#504) | `src/lib/browserNav.ts`(`navigateTo`·`reloadPage`·`currentHref`). 로그아웃 뒤 루트 이동(`auth.ts`)·외부 브라우저 딥링크(`inAppBrowser.ts`)·구버전 청크 [새로고침](`useToastStore.ts`)이 이 함수를 거치고, 테스트는 모듈을 `vi.mock`한다 — `vmThreads`에서는 `window.location`을 다시 정의할 수 없었다. `auth.test`는 `resetModules`를 쓰므로 `vi.hoisted`로 같은 목을 유지. 클립보드 폴백 테스트는 `document`를 통째로 바꾸지 않고 `execCommand`만 얹어 실제 textarea가 붙었다 떨어지는지까지 본다. Android 인앱 Chrome Intent 경로 테스트 추가. 동작 변화 없음 |
| **범위** | 직접 이동은 앱에 20곳 더 있지만 테스트가 이동을 확인하는 곳만 옮겼다(작업에 정리를 끼워 넣지 않는다). 새로 이동을 테스트하는 코드는 이 함수를 쓴다 |
| **남긴 1개** | `syncQueue.test` — fake-indexeddb가 돌려준 값이 바깥 영역의 `Date`·`Object`라 테스트의 `instanceof`뿐 아니라 **앱의 센티널 복원도** 값을 알아보지 못한다(vm 풀에서 23개 중 3개 실패). 맞추려면 운영 코드의 판별을 영역 무관하게 바꿔야 해 두었고, 그 이유를 vitest.config.js 주석에 적었다 |
| **Sentry 스트림 전환 — 보류** | 설치본(@sentry/core 11.x) 타입에서 `traceLifecycle: 'static'`·`withStaticSpan`에 지원 중단 표시가 없다 — 기본값만 'stream'으로 바뀌었다. 전환하면 `beforeSendSpan` 스크러빙을 새 형식(`attributes`·`name`)으로 다시 짜고 `setMeasurement` 기반 Web Vitals가 실리는지 다시 확인해야 하는데, 얻는 것이 없다. **SDK가 'static'을 지원 중단할 때** 한다 — 주간 dependabot PR의 변경 기록에서 확인 |
| **검증** | 세 파일 vm 풀 47개 · Vitest 2,542 · tsc · eslint · e2e(CI). 배포: 함수 81개·Hosting |
| **남는 것** | ① 외부 대여·일지 수정 복귀 운영 확인(운영자) ② THREADS_ONLY `syncQueue` 1개(운영 코드 변경 필요) ③ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 251: 의견 관리의 AI 답변 초안을 없앤다 — 알림만 남긴 트리거 ✍️🔔

> 2026-10-16. 의견 관리 화면을 보던 운영자가 *"AI 답변 초안은 나오지 않게 해줘."*

| 항목 | 내용 |
|------|------|
| **화면** (#506) | 시스템 관리자 › 의견 관리에서 '🤖 AI 답변 초안' 영역·[새로 생성]·FAQ 매칭 배지·"생성 중…/⚠ 실패"를 없앴다. 답변 칸은 빈 칸에서 시작하고('✍️ 답변 작성' 라벨), **이미 초안이 저장된 옛 문서의 `aiDraft`도 채우지 않는다.** 발송(`sendFeedbackReply`)은 그대로 |
| **서버도 멈춘다** | 화면에서만 숨기면 보이지 않는 초안에 Gemini(멀티모달·첨부 다운로드)를 계속 쓴다. `generateFeedbackDraft`(트리거)·`regenerateFeedbackDraft`(콜러블) 삭제 |
| **트리거가 하던 다른 일** | 그 트리거가 **새 의견 Discord 알림**도 보내고 있었다 — 지우면 운영자가 의견 도착을 모른다. 알림만 `notifyNewFeedback`으로 옮기고 이름을 하는 일에 맞췄다. 작성자별 20·전역 200 일일 상한(fail-closed)은 남겼다 — 비용 대신 **운영 채널 도배**를 막는 같은 짝(Rules 크기 검증 + 트리거 횟수 상한, ocr-cost-security §1.6). 카운터 키가 바뀌어 한도는 새로 센다 |
| **그대로 둔 것** | Rules의 feedbacks create 검증(명의·본문 5000자·첨부 3개·AI/답변 필드 선점 금지) — 주석만 갱신. 옛 문서의 `aiDraft` 필드는 지우지 않는다(읽는 곳이 없다) |
| **공지** | 넣지 않았다 — 시스템 관리자 화면만 바뀌고 기관 사용자 화면은 그대로다(`check:release-notes`는 안내만 한다) |
| **검증** | functions 단위 1,278(새 `notifyNewFeedback` 5: 알림 내용·문서 미수정·작성자별/전역 한도·빈 의견·기관명 조회 실패) · `FeedbackItem` 2(초안 영역 없음·옛 aiDraft 미사용·직접 쓴 답변 발송) · Vitest 2,544 · 카탈로그·harness·e2e(CI). 배포: 79개 갱신 + `notifyNewFeedback` 생성 + 2개 삭제 = **함수 80개**, Hosting |
| **남는 것** | ① 다음 실제 의견에서 Discord 알림 도착 확인(운영자) ② 외부 대여·일지 수정 복귀 운영 확인 ③ THREADS_ONLY `syncQueue` 1개 ④ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 252: 운영 비용 실측과 functions 커버리지 보강 — 권한·기관 격리·외부 발송부터 📏🧪

> 2026-10-16. 남은 개발 항목이 급하지 않아 로드맵의 "확인할 것"(9월 말 비용 절감의 효과)을 먼저 재고, 이어 *"Cloud Functions 테스트 커버리지 보강 진행해줘."*

| 항목 | 내용 |
|------|------|
| **비용 실측** (Cloud Monitoring 35일) | 02:00대 Firestore 읽기 2.2~2.4만 → **1.5~1.8만**(#406·#409 목표 달성) · 평일 하루 읽기 23~25만 → 20~22만 · Hosting 평일 0.9~1.0GiB → **0.22~0.45GiB**(#411 — 월 약 7GiB로 무료 10GiB 안 추정) · Cloud Run 과금 인스턴스 하루 40~110분(상위 syncCalendarToApp·triggerOnDemandCalendarSync·tmapProxy, 배포 많은 날 높다). 요금 SKU는 결제 콘솔에서 확인할 몫 |
| **커버리지 현황** | 줄 69.75%, 0%인 핸들러 19개. 위험도 순으로 권한·기관 격리·외부 발송이 걸린 5개부터 |
| **getOrgDocumentUrl** | superAdmin만, **그 기관 폴더 안의 파일만** 서명(다른 기관·`..`·역슬래시·절대 경로·기관 폴더 밖 차단, 레거시 토큰 URL 역추출과 그 URL이 다른 기관을 가리킬 때 거부), 5분 읽기 URL, 발급 **뒤** 감사 기록(검증에서 걸린 요청은 기록 안 함, 기록 실패해도 URL·ERROR 로그) |
| **sendFeedbackReply** | superAdmin만(기관 관리자도 거부), 답변 한 번만(`already-exists`), 비회원 문의는 메일만, 푸시 80자 미리보기·앱 알림 전체, 메일 이름·답변 HTML 이스케이프, 메일 실패가 저장을 되돌리지 않음 |
| **submitPublicFeedback** | 입력·길이 검증이 상한 검사보다 먼저, 이메일(소문자) 5·IP(`resolveClientIp`) 30·전역 60 시간당 상한 fail-closed, 비회원 표기로 저장, 저장 실패 원인 비노출 |
| **updateReservationSafe** | **행위자는 토큰에서만** — 화면이 보낸 `actorRole: 'superAdmin'`·`organizationId`·`status`·`externalLoan`은 코어에 닿지 않는다. `detachRecurring`은 `true`일 때만 |
| **사본을 검사하던 테스트 하나 더** | `notifyNewApplication.test`는 상태 판정을 파일 안에 **다시 구현해** 그 사본을 검사했다 — 원본 커버리지 0%(Phase 181~211에서 찾은 2건과 같은 모양). 실제 트리거 핸들러를 부르도록 다시 쓰고 메일 수신자 대체·이스케이프·실패 내성을 더했다. `setCustomClaims.emulator.test`도 사본이지만 원본은 단위 테스트가 96.9% 덮어 두었다 |
| **검증** | 5개 파일 줄 100%(분기 93.5~100) · functions 단위 1,278 → **1,340** · 줄 69.75% → **72.38%**(분기 84.15) · tsc·eslint · e2e(CI). 운영 코드 변경 없음. 배포: 함수 80개 갱신·Hosting |
| **남는 것** | ① 0% 핸들러 14개 — Gemini 호출형(`askAI`·`ocr*`·`autoVerifyDocument`), 승인·반려 메일·알림톡(`send*Approval*`·`send*Rejection*`), 운영 도구(`backfillOrgCoords`·`recalculateAggregatedStats`·`testCalendarAccess`) ② 운영 확인(의견 Discord 알림·외부 대여·일지 수정 복귀) ③ THREADS_ONLY `syncQueue` 1개 ④ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 253: 테스트를 쓰다 찾은 OCR 버그 — km 칸의 "NaN"과 거부된 요청이 깎던 하루 한도 🧪📷

> 2026-10-16. Phase 252에 이은 functions 커버리지 2차(#510)에서 발송·Gemini 경로를 채우다 운영 버그 둘을 찾았고, 운영자가 *"추천대로 진행해주세요"* — 고쳤다(#511).

| 항목 | 내용 |
|------|------|
| **커버리지 2차** (#510) | 0%였던 6개 + 공통 헬퍼. 승인·반려 메일(`sendApprovalEmail`·`sendRejectionEmail`): superAdmin만(거부 시 상한도 안 씀)·uid당 시간당 10회·**메일 설정이 없으면 성공으로 넘기지 않고 internal**·이스케이프·초대 코드 링크 인코딩·발송 실패 원인 비노출·로그의 수신 주소 마스킹. 수동 알림톡 2개: 전화번호·초대 코드 없으면 생략+이유, 반려 신청일 **KST**(23:30 KST가 UTC로 하루 어긋나지 않음). `askAI`·`ocrDashboard`: 분 단위 상한 fail-closed → 일일 한도 → 걸리면 Gemini 미호출, 입력 상한, 응답 파싱 기본값 |
| **사본 테스트를 다시 만들 뻔했다** | 일일 한도 함수가 같은 모듈의 카운터를 직접 불러 목이 닿지 않자, 목 안에 그 규칙을 **다시 구현했다** — #508에서 고친 모양 그대로. 커밋 전에 되돌리고 그 함수는 목으로 호출만 확인했다(규칙은 `rateLimit.test`가 원본으로 검사) |
| **버그 ① km 칸의 "NaN"** (#511) | Gemini가 km를 `"12,345"`·`"12,345.6 km"` 같은 **문자열**로 주면 `Number()`가 NaN, 화면은 `km != null`만 봐 도착 km(주유 기록은 계기판) 칸에 "NaN"을 채웠다. `parseDashboardReading`·`toReading` — 콤마·공백·단위 제거 후 정수, 음수·범위 밖(오도미터 7자리 초과·배터리 100 초과)·숫자 아님은 null. 깨진 JSON의 숫자 추출도 `"12,345"`를 12와 345로 쪼개지 않게 |
| **버그 ② 거부된 요청이 하루 한도를 깎음** (#511) | `ocrDashboard`·`ocrDocument` 모두 일일 한도를 입력 검증 **앞에서** 셌다 — 사진 없음·크기 초과·경로 조작·남의 기관 파일처럼 Gemini를 부르지 않는 요청도 하루 한 번을 썼다. 검증 뒤로 옮겼다(분 단위 상한은 래퍼가 맨 앞에서 그대로). 비용 방어선은 같고 순서만 Gemini 호출 직전으로 |
| **ocrDocument 테스트 신규** | 경로 권한(자기 기관·본인 의견 폴더, superAdmin은 심사용 모든 기관 폴더)·경로 조작 8가지 거부와 한도 미사용·확장자 형식·파싱·사업자번호 보조 판별 |
| **고치지 않은 관찰** | `classifyByBizNumber`가 업태 코드 80~89를 모두 비영리로 본다 — 81·85·86(영리법인 본점·지점)도 들어간다. AI가 비영리 여부를 못 읽었을 때만 쓰는 보조 판별이라 두었다 |
| **CI 네트워크 실패** | #511의 `ci`가 functions `npm ci` 중 ECONNRESET으로 실패 — 코드와 무관해 실패 job만 재실행(`gh run rerun --failed`)해 통과 |
| **검증** | functions 단위 1,340 → 1,402(#510) → **1,432**(#511) · 줄 72.38% → 74.86%(#510) · tsc·eslint·check:faq · e2e(CI). 공지 10-16에 `fixed` 한 줄. 배포: 두 번 모두 함수 80개·Hosting, 운영 사이트 공지 확인 |
| **남는 것** | ① 0% 핸들러 7개 — `autoVerifyDocument`(트리거·Gemini), 운영 도구(`backfillOrgCoords`·`recalculateAggregatedStats`·`testCalendarAccess`·`getSlackInstallUrl`), 트리거(`notifyRoleChange`·`onUserDelete`) ② 사업자번호 보조 판별 범위 ③ 운영 확인(의견 Discord 알림·외부 대여·일지 수정 복귀) ④ THREADS_ONLY `syncQueue` 1개 ⑤ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 254: functions 커버리지 0% 핸들러 0개 — 서류 자동 판독 트리거부터 탈퇴 익명화까지 🧪✅

> 2026-10-16. Phase 252·253에 이어 *"다음 진행해줘"* — 0%로 남은 핸들러 7개를 모두 채웠다(#513). 운영 코드 변경 없음.

| 항목 | 내용 |
|------|------|
| **autoVerifyDocument** (트리거 본체) | 기존 `autoVerifyDocument.test`는 마스킹·점수 같은 순수 함수만 봐 핸들러는 0%였다. 서류가 새로 붙을 때 한 번만(재저장·이미 판독·서류 없음·삭제 무시), **화이트리스트 자동 승인은 `ALLOW_TEST_WHITELIST=true`일 때만**(운영에서는 같은 이름도 정식 판독, 2026-07-10 감사 #2), 차단 업종(교회·학교·병원)은 Gemini 없이 거절, 접수 판별 재사용(신청 1건당 Gemini 1회), **그 기관 경로에서만** 내려받기(감사 #3)·기관명 위생 처리, 승인(초대 코드 메일·알림톡)·영리·중복 고유번호(자기 자신 제외, 기존 신청자 마스킹)·판독불가/기타/고유번호 없음은 수동 심사, Tmap 주소·좌표 폴백과 실패 내성, 내려받기·Gemini 실패는 트리거를 실패시키지 않음 |
| **testCalendarAccess** | 관리자 이상, 시간당 상한(캘린더 ID 열거 오라클 방지, 2026-08-23 감사 발견 1), **다른 기관 귀속 캘린더는 접근 여부 비공개**(superAdmin은 진단용 예외, `organizationId` 클레임도 인정), 서비스 계정 주소 오입력 안내, 읽기 전용 스코프·공백 제거·1건 조회, 403·404·기타 오류 안내 |
| **getSlackInstallUrl** | 관리자만, **기관은 토큰에서**(본문의 `organizationId` 무시), 1회성 nonce·TTL 기록, state를 실제 `verifyState`로 되읽고 다른 비밀키로는 실패함을 확인, 호출마다 다른 nonce |
| **운영 도구 2개** | `backfillOrgCoords`: superAdmin만, 좌표 없는 승인 기관만, POI → 주소 검색 폴백, AI 판독 주소로 주소 필드 보충, Tmap 예외는 그 건만 실패. `recalculateAggregatedStats`: **users 문서 역할로** superAdmin 확인, `organizationId` 필터, 음수 거리 0, KST 월 키(09-30 15:30Z → 10월), 덮어쓰기 |
| **작은 트리거 2개** | `notifyRoleChange`: superAdmin **승격**일 때만 경보(강등·프로필 수정·삭제는 조용히, 알림 실패 내성). `onUserDelete`: 이름·이메일·전화·사진 익명화, NOT_FOUND는 정보 로그, 원시값·null 오류도 ERROR로 |
| **함께 본 것** | 증빙서류 OCR 화면의 `classifyByBizNumber`(Phase 253에서 기록한 80~89 문제)와 이름이 같은 함수가 `documentScreen`에도 있고, 그쪽은 81·80을 감점해 맞게 판정한다 — 두 구현이 갈라져 있다 |
| **커버리지 보강 정리** (#508·#510·#513) | 0% 핸들러 19 → **0** · functions 단위 1,278 → **1,497** · 줄 69.75% → **79.43%**(분기 85.41%) · 도중에 OCR 버그 2건 수정(#511) · 사본 테스트 1건 교체(notifyNewApplication)·1건 재발 방지(aiCallables) |
| **검증** | tsc·eslint · functions-tests·e2e(CI). 배포: 함수 80개·Hosting |
| **남는 것** | ① jest `coverageThreshold`(줄 43%)가 실제(79%)보다 크게 낮다 — 상향 여부 판단 ② 사업자번호 보조 판별 두 구현 통일 ③ 운영 확인(의견 Discord 알림·외부 대여·일지 수정 복귀) ④ THREADS_ONLY `syncQueue` 1개 ⑤ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 255: 올린 커버리지를 지키는 하한 — functions coverageThreshold 43 → 75% 🔒

> 2026-10-16. Phase 254의 남는 것 ①을 *"다음 진행해줘"*로 처리했다(#515).

| 항목 | 내용 |
|------|------|
| **문제** | #508·#510·#513으로 줄 79.43%·분기 85.41%·함수 75.6%가 됐는데 `functions/package.json`의 jest `coverageThreshold`는 줄·문장 43·분기 74·함수 46에 머물렀다 — 커버리지가 30점 넘게 떨어져도 PR CI가 막지 못했다 |
| **게이트가 실제로 도는가** | 먼저 확인했다. `ci.yml`의 `functions-tests`가 매 푸시 `npx jest --coverage`를 돌린다(ts-jest transpile 모드 전환 뒤 계측 비용이 사라져 주간에서 되돌렸다는 주석). 하한을 올리면 곧바로 PR 게이트가 된다 |
| **변경** (#515) | 줄·문장 75 · 분기 82 · 함수 72 — 실측에서 약 4점 여유. 테스트를 조금 정리하거나 새 코드를 넣을 때 바로 걸리지 않되 큰 회귀는 막는다 |
| **고치지 않은 것** | `functions-coverage.yml`(주간)은 머리 주석이 "per-push에서 떼어냈다"고 설명하지만 지금은 ci.yml이 같은 게이트를 매 푸시 돌린다 — 중복 워크플로와 낡은 주석이 남아 있다 |
| **검증** | 로컬 `jest --coverage` 1,497 통과·새 하한 통과(exit 0) · CI 전부 초록. 배포: 함수 80개·Hosting |
| **남는 것** | ① 사업자번호 보조 판별 두 구현 통일(증빙서류 OCR 쪽만 81·85·86을 비영리로 본다) ② `functions-coverage.yml` 정리 ③ 운영 확인(의견 Discord 알림·외부 대여·일지 수정 복귀) ④ THREADS_ONLY `syncQueue` 1개 ⑤ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 256: 늘 실패하던 [AI 재분석] — 증빙서류 판별을 한 곳으로 🔍🧾

> 2026-10-16. Phase 253에서 남긴 "사업자번호 보조 판별 두 구현 통일"을 *"다음 진행해줘"*로 시작했다가, 호출부를 확인하던 중 더 큰 문제를 찾았다(#517).

| 항목 | 내용 |
|------|------|
| **발견** | 시스템 관리자 › 신청 관리의 **[AI 재분석]**(`OrgApplicationList.handleAiReanalyze`)은 `ocrDocument` 결과의 `documentType`·`uniqueNumber`·`extractedName`·`nameMatch`·`address`·`aiVerified`를 기관 문서에 쓴다. 그런데 `ocrDocument`만 별도 프롬프트로 `{orgName, bizNumber, repName, isNonProfit, orgType, confidence}`를 돌려줘 그 값이 모두 `undefined` — 클라이언트 Firestore는 `ignoreUndefinedProperties`가 꺼져 있어 쓰기를 거부했다. **Gemini 비용만 쓰고 늘 "AI 문서 분석에 실패했습니다"**였다 |
| **원래 하려던 일과 같은 뿌리** | 별도 사업자번호 판정(업태 코드 80~89를 모두 비영리 — 81·85·86 영리법인 포함)도 이 별도 구현에 있었다. `documentScreen` 머리 주석이 "접수 프리스크린과 자동 검증 트리거가 같은 프롬프트·같은 판정을 쓰도록 한 곳에 모은다"고 적었는데, 세 번째 호출부(재분석)만 그 원칙 밖에 있었다 |
| **수정** (#517) | `ocrDocument`가 `buildOcrPrompt`·`parseScreenResponse`를 쓰고 화면이 저장하는 모양(`ScreenResult` + `aiVerified` + `raw`)을 돌려준다. `aiVerified`는 트리거의 자동 승인 조건과 같다(비영리 증빙 + 고유번호). 화면이 보내기만 하고 서버가 버리던 `orgName`을 위생 처리해 이름 일치 판단에 쓴다. 별도 `classifyByBizNumber` 삭제. **화면 코드는 그대로** — 화면이 원래 기대한 모양에 서버를 맞췄다 |
| **테스트** | 화면이 쓰는 6개 필드가 깨진 응답에서도 `undefined` 없이 오는지, 위생 처리한 기관명으로 트리거와 같은 프롬프트, 유형별 자동 승인 조건, 목록 밖 유형 '기타' 강등, 81은 비영리로 끌어올리지 않음. 경로 권한·일일 한도 순서 테스트는 그대로 |
| **교훈** | 테스트(#511)는 함수의 **반환 모양**을 그대로 받아 적어 통과했다 — 그 모양을 쓰는 화면과의 계약은 아무도 검사하지 않았다. 호출부를 읽고 나서야 보였다. 이번 테스트는 "화면이 쓰는 필드"를 목록으로 못박았다 |
| **검증** | functions 단위 1,502 · 커버리지 하한(#515) 통과 · tsc·eslint · e2e(CI). 배포: 함수 80개(`ocrDocument` 포함)·Hosting. 시스템 관리자 로그인이 필요한 화면이라 운영 확인은 운영자 몫 |
| **남는 것** | ① 운영에서 [AI 재분석] 한 번 확인 ② `functions-coverage.yml`(주간) 중복·낡은 주석 정리 ③ 운영 확인(의견 Discord 알림·외부 대여·일지 수정 복귀) ④ THREADS_ONLY `syncQueue` 1개 ⑤ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 257: 같은 일을 두 번 하던 주간 워크플로 정리 🧹

> 2026-10-16. Phase 255에서 "고치지 않은 것"으로 남긴 `functions-coverage.yml`을 *"다음 진행해줘"*로 처리했다(#519). 로드맵의 개발 항목은 이것으로 비었다.

| 항목 | 내용 |
|------|------|
| **왜 있었나** | 커버리지 계측이 러너 실행 시간을 +15분 늘리던 때, 커버리지 게이트를 per-push에서 떼어 주 1회(월 00:00 KST)로 옮긴 워크플로였다 |
| **왜 지웠나** | ts-jest transpile 모드로 계측 비용이 사라진 뒤 `ci.yml`의 `functions-tests`가 매 푸시 **같은 명령**(`jest --coverage`, `coverageThreshold` 게이트)을 돌린다. 커버리지는 코드가 바뀔 때만 달라지고 코드는 PR로만 바뀌므로 주간 실행은 같은 결과를 한 번 더 낼 뿐이었다. 머리 주석("per-push에서 떼어냈다")과 하한 설명(43/74/46/43, #515 전 값)도 사실과 달랐다 |
| **변경** (#519) | `functions-coverage.yml` 삭제. 이 워크플로를 근거로 들던 `e2e-cross-browser.yml`(같은 배분)·`lighthouse.yml`(같은 이유로 주간) 주석을 사실대로 — Lighthouse는 측정 잡음 때문에 주간이 맞고, 커버리지는 잡음 없는 지표라 PR 게이트로 되돌릴 수 있었다 |
| **잃는 것** | 주 1회 올라가던 `functions-coverage-summary` 아티팩트. 필요하면 `functions-tests`에 업로드 스텝을 붙인다(프론트는 이미 그렇게 한다) |
| **검증** | `verify:harness` 오류 0 · CI 전부 초록. `.github` 변경이라 master Deploy가 돌았고 함수 80개·Hosting 반영 |
| **남는 것** | 개발 항목 없음. 운영 확인 ① 신청 관리 [AI 재분석](#517) ② 의견 Discord 알림(#506) ③ 외부 대여 등록 → 직원 예약 거부 → 반납 → 다음 출발 km(#500) ④ 일지 수정 후 같은 필터 목록 복귀(#502). 장기: THREADS_ONLY `syncQueue` 1개, Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 258: 일부 기관만 쓰는 기능은 설정에서 켠다 — 외부 대여 토글과 그 규칙 ⚙️🤝

> 2026-10-17. 운영자가 예약 화면 스크린샷과 함께 *"외부 대여를 설정에서 끄고 켜게 하는 것은 어때?"* — 진행 중에 *"이런 옵션기능이 들어오면 설정에서 활성화하게 하는 것은 어때?"*, *"규칙 문서에도 넣어주세요."*

| 항목 | 내용 |
|------|------|
| **문제** | 외부 대여(#500, Phase 248)는 빌려주는 기관이 드문데 모든 기관 관리자의 예약 화면에 '🤝 외부 대여' 줄이 보였다 |
| **토글** (#521) | `organization.externalLoanEnabled` — **opt-in**(미설정=꺼짐). `orgFeatures.externalLoan`은 동승자 사전 입력·주유 필요 표시와 같이 `=== true`. 설정 › 기능 사용 › 차량 예약에 토글, 설명 끝에 "(기본 꺼짐)" |
| **꺼도 남는 것** | 예약 화면은 **새 등록에서만** 토글을 따른다 — 이미 등록된 대여의 표시·수정·[반납 처리]는 그대로. 토글을 껐다고 빌려 간 차를 반납 처리할 수 없게 되면 안 된다 |
| **서버도 같은 기준** | `createReservationCore`가 꺼진 기관의 새 대여를 `failed-precondition`("설정 › 기능 사용에서 '외부 대여'를 켜 주세요")으로 거부 — 설정을 바꾸기 전에 열어 둔 탭 대비. `updateReservationCore`는 보지 않아 기존 대여 수정·반납은 막지 않는다 |
| **자리 함정** | 처음에 '외부 대여'를 '예약 관리자 승인' **뒤에** 넣었는데, 승인의 하위 설정 [바로 운행]이 목록 뒤에 붙어 외부 대여에 딸린 것처럼 보이게 됐다 — 수리·정비 [접근 범위]에서 실제로 있었던 일(2026-09-06)과 같은 모양. 승인을 맨 아래로 옮기고 자리를 테스트로 고정, 순서를 되돌리면 실패하는 것까지 확인 |
| **공지·FAQ** | FAQ `external-loan`에 "⓪ 처음 한 번은 설정에서 켜기"와 "꺼도 반납은 된다", 업데이트 소식 10-17. **요청 기관도 처음엔 꺼진 상태**라 운영자가 켜도록 안내해야 한다 |
| **규칙으로** (#522) | `agents.md` §5.7 "옵션 기능은 설정 토글로" — 판단 트리(모든 기관이 쓰는가 → 새 기능 기본 꺼짐 / 기존 기능에 끄는 토글은 기본 켜짐), 꺼도 진행 중 기록 처리, 서버 같은 기준, 공지·FAQ·요청 기관 안내, opt-in 선례 셋. §4 새 기능 체크리스트에 한 줄. `ui-patterns/settings.md` §7-4 연결 절차 8단계(스키마 → orgFeatures → 설정 폼 4곳 → 토글 UI → 화면 → 서버 → 테스트 → 공지·FAQ)와 하위 설정 자리 주의 |
| **검증** | Vitest 2,548 · functions 1,504(꺼진 기관 미설정·false 거부) · tsc·eslint·check:faq · `sync:agents --check`·`verify:harness`. #521 배포: 함수 80개·Hosting, 운영 사이트 공지 확인. #522는 문서만 |
| **남는 것** | ① 요청 기관에 외부 대여 켜기 안내(운영자) ② 운영 확인(신청 관리 [AI 재분석]·의견 Discord 알림·외부 대여·일지 수정 복귀) ③ THREADS_ONLY `syncQueue` 1개 ④ Sentry 'static' 지원 중단 시 스트림 전환 |

### Phase 259: 미뤄 둔 두 가지 — syncQueue를 vm 풀로, Sentry 스팬을 stream으로 🧪📡

> 2026-10-17. "남은 것"의 장기 과제 둘을 운영자가 *"진행하자."* — Phase 250에서 "SDK가 static을 지원 중단할 때"로 보류했던 스트림 전환도 운영자 결정으로 지금 했다.

| 항목 | 내용 |
|------|------|
| **syncQueue** (#524) | `THREADS_ONLY_TESTS`의 마지막 단위 테스트. fake-indexeddb가 돌려준 값은 VM 바깥 영역의 `Object`·`Date`라 `Object.getPrototypeOf(v) === Object.prototype`이 거짓 → 저장해 둔 serverTimestamp·deleteField 마커를 복원하지 못했다(23개 중 3개). `isPlainObject` — 사슬이 "어느 영역이든 Object.prototype 하나 → null"이면 평범한 객체(클래스 인스턴스는 한 단계 더 길다). 실제 브라우저에서는 결과가 같다. 테스트의 Date는 내부 태그로. 이제 threads 풀은 Rules 테스트(에뮬레이터 gRPC)뿐 |
| **스트림 전환 — 무엇이 다른가** (#525) | 설치본(@sentry/core 11.7)을 읽어 대조: ① 스팬이 `attributes`·`name`(값이 `{ value, unit }` 객체일 수 있음) ② static 표식 콜백은 stream에서 **조용히 건너뛰고**, 콜백이 던지면 원본 전송(`safeCallback`) ③ `StreamedSpanJSON`엔 `events`가 없어 `setMeasurement` Web Vitals가 사라짐 — 대신 browserTracing이 TTFB·FP·FCP를 pageload 속성, LCP·CLS·INP를 **전용 스팬**으로 직접 보냄(webVitalsIntegration 자동) ④ 요소 설명이 `browser.web_vital.lcp.element`·`cls.source.N`·**`inp.target`**(새 키), LCP 이미지 주소가 `lcp.url` ⑤ 스팬엔 **태그가 안 실리고 스코프 속성만** ⑥ SDK가 스코프 `user.id/email/username`을 **모든 스팬**에 붙임 ⑦ `infer_ip`는 `dataCollection.userInfo`를 따른다 |
| **대응** | `withStreamedSpan` + `scrubSpanAttributes`(객체 안 문자열을 꺼내 거르고 모양 유지), `inp.target`·`lcp.url` 스크럽 추가, Web Vitals 직접 수집과 `web-vitals` 직접 의존 제거(Sentry가 자체 의존으로 계속 씀), `app`·`user.role`·`organizationId`를 스코프 속성으로도(로그아웃 시 제거 — `app`은 같은 프로젝트의 다른 앱과 가려내는 값), 사용자는 여전히 uid만, `userInfo: false`라 `infer_ip: 'never'` |
| **실제 파이프라인 테스트** | 기존 테스트는 init에 넘긴 콜백을 **직접 불러** SDK가 그 콜백을 건너뛰는 사고(가장 위험한 실패)를 잡지 못한다. `sentryStreamPipeline.test` — 진짜 `@sentry/react`를 우리 init 옵션 그대로(전송만 가로채고 표본 1) 띄워 스팬을 만들고 **보낸 봉투**에서 검색어·요소 설명·실명이 사라졌는지 본다. 콜백을 static으로 바꾸면 실패함을 확인. jsdom엔 `performance.getEntriesByType`이 없어 빈 구현을, `ingest_settings`는 Node에서 붙지 않아 그 입력(`userInfo: false`)을 확인 |
| **작업 중 메모** | Python 편집 중 Windows `Errno 22`로 파일 쓰기 한 번 실패 — 파일은 온전했고 남은 두 군데를 Edit 도구로 마무리. 린트 훅 오류는 두 단계 사이 중간 상태(함수만 남은 때)였다 |
| **검증** | #524: syncQueue 23개 threads·vmThreads·vm 모두 통과, Vitest 2,548. #525: Vitest 2,553, tsc·eslint·build·번들 예산. 배포: 두 번 모두 함수 80개·Hosting. 운영 사이트 JS 49개를 따라가 `sentry-*.js` 청크에 `traceLifecycle:"stream"`, static 흔적 없음 확인 |
| **남는 것** | ① Sentry › Traces에서 `app = vehicle-drive-log` 스팬·Web Vitals 유입 확인(운영자, 표본 30%) ② 운영 확인(외부 대여 켜기 안내·신청 관리 [AI 재분석]·의견 Discord 알림·일지 수정 복귀) |

### Phase 260: 계기판대로 적은 숫자를 누락 운행 한 건이 전부 밀었다 — 그리고 0은 빈칸이 아니다 🚗0️⃣

> 2026-12-04, 궁동종합사회복지관 의견: *"주행거리가 짧아 키로수가 0인 경우 엑셀 및 PDF에 0으로 표기되면 좋겠다"* / *"누락 운행 입력 시 이후 날짜 기록의 누계 km가 자동 조정되는데, 이후 운행은 계기판을 보고 기록하는 거라 밀려서 조정이 되면 전부 km가 밀려 어느 부분이 잘못됐는지 찾기 힘들다."*

| 항목 | 내용 |
|------|------|
| **밀림의 정체 — 생성 경로만 옛 규칙이었다** (#660) | 수정 경로(`onDriveLogUpdated`)는 2026-11-11 운영자 결정으로 **다음 기록의 출발 km만** 맞추게 바뀌었는데(`alignNextLogStartKm`), 생성 트리거(`onDriveLogCreated`)는 여전히 연쇄 재정합(`syncNextLogStartKm`)으로 뒤 기록 전부의 출발·도착을 같은 폭으로 밀었다. 소급 삽입이 곧 생성이라 의견의 증상이 그대로 이 경로였다. 생성도 `alignNextLogStartKm` → `push`(출발만 고치면 다음 기록 거리가 음수)일 때만 연쇄로 통일. 예) B 1,000→1,050 앞에 R 1,000→1,020 삽입 → 전: B 1,020→1,070·뒤 전부 +20 / 후: B 1,020→1,050(거리 30), 뒤·차량 km 그대로 |
| **다음 기록의 거리는 누가 맞추나** | `alignNextLogStartKm`은 `kmSyncRev`를 올리지 않는다 — 그래서 다음 기록의 수정 트리거가 평소처럼 돌아 `syncStoredDistance`(저장 거리)·`handleStatsOnUpdate`(기관 통계)가 따라온다. 사진 고정 기록 테스트가 `distance: 20`을 기대하다 깨졌는데, 이 책임이 연쇄(같은 호출)에서 다음 기록의 트리거로 옮겨 간 것이라 테스트를 "연쇄 표시를 올리지 않는다"로 고쳤다(수정 경로 테스트와 같은 단언) |
| **0km — 빈칸은 "안 적음"과 구별되지 않는다** | 엑셀·운행일지 PDF·일별일지 PDF가 모두 `distance > 0 ? … : ''`였다. `resolveDistanceCell`(도착 km가 있고 도착 ≥ 출발이면 0 포함, 아니면 `null`)을 공용 필드 모듈에 두어 세 곳이 같은 규칙을 쓴다. 도착 km 미입력·도착<출발 오입력은 지금처럼 빈칸. PDF 소계·합계도 "거리를 적은 행이 하나라도 있으면 0도 적는다"로 — 기존 테스트 `주행거리가 0이면 소계·합계를 공란으로 둔다`는 요청과 정반대라 뒤집었다 |
| **기관 피해 조회 (읽기 전용)** | 운행일지 문서 ID 끝의 `_처음출발_처음도착`과 지금 km를 비교해 **출발·도착이 같은 폭으로 움직인 기록**을 찾고, 차량별로 앞 도착≠뒤 출발인 곳을 함께 봤다. 궁동 531건: 10월 이후 5대 모두 연속이고 차량 km=마지막 도착, 남은 밀림 0건(7월 4건은 정정성 변경·60일 잠금이라 둠). 실제 밀림은 12-01 79보2750에서 11-19 누락 운행 입력 직후 뒤 기록이 +5 밀렸고 **기관 관리자가 5분 뒤 손으로 되돌렸다** — 의견의 직접 계기. `kmSyncRev`가 있는데 처음 값과 같으면 사람이 되돌린 흔적이다 |
| **안내** | FAQ `missing-drive-log`의 "뒤 기록들의 주행거리도 자동으로 정렬됩니다"를 "다음 기록의 출발 km만 맞추고 그 뒤는 그대로, 도착이 더 크면만 함께 밀림"으로. 업데이트 소식 12-04(누락 운행 fixed + 0km 출력 improved). 이미 밀린 기록은 저절로 돌아오지 않는다는 한계와 건의 경로를 공지에 적었다 |
| **검증** | 프론트 Vitest 2,957, lint·type-check·check:faq, functions `tsc --noEmit`·jest(에뮬레이터 7개 스위트는 master와 동일 실패라 제외). 배포: 1차에 함수 19개가 429로 실패 → 90초 뒤 재배포에서 19개 모두 갱신, `onDriveLogCreated` Successful, Hosting release complete |
| **남는 것** | ① 운영에서 0km 엑셀·PDF와 누락 운행 삽입을 직접 확인하지 않음(단위 테스트·배포 로그만) ② 기관 답변 메일(운영자 발송)과 의견 처리 완료 표시 ③ 구현이력 색인(`docs/구현이력.md`) 표·구간 메타가 Phase 238·249개에서 멈춰 있음 — 별도 정리 |

### Phase 261: 개발은 Node 24로, Functions는 22에 남긴다 — Gen1 함수 하나가 막은 런타임 이관 🟢⛔

> 2026-12-05. 운영자가 개발 PC를 옮기려다 물었다: *"장기적으로 24로 올리는 것이 좋은가요?"* 이 PC에는 Node 24만 있고(fnm 없음), Node 22는 2027-04-30에 지원이 끝난다.

| 항목 | 내용 |
|------|------|
| **올릴 근거** | 이 PC의 Node v24.22.1로 `npm run build`가 성공했다(36초, 번들 예산 통과). 문서 곳곳의 "Node 24에서 Rollup 빌드 실패"는 옛 관찰이었다. Node 22 EOL 2027-04-30, Cloud Functions `nodejs22`도 같은 날 지원 중단 → 운영자 승인으로 전환 |
| **전환** (#664) | `package.json`·`functions/package.json` engines, `.node-version`, 워크플로 7개의 `node-version`, `check-node-version.ts`의 `REQUIRED_MAJOR`, 하네스 Doctor 1번 검사, CLAUDE.md·AGENTS.md·규칙·스킬·워크플로 문서를 모두 24로. 자동 머지 |
| **배포 실패** | `Runtime "nodejs24" is not supported on GCF Gen1 for function onUserDelete`. 함수 83개는 갱신됐고 Firestore 인덱스·Hosting은 건너뛰었다. 사용자 영향은 없었다. `onUserDelete`는 `firebase-functions/v1`의 `auth.user().onDelete`이고, Gen2에는 Auth 삭제 트리거가 없어 그대로 옮길 수 없다. 런타임 표에서 `nodejs24`가 Gen2 전용이라는 표시를 놓쳤다. **위험한 변경을 리뷰 없이 자동 머지한 판단이 틀렸다** |
| **되돌림** (#668) | `functions/package.json` engines(와 lockfile 루트)만 `"22"`로 되돌렸다. 개발·CI·`.node-version`은 24 그대로. Doctor 1번 검사가 functions engines를 **22로 강제**하고, 그 이유(Gen1 `onUserDelete`)를 오류 문구에 적는다. 문서도 "개발 Node 24 / Functions 런타임 22"로 나눴다 |
| **배포 확인** | #668: 함수 84개 Successful(`onUserDelete` 1st Gen Node 22, 나머지 2nd Gen Node 22). 8개가 갱신 한도 429로 재시도됐지만 모두 성공했다. 인덱스와 Hosting `release complete`. 로그의 `not supported` 한 줄은 npm의 glob 오래된 버전 경고였다 |
| **작업 방식 교정** | 이후 위험한 변경(런타임·워크플로·규칙·트리거·멀티테넌트 쿼리·시크릿 워크플로)은 자동 머지를 걸기 전에 `/code-review high`를 돌린다. 리뷰도 외부 지원표 같은 제약은 놓칠 수 있으니 배포 대상(Gen1/Gen2)은 직접 확인한다 → Phase 262의 Claude 심층 리뷰가 이 빈틈을 겨냥한다 |
| **검증** | #664: Node 24 로컬 빌드, functions `npm test` 1,900(에뮬레이터 스위트 제외), CI 전체 초록. #668: Doctor 오류 0, CI 초록, 위 배포 로그 |
| **남는 것** | ① Gen1 `onUserDelete`의 대체 방식을 정해(Gen2에는 같은 트리거가 없다) 옮긴 뒤 Functions도 24로 올린다. `nodejs22` 폐기일은 구글 문서 2027-10-31, firebase-tools 15.35 런타임 표 2028-10-31로 다르다. 앞쪽 날짜를 기준으로 삼는다 ② Node 26은 firebase-tools가 지원한 뒤 |

### Phase 262: 사흘간 아무도 몰랐던 리뷰 0건 — Gemini 리뷰 복구와 위험한 PR의 Claude 심층 리뷰 🤖🔎

> 2026-12-05. `/ship`과 Gemini 리뷰를 비교하다 보니 `gemini-review.yml`이 **12-02부터 모든 실행이 `startup_failure`**였다. GitHub가 공개 저장소의 `pull_request_target`을 기본 정책으로 막기 시작했다. 이 워크플로는 실패해도 초록으로 설계돼 있어 아무도 알아채지 못했다.

| 항목 | 내용 |
|------|------|
| **이벤트 전환** (#669, 운영자 선택) | `pull_request_target` → `pull_request`. Actions 허용 정책을 새로 만드는 대신 GitHub 권고대로 권한이 센 이벤트를 쓰지 않는다. 포크 PR은 시크릿이 없으니 잡을 건너뛴다(`head.repo.full_name == github.repository`). Dependabot PR은 **Dependabot 시크릿** `GEMINI_API_KEY`를 받는다(운영자가 등록, 12-05 08:03). 부수 효과로 리뷰 스크립트를 고치는 PR이 **고친 버전으로** 리뷰된다 |
| **시크릿 잡의 경계** | PR 머지 커밋의 스크립트가 시크릿과 함께 돈다. 그래서 의존성 설치·빌드·테스트를 넣지 않고, 액션은 SHA로 고정한다(Dependabot의 액션 갱신 PR에서 검증 안 된 새 릴리스가 먼저 돌지 않게). 이 조건들을 워크플로를 직접 읽는 단위 테스트로 묶었다: 이벤트, 포크 조건, 설치 명령 없음, 워크플로 이름, SHA 고정 |
| **`/code-review high`가 잡은 것** (#669) | 머리 주석을 바꾸다 지운 `name:` 줄, 액션 SHA 미고정, 설치 금지 정규식의 빈틈(`npm i`·`npx`·`node --run`·`bun`). Dependabot PR에서 코멘트 권한이 되는지는 문서로 확인되지 않아 첫 Dependabot PR에서 본다 |
| **Claude 심층 리뷰** (#670) | 운영자가 리뷰용 Claude API 키를 따로 만들었다(별도 워크스페이스·사용 한도). `claude-review.yml`은 **위험 경로**를 건드린 PR에만 Claude Opus 5.5로 한 번 더 리뷰한다. 위험 경로: 워크플로·rules·`firebase.json`·`.node-version`·`functions/package.json`·함수 index·triggers·`src/lib/firestore/`·리뷰어 자신. 경로 목록의 단일 원본은 `paths:`다. 프롬프트 앞에 "diff 밖의 제약(런타임·플랫폼 지원 범위·정책)을 보라"는 지시를 붙였다(Phase 261 재발 방지). 프롬프트·규칙 선택·코멘트 갈아쓰기는 Gemini 리뷰어 함수를 export해 함께 쓴다. Dependabot·포크·초안 PR은 건너뛴다 |
| **SDK를 시크릿 잡에 들이는 방식** | 공식 SDK `@anthropic-ai/sdk` 1.17.0(정확히 고정)만 든 `scripts/claude-review/` 폴더를 lockfile 그대로 `npm ci --ignore-scripts`로 설치한다. 루트는 설치하지 않는다. 테스트가 "설치는 이 한 번뿐"을 고정한다. 갱신은 그 폴더 전용 Dependabot(월 1회)으로만 들어온다. SDK는 호출 함수 안에서 모듈 이름을 변수로 두고 불러온다. 글자 그대로 `import('@anthropic-ai/sdk')`라고 쓰면 vitest가 미리 경로를 확인하다, 그 폴더를 설치하지 않는 CI 단위 테스트에서 파일 전체가 실패했다 |
| **자기 PR에서 세 번 돌린 결과** | 1회차: SDK 재시도 합계(8분 × 3)가 잡 제한 10분을 넘어 잡이 빨갛게 끊길 수 있다는 지적. `/code-review high`도 같은 문제를 찾았다 → 5분 × 2, 잡 15분, `max_tokens` 32,000, 잘린 답도 표시를 붙여 게시. 2회차: **두 리뷰어가 같은 `github-actions[bot]`으로 쓰는데, 리뷰 본문이 상대 마커를 인용하면 `includes`로 고르다 서로의 코멘트를 덮어쓴다.** `/code-review`는 놓쳤다 → 마커는 본문 맨 앞일 때만 인정(`findOwnComment`) + 회귀 테스트. 3회차: 지적 없음 |
| **비용 실측** | 1회 약 $0.25~0.28(입력 41~44천·출력 3.8~5.6천 토큰). 코멘트 끝에 회당 토큰과 어림 비용을 적는다. 지난 한 달 PR 82개 중 37개(약 45%)가 위험 경로라, 처음에 "위험 PR 20~30개·몇 달러"로 어림한 것보다 많은 **월 $10~20**을 예상한다. 경로를 좁혀 봐도 37개에서 거의 줄지 않았다(위험한 변경이 실제로 그만큼 많다) |
| **검증** | `scripts/__tests__` 238(SDK 폴더를 치운 상태에서도 통과), `verify:fast`, Doctor 오류 0, SDK 타입으로 `tsc --strict`, 가짜 키로 SDK 호출 경로가 `AuthenticationError 401`까지 가는 것. 배포: #669·#670 모두 성공(함수 변경 없음 → 전부 Skipped, Hosting `release complete`) |
| **남는 것** | ① 첫 Dependabot PR에서 Gemini 코멘트가 실제로 써지는지 ② 몇 주 뒤 Console 사용량으로 Sonnet 전환·effort 조정 판단 ③ 위험 경로 변경을 나중 푸시에서 되돌리면 이전 Claude 코멘트가 남는다(문서화만) ④ engines만 바꾼 PR은 의존성 모드 프롬프트로 간다(실사례를 보고 판단) |

### Phase 263: 의존성 여섯 건은 한 PR로, genai 3는 따로 — 단위 테스트가 볼 수 없는 API 버전 변경 📦🔀

> 2026-12-05. 운영자가 "Dependabot PR 정리해줘"라고 했다. 열려 있던 것은 일곱 건이었다. 루트 #667·#666, functions #671·#665·#651, actions #612, 그리고 functions의 `@google/genai` 2 → 3인 #596.

| 항목 | 내용 |
|------|------|
| **Dependabot PR의 Gemini 코멘트** (#671) | Phase 262에서 남긴 확인 항목이다. #671에 Gemini 리뷰 코멘트가 실제로 달렸다. Dependabot 시크릿과 `pull_request` 이벤트로 Dependabot PR도 리뷰된다 |
| **여섯 건을 하나로** (#673) | 따로 머지하면 lockfile이 서로 충돌하고 배포가 여섯 번 돈다. 그래서 작업 브랜치 하나에서 `npm install`로 lockfile을 다시 만들었다. Dependabot 브랜치에는 푸시하지 않았다(Phase 142~180과 같은 방식). 원래 PR 여섯 개는 대체됨으로 닫았다 |
| **#667이 깨져 있던 이유** | firebase 13.4.0의 `@firebase/auth`가 새 export(`_setTrustedScriptSrc`)를 쓴다. 그런데 루트의 `@firebase/app`은 0.16.5로 남아 있었고, 0.16.7은 firebase 안쪽에만 들어갔다. peer 범위가 `0.x`라 npm이 기존 버전을 유지했기 때문이다. lockfile을 다시 만든 뒤 `npm update @firebase/app`으로 0.16.7 하나로 맞췄다 |
| **번들 예산** | 전체 합계 예산을 3700/1160KB에서 3800/1200KB로 올렸다(gzip 0.7KB 초과). recharts 3.11에 들어 있는 victory-vendor가 37에서 38로 올라, 통계 화면의 지연 로드 청크가 원시 크기로 73KB 늘었다. 새 라이브러리가 들어온 것이 아니고, 첫 로드 게이트는 그대로 통과한다. 그래서 규칙(두 층 예산)대로 합계 예산만 올리고 사유를 `check-bundle-size.ts`에 적었다 |
| **자동 머지가 멈춤** | #673은 CLEAN이고 검사가 모두 통과했는데도 자동 머지가 진행되지 않았다. `gh pr merge --squash`로 직접 머지했다 |
| **genai 3를 뺀 이유** | `@google/genai` 3.0은 Gemini Developer API의 기본 버전을 `v1beta`에서 `v1`로 바꿨다. 다른 단위 테스트는 SDK를 모두 가짜로 대신하므로, 이 변경이 실제 호출을 바꿔도 초록으로 남는다. 일부 모델과 기능은 `v1beta`에만 있다. 3.x는 Node 22 이상이 필요한데, Functions 런타임이 22라 이 조건은 맞는다 |
| **genai 3.7 + v1beta 고정** (#674) | `core/gemini.ts`에 `GEMINI_API_VERSION = "v1beta"`를 두고 싱글톤 클라이언트에 `apiVersion`으로 넘긴다. 2.x와 같은 엔드포인트를 쓰므로 SDK 메이저를 올려도 실제 호출은 바뀌지 않는다. 평가 스크립트(`scripts/eval-ask-ai.ts`)도 같은 버전으로 고정했다. 이 스크립트는 Firebase 없이 돌아야 해서 상수를 불러오지 않고 글자로 적었다 |
| **실제 SDK로 검사하는 테스트** | `functions/src/__tests__/gemini.test.ts`. SDK는 진짜를 쓰고 `fetch`만 가짜로 바꿔 요청을 잡는다. 확인하는 것: 경로가 `/v1beta/models/gemini-3.1-flash-lite:generateContent`인지, 키가 주소가 아니라 `x-goog-api-key` 헤더로 가는지, 사진 두 장과 지시문이 그 순서로 실리는지, 응답 글을 trim해 돌려주는지. 고정을 빼면 `/v1/`로 나가 실패하는 것도 확인했다 |
| **SDK 3의 다른 변경** | 자동 함수 호출(AFC)을 `generateContent`에서 쓸 수 없게 됐고, `GenerationConfigThinkingConfig`가 없어졌다. 우리는 둘 다 쓰지 않는다. 쓰는 설정은 `responseMimeType`·`maxOutputTokens`·`temperature`뿐이다 |
| **리뷰** | #674는 `functions/package.json`을 건드려 위험 경로에 해당한다. 그래서 Claude 심층 리뷰(약 $0.12)와 `/code-review high`를 함께 돌렸다. 둘 다 머지를 막을 지적은 없었다. Gemini 리뷰도 지적이 없었다 |
| **배포** | #673: 함수 84개를 갱신했다. 4개가 분당 갱신 한도(429)에 걸렸지만 재시도로 모두 성공했다. Hosting `release complete`. #674: 84개를 갱신했다. 3개가 같은 이유로 재시도됐고 모두 성공했다. Hosting `release complete`. 배포 직후 Functions 오류 로그는 0건이었다 |
| **검증** | #673: CI 전체 초록, 로컬 빌드, 번들 게이트. #674: functions build, jest 1,902건(새 `gemini.test.ts` 2건 포함), eslint, Doctor 오류 0, CI 전체 초록 |
| **남는 것** | ① 배포가 토요일이라 그 뒤로 실제 AI 호출이 없었다. 평일 사용 뒤 `askai`·`ocrdashboard`·`autoverifydocument`·`documentscreen`·`assistant`에서 Gemini 오류가 늘지 않았는지 로그로 확인한다 ② `v1`로 옮기려면 쓰는 모델과 구조화 출력이 `v1`에 있는지 먼저 확인하고, `gemini.test.ts`도 함께 고친다 |
