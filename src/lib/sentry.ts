import { isFirestoreTerminated } from './firestoreLifecycle';
import { STALE_CHUNK_PATTERNS } from './staleChunk';
import { scrubContext, scrubConsoleArgs, joinConsoleArgs, scrubUrl, scrubDomTarget, scrubSpanAttributes, scrubSpanName } from './sentryScrub';

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;

/**
 * 릴리즈(배포 커밋 SHA) — 배포 워크플로가 빌드 시 `VITE_SENTRY_RELEASE`로 넣는다.
 *
 * 이 값이 없으면 Sentry에 릴리즈 개념이 없어 **"Resolved in next release"가 동작하지 않고**
 * (릴리즈 미등록 프로젝트에서는 `Unable to update issues`로 실패한다), 에러가 어느 배포에서
 * 생겼는지도 알 수 없다. 로컬 개발 빌드에서는 비어 있는 게 정상이다.
 */
const SENTRY_RELEASE = import.meta.env.VITE_SENTRY_RELEASE;

// @sentry/react(~139KB)를 정적 import하지 않고 initSentry 시점에 동적 로드한다.
// lightEntry(비로그인) 경로는 initSentry를 호출하지 않으므로 SDK 다운로드 자체가 생략되고,
// appEntry의 지연 초기화(import('./lib/sentry').then(m => m.initSentry()))가 실제로 지연 효과를 갖는다.
// 패키지를 직접 동적 import하지 않고 sentryClient(선별 재수출)를 경유해 트리셰이킹을 유지한다.
type SentryModule = typeof import('./sentryClient');

type SentryUserInfo = { uid: string; email?: string; role?: string; organizationId?: string } | null;

let sentry: SentryModule | null = null;
let sentryLoading: Promise<SentryModule | null> | null = null;
// SDK 로드 완료 전에 setSentryUser가 호출되면 보관했다가 init 직후 적용 (undefined = 대기 없음)
let queuedUser: SentryUserInfo | undefined;

/**
 * 루프백 주소에서 돈 프로덕션 빌드인가 — CI e2e·Lighthouse·`vite preview`가 해당한다.
 *
 * CI는 실제 `.env`(DSN 포함)로 빌드한 앱을 localhost에서 헤드리스 브라우저로 돌린다. 그 실행이
 * 낸 에러가 프로덕션 이슈로 올라왔다(Sentry JAVASCRIPT-REACT-6K, HeadlessChrome·localhost:21045).
 * 실사용자는 루프백 주소로 앱을 열 수 없으므로 여기서는 SDK를 아예 띄우지 않는다.
 */
