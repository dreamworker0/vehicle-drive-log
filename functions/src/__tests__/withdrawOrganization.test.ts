/**
 * withdrawOrganization.test.ts
 * - 기관 자발적 서비스 해지 onCall 함수 단위 테스트
 * - Firebase Admin Firestore는 mock 처리
 */

const mockCallerGet = jest.fn();
const mockOrgGet = jest.fn();
const mockUsersWhereGet = jest.fn();
const mockBatchDelete = jest.fn();
const mockBatchUpdate = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: jest.fn((name: string) => {
            if (name === 'organizations') {
                return { doc: jest.fn(() => ({ get: mockOrgGet })) };
            }
            // users
            return {
                doc: jest.fn(() => ({ get: mockCallerGet })),
                where: jest.fn(() => ({ get: mockUsersWhereGet })),
            };
        }),
        batch: jest.fn(() => ({
            delete: mockBatchDelete,
            update: mockBatchUpdate,
            commit: mockBatchCommit,
        })),
    }),
    FieldValue: { serverTimestamp: jest.fn(() => 'SERVER_TIMESTAMP') },
}));

const mockRevoke = jest.fn((_uid: string) => Promise.resolve());
jest.mock('firebase-admin/auth', () => ({
    getAuth: () => ({ revokeRefreshTokens: (uid: string) => mockRevoke(uid) }),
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

import { withdrawOrganization } from "../handlers/callable/withdrawOrganization";

const handler = withdrawOrganization as unknown as (req: Record<string, unknown>) => Promise<unknown>;

const validData = { organizationId: 'org1', reason: 'no_longer_needed' };

const userDoc = (id: string, role = 'employee') => ({ id, ref: id, data: () => ({ role, organizationId: 'org1' }) });

describe('withdrawOrganization — 기관 서비스 해지', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockBatchCommit.mockResolvedValue(undefined);
    });

    it('인증이 없으면 unauthenticated 에러를 던진다', async () => {
        const req = { auth: null, data: validData };
        await expect(handler(req)).rejects.toMatchObject({ code: 'unauthenticated' });
    });

    it('organizationId가 없으면 invalid-argument 에러를 던진다', async () => {
        const req = { auth: { uid: 'caller-uid' }, data: { reason: 'no_longer_needed' } };
        await expect(handler(req)).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('사유가 유효하지 않으면 invalid-argument 에러를 던진다', async () => {
        const req = { auth: { uid: 'caller-uid' }, data: { organizationId: 'org1', reason: 'bogus' } };
        await expect(handler(req)).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('호출자가 admin이 아니면 permission-denied 에러를 던진다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'employee', organizationId: 'org1' }) });
        const req = { auth: { uid: 'caller-uid' }, data: validData };
        await expect(handler(req)).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('다른 기관을 해지하려 하면 permission-denied 에러를 던진다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org2' }) });
        const req = { auth: { uid: 'caller-uid' }, data: validData };
        await expect(handler(req)).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('기관이 존재하지 않으면 not-found 에러를 던진다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: false, data: () => null });
        const req = { auth: { uid: 'caller-uid' }, data: validData };
        await expect(handler(req)).rejects.toMatchObject({ code: 'not-found' });
    });

    it('이미 해지된 기관이면 failed-precondition 에러를 던진다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: 'deleted' }) });
        const req = { auth: { uid: 'caller-uid' }, data: validData };
        await expect(handler(req)).rejects.toMatchObject({ code: 'failed-precondition' });
    });

    it('정상 처리: 직원 문서를 삭제하고 status=deleted, deletedBy=admin으로 갱신한다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: 'approved' }) });
        mockUsersWhereGet.mockResolvedValueOnce({ docs: [userDoc('u1'), userDoc('u2')], size: 2 });

        const req = { auth: { uid: 'caller-uid' }, data: validData };
        const result = await handler(req);

        expect(result).toEqual({ success: true });
        expect(mockBatchDelete).toHaveBeenCalledTimes(2);
        // 발급된 로그인 토큰을 바로 무효화한다 — 클레임은 비워져도 ID 토큰은 만료까지 옛 권한을 든다
        expect(mockRevoke).toHaveBeenCalledWith('u1');
        expect(mockRevoke).toHaveBeenCalledWith('u2');
        expect(mockBatchUpdate).toHaveBeenCalledWith(expect.anything(), {
            status: 'deleted',
            deletedAt: 'SERVER_TIMESTAMP',
            deletedBy: 'admin',
            withdrawReason: 'no_longer_needed',
        });
        expect(mockBatchCommit).toHaveBeenCalled();
    });

    it("사유가 'other'이면 withdrawReasonDetail을 저장한다", async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: 'approved' }) });
        mockUsersWhereGet.mockResolvedValueOnce({ docs: [], size: 0 });

        const req = { auth: { uid: 'caller-uid' }, data: { organizationId: 'org1', reason: 'other', reasonDetail: '  예산 문제  ' } };
        const result = await handler(req);

        expect(result).toEqual({ success: true });
        expect(mockBatchUpdate).toHaveBeenCalledWith(expect.anything(), {
            status: 'deleted',
            deletedAt: 'SERVER_TIMESTAMP',
            deletedBy: 'admin',
            withdrawReason: 'other',
            withdrawReasonDetail: '예산 문제',
        });
    });

    it('토큰 무효화가 실패해도 해지는 끝난다 — 토큰은 1시간 안에 스스로 만료된다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: 'approved' }) });
        mockUsersWhereGet.mockResolvedValueOnce({ docs: [userDoc('u1')], size: 1 });
        mockRevoke.mockRejectedValueOnce(new Error('auth/user-not-found'));
        jest.spyOn(console, 'warn').mockImplementation(() => {});

        const result = await handler({ auth: { uid: 'caller-uid' }, data: validData });

        expect(result).toEqual({ success: true });
        expect(mockBatchCommit).toHaveBeenCalled();
    });

    it('기관에 소속된 운영자(superAdmin) 계정은 지우지 않고 토큰도 그대로 둔다', async () => {
        mockCallerGet.mockResolvedValueOnce({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        mockOrgGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: 'approved' }) });
        mockUsersWhereGet.mockResolvedValueOnce({
            docs: [userDoc('u1'), userDoc('sa1', 'superAdmin'), userDoc('caller-uid', 'admin')],
            size: 3,
        });

        const result = await handler({ auth: { uid: 'caller-uid' }, data: validData });

        expect(result).toEqual({ success: true });
        expect(mockBatchDelete).toHaveBeenCalledTimes(2);
        expect(mockBatchDelete).not.toHaveBeenCalledWith('sa1');
        expect(mockRevoke).toHaveBeenCalledWith('u1');
        expect(mockRevoke).toHaveBeenCalledWith('caller-uid');
        expect(mockRevoke).not.toHaveBeenCalledWith('sa1');
        expect(mockBatchCommit).toHaveBeenCalled();
    });
});
