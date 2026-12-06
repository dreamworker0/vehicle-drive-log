/**
 * 접근 거부 안내가 App Check 차단 원인별로 갈리고, 차단이 풀리면 화면을 복구하는지 검증한다.
 *
 * 2026-12-07: 한 기관 관리자 PC에서 월요일 아침마다 reCAPTCHA 연결이 실패했다
 * (`appCheck/recaptcha-error`, JAVASCRIPT-REACT-6Y·64). 이 오류는 연결이 살아나면 SDK가 저절로
 * 푸는데, 앱은 재시도를 다 써서 데이터를 비운 채 초대 코드 화면에 멈춰 있었다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Block = { code: string; at: number; httpStatus?: number };
type RecoveryListener = (resolved: Block) => void;

const mocks = vi.hoisted(() => ({
    block: null as { code: string; at: number; httpStatus?: number } | null,
    recentlyResolved: null as { code: string; at: number; httpStatus?: number } | null,
    listeners: new Set<(resolved: { code: string; at: number; httpStatus?: number }) => void>(),
}));

vi.mock('../../lib/firebase', () => ({
    getAppCheckBlock: () => mocks.block,
    getRecentlyResolvedAppCheckBlock: () => mocks.recentlyResolved,
    onAppCheckRecovered: vi.fn((listener: RecoveryListener) => {
        mocks.listeners.add(listener);
        return () => { mocks.listeners.delete(listener); };
    }),
}));
vi.mock('../../lib/sentry', () => ({
    captureError: vi.fn(),
    captureWarning: vi.fn(),
}));
vi.mock('../../lib/browserNav', () => ({
    reloadPage: vi.fn(),
}));

import { notifyAccessDenied, __resetAccessDeniedForTest } from '../../lib/authSession/accessDenied';
import { onAppCheckRecovered } from '../../lib/firebase';
import { captureError, captureWarning } from '../../lib/sentry';
import { reloadPage } from '../../lib/browserNav';
import { useToastStore } from '../../store/useToastStore';

/** 막혔던 토큰이 다시 나온 순간을 재현한다(lib/firebase의 onTokenChanged next). */
function recover() {
    const resolved = mocks.block!;
    mocks.block = null;
    mocks.recentlyResolved = resolved;
    for (const listener of [...mocks.listeners]) listener(resolved);
}

const messages = () => useToastStore.getState().toasts.map(t => t.message).join(' | ');
const manualReloadToast = () => useToastStore.getState().toasts.find(t => t.actionLabel === '새로고침');

