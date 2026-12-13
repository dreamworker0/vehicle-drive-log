/**
 * calendarReverseSync.test.ts — 캘린더 → 앱 역동기화 회귀 테스트
 *
 * parseEventToReservation(제목/설명 파싱)과 syncSingleVehicleCalendar의
 * 예약자(reservedByName) 폴백 체인(Auth displayName → Firestore 프로필 name →
 * 이메일 로컬파트)을 검증한다. 자유형식 제목(예: "합정역")으로 등록해도
 * 예약이 "예약자 미상"으로 남지 않는 것이 목적.
 */

// ── Firestore mock ──
const mockSet = jest.fn();
const mockUpdate = jest.fn();
const mockReservationsQueryGet = jest.fn();
const mockDoubleCheckGet = jest.fn();
const mockUserProfileGet = jest.fn();
const mockMembersGet = jest.fn();
const mockOrganizationGet = jest.fn();
const mockCalendarBindingGet = jest.fn();
const mockCalendarBindingCreate = jest.fn();
// 새 예약 직전의 문서 존재 확인(증식 감시) — 기본은 없음
const mockReservationDocGet = jest.fn().mockResolvedValue({ exists: false });

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: (name: string) => {
            if (name === 'users') {
                // doc().get: 생성자 프로필 / where().get: 예약자 이름 매칭용 기관 구성원 목록
                return { doc: () => ({ get: mockUserProfileGet }), where: () => ({ get: mockMembersGet }) };
            }
            if (name === 'organizations') {
                return { doc: () => ({ get: mockOrganizationGet }) };
            }
            if (name === 'calendarBindings') {
                return { doc: () => ({ get: mockCalendarBindingGet, create: mockCalendarBindingCreate }) };
            }
            // reservations: 기간 쿼리(3중 where) / 더블체크(where+limit) / doc().set·update
            const q: Record<string, unknown> = { _limited: false };
            q.where = () => q;
            q.limit = () => { q._limited = true; return q; };
            q.get = async () => (q._limited ? mockDoubleCheckGet() : mockReservationsQueryGet());
            q.doc = () => ({ set: mockSet, update: mockUpdate, get: mockReservationDocGet });
            return q;
        },
    }),
    FieldValue: { serverTimestamp: jest.fn(() => 'SERVER_TIMESTAMP') },
}));

// ── Auth mock ──
const mockGetUserByEmail = jest.fn();
jest.mock('firebase-admin/auth', () => ({
    getAuth: () => ({ getUserByEmail: mockGetUserByEmail }),
}));

// ── 스케줄러/부가 모듈 mock ──
jest.mock('firebase-functions/v2/scheduler', () => ({
    onSchedule: (_opts: unknown, handler: unknown) => handler,
}));
jest.mock('../core/discord', () => ({ sendDiscordAlert: jest.fn() }));
jest.mock('../utils/helpers', () => ({ recordHeartbeat: jest.fn() }));

// ── calendarSync 부분 mock: 파서는 실물, 이벤트 목록만 mock ──
const mockListCalendarEvents = jest.fn();
jest.mock('../services/calendar/calendarSync', () => {
    const actual = jest.requireActual('../services/calendar/calendarSync');
    return {
        ...actual,
        listCalendarEvents: (...args: unknown[]) => mockListCalendarEvents(...args),
    };
});

import { parseEventToReservation, matchMemberByName } from '../services/calendar/calendarSync';
import { syncSingleVehicleCalendar, computeCalendarFingerprint, createCachedEventLister, buildProliferationAlert } from '../handlers/scheduled/calendarSchedule';
import { getKSTDateString } from '../utils/kstDate';

// ── 픽스처 ──
const makeEvent = (overrides: Record<string, unknown> = {}) => ({
    id: 'evt-1',
    summary: '합정역',
    description: '',
    start: { dateTime: '2026-07-13T11:30:00+09:00' },
    end: { dateTime: '2026-07-13T13:00:00+09:00' },
    status: 'confirmed',
    updated: '2026-07-12T10:00:00Z',
    creator: { email: 'staff@example.org' },
    ...overrides,
});

