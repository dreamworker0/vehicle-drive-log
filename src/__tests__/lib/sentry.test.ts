/**
 * sentry.test — 프런트엔드 Sentry 초기화의 릴리즈 태깅
 *
 * 릴리즈(배포 커밋 SHA)가 붙어야 Sentry가 "이 에러가 어느 배포에서 났는지"를 알고,
 * 이슈를 **Resolved in next release**로 닫을 수 있다. 릴리즈가 하나도 없는 프로젝트에서는
 * 그 조작이 `Unable to update issues`로 실패한다(2026-08-26 실제 발생).
 *
 * 값은 배포 워크플로가 빌드 시 `VITE_SENTRY_RELEASE`로 주입한다. init에서 이 값을 흘리면
 * 주입 자체가 무의미해지므로 여기서 고정한다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const DSN = 'https://examplekey@o0.ingest.sentry.io/1234567';

/** initSentry는 SDK를 동적 import하므로 mock 모듈과 함께 새로 로드한다 */
async function loadSentry() {
    const init = vi.fn();
    vi.doMock('../../lib/sentryClient', () => ({
        init,
        setUser: vi.fn(),
        setTag: vi.fn(),
        captureException: vi.fn(),
        setAttributes: vi.fn(),
        getIsolationScope: vi.fn(() => ({ removeAttribute: vi.fn().mockReturnThis() })),
        browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
        withStreamedSpan: <T,>(cb: T) => cb,
    }));
    const mod = await import('../../lib/sentry');
    mod.initSentry();
    await vi.waitFor(() => expect(init).toHaveBeenCalled());
    return init.mock.calls[0][0] as Record<string, unknown>;
}

describe('initSentry — 릴리즈 태깅', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('VITE_SENTRY_DSN', DSN);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.doUnmock('../../lib/sentryClient');
    });

    it('VITE_SENTRY_RELEASE가 있으면 init에 release로 전달한다', async () => {
        vi.stubEnv('VITE_SENTRY_RELEASE', 'abc123def456');

        const options = await loadSentry();

        expect(options.dsn).toBe(DSN);
        expect(options.release).toBe('abc123def456');
    });

    it('값이 없으면 release 키를 넘기지 않는다 (SDK 기본 동작 유지)', async () => {
        vi.stubEnv('VITE_SENTRY_RELEASE', '');

        const options = await loadSentry();

        expect(options).not.toHaveProperty('release');
    });
});

/**
 * 루프백 주소 — CI e2e·Lighthouse가 실제 DSN으로 빌드한 앱을 localhost에서 돌린다.
 * 그 실행의 에러가 프로덕션 이슈로 올라왔다(JAVASCRIPT-REACT-6K). jsdom의 주소는 localhost다.
 */
describe('initSentry — 루프백 주소의 프로덕션 빌드', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('VITE_SENTRY_DSN', DSN);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.doUnmock('../../lib/sentryClient');
    });

    it('프로덕션 빌드가 localhost에서 돌면 SDK를 띄우지 않는다', async () => {
        vi.stubEnv('PROD', true);
        const init = vi.fn();
        // loadSentry와 같은 모양이어야 한다 — 빠진 함수가 있으면 init 인자를 만들다 예외로
        // 끝나 init이 불리지 않고, 가드가 없어도 이 테스트가 통과해 버린다
        vi.doMock('../../lib/sentryClient', () => ({
            init,
            setUser: vi.fn(),
            setTag: vi.fn(),
            captureException: vi.fn(),
            setAttributes: vi.fn(),
            getIsolationScope: vi.fn(() => ({ removeAttribute: vi.fn().mockReturnThis() })),
            browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
            withStreamedSpan: <T,>(cb: T) => cb,
        }));
        const mod = await import('../../lib/sentry');

        mod.initSentry();
        // SDK는 동적 import로 뜬다 — 그 로드가 끝날 만큼 기다린 뒤에도 init이 없어야 한다
        await import('../../lib/sentryClient');
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(location.hostname).toBe('localhost');
        expect(init).not.toHaveBeenCalled();
    });

    it('개발·테스트 모드에서는 localhost여도 기존대로 띄운다', async () => {
        vi.stubEnv('PROD', false);
        const options = await loadSentry();
        expect(options.dsn).toBe(DSN);
    });
});