describe('notifyAccessDenied — App Check 차단 원인별 안내와 자동 복구', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.block = null;
        mocks.recentlyResolved = null;
        mocks.listeners.clear();
        sessionStorage.clear();
        useToastStore.setState({ toasts: [] });
        __resetAccessDeniedForTest();
    });

    afterEach(() => {
        vi.useRealTimers();
        useToastStore.setState({ toasts: [] });
    });

    it('App Check가 정상이면 기존 안내만 내고 복구 대기를 걸지 않는다', () => {
        notifyAccessDenied('user', '데이터 접근 권한이 없습니다.', 'error');

        expect(messages()).toContain('데이터 접근 권한이 없습니다.');
        expect(onAppCheckRecovered).not.toHaveBeenCalled();
        expect(captureError).not.toHaveBeenCalled();
    });

    it('reCAPTCHA 연결 실패면 연결을 확인하라고 하고, 새로고침이 소용없다고 하지 않는다', () => {
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() };
        notifyAccessDenied('user', '기존 안내', 'error');

        expect(messages()).toContain('인터넷 연결을 확인해 주세요');
        expect(messages()).not.toContain('새로고침으로는 해결되지 않으니');
        expect(captureError).toHaveBeenCalledTimes(1);
        expect(vi.mocked(captureError).mock.calls[0][1]).toMatchObject({ appCheckCode: 'appCheck/recaptcha-error', scope: 'user', alreadyResolved: false });
    });

    it('403으로 거부된 24시간 잠금이면 새로고침으로 풀리지 않는다는 안내를 유지한다', () => {
        mocks.block = { code: 'appCheck/throttled', at: Date.now(), httpStatus: 403 };
        notifyAccessDenied('org', '기존 안내', 'warning');

        expect(messages()).toContain('새로고침으로는 해결되지 않으니');
    });

    it('HTTP 상태를 모르는 throttled는 보수적으로 24시간 잠금으로 안내한다', () => {
        mocks.block = { code: 'appCheck/throttled', at: Date.now() };
        notifyAccessDenied('org', '기존 안내', 'warning');

        expect(messages()).toContain('새로고침으로는 해결되지 않으니');
    });

    it('5xx 일시 오류의 initial-throttle은 하루 잠금이 아니므로 연결 안내를 낸다', () => {
        mocks.block = { code: 'appCheck/initial-throttle', at: Date.now(), httpStatus: 503 };
        notifyAccessDenied('user', '기존 안내', 'error');

        expect(messages()).not.toContain('새로고침으로는 해결되지 않으니');
        expect(messages()).toContain('인터넷 연결을 확인해 주세요');
    });

    it('사용자 데이터까지 막혔다가 풀리면 복구를 알리고 계측한 뒤 화면을 한 번 다시 불러온다', () => {
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() - 30_000 };
        notifyAccessDenied('user', '기존 안내', 'error');

        recover();
        expect(messages()).toContain('화면을 다시 불러옵니다');
        expect(captureWarning).toHaveBeenCalledTimes(1);
        expect(vi.mocked(captureWarning).mock.calls[0][1]).toMatchObject({ appCheckCode: 'appCheck/recaptcha-error' });
        expect((vi.mocked(captureWarning).mock.calls[0][1] as { blockedForMs: number }).blockedForMs).toBeGreaterThanOrEqual(30_000);

        // 안내를 읽을 틈을 두고 다시 불러온다
        expect(reloadPage).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1500);
        expect(reloadPage).toHaveBeenCalledTimes(1);
    });

    it('기관 데이터만 막혔다면 작성 중인 입력을 지키려고 묻지 않고 다시 불러오지 않는다', () => {
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() };
        notifyAccessDenied('org', '기존 안내', 'warning');

        recover();
        vi.advanceTimersByTime(5000);
        expect(reloadPage).not.toHaveBeenCalled();
        expect(manualReloadToast()).toBeDefined();
    });

    it('같은 세션에서 거부가 여러 번 나도 복구 대기와 다시 불러오기는 한 번이다', () => {
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() };
        notifyAccessDenied('org', '기존 안내', 'warning');
        notifyAccessDenied('user', '기존 안내', 'error');
        notifyAccessDenied('user', '기존 안내', 'error');

        expect(onAppCheckRecovered).toHaveBeenCalledTimes(1);
        expect(captureError).toHaveBeenCalledTimes(1);

        recover();
        vi.advanceTimersByTime(1500);
        expect(reloadPage).toHaveBeenCalledTimes(1);
        expect(mocks.listeners.size).toBe(0);
    });

    it('재시도가 거부된 사이에 막힘이 이미 풀렸으면 기다리지 않고 바로 복구한다', () => {
        // 토큰 없이 나간 마지막 재시도의 거부 응답이, 토큰이 다시 나온 뒤에 도착한 경우
        mocks.recentlyResolved = { code: 'appCheck/recaptcha-error', at: Date.now() - 10_000 };
        notifyAccessDenied('user', '기존 안내', 'error');

        expect(messages()).not.toContain('기존 안내');
        expect(vi.mocked(captureError).mock.calls[0][1]).toMatchObject({ alreadyResolved: true });
        vi.advanceTimersByTime(1500);
        expect(reloadPage).toHaveBeenCalledTimes(1);

        // 뒤이어 도착한 거부가 다시 불러오기를 겹쳐 걸지 않는다
        notifyAccessDenied('org', '기존 안내', 'warning');
        vi.advanceTimersByTime(5000);
        expect(reloadPage).toHaveBeenCalledTimes(1);
    });

    it('방금 자동으로 다시 불러온 뒤 또 풀리면 되풀이하지 않고 새로고침 단추만 보여 준다', () => {
        sessionStorage.setItem('appCheckAutoReloadAt', String(Date.now() - 30_000));
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() };
        notifyAccessDenied('user', '기존 안내', 'error');

        recover();
        vi.advanceTimersByTime(5000);
        expect(reloadPage).not.toHaveBeenCalled();
        expect(manualReloadToast()).toBeDefined();
        expect(captureWarning).not.toHaveBeenCalled();
    });

    it('자동으로 다시 불러온 지 오래됐으면 다시 불러온다', () => {
        sessionStorage.setItem('appCheckAutoReloadAt', String(Date.now() - 3 * 60_000));
        mocks.block = { code: 'appCheck/recaptcha-error', at: Date.now() };
        notifyAccessDenied('user', '기존 안내', 'error');

        recover();
        vi.advanceTimersByTime(1500);
        expect(reloadPage).toHaveBeenCalledTimes(1);
    });
});