const VEHICLE = {
    googleCalendarId: 'vehicle-cal@group.calendar.google.com',
    displayName: '스타렉스8888',
    organizationId: 'org-1',
};

describe('parseEventToReservation (제목/설명 파싱)', () => {
    it('표준 형식 "[차량명] 목적지 — 예약자" 제목을 파싱한다', () => {
        const parsed = parseEventToReservation(
            makeEvent({ summary: '[스타렉스8888] 서울역 — 김종원' }) as never,
            'veh-1', '스타렉스8888', 'org-1'
        );
        expect(parsed.destination).toBe('서울역');
        expect(parsed.reservedByName).toBe('김종원');
        expect(parsed.date).toBe('2026-07-13');
        expect(parsed.startTime).toBe('11:30');
        expect(parsed.endTime).toBe('13:00');
    });

    it('description의 "예약자:/용도:/목적지:" 라인이 제목보다 우선한다', () => {
        const parsed = parseEventToReservation(
            makeEvent({
                summary: '아무 제목',
                description: '예약자: 홍길동\n용도: 업무\n목적지: 시청',
            }) as never,
            'veh-1', '스타렉스8888', 'org-1'
        );
        expect(parsed.reservedByName).toBe('홍길동');
        expect(parsed.purpose).toBe('업무');
        expect(parsed.destination).toBe('시청');
    });

    it('자유형식 제목(구분자 없음)은 전체를 목적지로 넣고 예약자는 비운다', () => {
        // 차량 이름 후보를 함께 넘겨도 그와 다른 제목은 그대로 목적지가 된다
        // (차량명 판정이 자유형식 파싱 전체를 죽이지 않는다는 뜻이다).
        const parsed = parseEventToReservation(
            makeEvent({ summary: '합정역' }) as never,
            'veh-1', '스타렉스8888', 'org-1', VEHICLE
        );
        expect(parsed.destination).toBe('합정역');
        expect(parsed.reservedByName).toBe('');
        expect(parsed.syncSource).toBe('calendar');
        expect(parsed.calendarEventId).toBe('evt-1');
        expect(parsed.status).toBe('reserved');
    });

    /**
     * 사람이 구글 캘린더에 제목을 차량 이름만 적는 일이 잦다("스파크", "레이"). 그대로 두면
     * 목적지가 차량명이 되고, 그 예약으로 연 운행일지가 고쳐지지 않은 채 저장돼 **공식 기록
     * (PDF·Excel)에 차량명이 목적지로 남는다.** 2026-09-15 이용 기관 신고.
     */
    it('제목이 차량 표시 이름뿐이면 목적지로 쓰지 않는다', () => {
        const parsed = parseEventToReservation(
            makeEvent({ summary: '스타렉스8888' }) as never,
            'veh-1', '스타렉스8888', 'org-1', VEHICLE
        );
        expect(parsed.destination).toBe('');
    });

    it('차량번호·본래 이름도 같게 본다 (공백·대소문자 무시)', () => {
        const aliases = { displayName: '레이', name: 'Ray', plateNumber: '12가 3456' };

        expect(parseEventToReservation(
            makeEvent({ summary: ' 레이 ' }) as never, 'veh-1', '레이', 'org-1', aliases
        ).destination).toBe('');

        expect(parseEventToReservation(
            makeEvent({ summary: 'ray' }) as never, 'veh-1', '레이', 'org-1', aliases
        ).destination).toBe('');

        expect(parseEventToReservation(
            makeEvent({ summary: '12가3456' }) as never, 'veh-1', '레이', 'org-1', aliases
        ).destination).toBe('');
    });

    it('차량명으로 시작할 뿐인 진짜 목적지는 남긴다 — 완전 일치만 본다', () => {
        // 부분 일치로 거르면 "스파크 정비소"라는 실제 행선지가 함께 죽는다.
        const parsed = parseEventToReservation(
            makeEvent({ summary: '스타렉스8888 정비소' }) as never,
            'veh-1', '스타렉스8888', 'org-1', VEHICLE
        );
        expect(parsed.destination).toBe('스타렉스8888 정비소');
    });

    it('설명란 [목적지:]에 적힌 값은 차량명이어도 그대로 둔다 — 그 칸은 일부러 적은 것이다', () => {
        const parsed = parseEventToReservation(
            makeEvent({ summary: '아무 제목', description: '목적지: 스타렉스8888' }) as never,
            'veh-1', '스타렉스8888', 'org-1', VEHICLE
        );
        expect(parsed.destination).toBe('스타렉스8888');
    });

    it('비교할 차량 이름을 넘기지 않으면 판정하지 않는다 (종전 동작 유지)', () => {
        const parsed = parseEventToReservation(
            makeEvent({ summary: '스타렉스8888' }) as never,
            'veh-1', '스타렉스8888', 'org-1'
        );
        expect(parsed.destination).toBe('스타렉스8888');
    });

    it('종일 이벤트(date만 존재)는 09:00~18:00 기본 시간을 채운다', () => {
        const parsed = parseEventToReservation(
            makeEvent({ start: { date: '2026-07-13' }, end: { date: '2026-07-14' } }) as never,
            'veh-1', '스타렉스8888', 'org-1'
        );
        expect(parsed.date).toBe('2026-07-13');
        expect(parsed.startTime).toBe('09:00');
        expect(parsed.endTime).toBe('18:00');
    });
});