/**
 * ignoreErrors — 종료(teardown) 레이스 노이즈
 *
 * Firestore를 의도적으로 `terminate()`하는 경로(logout→clearOfflineCache)에서 SDK 내부
 * 영속성 큐의 잔여 IDB 요청이 뒤늦게 거부되며 unhandledrejection으로 올라온다. 앱 쪽은
 * 이미 try/catch로 잡고 진행하므로 보고만 줄이면 되는데, **메시지 모양이 조금 달라도
 * 필터가 빗나간다**는 것이 실제로 드러났다 — 앵커 정규식 `/^Internal error\.?$/`가 있는데도
 * Firestore가 감싼 판(`IndexedDB transaction 'shutdown' failed: …`)이 새 이슈로 떴다
 * (Sentry JAVASCRIPT-REACT-6D, Edge 133/Windows).
 *
 * 그래서 **프로덕션에서 실제로 올라온 문자열 그대로** 고정한다. 필터를 정리하다 문구가
 * 바뀌면 여기서 먼저 깨진다.
 */
describe('initSentry — 종료 레이스 노이즈 필터', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('VITE_SENTRY_DSN', DSN);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.doUnmock('../../lib/sentryClient');
    });

    /** ignoreErrors 항목(정규식·문자열 혼용)에 하나라도 걸리는지 */
    const isIgnored = (patterns: Array<RegExp | string>, message: string) =>
        patterns.some(p => (p instanceof RegExp ? p.test(message) : message.includes(p)));

    it("terminate() 중 감싸인 IndexedDB 오류를 걸러낸다 (프로덕션 실측 문자열)", async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        expect(isIgnored(
            patterns,
            "IndexedDbTransactionError: IndexedDB transaction 'shutdown' failed: UnknownError: Internal error.",
        )).toBe(true);
    });

    it("종료 레이스가 아닌 트랜잭션 실패는 걸러내지 않는다", async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        // 트랜잭션 이름을 'shutdown'으로 좁힌 것이 의도다 — 다른 트랜잭션의 실패는
        // 종료 레이스가 아니라 실제 영속성 문제일 수 있으므로 덮지 않는다.
        expect(isIgnored(
            patterns,
            "IndexedDbTransactionError: IndexedDB transaction 'Get next mutation batch' failed: UnknownError: Internal error.",
        )).toBe(false);
    });

    it("기존 teardown 계열도 그대로 걸러낸다 (회귀 방지)", async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        expect(isIgnored(patterns, 'FirebaseError: Firestore shutting down')).toBe(true);
        expect(isIgnored(patterns, 'UnknownError: Connection is closing.')).toBe(true);
        expect(isIgnored(patterns, 'Internal error.')).toBe(true);
    });

    // Analytics 동적 설정 조회(firebase.googleapis.com/…/webConfig) 실패 — 6M·6K.
    // 운영 두 도메인에서 같은 요청이 200이라 광고 차단기·네트워크 쪽 실패이고 Analytics만 빠진다.
    it('Analytics 설정 조회 실패를 걸러낸다 (6M·6K)', async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        expect(isIgnored(patterns, 'FirebaseError: Analytics: Dynamic config fetch failed: [400] (analytics/config-fetch-failed).')).toBe(true);
        // SDK는 value만으로도 맞춰 본다 — 앞뒤를 고정한 패턴은 이 모양에 걸린다
        expect(isIgnored(patterns, 'Failed to fetch (firebase.googleapis.com)')).toBe(true);
    });

    // 배포 직후 구버전 탭의 청크 실패 — 브라우저마다 문구가 다르다. Firefox만 빠져 6V가 떴다.
    it('세 브라우저의 구버전 청크 실패를 모두 걸러낸다 (6V, 실측 문자열)', async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        expect(isIgnored(patterns, 'TypeError: error loading dynamically imported module: https://vehicle-drive-log.web.app/assets/AdminLayout-CSpcKdzI.js')).toBe(true);
        expect(isIgnored(patterns, 'TypeError: Failed to fetch dynamically imported module: https://vehicle-drive-log.web.app/assets/LogManager-C_yf1lx3.js')).toBe(true);
        expect(isIgnored(patterns, 'TypeError: Importing a module script failed.')).toBe(true);
        expect(isIgnored(patterns, 'ChunkLoadError: Loading chunk 12 failed.')).toBe(true);
    });

    it('같은 모양이라도 Firestore·Auth 접속 실패와 우리 큐의 연결 끊김은 걸러내지 않는다', async () => {
        const options = await loadSentry();
        const patterns = options.ignoreErrors as Array<RegExp | string>;

        // 호스트를 firebase.googleapis.com으로 묶은 이유 — 이것들은 앱 동작에 직결된다
        expect(isIgnored(patterns, 'Failed to fetch (firestore.googleapis.com)')).toBe(false);
        expect(isIgnored(patterns, 'Failed to fetch (identitytoolkit.googleapis.com)')).toBe(false);
        // Chromium용 `/Connection is closing/`이 대소문자를 구분해 6N(#489)을 삼키지 않았다 — 그대로 둔다
        expect(isIgnored(patterns, "InvalidStateError: Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.")).toBe(false);
    });
});