function isLoopbackProductionBuild(): boolean {
    if (!import.meta.env.PROD || typeof location === 'undefined') return false;
    return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

/**
 * 앱이 직접 보고한 Firebase 오류 중에서도 버릴 것 — 네트워크·오프라인 일시 장애.
 *
 * 지하 주차장·이동 중 사용이 많아 이 앱에서 가장 흔한 오류이고, SDK가 다시 시도하거나
 * 오프라인 큐가 받아 준다. 결함이 아니므로 보내면 Sentry 한도만 먹는다.
 */
const TRANSIENT_FIREBASE_ERROR = /client is offline|network-request-failed|retry-limit-exceeded|deadline-exceeded|\bunavailable\b|Failed to fetch|NetworkError|Load failed/i;

type SentryExceptionLike = {
    type?: string;
    value?: string;
    mechanism?: { handled?: boolean };
    stacktrace?: { frames?: Array<{ filename?: string }> };
};

/**
 * Firebase SDK 번들 프레임이 섞인 오류 중 **보내지 않을 것**을 고른다.
 *
 * 예전에는 스택에 SDK 프레임이 하나라도 있으면 모두 버렸다. 그런데 Firestore·Auth·Storage
 * 오류는 SDK 안에서 만들어지므로 **앱이 `captureError`로 직접 보고한 실제 장애**(인덱스 누락
 * `failed-precondition`, 잘못된 쿼리 등)도 늘 SDK 프레임을 달고 있어 함께 사라졌다(2026-11-24 외부 리뷰 지적).
 *
 * 그래서 보고 경로로 가른다(IDB 백엔드 오류 억제와 같은 기준).
 * - 전역 핸들러가 잡은 처리되지 않은 오류(handled=false): SDK 내부 비동기 노이즈 — 지금처럼 버린다.
 * - 앱이 직접 보고한 오류(handled=true): 보낸다. 단 네트워크·오프라인 일시 장애는 버린다.
 */
function isFirebaseSdkNoise(exception: SentryExceptionLike | undefined): boolean {
    const frames = exception?.stacktrace?.frames;
    if (frames?.some(f => f.filename?.includes('/firebase-'))) {
        if (exception?.mechanism?.handled === false) return true;
        return TRANSIENT_FIREBASE_ERROR.test(exception?.value ?? '');
    }

    // **스택이 비어 있는 FirebaseError.** Firestore·Functions 오류는 SDK가 `new`로 직접 만드는데,
    // FirebaseError 생성자가 `Error.captureStackTrace(this, ErrorFactory.prototype.create)`를
    // 부른다 — 그 함수가 호출 스택에 없으면 V8은 프레임을 **하나도** 남기지 않는다. 그래서
    // 크롬 계열에서는 위 프레임 검사가 늘 빗나가, 네트워크 일시 장애가 결함 알림으로 올라왔다
    // (JAVASCRIPT-REACT-6Z "No stack trace available", 2026-12-16). 이름으로 알아본다.
    //
    // 여기서는 **일시 장애만** 버린다. 처리되지 않은 것(handled=no)을 통째로 버리는 위 규칙은
    // "SDK 프레임이 있다 = SDK 내부에서 났다"는 근거가 있을 때만 쓴다 — 스택이 없으면 우리 코드가
    // 놓친 진짜 오류(권한 거부 등)와 구분할 수 없다.
    if (exception?.type === 'FirebaseError' && !frames?.length) {
        return TRANSIENT_FIREBASE_ERROR.test(exception.value ?? '');
    }
    return false;
}

export function initSentry() {
    if (!SENTRY_DSN || sentryLoading || isLoopbackProductionBuild()) return;

    sentryLoading = import('./sentryClient')
        .then((Sentry) => {
            initSentryWithModule(Sentry);
            sentry = Sentry;
            if (queuedUser !== undefined) {
                applySentryUser(Sentry, queuedUser);
                queuedUser = undefined;
            }
            return Sentry;
        })
        .catch(() => null); // SDK 로드 실패(네트워크 등) 시 무시 — captureError는 console 출력만 유지

    return;
}

function initSentryWithModule(Sentry: SentryModule) {
    Sentry.init({
        dsn: SENTRY_DSN,
        environment: import.meta.env.MODE,
        // 이 앱이 보낸 이벤트임을 표시한다 — 같은 Sentry 프로젝트를 다른 앱과 공유하고 있어
        // 태그가 없으면 남의 앱 에러를 우리 것으로 오인한 채 트리아지하게 된다
        // (성과관리 앱의 ApiError가 우리 이슈로 올라온 사례). 이슈 검색에서 `app:vehicle-drive-log`로 거른다.
        // 로그인 여부와 무관한 값이라 로그아웃 때 정리되는 user.role·organizationId와 달리
        // 스코프에 처음부터 심어 둔다 — 비로그인 화면에서 난 에러에도 붙어야 한다.
        // 스트림 스팬에는 태그가 실리지 않고 스코프 **속성**만 실린다(core captureSpan의 commonSpanAttributes)
        // — 성능 데이터에서도 이 앱 것을 가려내도록 같은 값을 속성으로도 둔다.
        initialScope: { tags: { app: 'vehicle-drive-log' }, attributes: { app: 'vehicle-drive-log' } },
        // 값이 없을 때 release: undefined를 넘기지 않도록 조건부로 편다 (SDK 기본 동작 유지)
        ...(SENTRY_RELEASE ? { release: SENTRY_RELEASE } : {}),
        // 프로덕션 30% 샘플링 (주간 ~5k 샘플 확보, 비용·오버헤드 절감), 개발 시 0%
        tracesSampleRate: import.meta.env.PROD ? 0.3 : 0,
        // 자체 도메인만 트레이스 전파 (외부 API로의 불필요한 헤더 전송 차단)
        tracePropagationTargets: ['localhost', /^https:\/\/vehicle-drive-log\.web\.app/, /^https:\/\/drivelog\.socialprism\.co\.kr/],
        // 브라우저 성능 및 라우팅 트레이싱 활성화
        integrations: [
            Sentry.browserTracingIntegration(),
        ],
        /**
         * 스팬 전송 방식 — 'stream'(스팬을 묶음으로 따로 보냄, SDK 11 기본값).
         *
         * SDK 11로 올릴 때(#486)는 'static'(v10과 같은 트랜잭션 이벤트)으로 묶어 두고 전환을 미뤘다.
         * 2026-10-17 운영자 결정으로 전환하며 바뀐 것:
         * - Web Vitals: 직접 보내던 `web-vitals` + `setMeasurement`는 스트림 형식(`StreamedSpanJSON`)에
         *   `events`가 없어 실리지 않는다. 대신 browserTracing이 스스로 TTFB·FP·FCP를 pageload 스팬
         *   속성으로, LCP·CLS·INP를 **전용 스팬**으로 보낸다(webVitalsIntegration 자동 추가) — 직접
         *   수집을 없앴다.
         * - 개인정보 훅: 아래 `beforeSendSpan`이 `attributes`·`name`을 거른다(static은 `data`·`description`).
         * - 사용자: SDK가 스코프 사용자(user.id)를 모든 스팬 속성에 붙인다 — uid만 싣는다(applySentryUser).
         * - IP: `dataCollection.userInfo: false`면 스팬 묶음도 `infer_ip: 'never'`다(core spans/envelope).
         */
        traceLifecycle: 'stream',
        /**
         * 수집 범위 — SDK 11은 `sendDefaultPii`를 이것으로 바꾸면서 **비워 두면 v10보다 더 많이
         * 거둔다**(userInfo·cookies·헤더·쿼리·본문이 모두 기본 켜짐). 특히 `userInfo: true`면
         * SDK가 Sentry에 `infer_ip: 'auto'`를 보내 사용자 IP가 이벤트마다 붙는다(@sentry/browser
         * client.js). v10에서 sendDefaultPii를 켠 적이 없으므로 v10 기본값 수준으로 명시한다.
         *
         * - httpHeaders.request: User-Agent는 남긴다 — 브라우저·OS 판별과 Sentry의 "구형 브라우저
         *   ·크롤러 필터"가 이 값을 쓴다(httpcontext.js). Referer는 쿼리째 담기므로 뺀다.
         * - urlQueryParams: 이 앱의 쿼리에는 검색어(목적지)·초대 코드가 실린다. 스크러버가 2차로 막는다.
         */
        dataCollection: {
            userInfo: false,
            cookies: false,
            httpHeaders: { request: { allow: ['User-Agent'] }, response: false },
            httpBodies: [],
            urlQueryParams: false,
            graphQL: { document: false, variables: false },
            genAI: { inputs: false, outputs: false },
            databaseQueryData: false,
            queues: false,
        },
        // SDK 11은 기본으로 captureMessage에도 스택을 붙이고, 그 이벤트가 세션을 '오류'로 센다.
        // captureWarning(경고성 captureMessage)이 crash-free 지표를 깎지 않도록 v10 동작을 유지한다.
        attachStacktrace: false,
        // console 호출은 SDK 기본 breadcrumbsIntegration이 **인자를 그대로** 담아 다음
        // 이벤트에 붙인다. 즉 captureError/captureWarning에서 extra를 걸러도, 같은 함수의
        // console 출력이 원본을 다시 실어 보낸다. 앱 전역 console이 대상이라 여기서 막는다.
        //
        // SDK는 인자로 `data.arguments`와 `message`(= safeJoin(args, ' '))를 **둘 다** 만들고
        // (integrations/breadcrumbs.js), Sentry 화면이 보여 주는 것은 message다. 인자만 걸러
        // 두면 개인정보는 message로 나가고 진단만 사라지는 정확히 반대인 결과가 되므로,
        // 걸러낸 인자로 message를 다시 만든다. console.assert는 접두어를 보존한다.
        beforeBreadcrumb(breadcrumb) {
            const args = (breadcrumb.data as { arguments?: unknown[] } | undefined)?.arguments;
            if (breadcrumb.category === 'console' && Array.isArray(args)) {
                const safeArgs = scrubConsoleArgs(args);
                breadcrumb.data = { ...breadcrumb.data, arguments: safeArgs };
                const assertPrefix = typeof breadcrumb.message === 'string'
                    && breadcrumb.message.startsWith('Assertion failed: ')
                    ? 'Assertion failed: ' : '';
                breadcrumb.message = assertPrefix + joinConsoleArgs(safeArgs);
            }

            // 요청 URL — 이 앱은 목적지 검색을 쿼리로 보낸다(/api/tmap?...&keyword=김OO 어르신 댁).
            // fetch·xhr breadcrumb은 URL을 통째로 담으므로, 오류 하나에 직전 검색어가 딸려 나갔다.
            if (breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') {
                const data = breadcrumb.data as { url?: unknown } | undefined;
                if (typeof data?.url === 'string') {
                    breadcrumb.data = { ...data, url: scrubUrl(data.url) };
                }
            }

            // 화면 이동 — 경로에 쿼리가 붙어 오는 경우를 같은 규칙으로 막는다.
            if (breadcrumb.category === 'navigation') {
                const data = breadcrumb.data as { from?: unknown; to?: unknown } | undefined;
                if (data) {
                    breadcrumb.data = {
                        ...data,
                        ...(typeof data.from === 'string' ? { from: scrubUrl(data.from) } : {}),
                        ...(typeof data.to === 'string' ? { to: scrubUrl(data.to) } : {}),
                    };
                }
            }

            // 클릭·입력 — SDK가 aria-label·title·alt를 **설정과 무관하게 항상** 붙인다.
            // 이 앱은 거기에 실명을 넣는다(title="공동 운전자: 홍길동, 김철수").
            // 접근성에 필요한 값이라 화면에서 뺄 수 없으니 나가는 길목에서 지운다.
            if (typeof breadcrumb.category === 'string' && breadcrumb.category.startsWith('ui.')
                && typeof breadcrumb.message === 'string') {
                breadcrumb.message = scrubDomTarget(breadcrumb.message);
            }

            return breadcrumb;
        },
        /**
         * 스팬 속성 — breadcrumb만 막아서는 **같은 검색어가 한 번 더 나간다.**
         *
         * browserTracing이 켜져 있어 요청마다 스팬이 만들어지는데, 요청 URL·쿼리가 `url.full`·
         * `url.query` 속성에 담긴다. 트랜잭션·스팬은 beforeSend도 타지 않는다(그쪽은 오류 이벤트 전용).
         *
         * **이름도 함께 거른다.** LCP·CLS·INP 스팬은 static 시절 이름 자체가 요소 설명이었고(aria-label·
         * title이 그대로), 스트림에서는 이름이 컴포넌트명으로 바뀌었지만 요소 설명은
         * `browser.web_vital.*.element/target/source` 속성으로 옮겨 실린다 — `scrubSpanAttributes`가 맡는다.
         *
         * **`withStreamedSpan`으로 감싼다.** SDK 11은 `traceLifecycle`과 짝이 맞지 않는 콜백을 오류 없이
         * 건너뛴다(core captureSpan — static 표식이 있는 콜백은 stream에서 불리지 않는다). 짝은
         * sentryCapture.test.ts가, 실제 SDK 파이프라인을 거쳐 걸러지는지는 sentryStreamPipeline.test.ts가 지킨다.
         */
        beforeSendSpan: Sentry.withStreamedSpan((span) => {
            const attributes = scrubSpanAttributes(span.attributes as Record<string, unknown> | undefined);
            const name = scrubSpanName(span.name) ?? span.name;
            if (attributes === span.attributes && name === span.name) return span;
            return { ...span, attributes, name } as typeof span;
        }),
        // 노이즈 에러 필터링
        ignoreErrors: [
            // reCAPTCHA 중복 렌더링 에러 (인앱 브라우저 및 특정 WebView 환경에서 발생하는 외부 노이즈)
            'reCAPTCHA has already been rendered in this element',
            'ResizeObserver loop',
            'Non-Error promise rejection',
            'Network request failed',
            /is not a function or its return value is not iterable/,
            'Failed to get document because the client is offline',
            /FirebaseError.*unavailable/,
            /FirebaseError.*internal/,
            // 모바일 네트워크 불안정 시 Firestore 연결 실패 (환경 이슈, 앱 버그 아님)
            /FirebaseError.*Connection failed/,
            // 배포 후 구버전 청크 로드 에러 — 앱의 판별(staleChunk.ts)과 같은 목록을 쓴다.
            // 따로 적어 두었을 때 Firefox 문구("error loading dynamically imported module")만
            // 빠져 새 이슈로 올라왔다(JAVASCRIPT-REACT-6V). 사용자는 자동 새로고침 → '새 버전' 화면으로 복구된다.
            ...STALE_CHUNK_PATTERNS,
            // 인앱 브라우저(WebView)에서 불안정한 네트워크로 HTML 응답이 다운로드 중 잘려
            // 인라인 스크립트 파싱이 EOF에 도달할 때 발생 (문서 URL /login:1 로 보고됨, 앱 버그 아님).
            // 진짜 JSON.parse 버그는 "Unexpected end of JSON input"로 뜨므로 매칭되지 않음.
            /Unexpected end of input/,
            // 브라우저/PWA 관련 무해한 에러
            'AbortError',
            /Object Not Found Matching Id/,
            // iOS 인앱 브라우저 IndexedDB 연결 끊김 (환경 제한, 앱 버그 아님)
            /Connection to Indexed Database server lost/,
            // Facebook 인앱 브라우저 WebView 내부 에러 (앱 버그 아님)
            /Java object is gone/,
            // Facebook iOS 인앱 브라우저 IndexedDB 에러 (WebView 환경 제한)
            /Object store cannot be found/,
            // Firebase Auth 내부 assertion (iOS Safari ITP 환경에서 redirect 인증 시 발생, 앱 버그 아님)
            /Pending promise was never set/,
            // Service Worker 로드 실패 (배포 후 캐시 불일치, iOS 네트워크 제한 등 환경 이슈)
            /Script .* load failed/,
            // Service Worker 업데이트 경합 에러 (배포 후 SW 교체 시 환경 이슈, 앱 버그 아님)
            /Failed to update a ServiceWorker/,
            // SW registration이 null/unregistered 상태에서 .update() 호출 시 발생 (환경 이슈, 앱 버그 아님)
            /Cannot update a null/,
            /nonexistent service worker/,
            // vite-plugin-pwa registerSW 내부에서 iOS Safari SW lifecycle 타이밍 이슈로 발생 (앱 버그 아님)
            /newestWorker is null/,
            // Facebook 인앱 브라우저 네이티브 브릿지 에러 (WebView 내부 이슈, 앱 버그 아님)
            /webkit\.messageHandlers/,
            // 특정 하이브리드 앱 또는 인앱 브라우저에서 스크립트 주입 시 발생하는 노이즈 에러 (앱 버그 아님)
            /mobileapp_.*/,
            // Facebook 인앱 브라우저 DOMException (WebView 호환성 이슈, 앱 버그 아님)
            /The object does not support the operation or argument/,
            // iOS Safari IndexedDB 삭제 에러 (사용자 데이터 삭제 또는 iOS 저장공간 자동 정리, 앱 버그 아님)
            /Database deleted by request of the user/,
            // iOS Safari IndexedDB 레코드 삭제 에러 (기기 저장 공간 부족 또는 시스템 락, 앱 버그 아님)
            /Failed to delete record from object store/,
            // iOS Safari(WebKit) IndexedDB 트랜잭션 조기 커밋 에러.
            // Firebase 영속성 레이어가 WebKit의 트랜잭션 auto-commit과 경합할 때 발생하는
            // unhandledrejection 노이즈다(스택 프레임이 없어 firebase-* 번들 필터를 우회한다).
            // 오프라인 쓰기는 SDK가 보내고, 앱의 장부 확인은 페이지 컨텍스트(registerLedgerReconcile)가 한다
            // (서비스워커는 Firestore에 쓰지 않는다 — sw.ts 'sync' 주석) — 앱 버그 아님.
            //
            // **동작(verb)만 다른 변종이 계속 올라온다** — 처음엔 `delete range`만 막았는데
            // `UnknownError: Attempt to get a record from database ...`(iOS 18.7 Mobile Safari,
            // /employee/fuel)가 또 왔다. WebKit은 put/getAll 등 다른 변종도 같은 문구로 던지므로
            // 동작 이름을 빼고 이 버그 고유의 문구로 잡는다. 앱·다른 SDK 메시지와 겹치지 않는다.
            // (앱 쪽 억제는 firebase.ts의 unhandledrejection 핸들러가 이미 한다 — 여기는 Sentry
            //  전용이다. Sentry 글로벌 핸들러가 먼저 잡아 preventDefault로는 리포트가 안 막힌다.)
            /without an in-progress transaction/,
            // 로그아웃 시 Firestore를 의도적으로 terminate()한 뒤 하드 리로드하는데(logout→clearOfflineCache),
            // 그 순간 아직 진행 중이던 리스너/쿼리가 "Firestore shutting down"으로 reject되며 나는
            // teardown 레이스다. handled=yes이고 리로드 후 새 인스턴스로 정상 동작 — 앱 버그 아님.
            /Firestore shutting down/i,
            // 위 teardown 레이스의 Chromium(Edge/Chrome) 판이다.
            // `UnknownError: Connection is closing.`은 Blink IndexedDB가 **닫히는 중인 커넥션**에
            // 요청이 들어올 때 던지는 DOMException으로, 페이지 이탈·탭 종료나 우리가 의도적으로
            // 커넥션을 닫는 경로(logout→clearOfflineCache의 terminate+clearIndexedDbPersistence,
            // attemptCacheRecovery)에서 Firestore 영속성 레이어의 잔여 IDB 요청이 뒤늦게 도착하며 난다.
            // 스택 프레임이 없는 unhandledrejection이라 firebase-* 번들 필터를 우회한다
            // (앱 쪽 억제는 firebase.ts의 isFirestorePersistenceError가 'UnknownError'로 이미 한다 —
            //  여기는 Sentry 전용이다. Sentry 글로벌 핸들러가 먼저 잡아 preventDefault로는 안 막힌다).
            // DOMException으로 직접 보고되면 값이 "Connection is closing."뿐이라 `UnknownError:`
            // 접두사에 의존하지 않고 이 문구로 잡는다 — 앱 버그 아님.
            /Connection is closing/,
            // Firestore IndexedDB 내부 캐시 손상 (Firebase SDK 버그, 앱 버그 아님)
            /INTERNAL ASSERTION FAILED/,
            /Unexpected state/,
            // iOS Safari(WebKit) IndexedDB 내부 오류 — 스택 없는 "Internal error" unhandledrejection으로
            // 보고되며(iOS 18.x /employee/drive-log 등), Firestore 영속성 레이어가 WebKit IDB의
            // 내부 실패를 그대로 전파하는 환경 노이즈다(앱 버그 아님). 앵커로 정확 일치만 차단해
            // "Internal error opening backing store" 등 다른 메시지와 겹치지 않게 좁힌다.
            /^Internal error\.?$/,
            // 같은 teardown 계열의 **Firestore가 감싼** 판이다(Edge 133/Windows에서 확인,
            // Sentry JAVASCRIPT-REACT-6D · /employee/drive-log):
            //   `IndexedDbTransactionError: IndexedDB transaction 'shutdown' failed: UnknownError: Internal error.`
            // `'shutdown'`은 Firestore가 `terminate()` 때 도는 내부 트랜잭션이므로
            // 위 `Firestore shutting down`·`Connection is closing`과 원인이 같다. 그런데 SDK가
            // 원본 IDB 오류를 자기 메시지로 감싸므로 **바로 위 앵커 정규식이 닿지 않는다**
            // (메시지가 `Internal error.`로 시작하지 않는다) — 그래서 이 변종만 새로 떴다.
            //
            // 앱 쪽 처리는 이미 맞다: `clearOfflineCache`가 try/catch로 잡아 경고만 남기고
            // 로그아웃을 계속 진행한다. 그럼에도 handled=no로 올라오는 이유는, 거부가
            // `terminate()`가 돌려주는 프라미스가 아니라 **SDK 내부 영속성 큐의 잔여 요청**에서
            // 나와 우리 try/catch가 볼 수 없기 때문이다.
            //
            // ⚠️ 트랜잭션 이름을 `'shutdown'`으로 좁힌 것은 의도다. 다른 이름의 트랜잭션 실패는
            // 종료 레이스가 아니라 실제 영속성 문제일 수 있으므로 그때 따로 판단한다.
            // ⚠️ 이 필터는 보고만 줄인다 — `terminate()`가 실패하면 뒤따르는
            // `clearIndexedDbPersistence()`가 실행되지 않아 공용 기기에 이전 사용자 캐시가
            // 남는다(2026-07-10 감사 #8). 그 잔여 위험은 별건이다.
            /IndexedDB transaction 'shutdown' failed/,
            // IndexedDB 용량 초과 (사용자 기기 저장공간 부족, 앱 버그 아님)
            /QuotaExceededError/,
            /Encountered full disk/,
            /exceeded the quota/i,
            // 브라우저 비밀번호 관리자/확장이 크로스오리진 프레임 접근 시 발생 (앱 버그 아님)
            /Blocked a frame with origin/,
            // App Check reCAPTCHA Enterprise 타임아웃 (구형 브라우저·느린 네트워크 환경 이슈, 앱 버그 아님)
            /reCAPTCHA.*(Timeout|timeout)/,
            // Whale 브라우저 비밀번호 관리자가 DOM 스캔 중 SecurityError 발생 (브라우저 내부 동작, 앱 버그 아님)
            /hasPasswordField_/,
            // Firebase App Check 에러 (인프라 일시적 장애 및 모바일 네트워크 오프라인 노이즈)
            /AppCheck:.*(throttled|initial-throttle|500 error|fetch-network-error|failed to connect)/i,
            /App Check 토큰 발급 에러/i,
            /reCAPTCHA token is invalid/,
            // Firebase Analytics 동적 설정 조회 실패 — getAnalytics()가 유휴 시점에 firebase.googleapis.com
            // (…/webConfig)을 부르고, 실패하면 SDK 내부 Promise가 처리되지 않은 거부로 올라온다
            // (JAVASCRIPT-REACT-6M, /apply 등 비로그인 화면, 이용자 0명). 같은 요청이 운영 두 도메인에서 모두
            // 200임을 확인했다(2026-10-16) — API 키 제한이 아니라 광고 차단기·네트워크가 막은 것이고, 실패해도
            // Analytics만 빠질 뿐 앱 동작과 무관하다. 6K는 같은 요청이 네트워크 단계에서 끊긴 판이다
            // (SDK가 메시지 뒤에 호스트를 붙인다). 호스트를 firebase.googleapis.com으로 묶어 Firestore
            // (firestore.googleapis.com)·Auth(identitytoolkit·securetoken) 실패는 그대로 보이게 한다.
            /analytics\/config-fetch-failed|Analytics: Dynamic config fetch failed/,
            /^Failed to fetch \(firebase\.googleapis\.com\)$/,
            // React Hydration 에러 제외 (사용자 환경의 번역기 플러그인 등으로 발생)
            /Hydration failed because the initial UI does not match what was rendered on the server/,
            /Text content does not match server-rendered HTML/,
            // Firestore 권한 부족 에러 (앱 내에서 catch 되어 정상 처리되는 케이스 억제)
            /Missing or insufficient permissions/,
            // 브라우저 확장 프로그램(번역기 등)의 중복 Custom Element 선언 에러 억제
            /has already been defined/,
            // 브라우저 비밀번호 관리자·자동완성 확장이 Custom Element를 이중 등록하는 에러 (앱 버그 아님)
            /autocomplete-textarea/,
            // CSP 위반 에러 (Firebase Auth signInWithRedirect, reCAPTCHA v3 App Check 등
            // Google/Firebase SDK 내부에서 동적 스크립트 삽입·eval() 사용으로 발생하는 환경 노이즈, 앱 버그 아님)
            /Refused to .* because it violates the .* Content Security Policy directive/,
            /blocked by Content Security Policy/i,
            // 의도된 비즈니스 로직 에러 (글로벌 바운더리로 전파되는 노이즈 방지)
            /동일한 운행 기록이 이미 존재합니다/,
            /동기화 오류: 다른 사용자가 더 높은 누적 km/,
            /직전 운행 기록과 출발 주행거리가 일치하지 않습니다/,
            /REQUIRES_START_KM_CONFIRMATION/,
            // 구버전 클라이언트 캐시가 보내는 undefined 필드값 Firestore 저장 시도 에러 억제
            /Unsupported field value: undefined/,
        ],
        // 브라우저 확장 프로그램 에러 제외
        denyUrls: [
            /extensions\//i,
            /^chrome:\/\//i,
            /^chrome-extension:\/\//i,
            /^moz-extension:\/\//i,
        ],
        beforeSend(event) {
            // 개발 환경에서는 전송하지 않음
            if (import.meta.env.DEV) return null;

            // Firebase SDK 번들(Vite 빌드: firebase-{auth,db,storage,messaging}-{hash}.js) 발 오류 필터링
            if (isFirebaseSdkNoise(event.exception?.values?.[0])) return null;
            const frames = event.exception?.values?.[0]?.stacktrace?.frames;

            // 인앱 브라우저(WebView)에서 HTML 문서가 네트워크로 스트리밍되다 잘려
            // 인라인 스크립트 파싱이 EOF/구문 오류로 실패하는 환경 노이즈 확정 차단.
            // ignoreErrors(/Unexpected end of input/)가 놓치는 변형 메시지까지 포괄한다:
            // 번들 스크립트(.js/.mjs)가 아니라 문서 URL(/login 등)에서 난 SyntaxError는
            // 우리 코드 버그가 아니라 문서 전송 절단이므로 억제한다(트랜잭션 /login 등으로 보고됨).
            // 진짜 코드 버그의 SyntaxError는 번들 청크(.js) 프레임을 가지므로 통과한다.
            const firstException = event.exception?.values?.[0];
            if (firstException?.type === 'SyntaxError') {
                const topFrame = frames?.[frames.length - 1];
                if (!/\.m?js(\?|$)/.test(topFrame?.filename || '')) {
                    return null;
                }
            }

            // 모든 브라우저의 DOM NotFoundError (DOMException code 8) 필터링
            // React virtual DOM과 브라우저 내부 동작(확장 프로그램, 자동완성, 콘텐츠 차단 등)의
            // 충돌로 발생하는 환경적 노이즈 (앱 버그 아님)
            // - Chrome/Samsung: "The node to be removed is not a child of this node"
            // - Safari/iOS:     "The object can not be found here"
            const errorMsg = event.exception?.values?.[0]?.value || '';
            if (/removeChild|The node to be removed is not a child|The object can not be found here/i.test(errorMsg)) {
                return null;
            }

            // iOS Safari(WebKit)가 IndexedDB 백엔드를 잃었을 때의 문구다(JAVASCRIPT-REACT-6H,
            // iOS 18.7 · /employee/my-records). 위 `/^Internal error\.?$/`와 같은 계열인데
            // DOMException은 이름(UnknownError)과 메시지가 갈려 있어 그 앵커가 닿지 않는다.
            //
            // **ignoreErrors가 아니라 여기인 이유**: 그 목록은 전역이라 같은 문구를 **우리가
            // 직접 보고한 것**까지 지운다. 운행일지 저장(createDriveLog 등)이 이 오류로 실패하면
            // 그 catch가 captureError로 올리는데, 그건 노이즈가 아니라 '이 기기에서 저장이
            // 실패했다'는 신호다. 그래서 **처리되지 않은 전역 보고(handled=no)만** 억제한다.
            // (오프라인 장부 기록 실패는 저장을 막지 않으므로 콘솔 경고로만 남긴다 — syncQueue.trackWrite)
            //
            // ⚠️ 캐시 손상 복구(firebase.ts의 attemptCacheRecovery) 대상에는 넣지 않았다.
            // 이 오류는 일시적인 경우가 많은데 복구는 clearIndexedDbPersistence로 **미전송
            // 오프라인 쓰기까지** 지운다 — 한 번 깜빡인 대가로 사용자 기록을 버리는 쪽이 더 나쁘다.
            if (/An internal error was encountered in the Indexed Database server/.test(errorMsg)
                && firstException?.mechanism?.handled === false) {
                return null;
            }

            // 로그아웃 teardown 레이스: 우리가 의도적으로 terminate한 Firestore 인스턴스에
            // 뒤늦게 도착한 호출이 내는 동기 throw다(JAVASCRIPT-REACT-60).
            // **isFirestoreTerminated()가 true일 때만** 억제한다 — 종료를 지시한 적이 없는데
            // 이 에러가 났다면 그건 진짜 앱 버그이므로 그대로 보고돼야 한다.
            // (앱 쪽 재구독 차단은 useAuth의 canWatch/scheduleWatchRetry가 이미 한다 —
            //  여기는 남은 경로가 uncaught로 새는 것만 막는 안전망이다. setTimeout 래퍼가
            //  잡아 rethrow하는 형태라 ignoreErrors·preventDefault로는 걸러지지 않는다.)
            if (isFirestoreTerminated() && /client has already been terminated/.test(errorMsg)) {
                return null;
            }

            // CSP 위반 이벤트 보완 필터링 (ignoreErrors를 우회해 전파되는 케이스 차단)
            // SecurityPolicyViolationEvent 타입이거나 CSP 디렉티브 키워드가 메시지에 포함된 경우
            const exceptionType = event.exception?.values?.[0]?.type || '';
            if (
                exceptionType === 'SecurityPolicyViolationEvent' ||
                /(?:script-src|connect-src|style-src|font-src|img-src|frame-src|default-src)(?:-elem|-attr)?\b/.test(errorMsg)
            ) {
                return null;
            }

            // 의도된 비즈니스 로직 에러 확정적 필터링 (ignoreErrors를 우회해 전파되는 케이스 차단)
            // ignoreErrors는 exception.values[0].value만 매칭하지만,
            // ErrorBoundary나 unhandledrejection 경로로 감싸진 에러는 원본 메시지가 달라질 수 있음
            const allMessages = (event.exception?.values || []).map(v => v.value || '').join(' ');
            if (/일치하지 않습니다|REQUIRES_START_KM_CONFIRMATION|동일한 운행 기록|동기화 오류.*누적 km|mobileapp_.*/.test(allMessages)) {
                return null;
            }

            return event;
        },
    });
}

function applySentryUser(Sentry: SentryModule, userInfo: SentryUserInfo) {
    if (userInfo) {
        // **이메일은 보내지 않는다.** uid만으로 사용자 수·이슈 묶음·검색이 모두 동작하고,
        // 누구인지는 필요할 때 Firebase 콘솔에서 조회하면 된다. 이메일은 이슈 목록에서
        // 읽기 편한 것 말고 얻는 것이 없는데, 같은 모듈의 스크러버(sentryScrub)가
        // extra·console·breadcrumb에서 가장 공들여 지우는 값이 바로 이메일 모양이다.
        // 그것을 매 이벤트에 붙여 보내면 앞뒤가 맞지 않는다.
        Sentry.setUser({ id: userInfo.uid });
        Sentry.setTag('user.role', userInfo.role || 'unknown');
        if (userInfo.organizationId) {
            Sentry.setTag('organizationId', userInfo.organizationId);
        }
        // 스트림 스팬에는 태그가 실리지 않는다 — 성능 데이터도 역할·기관으로 거를 수 있게 속성으로 함께 둔다
        Sentry.setAttributes({
            'user.role': userInfo.role || 'unknown',
            ...(userInfo.organizationId ? { organizationId: userInfo.organizationId } : {}),
        });
    } else {
        Sentry.setUser(null);
        // 로그아웃 시 이전 세션의 역할·기관 태그가 스코프에 잔존해 후속(teardown) 이벤트에
        // 잘못 붙는 것을 방지 — 함께 정리한다(스팬용 속성도).
        Sentry.setTag('user.role', undefined);
        Sentry.setTag('organizationId', undefined);
        Sentry.getIsolationScope().removeAttribute('user.role').removeAttribute('organizationId');
    }
}

/**
 * 인증된 사용자 정보를 Sentry 컨텍스트에 설정한다.
 * 에러 발생 시 어떤 사용자/역할/기관에서 발생했는지 추적할 수 있다.
 * SDK 로드 전 호출은 보관했다가 init 직후 적용된다.
 */
export function setSentryUser(userInfo: SentryUserInfo) {
    if (!SENTRY_DSN) return;
    if (sentry) {
        applySentryUser(sentry, userInfo);
    } else {
        queuedUser = userInfo;
    }
}

export function captureError(error: unknown, context: Record<string, unknown> = {}) {
    // initSentry가 호출된 적 없으면(비로그인 경량 경로) 기존과 동일하게 콘솔 출력만 수행
    if (SENTRY_DSN && sentryLoading) {
        // 도메인 함수들이 저장하려던 문서를 통째로 넘기므로(`{ context, data }`) 목적지·
        // 동승자 이름·비고 같은 자유 입력이 그대로 실린다. 보내기 직전 여기서 거른다.
        // 아래 console 출력은 원본 그대로 둔다(개발자 도구에서의 진단이 우선) — 그것이
        // breadcrumb으로 새는 경로는 init의 beforeBreadcrumb이 따로 막는다.
        const safeContext = scrubContext(context);
        // SDK가 이미 떠 있으면 **바로** 보낸다. 다음 틱으로 미루면 그 사이 호출부가 사용자를
        // 지울 수 있다 — 로그아웃 확정 직후 setSentryUser(null)이 먼저 돌아 세션 종료 보고가
        // 사용자 없이 나갔다(JAVASCRIPT-REACT-66 "0 users"). 미루는 것은 로드 중일 때뿐이다.
        if (sentry) sentry.captureException(error, { extra: safeContext });
        else sentryLoading.then((Sentry) => Sentry?.captureException(error, { extra: safeContext }));
    }
    console.error(error);
}

/**
 * 경고 수준 기록 — **원인이 설명되는 사건**에 쓴다.
 *
 * error 수준은 Sentry의 고우선 알림 규칙에 걸려 운영자에게 메일이 간다. 계정 비활성화로
 * 세션이 끊긴 것처럼 서버가 의도한 결과까지 error로 올리면 알림은 울리는데 할 일은 없는
 * 사건이 쌓여 진짜 결함이 묻힌다(2026-09-02 `[Auth] 예기치 않은 세션 종료` 사례).
 * 발생 사실은 남겨야 하므로(빈도가 곧 근거다) 수준만 낮춘다.
 */
export function captureWarning(message: string, context: Record<string, unknown> = {}) {
    if (SENTRY_DSN && sentryLoading) {
        const safeContext = scrubContext(context);
        // captureError와 같은 이유로 SDK가 떠 있으면 바로 보낸다
        if (sentry) sentry.captureMessage(message, { level: 'warning', extra: safeContext });
        else sentryLoading.then((Sentry) => Sentry?.captureMessage(message, { level: 'warning', extra: safeContext }));
    }
    console.warn(message, context);
}