describe('matchMemberByName (일정의 예약자 이름 → 구성원)', () => {
    it('이름이 같은 활성 구성원이 한 명이면 그 uid (공백은 무시)', () => {
        expect(matchMemberByName('조 연숙', [{ uid: 'a', name: '조연숙' }, { uid: 'b', name: '이민애' }])).toBe('a');
    });

    it('동명이인이면 짐작하지 않는다', () => {
        expect(matchMemberByName('김영웅', [{ uid: 'a', name: '김영웅' }, { uid: 'b', name: '김영웅' }])).toBeNull();
    });

    it('비활성 구성원은 후보에서 뺀다 — 남은 한 명으로 잇는다', () => {
        expect(matchMemberByName('김영웅', [{ uid: 'a', name: '김영웅', status: 'disabled' }, { uid: 'b', name: '김영웅', status: 'active' }])).toBe('b');
    });

    it('부분 일치·빈 이름은 잇지 않는다', () => {
        expect(matchMemberByName('조연', [{ uid: 'a', name: '조연숙' }])).toBeNull();
        expect(matchMemberByName('  ', [{ uid: 'a', name: '' }])).toBeNull();
    });
});

describe('syncSingleVehicleCalendar — reservedByName 폴백 체인', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        jest.spyOn(console, 'error').mockImplementation();
        // 기존 예약 없음 + 더블체크도 비어 있음 → 신규 생성 경로
        mockReservationsQueryGet.mockResolvedValue({ docs: [], empty: true });
        mockDoubleCheckGet.mockResolvedValue({ docs: [], empty: true });
        mockListCalendarEvents.mockResolvedValue([makeEvent()]);
        mockOrganizationGet.mockResolvedValue({ exists: true, data: () => ({}) });
        // 캘린더는 이 차량의 기관에 귀속돼 있다 (정상 경로)
        mockCalendarBindingGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org-1' }) });
        mockMembersGet.mockResolvedValue({ docs: [] });
    });
    afterEach(() => jest.restoreAllMocks());

    const members = (...list: Array<{ id: string; name: string; status?: string }>) => ({
        docs: list.map(m => ({ id: m.id, data: () => ({ name: m.name, status: m.status }) })),
    });

    it('일정의 예약자 이름이 기관 구성원과 같으면 일정을 만든 사람이 아니라 그 사람의 예약이 된다', async () => {
        // 2026-10-28 이용 기관 신고: 이민애 님이 조연숙 님 운행을 대신 올렸는데 명의가 이민애로 잡혀
        // 목록(조연숙)과 수정 화면(이민애)의 이름이 달랐다.
        mockListCalendarEvents.mockResolvedValue([makeEvent({ summary: '고척동 — 조연숙' })]);
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-creator', displayName: '이민애' });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-creator', name: '이민애' }, { id: 'uid-driver', name: '조연숙' }));

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
            reservedByName: '조연숙',
            reservedByUid: 'uid-driver',
            userId: 'uid-driver',
        }));
    });

    it('맞는 구성원이 없으면 종전대로 일정을 만든 사람의 예약으로 둔다', async () => {
        // 제목 뒷부분에 용도를 적은 경우("은행방문")가 대표적이다
        mockListCalendarEvents.mockResolvedValue([makeEvent({ summary: '구로구청 — 은행방문' })]);
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-creator', displayName: '이민애' });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-creator', name: '이민애' }));

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ reservedByUid: 'uid-creator' }));
    });

    it('일정 작성자가 이 기관 구성원이 아니면 그 사람 명의로 잇지 않는다(보안 점검 8번)', async () => {
        // 다른 기관 계정(옮겨 갔거나 처음부터 남의 기관)에 명의를 주면 이 기관 예약 알림이 그 사람에게 간다
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-other-org', displayName: '남의기관' });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-1', name: '김직원' }));

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        const saved = mockSet.mock.calls[0][0];
        expect(saved.reservedByUid || '').toBe(''); // 파서 기본값(빈 칸) 그대로 — 남의 uid가 들어가지 않는다
        expect(saved.userId || '').toBe('');
        expect(saved.reservedByName).toBe('staff'); // 남의 이름 대신 이메일 로컬파트
    });

    it('작성자 확인과 이름 대조는 구성원 목록을 한 번만 읽는다', async () => {
        mockListCalendarEvents.mockResolvedValue([makeEvent({ summary: '고척동 — 조연숙' })]);
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-creator', displayName: '이민애' });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-creator', name: '이민애' }, { id: 'uid-driver', name: '조연숙' }));

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockMembersGet).toHaveBeenCalledTimes(1);
    });

    it('Auth displayName이 있으면 예약자로 사용한다', async () => {
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: '김직원' });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-1', name: '김직원' }));

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result.created).toBe(1);
        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
            reservedByName: '김직원',
            reservedByUid: 'uid-1',
        }));
    });

    it('displayName이 없으면 Firestore 프로필(users.name)로 폴백한다', async () => {
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: undefined });
        mockMembersGet.mockResolvedValue(members({ id: 'uid-1', name: '프로필이름' }));
        mockUserProfileGet.mockResolvedValue({ exists: true, data: () => ({ name: '프로필이름' }) });

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
            reservedByName: '프로필이름',
        }));
    });

    it('앱 미가입 생성자는 이메일 로컬파트로 폴백하고 이메일 전체는 저장하지 않는다', async () => {
        mockGetUserByEmail.mockRejectedValue(new Error('user-not-found'));

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
            reservedByName: 'staff',
        }));
        const saved = mockSet.mock.calls[0][0];
        expect(saved.creatorEmail).toBeUndefined();
        expect(JSON.stringify(saved)).not.toContain('staff@example.org');
    });

    it('표준 형식 제목이면 폴백 없이 제목의 예약자를 유지한다', async () => {
        mockListCalendarEvents.mockResolvedValue([
            makeEvent({ summary: '[스타렉스8888] 서울역 — 김종원' }),
        ]);
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: '다른이름' });

        await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
            reservedByName: '김종원',
        }));
    });

    it('다른 기관에 귀속된 캘린더면 이벤트 조회조차 하지 않는다 (2026-08-23 감사 발견 1)', async () => {
        // 관리자가 차량에 남의 캘린더 ID를 적어 넣은 상황. 이 검사가 없으면 그 기관의
        // 일정이 우리 예약으로 저장된다(정보 유출) — 유입 지점에서 끊는다.
        mockCalendarBindingGet.mockResolvedValue({
            exists: true,
            data: () => ({ organizationId: 'victim-org' }),
        });

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result).toEqual({ created: 0, updated: 0, cancelled: 0, skippedDup: 0, reads: 0, skippedUnchanged: false, recreatedEventIds: [] });
        // 캘린더 API 호출 자체가 없어야 한다 (요청을 보내면 이미 늦다)
        expect(mockListCalendarEvents).not.toHaveBeenCalled();
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('바인딩 조회가 실패하면 동기화하지 않는다 (fail-closed)', async () => {
        mockCalendarBindingGet.mockRejectedValue(new Error('Firestore unavailable'));

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result).toEqual({ created: 0, updated: 0, cancelled: 0, skippedDup: 0, reads: 0, skippedUnchanged: false, recreatedEventIds: [] });
        expect(mockListCalendarEvents).not.toHaveBeenCalled();
    });

    it('기관이 Google 캘린더 기능을 끄면 역동기화를 시작하지 않는다', async () => {
        mockOrganizationGet.mockResolvedValue({
            exists: true,
            data: () => ({ googleCalendarEnabled: false }),
        });

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result).toEqual({ created: 0, updated: 0, cancelled: 0, skippedDup: 0, reads: 0, skippedUnchanged: false, recreatedEventIds: [] });
        expect(mockListCalendarEvents).not.toHaveBeenCalled();
        expect(mockSet).not.toHaveBeenCalled();
    });
});

