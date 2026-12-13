/**
 * quickDriveReservation.test — '바로 운행' 예약을 운행일지의 실제 일정으로 옮기는 규칙
 *
 * 2026-12-09 장위종합사회복지관 신고: 8일 운행을 9일 아침 [바로 운행]으로 적었더니 일지는 8일인데
 * 예약·캘린더 일정은 9일 07:32~09:32에 남아 8일 캘린더가 비었다. 고정하는 것:
 *  (1) 바로 운행 예약은 일지의 날짜·출발·도착 시각으로 옮긴다.
 *  (2) 미리 잡은 예약·취소된 예약·다른 기관/차량의 예약·다일 그룹은 건드리지 않는다.
 *  (3) 이틀에 걸친 운행·시각이 이상한 일지는 옮기지 않는다(예약 문서 하나는 하루짜리).
 *  (4) 이미 같으면 쓰지 않는다 — 쓰면 예약 트리거가 캘린더를 헛되이 다시 고친다.
 *  (5) 실패해도 던지지 않는다 — km 동기화를 막으면 안 된다.
 */

const mockGet = jest.fn();
const mockUpdate = jest.fn(async (_d: unknown) => undefined);
const mockDoc = jest.fn((_id: string) => ({ get: mockGet, update: mockUpdate }));
/** 일지 작성자의 users 문서 — 예약자가 아닌 사람이 옮기려 할 때만 읽는다 */
const mockUserGet = jest.fn();

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: (name: string) => ({
            doc: (id: string) => (name === 'users' ? { get: () => mockUserGet(id) } : mockDoc(id)),
        }),
    }),
}));
const mockCapture = jest.fn();
jest.mock('../core/sentry', () => ({ captureError: (...a: unknown[]) => mockCapture(...a) }));
jest.mock('../utils/helpers', () => ({ log: jest.fn() }));

import { actualDriveSlot, alignQuickDriveReservation, driveSlotChanged } from '../services/driveLog/quickDriveReservation';

/** KST 'YYYY-MM-DD HH:MM'의 도착 시각 */
const kst = (s: string) => new Date(s.replace(' ', 'T') + ':00+09:00');

/** 장위 사례: 8일 11:00~18:00 운행, 9일 아침 바로 운행으로 기록 */
const log = (over: Record<string, unknown> = {}) => ({
    organizationId: 'org1',
    vehicleId: 'v1',
    reservationId: 'r1',
    createdByUid: 'u1',
    timestamp: { toDate: () => kst('2026-12-08 18:00') },
    startTime: '11:00',
    endTime: '18:00',
    ...over,
});

const reservation = (over: Record<string, unknown> = {}) => ({
    organizationId: 'org1',
    vehicleId: 'v1',
    isQuickDrive: true,
    reservedByUid: 'u1',
    status: 'completed',
    date: '2026-12-09',
    startTime: '07:32',
    endTime: '09:32',
    ...over,
});

const withReservation = (data: Record<string, unknown> | null) =>
    mockGet.mockResolvedValue({ exists: data !== null, data: () => data ?? undefined });

beforeEach(() => {
    mockGet.mockReset();
    mockUpdate.mockClear();
    mockDoc.mockClear();
    mockCapture.mockClear();
    mockUserGet.mockReset();
});

describe('actualDriveSlot', () => {
    it('도착 시각(KST)의 날짜와 출발·도착 시각을 읽는다', () => {
        expect(actualDriveSlot(log())).toEqual({ date: '2026-12-08', startTime: '11:00', endTime: '18:00' });
    });

    it('UTC로는 전날인 이른 아침 도착도 KST 날짜로 읽는다', () => {
        expect(actualDriveSlot(log({ timestamp: kst('2026-12-08 07:30'), startTime: '06:00', endTime: '07:30' })))
            .toEqual({ date: '2026-12-08', startTime: '06:00', endTime: '07:30' });
    });

    it('출발일이 도착일과 같으면 하루 운행으로 본다', () => {
        expect(actualDriveSlot(log({ startDate: '2026-12-08' }))).not.toBeNull();
    });

    it('이틀에 걸친 운행은 옮기지 않는다', () => {
        expect(actualDriveSlot(log({ startDate: '2026-12-07' }))).toBeNull();
    });

    it.each([
        ['시각 없음', { startTime: undefined }],
        ['형식이 다른 시각', { endTime: '6:00' }],
        ['도착이 출발보다 이름', { startTime: '18:00', endTime: '11:00' }],
        ['출발과 도착이 같음', { startTime: '11:00', endTime: '11:00' }],
        ['도착 시각 없음', { timestamp: undefined }],
    ])('%s → null', (_name, over) => {
        expect(actualDriveSlot(log(over))).toBeNull();
    });
});

