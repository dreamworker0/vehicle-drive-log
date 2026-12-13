// ── onCall / HttpsError 캡처를 위한 Mock ──
let capturedHandler: any;

class MockHttpsError extends Error {
    code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_options: any, handler: any) => {
        capturedHandler = handler;
    },
    HttpsError: MockHttpsError,
}));

// 사람당 시간 한도(2026-12-13 보안 점검 보통 7) — 카운터는 따로 테스트한다(rateLimit.test)
const mockCheckRateLimitByUid = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock('../utils/rateLimit', () => ({ checkRateLimitByUid: (...a: unknown[]) => mockCheckRateLimitByUid(...a) }));
jest.mock('../utils/constants', () => ({ getRateLimits: async () => ({ max: 500, windowSec: 3600 }) }));
// ── Firestore Mock ──
const mockTransactionGet = jest.fn();
const mockTransactionSet = jest.fn();
const mockTransactionUpdate = jest.fn().mockResolvedValue(undefined);
const mockTransaction = {
    get: mockTransactionGet,
    set: mockTransactionSet,
    update: mockTransactionUpdate,
};
const mockRunTransaction = jest.fn(async (fn: (t: any) => Promise<any>) => fn(mockTransaction));
const mockWhere = jest.fn().mockReturnThis();
const mockDoc = jest.fn(() => ({ id: 'new-reservation-id' }));
const mockCollectionRef = {
    doc: mockDoc,
    where: mockWhere,
};
const mockCollection = jest.fn(() => mockCollectionRef);

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: mockCollection,
        runTransaction: mockRunTransaction,
    }),
    FieldValue: {
        serverTimestamp: jest.fn(() => 'mock-timestamp'),
    },
}));

// 모듈 로드 (이 시점에서 capturedHandler가 설정됨)
require("../handlers/callable/createReservationSafe");