/**
 * 역동기화는 하루 34회 × 차량마다 9일치 예약을 다시 읽어 하루 읽기의 대부분을 차지했다
 * (2026-09-25, 무료 한도 5만/일 중 3.7만). 캘린더가 그대로면 예약 조회부터 건너뛴다.
 */
describe('computeCalendarFingerprint', () => {
    const TODAY = '2026-09-25';

    it('이벤트 순서가 달라도 같은 지문을 낸다', () => {
        const a = makeEvent({ id: 'a' });
        const b = makeEvent({ id: 'b' });
        expect(computeCalendarFingerprint([a, b], VEHICLE, TODAY))
            .toBe(computeCalendarFingerprint([b, a], VEHICLE, TODAY));
    });

    it('이벤트 수정 시각·상태가 바뀌면 지문이 달라진다', () => {
        const base = computeCalendarFingerprint([makeEvent()], VEHICLE, TODAY);
        expect(computeCalendarFingerprint([makeEvent({ updated: '2026-07-12T11:00:00Z' })], VEHICLE, TODAY)).not.toBe(base);
        expect(computeCalendarFingerprint([makeEvent({ status: 'cancelled' })], VEHICLE, TODAY)).not.toBe(base);
        expect(computeCalendarFingerprint([], VEHICLE, TODAY)).not.toBe(base);
    });

    it('날짜가 바뀌면 지문이 달라진다 — 하루 한 번은 전체 동기화된다', () => {
        expect(computeCalendarFingerprint([makeEvent()], VEHICLE, '2026-09-26'))
            .not.toBe(computeCalendarFingerprint([makeEvent()], VEHICLE, TODAY));
    });

    it('파서가 쓰는 차량 필드가 바뀌면 지문이 달라진다', () => {
        const base = computeCalendarFingerprint([makeEvent()], VEHICLE, TODAY);
        expect(computeCalendarFingerprint([makeEvent()], { ...VEHICLE, displayName: '레이' }, TODAY)).not.toBe(base);
        expect(computeCalendarFingerprint([makeEvent()], { ...VEHICLE, plateNumber: '12가3456' }, TODAY)).not.toBe(base);
        expect(computeCalendarFingerprint([makeEvent()], { ...VEHICLE, googleCalendarId: 'other@group.calendar.google.com' }, TODAY)).not.toBe(base);
    });
});

