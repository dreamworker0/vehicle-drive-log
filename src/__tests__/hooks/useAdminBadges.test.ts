import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getDocs: vi.fn(),
    getCountFromServer: vi.fn(),
    captureError: vi.fn(),
    captureWarning: vi.fn(),
    refreshToken: vi.fn(),
    appCheckBlock: null as null | { code: string; at: number },
    recentlyResolved: null as null | { code: string; at: number },
    recoveryListeners: [] as Array<(b: { code: string; at: number }) => void>,
    currentUser: { uid: 'u1' } as unknown,
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn(() => ({})),
    query: vi.fn(() => ({})),
    where: vi.fn(() => ({})),
    getDocs: mocks.getDocs,
    getCountFromServer: mocks.getCountFromServer,
}));

vi.mock('../../lib/firebase', () => ({
    db: {},
    get auth() { return { currentUser: mocks.currentUser }; },
    getAppCheckBlock: () => mocks.appCheckBlock,
    getRecentlyResolvedAppCheckBlock: () => mocks.recentlyResolved,
    onAppCheckRecovered: (fn: (b: { code: string; at: number }) => void) => {
        mocks.recoveryListeners.push(fn);
        return () => { mocks.recoveryListeners = mocks.recoveryListeners.filter(l => l !== fn); };
    },
}));

vi.mock('../../lib/sentry', () => ({
    captureError: mocks.captureError,
    captureWarning: mocks.captureWarning,
}));

vi.mock('../../lib/tokenRefresh', () => ({ refreshToken: mocks.refreshToken }));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ userData: { organizationId: 'org1' } }),
}));

// 캐시는 매번 원본을 부른다 — 다시 세기가 실제로 다시 읽는지 보려는 것이다
vi.mock('../../lib/firestore/cache', () => ({
    cachedQuery: (_key: string, fn: () => Promise<unknown>) => fn(),
}));

import useAdminBadges from '../../hooks/useAdminBadges';

const unauthenticated = Object.assign(new Error('Missing or invalid authentication.'), {
    name: 'FirebaseError',
    code: 'unauthenticated',
});

const docs = (n: number) => ({ docs: Array.from({ length: n }, () => ({ data: () => ({}) })) });
const count = (n: number) => ({ data: () => ({ count: n }) });

function succeedOnce() {
    mocks.getDocs.mockResolvedValueOnce(docs(3)).mockResolvedValueOnce(docs(2));
    mocks.getCountFromServer.mockResolvedValueOnce(count(7)).mockResolvedValueOnce(count(1));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDocs.mockReset();
    mocks.getCountFromServer.mockReset();
    mocks.refreshToken.mockResolvedValue(undefined);
    mocks.appCheckBlock = null;
    mocks.recentlyResolved = null;
    mocks.recoveryListeners = [];
    mocks.currentUser = { uid: 'u1' };
});

describe('useAdminBadges — 인증이 잠깐 막힌 경우 (JAVASCRIPT-REACT-70)', () => {
    it('정상이면 네 숫자를 센다', async () => {
        succeedOnce();
        const { result } = renderHook(() => useAdminBadges());
        await waitFor(() => expect(result.current.employeeCount).toBe(7));
        expect(result.current).toEqual({ vehicleCount: 3, employeeCount: 7, hipassCount: 1, reservationCount: 2 });
    });

    it('App Check가 막혀 거절되면 보고하지 않고, 풀리는 순간 다시 센다', async () => {
        mocks.appCheckBlock = { code: 'appCheck/recaptcha-error', at: Date.now() };
        mocks.getDocs.mockResolvedValueOnce(docs(3));
        mocks.getCountFromServer.mockRejectedValueOnce(unauthenticated);

        const { result } = renderHook(() => useAdminBadges());
        await waitFor(() => expect(mocks.recoveryListeners).toHaveLength(1));
        expect(result.current.employeeCount).toBeNull();
        expect(mocks.captureError).not.toHaveBeenCalled();
        expect(mocks.captureWarning).not.toHaveBeenCalled();

        mocks.appCheckBlock = null;
        succeedOnce();
        await act(async () => { mocks.recoveryListeners[0]({ code: 'appCheck/recaptcha-error', at: 0 }); });
        await waitFor(() => expect(result.current.employeeCount).toBe(7));
        expect(mocks.captureError).not.toHaveBeenCalled();
    });

    it('토큰 만료면 토큰을 갱신하고 한 번 다시 센다', async () => {
        mocks.getDocs.mockResolvedValueOnce(docs(3));
        mocks.getCountFromServer.mockRejectedValueOnce(unauthenticated);
        succeedOnce();

        const { result } = renderHook(() => useAdminBadges());
        await waitFor(() => expect(result.current.employeeCount).toBe(7));
        expect(mocks.refreshToken).toHaveBeenCalledTimes(1);
        expect(mocks.captureError).not.toHaveBeenCalled();
        expect(mocks.captureWarning).not.toHaveBeenCalled();
    });

    it('다시 세도 거절되면 결함이 아니라 경고로만 남긴다', async () => {
        mocks.getDocs.mockResolvedValue(docs(3));
        mocks.getCountFromServer.mockRejectedValue(unauthenticated);

        const { result } = renderHook(() => useAdminBadges());
        await waitFor(() => expect(mocks.captureWarning).toHaveBeenCalledTimes(1));
        expect(mocks.captureError).not.toHaveBeenCalled();
        expect(mocks.captureWarning.mock.calls[0][1]).toMatchObject({ code: 'unauthenticated', isRetry: true });
        expect(result.current.employeeCount).toBeNull();
    });

    it('인증과 무관한 실패는 지금처럼 오류로 보고한다', async () => {
        const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
        mocks.getDocs.mockRejectedValue(denied);

        renderHook(() => useAdminBadges());
        await waitFor(() => expect(mocks.captureError).toHaveBeenCalledTimes(1));
        expect(mocks.captureError.mock.calls[0][1]).toMatchObject({ context: 'useAdminBadges.fetch', orgId: 'org1' });
        expect(mocks.refreshToken).not.toHaveBeenCalled();
    });

    it('화면을 떠나면 App Check 복구 기다림을 거둔다', async () => {
        mocks.appCheckBlock = { code: 'appCheck/recaptcha-error', at: Date.now() };
        mocks.getDocs.mockRejectedValueOnce(unauthenticated);

        const { unmount } = renderHook(() => useAdminBadges());
        await waitFor(() => expect(mocks.recoveryListeners).toHaveLength(1));
        unmount();
        expect(mocks.recoveryListeners).toHaveLength(0);
    });
});
