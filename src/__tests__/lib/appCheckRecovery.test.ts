/**
 * App Check 토큰이 막혔다가 다시 나오는 순간을 lib/firebase가 알리는지 검증한다.
 *
 * `appCheck/recaptcha-error`(reCAPTCHA가 Google에 닿지 못함)는 24시간 잠금이 아니라서 SDK가
 * 다시 시도해 저절로 풀린다. 그 순간을 알려야 앱이 멈춘 화면을 복구할 수 있다
 * (2026-12-07 JAVASCRIPT-REACT-6Y). 처음 토큰이 나올 때(막힌 적 없음)는 알리지 않아야 한다 —
 * 알리면 정상 부팅마다 화면이 다시 불러와진다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onTokenChanged } from 'firebase/app-check';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(() => ({})),
    connectAuthEmulator: vi.fn(),
    GoogleAuthProvider: class { setCustomParameters() { } },
    signInWithEmailAndPassword: vi.fn(),
    signOut: vi.fn(),
}));
vi.mock('../../lib/firebaseAuth', () => ({ authReady: Promise.resolve() }));
vi.mock('firebase/firestore', () => ({
    initializeFirestore: vi.fn(() => ({})),
    persistentLocalCache: vi.fn(),
    persistentMultipleTabManager: vi.fn(),
    memoryLocalCache: vi.fn(),
    getFirestore: vi.fn(() => ({})),
    clearIndexedDbPersistence: vi.fn().mockResolvedValue(undefined),
    terminate: vi.fn().mockResolvedValue(undefined),
    connectFirestoreEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));
vi.mock('firebase/functions', () => ({
    getFunctions: vi.fn(() => ({})),
    connectFunctionsEmulator: vi.fn(),
}));
vi.mock('firebase/analytics', () => ({ getAnalytics: vi.fn() }));
vi.mock('firebase/messaging', () => ({ getMessaging: vi.fn(), isSupported: vi.fn().mockResolvedValue(false) }));

type TokenObserver = { next: () => void; error: (err: unknown) => void };

/** 운영 경로(에뮬레이터 아님)로 lib/firebase를 새로 불러오고, App Check 토큰 관찰자를 꺼낸다. */
async function loadFirebase() {
    vi.stubEnv('VITE_USE_EMULATOR', 'false');
    const mod = await import('../../lib/firebase');
    const calls = vi.mocked(onTokenChanged).mock.calls;
    const observer = calls[calls.length - 1][1] as unknown as TokenObserver;
    return { mod, observer };
}

describe('lib/firebase — App Check 차단이 풀리면 알린다', () => {
    const originalWarn = console.warn;

    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        // 개발자 PC의 .env.local과 무관하게 운영 경로를 탄다(디버그 토큰은 localhost에서만 쓰인다).
        vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', '');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        // 운영 경로는 App Check 경고 필터로 console.warn을 갈아 끼운다
        console.warn = originalWarn;
    });

    it('막혔다가 토큰이 다시 나오면 막혔던 코드와 함께 한 번 알리고 막힘을 푼다', async () => {
        const { mod, observer } = await loadFirebase();
        const listener = vi.fn();
        mod.onAppCheckRecovered(listener);
        vi.spyOn(console, 'warn').mockImplementation(() => { });

        observer.error({ code: 'appCheck/recaptcha-error' });
        expect(mod.getAppCheckBlock()).toMatchObject({ code: 'appCheck/recaptcha-error' });
        expect(listener).not.toHaveBeenCalled();

        observer.next();
        expect(mod.getAppCheckBlock()).toBeNull();
        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener.mock.calls[0][0]).toMatchObject({ code: 'appCheck/recaptcha-error' });

        // 이미 풀린 뒤의 토큰 갱신은 복구가 아니다
        observer.next();
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('막힌 적 없이 토큰이 나오면 알리지 않는다 — 정상 부팅마다 다시 불러오면 안 된다', async () => {
        const { mod, observer } = await loadFirebase();
        const listener = vi.fn();
        mod.onAppCheckRecovered(listener);

        observer.next();
        expect(listener).not.toHaveBeenCalled();
    });

    it('토큰 교환의 HTTP 상태를 함께 남기고, 풀린 막힘은 잠시 동안만 돌려준다', async () => {
        const { mod, observer } = await loadFirebase();
        vi.spyOn(console, 'warn').mockImplementation(() => { });
        vi.useFakeTimers();
        try {
            observer.error({ code: 'appCheck/initial-throttle', customData: { httpStatus: 503 } });
            expect(mod.getAppCheckBlock()).toMatchObject({ code: 'appCheck/initial-throttle', httpStatus: 503 });
            expect(mod.getRecentlyResolvedAppCheckBlock(60_000)).toBeNull();

            observer.next();
            expect(mod.getRecentlyResolvedAppCheckBlock(60_000)).toMatchObject({ code: 'appCheck/initial-throttle', httpStatus: 503 });

            vi.advanceTimersByTime(60_001);
            expect(mod.getRecentlyResolvedAppCheckBlock(60_000)).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('HTTP 상태가 없는 오류(recaptcha-error)는 httpStatus를 남기지 않는다', async () => {
        const { mod, observer } = await loadFirebase();
        vi.spyOn(console, 'warn').mockImplementation(() => { });

        observer.error({ code: 'appCheck/recaptcha-error' });
        expect(mod.getAppCheckBlock()).not.toHaveProperty('httpStatus');
    });

    it('구독을 해제하면 더 이상 알리지 않는다', async () => {
        const { mod, observer } = await loadFirebase();
        const listener = vi.fn();
        const unsubscribe = mod.onAppCheckRecovered(listener);
        unsubscribe();
        vi.spyOn(console, 'warn').mockImplementation(() => { });

        observer.error({ code: 'appCheck/recaptcha-error' });
        observer.next();
        expect(listener).not.toHaveBeenCalled();
    });
});