describe('syncSingleVehicleCalendar — 변경 없는 캘린더 건너뛰기', () => {
    const currentFingerprint = () =>
        computeCalendarFingerprint([makeEvent()], VEHICLE, getKSTDateString(new Date()));

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        mockReservationsQueryGet.mockResolvedValue({ docs: [], empty: true });
        mockDoubleCheckGet.mockResolvedValue({ docs: [], empty: true });
        mockListCalendarEvents.mockResolvedValue([makeEvent()]);
        mockOrganizationGet.mockResolvedValue({ exists: true, data: () => ({}) });
        mockCalendarBindingGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org-1' }) });
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: '김직원' });
    });
    afterEach(() => jest.restoreAllMocks());

    it('지문이 직전과 같으면 예약을 읽지도 쓰지도 않는다', async () => {
        const vehicle = { ...VEHICLE, calendarSyncFingerprint: currentFingerprint() };

        const result = await syncSingleVehicleCalendar('veh-1', vehicle, new Set(), undefined, undefined, { skipIfUnchanged: true });

        expect(result).toEqual({ created: 0, updated: 0, cancelled: 0, skippedDup: 0, reads: 0, skippedUnchanged: true, recreatedEventIds: [] });
        expect(mockReservationsQueryGet).not.toHaveBeenCalled();
        expect(mockSet).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('지문이 다르면 전체 동기화하고 새 지문을 차량 문서에 남긴다', async () => {
        const vehicle = { ...VEHICLE, calendarSyncFingerprint: 'stale' };

        const result = await syncSingleVehicleCalendar('veh-1', vehicle, new Set(), undefined, undefined, { skipIfUnchanged: true });

        expect(result.skippedUnchanged).toBe(false);
        expect(result.created).toBe(1);
        expect(mockReservationsQueryGet).toHaveBeenCalledTimes(1);
        expect(mockUpdate).toHaveBeenCalledWith({ calendarSyncFingerprint: currentFingerprint() });
    });

    it('온디맨드 호출(옵션 없음)은 지문이 같아도 항상 전체 동기화한다', async () => {
        const vehicle = { ...VEHICLE, calendarSyncFingerprint: currentFingerprint() };

        const result = await syncSingleVehicleCalendar('veh-1', vehicle);

        expect(result.skippedUnchanged).toBe(false);
        expect(mockReservationsQueryGet).toHaveBeenCalledTimes(1);
        // 지문이 그대로라 다시 쓰지 않는다
        expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ calendarSyncFingerprint: expect.anything() }));
    });

    it('중간에 실패하면 지문을 남기지 않는다 — 다음 주기가 다시 전체로 돈다', async () => {
        mockSet.mockRejectedValueOnce(new Error('write failed'));

        await expect(syncSingleVehicleCalendar('veh-1', VEHICLE, new Set(), undefined, undefined, { skipIfUnchanged: true }))
            .rejects.toThrow('write failed');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('빈 결과 쿼리도 1건으로 세어 읽기 수를 집계한다', async () => {
        // 기간 쿼리(빈 결과 1) + 더블체크(빈 결과 1) + 새 예약 문서 존재 확인(1, 증식 감시) + 프로필 조회(1)
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: undefined });
        mockUserProfileGet.mockResolvedValue({ exists: true, data: () => ({ name: '프로필이름' }) });

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result.reads).toBe(4);
    });
});