describe('alignQuickDriveReservation', () => {
    it('바로 운행 예약을 일지의 날짜·시간으로 옮긴다 (장위 사례)', async () => {
        withReservation(reservation());
        await expect(alignQuickDriveReservation('t', 'log1', log())).resolves.toBe('moved');
        expect(mockDoc).toHaveBeenCalledWith('r1');
        // 스탬프(lastEditId)는 싣지 않는다 — 예약자에게 '다른 사람이 바꿨다' 알림이 가지 않게
        expect(mockUpdate).toHaveBeenCalledWith({ date: '2026-12-08', startTime: '11:00', endTime: '18:00' });
    });

    it.each(['in_progress', 'in_use', 'reserved'])('아직 %s이면 옮기면서 완료로 닫는다', async (status) => {
        // 완료 쓰기가 실패한 채 날짜만 지난날로 옮기면, 오늘 이후 예약만 읽는 화면 자가 치유가
        // 그 예약을 다시 찾지 못해 '운행 중'으로 영영 남는다.
        withReservation(reservation({ status }));
        await expect(alignQuickDriveReservation('t', 'log1', log())).resolves.toBe('moved');
        expect(mockUpdate).toHaveBeenCalledWith({ date: '2026-12-08', startTime: '11:00', endTime: '18:00', status: 'completed' });
    });

    it.each([
        ['미리 잡은 예약', { isQuickDrive: false }],
        ['바로 운행 표시 없음', { isQuickDrive: undefined }],
        ['취소된 예약', { status: 'cancelled' }],
        ['반려된 예약', { status: 'rejected' }],
        ['승인 대기 예약', { status: 'pending' }],
        ['다른 기관 예약', { organizationId: 'org2' }],
        ['다른 차량 예약', { vehicleId: 'v2' }],
        ['다일 그룹', { groupId: 'g1' }],
        ['반복 그룹', { recurringGroupId: 'rg1' }],
        ['이미 같은 일정', { date: '2026-12-08', startTime: '11:00', endTime: '18:00' }],
    ])('%s는 쓰지 않는다', async (_name, over) => {
        withReservation(reservation(over));
        await expect(alignQuickDriveReservation('t', 'log1', log())).resolves.toBe('skipped');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    // 2026-12-13 보안 점검 보통 4 — 동료의 바로 운행 예약 번호를 넣은 일지로 그 예약을 옮기던 구멍
    it('남의 바로 운행 예약은 옮기지 않는다', async () => {
        withReservation(reservation({ reservedByUid: 'victim' }));
        mockUserGet.mockResolvedValue({ exists: true, data: () => ({ role: 'employee', organizationId: 'org1' }) });
        await expect(alignQuickDriveReservation('t', 'log1', log({ createdByUid: 'attacker', driverUid: 'victim' }))).resolves.toBe('skipped');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('작성자가 없는 일지는 옮기지 않는다', async () => {
        withReservation(reservation());
        await expect(alignQuickDriveReservation('t', 'log1', log({ createdByUid: undefined }))).resolves.toBe('skipped');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('같은 기관 관리자가 쓴 일지는 직원의 예약도 옮긴다', async () => {
        withReservation(reservation({ reservedByUid: 'staff' }));
        mockUserGet.mockResolvedValue({ exists: true, data: () => ({ role: 'admin', organizationId: 'org1' }) });
        await expect(alignQuickDriveReservation('t', 'log1', log({ createdByUid: 'boss' }))).resolves.toBe('moved');
    });

    it('다른 기관 관리자는 옮기지 못한다', async () => {
        withReservation(reservation({ reservedByUid: 'staff' }));
        mockUserGet.mockResolvedValue({ exists: true, data: () => ({ role: 'admin', organizationId: 'org2' }) });
        await expect(alignQuickDriveReservation('t', 'log1', log({ createdByUid: 'boss' }))).resolves.toBe('skipped');
    });

    it('예약이 없는 일지는 예약을 읽지도 않는다', async () => {
        await expect(alignQuickDriveReservation('t', 'log1', log({ reservationId: null }))).resolves.toBe('skipped');
        expect(mockGet).not.toHaveBeenCalled();
    });

    it('이틀에 걸친 운행은 예약을 읽지도 않는다', async () => {
        await expect(alignQuickDriveReservation('t', 'log1', log({ startDate: '2026-12-07' }))).resolves.toBe('skipped');
        expect(mockGet).not.toHaveBeenCalled();
    });

    it('예약 문서가 없으면 넘어간다', async () => {
        withReservation(null);
        await expect(alignQuickDriveReservation('t', 'log1', log())).resolves.toBe('skipped');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('쓰기가 실패해도 던지지 않고 Sentry에 남긴다', async () => {
        withReservation(reservation());
        mockUpdate.mockRejectedValueOnce(new Error('boom'));
        await expect(alignQuickDriveReservation('t', 'log1', log())).resolves.toBe('skipped');
        expect(mockCapture).toHaveBeenCalledTimes(1);
    });
});

describe('driveSlotChanged', () => {
    it('날짜·시각이 그대로인 수정(km만 고침)은 false', () => {
        expect(driveSlotChanged(log(), log({ endKm: 10 }))).toBe(false);
    });

    it('도착 시각을 고치면 true', () => {
        expect(driveSlotChanged(log(), log({ endTime: '17:00' }))).toBe(true);
    });

    it('날짜를 고치면 true', () => {
        expect(driveSlotChanged(log(), log({ timestamp: kst('2026-12-07 18:00') }))).toBe(true);
    });

    it('연결된 예약이 바뀌면 true', () => {
        expect(driveSlotChanged(log(), log({ reservationId: 'r2' }))).toBe(true);
    });
});
