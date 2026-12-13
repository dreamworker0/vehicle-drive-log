// ── Mock 설정 ──
const mockSendPushToUser = jest.fn().mockResolvedValue(undefined);
const mockCreateInAppNotification = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/alimtalk/sendNotification', () => ({
    sendPushToUser: mockSendPushToUser,
    createInAppNotification: mockCreateInAppNotification,
}));

const mockResolveOrgSlackBotToken = jest.fn().mockResolvedValue(null);
const mockSendSlackDMToUser = jest.fn().mockResolvedValue(true);
jest.mock('../services/slack/notifySlackUser', () => ({
    resolveOrgSlackBotToken: mockResolveOrgSlackBotToken,
    sendSlackDMToUser: mockSendSlackDMToUser,
}));

const mockUpdate = jest.fn().mockResolvedValue(undefined);
const mockDocRef = { update: mockUpdate };
const mockDoc = jest.fn(() => mockDocRef);
const mockWhere = jest.fn().mockReturnThis();
const mockLimit = jest.fn().mockReturnThis();
const mockGet = jest.fn();

const mockCollectionRef = {
    doc: mockDoc,
    where: mockWhere,
    limit: mockLimit,
    get: mockGet,
};
const mockCollection = jest.fn(() => mockCollectionRef);

jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({ collection: mockCollection }),
    FieldValue: { serverTimestamp: jest.fn() },
}));

// 받는 사람의 기관 소속 확인(보안 점검 8번) — 기본은 소속, 테스트가 바꿔 끼운다
const mockIsOrgMember = jest.fn().mockResolvedValue(true);
jest.mock('../utils/orgMembership', () => ({
    createOrgMemberChecker: () => (uid: string, orgId: string) => mockIsOrgMember(uid, orgId),
}));

const mockCaptureError = jest.fn();
jest.mock('../core/sentry', () => ({
    captureError: mockCaptureError,
}));

import { checkReservationReminders } from "../services/alimtalk/reservationReminder";