/**
 * 같은 캘린더를 쓰는 차량끼리 이벤트 조회를 나눠 쓴다 — 동기화 대상 95대가 캘린더 45개를
 * 쓰는데 차량마다 다시 조회해, 실행 시간(=과금 시간)의 대부분이 캘린더 API 대기였다(2026-09-25).
 */
describe('createCachedEventLister', () => {
    const W = ['2026-09-24T00:00:00.000Z', '2026-10-02T23:59:59.999Z'] as const;

    it('같은 캘린더·같은 창은 한 번만 조회한다', async () => {
        const list = jest.fn().mockResolvedValue([makeEvent()]);
        const { listEvents, fetchCount } = createCachedEventLister(list as never);

        const a = await listEvents('cal@group.calendar.google.com', ...W);
        const b = await listEvents('cal@group.calendar.google.com', ...W);

        expect(list).toHaveBeenCalledTimes(1);
        expect(b).toBe(a);
        expect(fetchCount()).toBe(1);
    });

    it('캘린더나 조회 창이 다르면 따로 조회한다', async () => {
        const list = jest.fn().mockResolvedValue([]);
        const { listEvents, fetchCount } = createCachedEventLister(list as never);

        await listEvents('a@group.calendar.google.com', ...W);
        await listEvents('b@group.calendar.google.com', ...W);
        await listEvents('a@group.calendar.google.com', W[0], '2026-10-03T23:59:59.999Z');

        expect(list).toHaveBeenCalledTimes(3);
        expect(fetchCount()).toBe(3);
    });

    it('실패한 조회는 캐시하지 않는다 — 다음 차량이 다시 시도하고, 실패는 차량마다 따로 기록된다', async () => {
        const list = jest.fn()
            .mockRejectedValueOnce(new Error('Forbidden'))
            .mockResolvedValueOnce([makeEvent()]);
        const { listEvents } = createCachedEventLister(list as never);

        await expect(listEvents('cal@group.calendar.google.com', ...W)).rejects.toThrow('Forbidden');
        await expect(listEvents('cal@group.calendar.google.com', ...W)).resolves.toHaveLength(1);
        expect(list).toHaveBeenCalledTimes(2);
    });
});