/**
 * beforeSend — iOS Safari IDB 백엔드 오류(JAVASCRIPT-REACT-6H)를 **어디까지** 지우는가.
 *
 * 같은 문구가 두 경로로 온다. 전역 핸들러가 잡은 처리되지 않은 거부는 기기 상태 문제라
 * 앱이 할 일이 없지만, 우리가 직접 올린 보고(captureError)는 '이 기기에서 오프라인 저장이
 * 큐에 들어가지 못했다'는 신호다. ignoreErrors는 둘을 가리지 못해 beforeSend에 둔다.
 */
describe('initSentry — IDB 백엔드 오류 억제 범위', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('VITE_SENTRY_DSN', DSN);
        // beforeSend는 개발 환경에서 무조건 null이므로 프로덕션으로 두고 본다
        vi.stubEnv('DEV', false);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.doUnmock('../../lib/sentryClient');
    });

    const idbBackendEvent = (handled: boolean) => ({
        exception: {
            values: [{
                type: 'UnknownError',
                value: 'An internal error was encountered in the Indexed Database server',
                mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled },
            }],
        },
    });

    type BeforeSend = (event: unknown) => unknown;

    it('전역 핸들러가 잡은 것(handled=no)은 보내지 않는다', async () => {
        const options = await loadSentry();
        expect((options.beforeSend as BeforeSend)(idbBackendEvent(false))).toBeNull();
    });

    it('같은 문구라도 우리가 직접 올린 보고(handled=yes)는 보낸다', async () => {
        const options = await loadSentry();
        const event = idbBackendEvent(true);
        expect((options.beforeSend as BeforeSend)(event)).toBe(event);
    });
});

/**
 * beforeSend — Firebase SDK 프레임이 섞인 오류의 필터 범위(2026-11-24 외부 리뷰 지적).
 *
 * 예전에는 SDK 프레임이 하나라도 있으면 모두 버려, 앱이 captureError로 직접 보고한
 * Firestore 인덱스 누락 같은 실제 장애까지 사라졌다. 처리되지 않은 SDK 내부 노이즈와
 * 네트워크·오프라인 일시 장애만 버리고 나머지는 보낸다.
 */