describe('checkReservationReminders', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // clearAllMocks는 호출 기록만 지운다 — `mockResolvedValueOnce`로 쌓아 둔 구현 큐는 남는다.
        // 앞 테스트가 다 소비하지 못한 응답이 다음 테스트로 새면 get 시퀀스가 한 칸씩 밀리고,
        // 그러면 이 파일의 테스트들이 **엉뚱한 쿼리 결과를 검증하면서 조용히 초록**이 된다.
        // (실제로 그랬다 — 프로덕션 코드를 되돌려도 통과하는 테스트가 섞여 있었다.)
        // mockWhere는 mockReturnThis 구현이 날아가므로 리셋하지 않는다.
        mockGet.mockReset();
        // jest.spyOn(console, 'log').mockImplementation();
        // jest.spyOn(console, 'error').mockImplementation();
        // 2026-03-04 10:00 KST (= 01:00 UTC)
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-03-04T01:00:00Z'));
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('예약이 없으면 알림을 보내지 않는다', async () => {
        const emptySnap = { docs: [] };
        mockGet
            .mockResolvedValueOnce(emptySnap)
            .mockResolvedValueOnce(emptySnap)
            .mockResolvedValueOnce(emptySnap);

        await checkReservationReminders();

        expect(mockSendPushToUser).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('다음 실행 전에 시작하는 예약에 임박 알림을 보낸다', async () => {
        const upcomingDoc = {
            id: 'res1',
            data: () => ({
                userId: 'user1',
                vehicleDisplayName: '소나타',
                startTime: '10:05',
                reminderSent: false,
                status: 'reserved',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [upcomingDoc] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledWith('user1', {
            title: '🚗 예약 임박',
            body: '소나타 예약이 10:05에 시작됩니다.',
        });
        expect(mockUpdate).toHaveBeenCalledWith({ reminderSent: true });
    });

    it('Slack 연동 기관 예약은 FCM과 함께 Slack DM도 보낸다', async () => {
        mockResolveOrgSlackBotToken.mockResolvedValueOnce('xoxb-token');
        const upcomingDoc = {
            id: 'res1',
            data: () => ({
                reservedByUid: 'user1',
                organizationId: 'org1',
                vehicleDisplayName: '소나타',
                startTime: '10:05',
                reminderSent: false,
                status: 'reserved',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [upcomingDoc] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockResolveOrgSlackBotToken).toHaveBeenCalledWith('org1');
        expect(mockSendSlackDMToUser).toHaveBeenCalledWith(
            'xoxb-token',
            'user1',
            '🚗 소나타 예약이 10:05에 시작됩니다.'
        );
        // Slack을 보내도 기존 FCM/중복방지 플래그는 그대로
        expect(mockSendPushToUser).toHaveBeenCalled();
        expect(mockUpdate).toHaveBeenCalledWith({ reminderSent: true });
    });

    it('같은 기관 예약이 여러 건이면 봇 토큰 조회를 1회로 캐시한다', async () => {
        mockResolveOrgSlackBotToken.mockResolvedValueOnce('xoxb-token');
        const mk = (id: string, uid: string) => ({
            id,
            data: () => ({
                reservedByUid: uid,
                organizationId: 'org1',
                vehicleDisplayName: '소나타',
                startTime: '10:05',
                reminderSent: false,
                status: 'reserved',
            }),
        });

        mockGet
            .mockResolvedValueOnce({ docs: [mk('res1', 'u1'), mk('res2', 'u2')] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        // 같은 org라 봇 토큰 조회는 1회, DM은 예약 건수(2회)만큼
        expect(mockResolveOrgSlackBotToken).toHaveBeenCalledTimes(1);
        expect(mockSendSlackDMToUser).toHaveBeenCalledTimes(2);
    });

    it('미연동 기관 예약은 Slack DM을 보내지 않는다 (FCM은 정상)', async () => {
        mockResolveOrgSlackBotToken.mockResolvedValueOnce(null);
        const upcomingDoc = {
            id: 'res1',
            data: () => ({
                reservedByUid: 'user1',
                organizationId: 'org-no-slack',
                vehicleDisplayName: '소나타',
                startTime: '10:05',
                reminderSent: false,
                status: 'reserved',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [upcomingDoc] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockSendSlackDMToUser).not.toHaveBeenCalled();
        expect(mockSendPushToUser).toHaveBeenCalled();
    });

    // 외부 대여는 받을 사람이 없다(명의자를 비운다). 빈 명의자 필터에만 기대지 않고 명시적으로 건너뛴다 —
    // 명의자 칸이 어떤 경로로든 채워져도 관리자에게 임박·미출발 알림이 가지 않게.
    it('외부 대여에는 임박·미출발 알림을 보내지 않는다', async () => {
        const loan = (id: string, startTime: string) => ({
            id,
            data: () => ({
                reservedByUid: 'adm1', vehicleDisplayName: '스타렉스', startTime, status: 'reserved',
                externalLoan: { borrowerOrg: '동산 사회복지관', driverName: '홍길동' },
            }),
        });
        mockGet
            .mockResolvedValueOnce({ docs: [loan('loan1', '10:05')] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [loan('loan2', '09:40')] });

        await checkReservationReminders();

        expect(mockSendPushToUser).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('이미 알림을 보낸 예약은 스킵한다', async () => {
        const alreadySent = {
            id: 'res1',
            data: () => ({
                userId: 'user1',
                vehicleDisplayName: '소나타',
                startTime: '10:05',
                reminderSent: true,
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [alreadySent] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockSendPushToUser).not.toHaveBeenCalled();
    });

    it('종료 후 운행일지가 없으면 미작성 알림을 보낸다', async () => {
        const completedDoc = {
            id: 'res2',
            data: () => ({
                userId: 'user2',
                vehicleDisplayName: '아이오닉5',
                endTime: '09:30',
                driveLogReminderSent: false,
                status: 'completed',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [completedDoc] })
            .mockResolvedValueOnce({ docs: [], empty: true })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledWith('user2', {
            title: '📝 운행일지 작성 알림',
            body: '아이오닉5 운행이 종료되었습니다. 운행일지를 작성해주세요.',
        });
        expect(mockUpdate).toHaveBeenCalledWith({ driveLogReminderSent: true });
    });

    describe('운행 중인 바로 운행 — 종료 시각이 추정값이다', () => {
        const quickDoc = (endTime: string) => ({
            id: 'resQ',
            data: () => ({
                userId: 'userQ',
                vehicleDisplayName: '스타리아',
                endTime,
                driveLogReminderSent: false,
                status: 'in_progress',
                isQuickDrive: true,
            }),
        });

        it('추정 종료 시각만 지났을 때는 아직 차 안일 수 있어 보내지 않는다', async () => {
            // 지금 10:00, 추정 종료 09:30 → 여유 60분 전
            mockGet
                .mockResolvedValueOnce({ docs: [] })
                .mockResolvedValueOnce({ docs: [quickDoc('09:30')] })
                .mockResolvedValueOnce({ docs: [] });

            await checkReservationReminders();

            expect(mockSendPushToUser).not.toHaveBeenCalled();
            expect(mockUpdate).not.toHaveBeenCalledWith({ driveLogReminderSent: true });
        });

        it('여유 60분도 지나면 운행 종료를 깜빡했을 수 있어 문구를 바꿔 보낸다', async () => {
            // 지금 10:00, 추정 종료 08:50 → 여유 포함 09:50
            mockGet
                .mockResolvedValueOnce({ docs: [] })
                .mockResolvedValueOnce({ docs: [quickDoc('08:50')] })
                .mockResolvedValueOnce({ docs: [], empty: true })
                .mockResolvedValueOnce({ docs: [] });

            await checkReservationReminders();

            expect(mockSendPushToUser).toHaveBeenCalledWith('userQ', {
                title: '📝 운행일지 작성 알림',
                body: '스타리아 운행을 마치셨다면 운행 종료 후 운행일지를 작성해주세요.',
            });
            expect(mockUpdate).toHaveBeenCalledWith({ driveLogReminderSent: true });
        });
    });

    it('받는 사람이 예약 기관 소속이 아니면 임박·미작성·미출발 알림을 모두 보내지 않는다(보안 점검 8번)', async () => {
        mockIsOrgMember.mockResolvedValue(false);
        const r = (id: string, extra: Record<string, unknown>) => ({
            id,
            data: () => ({ reservedByUid: 'outsider', organizationId: 'org1', vehicleDisplayName: '카니발', status: 'reserved', ...extra }),
        });
        mockGet
            .mockResolvedValueOnce({ docs: [r('up1', { startTime: '10:05', reminderSent: false })] })
            .mockResolvedValueOnce({ docs: [r('miss1', { endTime: '09:00', status: 'completed', driveLogReminderSent: false })] })
            .mockResolvedValueOnce({ docs: [] }) // 일지 존재 확인
            .mockResolvedValueOnce({ docs: [r('ns1', { startTime: '09:40', noShowReminderSent: false })] })
            .mockResolvedValue({ docs: [] });

        await checkReservationReminders();

        expect(mockIsOrgMember).toHaveBeenCalledWith('outsider', 'org1');
        expect(mockSendPushToUser).not.toHaveBeenCalled();
        expect(mockCreateInAppNotification).not.toHaveBeenCalled();
        expect(mockSendSlackDMToUser).not.toHaveBeenCalled();
        mockIsOrgMember.mockResolvedValue(true);
    });

    it('미출발(No-show) 예약에 알림을 보낸다', async () => {
        const noShowDoc = {
            id: 'res3',
            data: () => ({
                userId: 'user3',
                vehicleDisplayName: '카니발',
                startTime: '09:40',
                noShowReminderSent: false,
                status: 'reserved',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowDoc] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledWith(
            'user3',
            expect.objectContaining({
                title: '🚨 예약 시작시간이 지났습니다',
            }),
            expect.objectContaining({
                reservationId: 'res3',
                action: 'cancel_prompt',
            })
        );
        expect(mockUpdate).toHaveBeenCalledWith({ noShowReminderSent: true });
    });
    // ── 운행일지 존재 확인 배치화 ──
    // 예전에는 후보마다 driveLogs 쿼리를 따로 던졌다. Firestore는 결과가 없는 쿼리에도
    // 읽기 1건을 최소 과금하므로, 일지를 안 쓴 후보가 많을수록(= 알림 대상이 많을수록)
    // 후보 수만큼 읽기가 청구됐다. 아래 세 건이 "묶어서 한 번"을 고정한다.

    function completedRes(id: string, user: string, vehicle: string) {
        return {
            id,
            data: () => ({
                userId: user,
                vehicleDisplayName: vehicle,
                endTime: '09:30',
                driveLogReminderSent: false,
                status: 'completed',
            }),
        };
    }

    it('후보가 여러 건이어도 driveLogs 조회는 한 번이다', async () => {
        const candidates = [
            completedRes('resA', 'userA', '스타렉스'),
            completedRes('resB', 'userB', '카니발'),
            completedRes('resC', 'userC', '아이오닉5'),
        ];

        mockGet
            .mockResolvedValueOnce({ docs: [] })            // 1) 임박 알림
            .mockResolvedValueOnce({ docs: candidates })    // 2) 종료 예약
            .mockResolvedValueOnce({ docs: [] })            // 3) driveLogs 배치 — 아무도 안 씀
            .mockResolvedValueOnce({ docs: [] });           // 4) no-show

        await checkReservationReminders();

        // driveLogs 쿼리가 후보 수(3)만큼이 아니라 1회만 나갔다 → 전체 get 호출은 4회
        expect(mockGet).toHaveBeenCalledTimes(4);
        // in 절에 후보 id가 한 번에 실렸다
        expect(mockWhere).toHaveBeenCalledWith('reservationId', 'in', ['resA', 'resB', 'resC']);
        // 세 명 모두에게 알림
        expect(mockSendPushToUser).toHaveBeenCalledTimes(3);
        expect(mockUpdate).toHaveBeenCalledTimes(3);
    });

    it('이미 일지를 쓴 예약만 골라 건너뛴다', async () => {
        const candidates = [
            completedRes('resA', 'userA', '스타렉스'),
            completedRes('resB', 'userB', '카니발'),
        ];
        // resB는 이미 작성됨 — 배치 결과로 판별한다
        const logs = [{ id: 'log1', data: () => ({ reservationId: 'resB' }) }];

        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: candidates })
            .mockResolvedValueOnce({ docs: logs })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
        expect(mockSendPushToUser).toHaveBeenCalledWith('userA', {
            title: '📝 운행일지 작성 알림',
            body: '스타렉스 운행이 종료되었습니다. 운행일지를 작성해주세요.',
        });
    });

    it('후보가 없으면 driveLogs를 아예 조회하지 않는다', async () => {
        // 종료 예약이 있어도 전부 이미 알림 발송(driveLogReminderSent)이면 조회할 이유가 없다
        const alreadySent = {
            id: 'resX',
            data: () => ({
                userId: 'userX',
                endTime: '09:30',
                driveLogReminderSent: true,
                status: 'completed',
            }),
        };

        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [alreadySent] })
            .mockResolvedValueOnce({ docs: [] });  // no-show (driveLogs 조회 없음)

        await checkReservationReminders();

        expect(mockGet).toHaveBeenCalledTimes(3); // driveLogs 쿼리가 끼지 않았다
        expect(mockWhere).not.toHaveBeenCalledWith('reservationId', 'in', expect.anything());
        expect(mockSendPushToUser).not.toHaveBeenCalled();
    });

    // ── 다일(연속) 예약의 미출발 알림 ──
    // 다일 예약은 하루당 문서 하나로 쪼개진다. 둘째 날 이후 문서는 startTime "00:00" ·
    // status "reserved"라 미출발 쿼리에 무조건 걸리는데, 그때 운전자는 이미 차를 가지고
    // 나가 있다 — 운행 중인 사람에게 "아직 출발하지 않으셨나요?"가 가면 안 된다.
    // 같은 groupId의 앞선 날짜 문서가 in_progress/completed인지로 판별한다.

    /** 미출발 후보 (오늘 = 2026-03-04, 다일 둘째 날이라 00:00 시작) */
    function noShowRes(id: string, over: Record<string, unknown> = {}) {
        return {
            id,
            data: () => ({
                userId: `user-${id}`,
                organizationId: 'org1',
                vehicleDisplayName: '카니발',
                startTime: '00:00',
                noShowReminderSent: false,
                status: 'reserved',
                ...over,
            }),
        };
    }

    /** 같은 그룹의 다른 날짜 문서 */
    function sibling(id: string, over: Record<string, unknown> = {}) {
        return {
            id,
            data: () => ({
                organizationId: 'org1',
                groupId: 'grp1',
                date: '2026-03-03',
                status: 'in_progress',
                ...over,
            }),
        };
    }

    it('다일 예약 둘째 날에는 미출발 알림을 보내지 않는다 (앞선 날짜가 운행 중)', async () => {
        mockGet
            .mockResolvedValueOnce({ docs: [] })                                  // 1) 임박
            .mockResolvedValueOnce({ docs: [] })                                  // 2) 종료
            .mockResolvedValueOnce({ docs: [noShowRes('day2', { groupId: 'grp1' })] })
            .mockResolvedValueOnce({ docs: [sibling('day1')] });                  // 그룹 형제

        await checkReservationReminders();

        expect(mockWhere).toHaveBeenCalledWith('groupId', 'in', ['grp1']);
        expect(mockSendPushToUser).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('앞선 날짜가 completed여도 건너뛴다', async () => {
        // 마지막 날 문서가 남아 있는데 첫날은 이미 완료된 경우 — 운행은 이미 일어났다.
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowRes('day2', { groupId: 'grp1' })] })
            .mockResolvedValueOnce({ docs: [sibling('day1', { status: 'completed' })] });

        await checkReservationReminders();

        expect(mockSendPushToUser).not.toHaveBeenCalled();
    });

    it('앞선 날짜도 아직 reserved면 진짜 미출발이므로 알림을 보낸다', async () => {
        // 다일 예약을 잡아두고 첫날부터 아무도 나가지 않은 경우 — 이건 알려야 한다.
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowRes('day2', { groupId: 'grp1' })] })
            .mockResolvedValueOnce({ docs: [sibling('day1', { status: 'reserved' })] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
        expect(mockUpdate).toHaveBeenCalledWith({ noShowReminderSent: true });
    });

    it('오늘 이후 날짜의 형제는 "이미 출발했다"의 근거가 되지 않는다', async () => {
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowRes('day2', { groupId: 'grp1' })] })
            .mockResolvedValueOnce({ docs: [sibling('day3', { date: '2026-03-05' })] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
    });

    it('다른 기관 문서는 그룹 판정 근거로 삼지 않는다', async () => {
        // groupId가 어쩌다 겹치더라도 기관 경계를 넘어 판단하지 않는다.
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowRes('day2', { groupId: 'grp1' })] })
            .mockResolvedValueOnce({ docs: [sibling('other', { organizationId: 'org2' })] });

        await checkReservationReminders();

        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
    });

    it('그룹이 여러 개여도 형제 조회는 한 번이다', async () => {
        // 후보마다 쿼리를 던지면 결과 없는 쿼리에도 읽기 1건이 최소 과금된다 (§2와 같은 이유).
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({
                docs: [
                    noShowRes('a', { groupId: 'grp1' }),
                    noShowRes('b', { groupId: 'grp2' }),
                ],
            })
            .mockResolvedValueOnce({ docs: [sibling('day1')] }); // grp1만 운행 중

        await checkReservationReminders();

        expect(mockGet).toHaveBeenCalledTimes(4); // 후보 수(2)만큼이 아니라 1회
        expect(mockWhere).toHaveBeenCalledWith('groupId', 'in', ['grp1', 'grp2']);
        // grp2는 근거가 없으므로 그대로 알림
        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
        expect(mockSendPushToUser).toHaveBeenCalledWith(
            'user-b',
            expect.objectContaining({ title: '🚨 예약 시작시간이 지났습니다' }),
            expect.objectContaining({ reservationId: 'b' })
        );
    });

    it('다일 예약이 아니면 형제 조회를 아예 하지 않는다', async () => {
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [noShowRes('solo', { startTime: '09:40' })] });

        await checkReservationReminders();

        expect(mockGet).toHaveBeenCalledTimes(3); // groupId 쿼리가 끼지 않았다
        expect(mockWhere).not.toHaveBeenCalledWith('groupId', 'in', expect.anything());
        expect(mockSendPushToUser).toHaveBeenCalledTimes(1);
    });

    it('이미 알림을 보낸 다일 후보는 형제 조회 대상에서도 빠진다', async () => {
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({
                docs: [noShowRes('day2', { groupId: 'grp1', noShowReminderSent: true })],
            });

        await checkReservationReminders();

        expect(mockGet).toHaveBeenCalledTimes(3);
        expect(mockSendPushToUser).not.toHaveBeenCalled();
    });

    it('임박 알림(§1)은 하한이 있어 둘째 날 00:00을 애초에 집지 않는다', async () => {
        // 스케줄러 첫 실행이 08:00(KST)이라 startTime 하한이 항상 "00:00"보다 늦다.
        // 스케줄을 새벽까지 넓히면 이 전제가 깨지므로 여기서 고정한다.
        jest.setSystemTime(new Date('2026-03-03T23:00:00Z')); // 2026-03-04 08:00 KST
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockWhere).toHaveBeenCalledWith('startTime', '>=', '08:00');
        expect(mockWhere).toHaveBeenCalledWith('startTime', '<=', '09:00');
    });

    // 회귀 방지: 조회 창이 "지금부터 10분"이던 시절, 매시 정각 실행과 겹쳐 HH:30 시작 예약은
    // 사전 알림을 한 번도 받지 못했다. 창은 스케줄러 주기(1시간)와 같아야 한다.
    it('임박 알림(§1)의 조회 창은 다음 실행까지(1시간)라 HH:30 시작 예약도 걸린다', async () => {
        const halfPastDoc = {
            id: 'res-half',
            data: () => ({
                userId: 'user1',
                vehicleDisplayName: '소나타',
                startTime: '10:30',
                reminderSent: false,
                status: 'reserved',
            }),
        };
        mockGet
            .mockResolvedValueOnce({ docs: [halfPastDoc] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders(); // 10:00 KST

        expect(mockWhere).toHaveBeenCalledWith('startTime', '>=', '10:00');
        expect(mockWhere).toHaveBeenCalledWith('startTime', '<=', '11:00');
        expect(mockSendPushToUser).toHaveBeenCalledWith('user1', {
            title: '🚗 예약 임박',
            body: '소나타 예약이 10:30에 시작됩니다.',
        });
    });

    it('마지막 실행(18:00)의 창 상한은 자정을 넘기지 않는다', async () => {
        jest.setSystemTime(new Date('2026-03-04T09:00:00Z')); // 2026-03-04 18:00 KST
        mockGet
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] })
            .mockResolvedValueOnce({ docs: [] });

        await checkReservationReminders();

        expect(mockWhere).toHaveBeenCalledWith('startTime', '<=', '19:00');
    });

    // 회귀 방지: 예전에는 실패를 console.error로만 삼키고 정상 반환해, 스케줄러가 그 뒤에
    // heartbeat를 찍었다 — 알림이 통째로 죽어도 헬스 체크가 녹색이었다.
    it('조회가 실패하면 captureError로 올리고 다시 던진다', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('FAILED_PRECONDITION: index missing');
        mockGet.mockRejectedValueOnce(failure);

        await expect(checkReservationReminders()).rejects.toThrow('FAILED_PRECONDITION');

        expect(mockCaptureError).toHaveBeenCalledWith(failure, expect.objectContaining({ context: 'reservationReminder' }));
        expect(mockSendPushToUser).not.toHaveBeenCalled();
    });
});