describe('syncSingleVehicleCalendar — 이벤트 조회 주입', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        mockReservationsQueryGet.mockResolvedValue({ docs: [], empty: true });
        mockDoubleCheckGet.mockResolvedValue({ docs: [], empty: true });
        mockOrganizationGet.mockResolvedValue({ exists: true, data: () => ({}) });
        mockCalendarBindingGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org-1' }) });
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: '김직원' });
    });
    afterEach(() => jest.restoreAllMocks());

    it('넘겨받은 조회 함수를 쓴다 — 기본 조회는 부르지 않는다', async () => {
        const listEvents = jest.fn().mockResolvedValue([makeEvent()]);

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE, new Set(), undefined, undefined, { listEvents: listEvents as never });

        expect(listEvents).toHaveBeenCalledWith(VEHICLE.googleCalendarId, expect.any(String), expect.any(String));
        expect(mockListCalendarEvents).not.toHaveBeenCalled();
        expect(result.created).toBe(1);
    });

    // 목록 조회는 '보기' 권한으로도 성공한다 — 권한을 남기지 않으면 앱 예약의 캘린더 쓰기가
    // 403으로 떨어지는 차량도 관리자 화면에 '동기화 정상'으로 보인다 (2026-10-28 이용 기관 신고).
    describe('캘린더 권한(accessRole) 기록', () => {
        const withRole = (role: string | undefined) => Object.assign([makeEvent()], { accessRole: role });

        it('권한이 바뀌면 차량 문서에 남긴다', async () => {
            const listEvents = jest.fn().mockResolvedValue(withRole('reader'));
            await syncSingleVehicleCalendar('veh-1', VEHICLE, new Set(), undefined, undefined, { listEvents: listEvents as never });
            expect(mockUpdate).toHaveBeenCalledWith({ calendarAccessRole: 'reader' });
        });

        it('같은 권한이면 다시 쓰지 않는다', async () => {
            const listEvents = jest.fn().mockResolvedValue(withRole('writer'));
            await syncSingleVehicleCalendar('veh-1', { ...VEHICLE, calendarAccessRole: 'writer' }, new Set(), undefined, undefined, { listEvents: listEvents as never });
            expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ calendarAccessRole: expect.anything() }));
        });

        it('응답에 권한이 없으면 기존 기록을 건드리지 않는다', async () => {
            const listEvents = jest.fn().mockResolvedValue(withRole(undefined));
            await syncSingleVehicleCalendar('veh-1', { ...VEHICLE, calendarAccessRole: 'reader' }, new Set(), undefined, undefined, { listEvents: listEvents as never });
            expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ calendarAccessRole: expect.anything() }));
        });

        it('지문이 같아 예약 조회를 건너뛰는 주기에도 권한 변화는 남긴다', async () => {
            const events = withRole('writer');
            const vehicle = { ...VEHICLE, calendarAccessRole: 'reader' };
            const fingerprint = computeCalendarFingerprint(events, vehicle, getKSTDateString(new Date()));
            const listEvents = jest.fn().mockResolvedValue(events);

            const result = await syncSingleVehicleCalendar('veh-1', { ...vehicle, calendarSyncFingerprint: fingerprint }, new Set(), undefined, undefined, { listEvents: listEvents as never, skipIfUnchanged: true });

            expect(result.skippedUnchanged).toBe(true);
            expect(mockUpdate).toHaveBeenCalledWith({ calendarAccessRole: 'writer' });
        });
    });

    it('귀속되지 않은 캘린더면 넘겨받은 조회 함수도 부르지 않는다', async () => {
        mockCalendarBindingGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'victim-org' }) });
        const listEvents = jest.fn().mockResolvedValue([makeEvent()]);

        await syncSingleVehicleCalendar('veh-1', VEHICLE, new Set(), undefined, undefined, { listEvents: listEvents as never });

        expect(listEvents).not.toHaveBeenCalled();
    });
});

