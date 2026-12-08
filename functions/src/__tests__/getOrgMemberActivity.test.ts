/**
 * getOrgMemberActivity.test.ts
 * - 기관 멤버별 마지막 접속 시각 (Firebase Auth 로그인·토큰 갱신 중 늦은 값)
 * - 지키는 것: superAdmin만, 멤버 목록은 서버가 정함, 100명 넘는 기관도 나눠 조회, 계정 없으면 null
 */

const mockUsersGet = jest.fn();
const mockWhere = jest.fn();
const mockGetUsers = jest.fn();

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: jest.fn(() => ({
            where: (...args: unknown[]) => {
                mockWhere(...args);
                return { select: () => ({ get: mockUsersGet }) };
            },
        })),
    }),
}));
jest.mock('firebase-admin/auth', () => ({
    getAuth: () => ({ getUsers: (...args: unknown[]) => mockGetUsers(...args) }),
}));
jest.mock('../utils/helpers', () => ({
    requireSuperAdmin: (request: { auth?: { token?: { role?: string } } | null }) => {
        const { HttpsError } = jest.requireMock('firebase-functions/v2/https');
        if (!request.auth) throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
        if (request.auth.token?.role !== 'superAdmin') throw new HttpsError('permission-denied', '시스템 관리자만');
    },
    wrapHandler: (_name: string, handler: unknown) => handler,
}));
jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_opts: unknown, handler: (req: unknown) => unknown) => handler,
    HttpsError: class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    },
}));

import { getOrgMemberActivity, resolveLastActive } from '../handlers/callable/getOrgMemberActivity';

type Result = { lastActive: Record<string, string | null> };
const handler = getOrgMemberActivity as unknown as (req: Record<string, unknown>) => Promise<Result>;
const superAdmin = { uid: 'sa1', token: { role: 'superAdmin' } };
const call = (data: unknown, auth: unknown = superAdmin) => handler({ auth, data });

const members = (uids: string[]) => mockUsersGet.mockResolvedValueOnce({ docs: uids.map((id) => ({ id })) });
const authUser = (uid: string, lastSignInTime?: string, lastRefreshTime?: string) =>
    ({ uid, metadata: { lastSignInTime, lastRefreshTime } });

describe('resolveLastActive', () => {
    it('로그인보다 토큰 갱신이 늦으면 갱신 시각을 쓴다 — 로그인 상태로 계속 쓰는 앱', () => {
        expect(resolveLastActive(authUser('u', 'Sun, 07 Dec 2026 08:41:00 GMT', '2026-12-08T03:30:00.000Z') as never))
            .toBe('2026-12-08T03:30:00.000Z');
    });

    it('갱신 기록이 없으면 로그인 시각을 쓴다', () => {
        expect(resolveLastActive(authUser('u', 'Mon, 08 Dec 2026 00:21:00 GMT') as never))
            .toBe('2026-12-08T00:21:00.000Z');
    });

    it('둘 다 없으면 null', () => {
        expect(resolveLastActive(authUser('u') as never)).toBeNull();
        expect(resolveLastActive({ metadata: undefined } as never)).toBeNull();
    });
});

describe('getOrgMemberActivity', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetUsers.mockResolvedValue({ users: [], notFound: [] });
    });

    describe('권한·입력', () => {
        it('로그인하지 않으면 거부한다', async () => {
            await expect(call({ orgId: 'org1' }, null)).rejects.toMatchObject({ code: 'unauthenticated' });
        });

        it.each(['admin', 'employee', undefined])('role=%s는 거부한다 — 직원 접속 시각은 운영자만 본다', async (role) => {
            await expect(call({ orgId: 'org1' }, { uid: 'u1', token: { role } }))
                .rejects.toMatchObject({ code: 'permission-denied' });
            expect(mockUsersGet).not.toHaveBeenCalled();
        });

        it.each([undefined, '', 'org1/sub', '..', 123])('기관 ID %p는 거부한다', async (orgId) => {
            await expect(call({ orgId })).rejects.toMatchObject({ code: 'invalid-argument' });
        });
    });

    it('그 기관 멤버만 서버에서 골라 Auth 기록으로 마지막 접속을 돌려준다', async () => {
        members(['a', 'b']);
        mockGetUsers.mockResolvedValueOnce({
            users: [authUser('a', 'Sun, 07 Dec 2026 08:41:00 GMT', '2026-12-08T01:22:00.000Z')],
            notFound: [{ uid: 'b' }],
        });

        const res = await call({ orgId: 'org1' });

        expect(mockWhere).toHaveBeenCalledWith('organizationId', '==', 'org1');
        expect(mockGetUsers).toHaveBeenCalledWith([{ uid: 'a' }, { uid: 'b' }]);
        // Auth 계정이 없는 멤버(b)는 빠지지 않고 null로 남는다 — 화면에서 "기록 없음"
        expect(res).toEqual({ lastActive: { a: '2026-12-08T01:22:00.000Z', b: null } });
    });

    it('100명이 넘는 기관은 100명씩 나눠 조회한다 — getUsers 한도', async () => {
        const uids = Array.from({ length: 205 }, (_, i) => `u${i}`);
        members(uids);

        const res = await call({ orgId: 'big' });

        expect(mockGetUsers).toHaveBeenCalledTimes(3);
        expect(mockGetUsers.mock.calls.map(([ids]) => (ids as unknown[]).length)).toEqual([100, 100, 5]);
        expect(Object.keys(res.lastActive)).toHaveLength(205);
    });

    it('멤버가 없으면 Auth를 부르지 않고 빈 결과', async () => {
        members([]);
        await expect(call({ orgId: 'org1' })).resolves.toEqual({ lastActive: {} });
        expect(mockGetUsers).not.toHaveBeenCalled();
    });
});