describe('createReservationSafe', () => {
    const validRequest = {
        auth: { uid: 'user1', token: { orgId: 'org1' } },
        data: {
            organizationId: 'org1',
            vehicleId: 'v1',
            vehicleName: '소나타',
            reservedByUid: 'user1',
            reservedByName: '홍길동',
            date: '2026-03-05',
            startTime: '09:00',
            endTime: '12:00',
            purpose: '업무',
            destination: '서울역',
        },
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        // jest.spyOn(console, 'error').mockImplementation();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('인증 없이 호출하면 unauthenticated 에러를 던진다', async () => {
        const request = { ...validRequest, auth: null };
        await expect(capturedHandler(request)).rejects.toThrow('로그인이 필요합니다.');
    });

    it('필수 필드가 누락되면 invalid-argument 에러를 던진다', async () => {
        const request = {
            auth: { uid: 'user1', token: { orgId: 'org1' } },
            data: { organizationId: 'org1' },
        };
        await expect(capturedHandler(request)).rejects.toThrow('필수입니다');
    });

    it('시작 시간이 종료 시간보다 늦으면 에러를 던진다', async () => {
        const request = {
            ...validRequest,
            data: { ...validRequest.data, startTime: '14:00', endTime: '12:00' },
        };
        await expect(capturedHandler(request)).rejects.toThrow('시작 시간은 종료 시간보다 빨라야');
    });

    it('겹치는 예약이 없으면 정상 생성한다', async () => {
        // 차량(1st get)·org(2nd get)·예약쿼리(3rd get)를 겸하는 스냅샷: 차량 org 검증 통과
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [] });

        const result = await capturedHandler(validRequest);

        expect(result).toEqual({ success: true, reservationId: 'new-reservation-id' });
        expect(mockTransactionSet).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                organizationId: 'org1',
                vehicleId: 'v1',
                date: '2026-03-05',
                status: 'reserved',
            })
        );
    });

    it('화면이 보낸 값을 빠짐없이 코어로 넘긴다 — 구조분해 목록에서 빠지면 조용히 버려진다', async () => {
        // 실제로 그런 일이 있었다. `isQuickDrive`가 이 목록에 없어 줄곧 버려졌고,
        // 서비스 대시보드의 '바로 운행' 지표가 사실상 0이었다. 코어를 직접 부르는 테스트는
        // 이 경계를 지나지 않으므로 그 회귀를 잡지 못한다 — 여기서 통째로 고정한다.
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [] });

        await capturedHandler({
            ...validRequest,
            data: {
                ...validRequest.data,
                routeDistance: 12.3,
                routeDuration: 45,
                routeTollFee: 1500,
                groupId: 'g1',
                source: 'recommendation',
                passengerUids: ['emp1'],
                passengerNames: ['황직원', '박이용'],
                passengerCount: 2,
            },
        });

        expect(mockTransactionSet).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                routeDistance: 12.3,
                routeDuration: 45,
                routeTollFee: 1500,
                groupId: 'g1',
                source: 'recommendation',
                passengerUids: ['emp1'],
                passengerNames: ['황직원', '박이용'],
                passengerCount: 2,
            }),
        );
    });

    it('바로 운행 표시도 코어로 넘긴다 (다일·추천과는 함께 올 수 없어 따로 본다)', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        jest.setSystemTime(new Date('2026-03-05T00:02:00Z')); // KST 09:02 — validRequest의 09:00 출발
        try {
            mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [] });

            await capturedHandler({ ...validRequest, data: { ...validRequest.data, isQuickDrive: true } });

            expect(mockTransactionSet).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ isQuickDrive: true }),
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('시간이 겹치는 예약이 있으면 already-exists 에러를 던진다', async () => {
        const existingReservation = {
            data: () => ({
                status: 'reserved',
                startTime: '10:00',
                endTime: '11:00',
            }),
        };
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [existingReservation] });

        await expect(capturedHandler(validRequest)).rejects.toThrow('이미 예약되어 있습니다');
    });

    it('취소된 예약과는 시간이 겹쳐도 정상 생성한다', async () => {
        const cancelledReservation = {
            data: () => ({
                status: 'cancelled',
                startTime: '10:00',
                endTime: '11:00',
            }),
        };
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [cancelledReservation] });

        const result = await capturedHandler(validRequest);

        expect(result).toEqual({ success: true, reservationId: 'new-reservation-id' });
    });

    it('완료된 예약과는 시간이 겹쳐도 정상 생성한다', async () => {
        const completedReservation = {
            data: () => ({
                status: 'completed',
                startTime: '10:00',
                endTime: '11:00',
                actualStartTime: '07:00',
                actualEndTime: '08:00',
            }),
        };
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org1' }), docs: [completedReservation] });

        const result = await capturedHandler(validRequest);

        expect(result).toEqual({ success: true, reservationId: 'new-reservation-id' });
    });

    it('차량이 다른 기관 소속이면 permission-denied를 던진다 (교차 테넌트 차단 — 감사 N3)', async () => {
        // 차량 문서(1st get)가 호출자(org1)와 다른 기관 소속으로 조회됨
        mockTransactionGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org-OTHER' }), docs: [] });

        await expect(capturedHandler(validRequest)).rejects.toThrow('자기 기관의 차량만');
        expect(mockTransactionSet).not.toHaveBeenCalled();
        expect(mockTransactionUpdate).not.toHaveBeenCalled();
    });

    describe('차량별 사용 가능 직원 제한 (allowedUserIds)', () => {
        it('허용 목록에 없는 직원이 예약하면 permission-denied를 던진다', async () => {
            mockTransactionGet.mockResolvedValue({
                exists: true,
                data: () => ({ organizationId: 'org1', allowedUserIds: ['other-user'] }),
                docs: [],
            });

            await expect(capturedHandler(validRequest)).rejects.toThrow('지정된 직원만');
            expect(mockTransactionSet).not.toHaveBeenCalled();
        });

        it('허용 목록에 포함된 직원은 정상 생성한다', async () => {
            mockTransactionGet.mockResolvedValue({
                exists: true,
                data: () => ({ organizationId: 'org1', allowedUserIds: ['user1', 'other-user'] }),
                docs: [],
            });

            const result = await capturedHandler(validRequest);
            expect(result).toEqual({ success: true, reservationId: 'new-reservation-id' });
        });

        it('admin도 허용 목록에 없으면 permission-denied를 던진다 (역할 예외 없음)', async () => {
            mockTransactionGet.mockResolvedValue({
                exists: true,
                data: () => ({ organizationId: 'org1', allowedUserIds: ['other-user'] }),
                docs: [],
            });
            const adminRequest = {
                ...validRequest,
                auth: { uid: 'admin-uid', token: { orgId: 'org1', role: 'admin' } },
            };

            await expect(capturedHandler(adminRequest)).rejects.toThrow('지정된 직원만');
            expect(mockTransactionSet).not.toHaveBeenCalled();
        });

        it('allowedUserIds가 빈 배열이면 전체 허용으로 정상 생성한다', async () => {
            mockTransactionGet.mockResolvedValue({
                exists: true,
                data: () => ({ organizationId: 'org1', allowedUserIds: [] }),
                docs: [],
            });

            const result = await capturedHandler(validRequest);
            expect(result).toEqual({ success: true, reservationId: 'new-reservation-id' });
        });
    });
});
