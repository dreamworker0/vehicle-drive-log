/**
 * syncDriveLogKmQuickDrive.test — 운행일지 트리거가 '바로 운행' 예약 맞춤을 언제 부르는가
 *
 * 옮기는 규칙 자체는 quickDriveReservation.test가 본다. 여기서는 연결만 고정한다:
 *  (1) 생성 트리거는 km 가드보다 앞에서 부른다 — 도착 km가 없는 일지도 캘린더는 맞춰야 한다.
 *  (2) 수정 트리거는 날짜·시각이 바뀐 수정에서만 부른다 — km만 고친 수정마다 예약을 읽지 않게.
 */

const mockAlign = jest.fn(async (..._a: unknown[]) => 'skipped');
jest.mock('../services/driveLog/quickDriveReservation', () => ({
    alignQuickDriveReservation: (...a: unknown[]) => mockAlign(...a),
    driveSlotChanged: jest.requireActual('../services/driveLog/quickDriveReservation').driveSlotChanged,
}));

const mockApplyDriveLogHipassDelta = jest.fn(async () => undefined);
const mockStatsOnCreate = jest.fn(async () => undefined);

jest.mock('../services/hipass/applyBalanceDelta', () => ({
    applyDriveLogHipassDelta: (...a: unknown[]) => mockApplyDriveLogHipassDelta(...(a as [])),
    // 순수 함수는 진짜를 쓴다 — 모킹하면 delta 계산과 필드 소실 판정이 검사에서 빠진다.
    // (여기서 빠뜨리면 undefined 호출이 던져지고 트리거의 바깥 catch가 삼켜,
    //  "호출 0회"로 조용히 실패한다. 실제로 그렇게 한 번 깨졌다.)
    usedAmountOf: jest.requireActual('../services/hipass/applyBalanceDelta').usedAmountOf,
    hipassFieldsDropped: jest.requireActual('../services/hipass/applyBalanceDelta').hipassFieldsDropped,
    eventDedupeKey: jest.requireActual('../services/hipass/applyBalanceDelta').eventDedupeKey,
}));

jest.mock('firebase-functions/v2/firestore', () => ({
    onDocumentCreated: (_o: unknown, h: unknown) => h,
    onDocumentUpdated: (_o: unknown, h: unknown) => h,
    onDocumentDeleted: (_o: unknown, h: unknown) => h,
}));

const mockVehicleUpdate = jest.fn(async () => undefined);
jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: () => ({
            doc: () => ({
                get: async () => ({ exists: false, data: () => undefined }),
                update: mockVehicleUpdate,
            }),
            where: function () { return this; },
            orderBy: function () { return this; },
            limit: function () { return this; },
            get: async () => ({ empty: true, docs: [], size: 0 }),
        }),
        batch: () => ({ update: jest.fn(), delete: jest.fn(), commit: jest.fn(async () => undefined) }),
    }),
    FieldValue: {
        increment: (n: number) => ({ __increment: n }),
        serverTimestamp: () => 'SERVER_TS',
    },
}));

jest.mock('../services/statistics/updateAggregatedStats', () => ({
    handleStatsOnCreate: (...a: unknown[]) => mockStatsOnCreate(...(a as [])),
    handleStatsOnUpdate: jest.fn(async () => undefined),
    handleStatsOnDelete: jest.fn(async () => undefined),
}));
jest.mock('../core/sentry', () => ({ captureError: jest.fn() }));
// 해지 기관 가드는 orgRetirement.test.ts가 따로 검증한다 — 여기서는 정상 기관으로 고정한다.
const mockIsOrgRetired = jest.fn(async (_orgId: unknown) => false);
jest.mock('../utils/orgRetirement', () => ({ isOrgRetired: (orgId: unknown) => mockIsOrgRetired(orgId) }));
jest.mock('../utils/helpers', () => ({
    recordHeartbeat: jest.fn(async () => undefined),
    log: jest.fn(),
}));

import { onDriveLogCreated, onDriveLogUpdated } from '../handlers/triggers/syncDriveLogKm';

const call = (fn: unknown, event: object) => (fn as (e: unknown) => Promise<void>)({ id: 'evt-1', ...event });

const kst = (s: string) => new Date(s.replace(' ', 'T') + ':00+09:00');
const log = (over: Record<string, unknown> = {}) => ({
    organizationId: 'org-A',
    vehicleId: 'v1',
    reservationId: 'r1',
    timestamp: kst('2026-12-08 18:00'),
    startTime: '11:00',
    endTime: '18:00',
    startKm: 100,
    endKm: 150,
    ...over,
});

beforeEach(() => mockAlign.mockClear());

describe('onDriveLogCreated', () => {
    it('새 일지마다 바로 운행 예약 맞춤을 부른다', async () => {
        await call(onDriveLogCreated, { data: { data: () => log() }, params: { logId: 'd1' } });
        expect(mockAlign).toHaveBeenCalledWith('onDriveLogCreated', 'd1', expect.objectContaining({ reservationId: 'r1' }));
    });

    it('도착 km가 없어 조기 반환되는 일지에서도 부른다', async () => {
        await call(onDriveLogCreated, { data: { data: () => log({ endKm: undefined }) }, params: { logId: 'd1' } });
        expect(mockAlign).toHaveBeenCalledTimes(1);
    });
});

describe('onDriveLogUpdated', () => {
    const update = (before: object, after: object) => call(onDriveLogUpdated, {
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: { update: jest.fn(async () => undefined) } },
        },
        params: { logId: 'd1' },
    });

    it('날짜를 고친 수정이면 부른다', async () => {
        await update(log(), log({ timestamp: kst('2026-12-07 18:00') }));
        expect(mockAlign).toHaveBeenCalledWith('onDriveLogUpdated', 'd1', expect.objectContaining({ reservationId: 'r1' }));
    });

    it('km만 고친 수정이면 부르지 않는다', async () => {
        await update(log(), log({ endKm: 160 }));
        expect(mockAlign).not.toHaveBeenCalled();
    });
});
