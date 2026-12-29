/**
 * getSponsoredOrgs.test.ts — 차량 지원 단체가 보는 지원 기관 목록
 *
 * 지키는 것: 지정된 기관의 관리자·직원만, 단체는 요청이 아니라 소속에서 정함, 기관 이름·차량 이름·번호 외에는
 * 내보내지 않음, 남의 기관 차량 id를 적어 넣어도 새지 않음
 */
jest.mock('../utils/rateLimit', () => ({ checkRateLimitByUid: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../utils/constants', () => ({ getRateLimits: jest.fn().mockResolvedValue({ max: 60, windowSec: 3600 }) }));
jest.mock('../core/sentry', () => ({ captureError: jest.fn(), flushSentry: jest.fn().mockResolvedValue(undefined) }));
jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));

type Data = Record<string, unknown>;
const mockOrgs: Record<string, Data> = {};
const mockVehicles: Record<string, Data> = {};
const mockWhere = jest.fn();
const mockGetAll = jest.fn(async (...args: unknown[]) =>
    (args.slice(0, -1) as Array<{ id: string }>).map(({ id }) => ({ id, data: () => mockVehicles[id] })));
jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => ({ id, get: async () => ({ data: () => (name === 'organizations' ? mockOrgs : mockVehicles)[id] }) }),
            where: (...args: unknown[]) => {
                mockWhere(...args);
                return { select: () => ({ get: async () => ({
                    docs: Object.entries(mockOrgs)
                        .filter(([, o]) => Array.isArray(o.vehicleSponsors) && o.vehicleSponsors.length > 0)
                        .map(([id, o]) => ({ id, data: () => o })),
                }) }) };
            },
        }),
        getAll: (...args: unknown[]) => mockGetAll(...args),
    }),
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

import { getSponsoredOrgs } from '../handlers/callable/getSponsoredOrgs';

const handler = getSponsoredOrgs as unknown as (req: Data) => Promise<{ orgs: unknown[] }>;
const call = (token: Data, data: unknown = null) => handler({ auth: { uid: 'u1', token }, data });
const viewer = { role: 'admin', orgId: 'sponsor' };
const pick = (vehicleIds: unknown, id = 'babo') => [{ id, vehicleIds }];

beforeEach(() => {
    jest.clearAllMocks();
    for (const store of [mockOrgs, mockVehicles]) for (const key of Object.keys(store)) delete store[key];
    mockOrgs.sponsor = { name: '재단', status: 'approved', actsAsSponsorId: 'babo' };
    mockVehicles.v1 = { organizationId: 'a', displayName: '스타리아', name: '현대', plateNumber: '12가1234', currentKm: 5 };
    mockVehicles.v2 = { organizationId: 'b', name: '레이', plateNumber: '34나5678' };
});

describe('getSponsoredOrgs', () => {
    it.each([
        ['지정되지 않은 기관의 직원', { role: 'employee', orgId: 'plain' }],
        ['지정되지 않은 기관의 관리자', { role: 'admin', orgId: 'plain' }],
        ['소속이 없는 관리자', { role: 'admin' }],
        ['지정된 기관이지만 역할이 없는 사용자', { orgId: 'sponsor' }],
        ['역할이 없는 사용자', {}],
    ])('%s는 거부한다', async (_label, token) => {
        mockOrgs.plain = { name: '보통기관', status: 'approved', actsAsSponsorId: '' };
        await expect(call(token)).rejects.toMatchObject({ code: 'permission-denied' });
        expect(mockWhere).not.toHaveBeenCalled();
    });

    it('지정된 기관의 직원도 관리자와 같은 목록을 본다', async () => {
        mockOrgs.a = { name: '가복지관', status: 'approved', vehicleSponsors: pick(['v1']) };
        const expected = await call(viewer);
        expect(expected.orgs).toHaveLength(1);
        await expect(call({ role: 'employee', orgId: 'sponsor' })).resolves.toEqual(expected);
    });

    it('해지된 지원 단체는 거부한다', async () => {
        mockOrgs.sponsor.status = 'deleted';
        await expect(call(viewer)).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('자기 단체를 고른 승인 기관만 이름순으로, 이름과 차량 이름·번호만 돌려준다', async () => {
        mockOrgs.b = { name: '나복지관', status: 'approved', inviteCode: 'SECRET', vehicleSponsors: pick(['v2']) };
        mockOrgs.a = { name: '가복지관', status: 'approved', address: '서울', vehicleSponsors: pick(['v1']) };
        mockOrgs.c = { name: '다른단체기관', status: 'approved', vehicleSponsors: pick(['v1'], 'other') };
        mockOrgs.d = { name: '해지기관', status: 'deleted', vehicleSponsors: pick(['v1']) };
        mockOrgs.e = { name: '차량없음', status: 'approved', vehicleSponsors: pick([]) };

        // 요청 본문으로 다른 단체를 지목해도 소용없다
        await expect(call(viewer, { sponsorId: 'other' })).resolves.toEqual({ orgs: [
            { name: '가복지관', vehicles: [{ name: '스타리아', plateNumber: '12가1234' }] },
            { name: '나복지관', vehicles: [{ name: '레이', plateNumber: '34나5678' }] },
            { name: '차량없음', vehicles: [] },
        ] });
    });

    it('남의 기관 차량·삭제된 차량·이상한 id는 내보내지 않는다', async () => {
        mockOrgs.a = { name: '가복지관', status: 'approved', vehicleSponsors: pick(['v2', 'gone', '', 'x/y', 3, 'v1', 'v1']) };
        await expect(call(viewer)).resolves.toEqual({ orgs: [
            { name: '가복지관', vehicles: [{ name: '스타리아', plateNumber: '12가1234' }] },
        ] });
    });

    it('한 기관이 차량 id를 많이 적어도 50개까지만 읽는다', async () => {
        mockOrgs.a = { name: '가복지관', status: 'approved', vehicleSponsors: pick(Array.from({ length: 200 }, (_, i) => `x${i}`)) };
        await call(viewer);
        expect(mockGetAll.mock.calls[0]).toHaveLength(51); // 문서 50 + 옵션 1
    });

    it('고른 기관이 없으면 차량을 읽지 않는다', async () => {
        await expect(call(viewer)).resolves.toEqual({ orgs: [] });
        expect(mockGetAll).not.toHaveBeenCalled();
    });
});