// 2026-12-08 9시: 출근한 직원들이 올린 서로 다른 일정 10건으로 '생성 10건 이상' 경보가 울렸다(전부 정상).
// 예약 문서 ID가 일정 ID라 같은 일정의 예약이 두 건 생기지는 않으므로, 증식은 '이미 있는 예약을
// 새로 만들기'로 드러난다. 그것만 잡는다.
describe('syncSingleVehicleCalendar — 증식 감시(이미 있던 예약을 다시 만들기)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation();
        jest.spyOn(console, 'error').mockImplementation();
        mockReservationsQueryGet.mockResolvedValue({ docs: [], empty: true });
        mockDoubleCheckGet.mockResolvedValue({ docs: [], empty: true });
        mockListCalendarEvents.mockResolvedValue([makeEvent()]);
        mockOrganizationGet.mockResolvedValue({ exists: true, data: () => ({}) });
        mockCalendarBindingGet.mockResolvedValue({ exists: true, data: () => ({ organizationId: 'org-1' }) });
        mockMembersGet.mockResolvedValue({ docs: [] });
        mockGetUserByEmail.mockResolvedValue({ uid: 'uid-1', displayName: '김직원' });
    });
    afterEach(() => jest.restoreAllMocks());

    it('처음 보는 일정이면 증식으로 보지 않는다', async () => {
        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result.created).toBe(1);
        expect(result.recreatedEventIds).toEqual([]);
    });

    it('중복 판별을 지나쳤는데 같은 문서가 이미 있으면 그 일정 ID를 남긴다(저장은 종전대로)', async () => {
        mockReservationDocGet.mockResolvedValueOnce({ exists: true });

        const result = await syncSingleVehicleCalendar('veh-1', VEHICLE);

        expect(result.recreatedEventIds).toEqual([makeEvent().id]);
        expect(mockSet).toHaveBeenCalledTimes(1);
    });
});

describe('buildProliferationAlert', () => {
    it('다시 만든 일정이 없으면 새 예약이 많아도 알리지 않는다', () => {
        expect(buildProliferationAlert([], 10)).toBeNull();
        expect(buildProliferationAlert([], 50)).toBeNull();
    });

    it('다시 만든 일정이 하나라도 있으면 건수와 일정 ID로 알린다', () => {
        const alert = buildProliferationAlert(['evt-1'], 1);

        expect(alert?.title).toContain('증식 의심');
        expect(alert?.description).toContain('**1건**');
        expect(alert?.description).toContain('evt-1');
    });

    it('일정 ID는 다섯 개까지만 적고 나머지는 개수로 줄인다', () => {
        const alert = buildProliferationAlert(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 7);

        expect(alert?.description).toContain('a, b, c, d, e 외 2건');
        expect(alert?.description).not.toContain('f,');
    });
});