describe('initSentry — Firebase SDK 프레임 필터 범위', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('VITE_SENTRY_DSN', DSN);
        vi.stubEnv('DEV', false);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.doUnmock('../../lib/sentryClient');
    });

    type BeforeSend = (event: unknown) => unknown;

    const firebaseEvent = (value: string, handled: boolean | undefined, filenames = [
        'https://vehicle-drive-log.web.app/assets/index-abc.js',
        'https://vehicle-drive-log.web.app/assets/firebase-db-def.js',
    ]) => ({
        exception: {
            values: [{
                type: 'FirebaseError',
                value,
                ...(handled === undefined ? {} : { mechanism: { type: handled ? 'generic' : 'auto.browser.global_handlers.onunhandledrejection', handled } }),
                stacktrace: { frames: filenames.map(filename => ({ filename })) },
            }],
        },
    });

    it('앱이 직접 보고한 인덱스 누락 오류는 보낸다', async () => {
        const options = await loadSentry();
        const event = firebaseEvent('The query requires an index. You can create it here: https://console.firebase.google.com/...', true);
        expect((options.beforeSend as BeforeSend)(event)).toBe(event);
    });

    it('처리되지 않은 SDK 내부 오류(handled=no)는 지금처럼 버린다', async () => {
        const options = await loadSentry();
        expect((options.beforeSend as BeforeSend)(firebaseEvent('Some internal SDK failure', false))).toBeNull();
    });

    it.each([
        'Failed to get document because the client is offline.',
        'Firebase: Error (auth/network-request-failed).',
        'Firebase Storage: Max retry time for operation exceeded, please try again. (storage/retry-limit-exceeded)',
        'deadline-exceeded',
        'Failed to fetch',
    ])('직접 보고했어도 네트워크·오프라인 일시 장애는 버린다: %s', async (value) => {
        const options = await loadSentry();
        expect((options.beforeSend as BeforeSend)(firebaseEvent(value, true))).toBeNull();
    });

    it('SDK 프레임이 없는 Firebase 아닌 오류는 이 필터와 무관하다', async () => {
        const options = await loadSentry();
        const event = firebaseEvent('client is offline', true, ['https://vehicle-drive-log.web.app/assets/index-abc.js']);
        event.exception.values[0].type = 'Error';
        expect((options.beforeSend as BeforeSend)(event)).toBe(event);
    });

    /**
     * Firestore·Functions 오류는 크롬에서 스택이 비어 온다(FirebaseError 생성자의
     * captureStackTrace 때문). 프레임 검사만으로는 걸러지지 않아 JAVASCRIPT-REACT-6Z
     * (`deadline-exceeded`, "No stack trace available")가 결함 알림으로 올라왔다.
     */
    const stacklessFirebaseEvent = (value: string, handled: boolean) => ({
        exception: {
            values: [{
                type: 'FirebaseError',
                value,
                mechanism: { type: handled ? 'generic' : 'auto.browser.global_handlers.onunhandledrejection', handled },
            }],
        },
    });

    it.each([
        'deadline-exceeded',
        'Failed to get document because the client is offline.',
        'Firebase: Error (auth/network-request-failed).',
    ])('스택이 빈 FirebaseError도 일시 장애면 버린다 (6Z): %s', async (value) => {
        const options = await loadSentry();
        expect((options.beforeSend as BeforeSend)(stacklessFirebaseEvent(value, true))).toBeNull();
    });

    it('스택이 빈 FirebaseError라도 일시 장애가 아니면 보낸다 (인덱스 누락 등)', async () => {
        const options = await loadSentry();
        const event = stacklessFirebaseEvent('The query requires an index.', true);
        expect((options.beforeSend as BeforeSend)(event)).toBe(event);
    });

    it('스택이 빈 처리되지 않은 FirebaseError는 SDK 내부 것인지 모르므로 보낸다', async () => {
        const options = await loadSentry();
        const event = stacklessFirebaseEvent('Missing or insufficient permissions.', false);
        expect((options.beforeSend as BeforeSend)(event)).toBe(event);
    });
});
