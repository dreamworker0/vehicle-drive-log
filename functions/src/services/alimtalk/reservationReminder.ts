import { getFirestore } from "firebase-admin/firestore";
import { sendPushToUser, createInAppNotification } from "../../services/alimtalk/sendNotification";
import { resolveOrgSlackBotToken, sendSlackDMToUser } from "../../services/slack/notifySlackUser";
import { toKSTDate, getKSTDateString } from "../../utils/kstDate";
import { captureError } from "../../core/sentry";
import * as logger from "firebase-functions/logger";
import { createOrgMemberChecker } from "../../utils/orgMembership";

const db = getFirestore();

/** Firestore `in` 절의 값 상한 — §2(운행일지 조회)와 §3(다일 형제 조회)이 함께 쓴다 */
const IN_CHUNK = 30;

/**
 * 운행 중인 바로 운행에 일지 알림을 보내기까지 추정 종료 시각 뒤로 더 기다리는 시간(분).
 *
 * 바로 운행의 endTime은 사람이 정한 반납 시각이 아니라 출발 시각 + 경로 소요시간으로
 * **추정한 값**이다(calcEndTime). 그대로 쓰면 추정보다 오래 운행하는 사람이 아직 차 안에서
 * "운행이 종료되었습니다" 알림을 받는다. 그렇다고 빼 버리면 운행 종료를 깜빡한 사람은
 * 끝내 알림을 못 받으므로, 여유를 두고 문구를 바꿔 보낸다.
 */
const QUICK_DRIVE_REMINDER_GRACE_MIN = 60;

/** "HH:MM"에 분을 더한다 — 자정을 넘기면 "24:00" 이상이 되어 당일 비교에서 항상 미래로 남는다 */
function addMinutes(hhmm: string, minutes: number): string {
    const [h, m] = hhmm.split(":").map(Number);
    const total = h * 60 + m + minutes;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** 운행 중인 바로 운행인가 — 종료 시각이 추정값이라 일지 알림 기준을 따로 둔다 */
function isOngoingQuickDrive(res: FirebaseFirestore.DocumentData): boolean {
    return res.isQuickDrive === true && res.status === "in_progress";
}

/**
 * 임박 알림의 조회 창(분) — **스케줄러 주기(1시간)와 같아야 한다.**
 *
 * 예전 창은 "지금부터 10분"이었다. 스케줄러가 15분 주기일 때 만든 값인데, 비용 절감으로
 * 매시 정각 실행(reservationReminderScheduler)이 된 뒤에도 그대로 남아 HH:00~HH:10에
 * 시작하는 예약만 알림을 받았다. 예약 시각은 30분 단위로 맞춰지므로 **HH:30 시작 예약은
 * 사전 알림을 한 번도 받지 못했다**(2026-06-04 주기 변경 ~ 2026-10 감사에서 발견).
 *
 * 창을 주기와 같게 두면 모든 예약이 시작 전 마지막 실행에서 한 번 걸린다(0~60분 전).
 * 정각 시작 예약은 앞 회차 창의 끝(+60)과 이번 회차 창의 시작(+0)에 모두 걸리지만
 * `reminderSent`가 두 번째 발송을 막는다. cron을 바꾸면 이 값도 함께 바꾼다.
 */
const UPCOMING_WINDOW_MIN = 60;

/**
 * 예약 시작 전 알림 + 운행일지 미작성 알림 + 미출발 알림 전송
 * reservationReminderScheduler가 평일 08~18시 매시 정각에 호출한다.
 *
 * 실패는 **삼키지 않고 다시 던진다.** 예전에는 console.error만 남기고 정상 반환해, 스케줄러가
 * 그 뒤에 heartbeat를 찍었다 — 알림 기능이 통째로 죽어도 헬스 체크는 녹색이고 Discord도
 * 조용했다. captureError로 Sentry·Discord에 올리고 던지면 heartbeat가 찍히지 않는다.
 */
export async function checkReservationReminders(): Promise<void> {
    const now = new Date();
    const kstNow = toKSTDate(now);

    const todayStr = getKSTDateString(now);
    const currentHH = String(kstNow.getHours()).padStart(2, "0");
    const currentMM = String(kstNow.getMinutes()).padStart(2, "0");
    const currentTime = `${currentHH}:${currentMM}`;
    const windowEndTime = addMinutes(currentTime, UPCOMING_WINDOW_MIN);
    // 이번 실행 동안 (사람, 기관) 소속 확인을 한 번씩만 읽는다
    const isOrgMember = createOrgMemberChecker();

    logger.info(`[Reminder] Check at ${todayStr} ${currentTime} (KST), upcoming until ${windowEndTime}`);

    try {
        // === 1. 예약 시작 전 알림 (다음 실행 전까지 시작하는 예약) ===
        // 다일 예약의 둘째 날 이후(startTime "00:00")는 여기 걸리지 않는다 — 하한이
        // `startTime >= currentTime`이고 이 스케줄러의 첫 실행이 08:00(KST)이라 항상 "00:00"보다 늦다.
        // (§3의 미출발 알림은 하한이 없어 걸렸다.) 이건 코드가 아니라 **cron에 기댄 전제**라
        // 스케줄을 새벽까지 넓히면 그날 깨진다 — schedulerCpuOptions.test.ts가 cron을 고정한다.
        // 상한은 마지막 실행(18:00)에서도 "19:00"이라 자정을 넘기지 않는다.
        const reservationsSnap = await db.collection("reservations")
            .where("date", "==", todayStr)
            .where("status", "==", "reserved")
            .where("startTime", ">=", currentTime)
            .where("startTime", "<=", windowEndTime)
            .get();

        // 기관별 Slack 봇 토큰 캐시 — 같은 run에서 동일 기관 연동 조회를 1회로 줄인다.
        // 값이 undefined면 미조회, null이면 미연동/조회 실패(재조회 안 함).
        const slackTokenByOrg = new Map<string, string | null>();

        let reminderCount = 0;
        for (const doc of reservationsSnap.docs) {
            const res = doc.data();
            if (res.reminderSent) continue;
            // 외부 대여는 받을 사람이 없다(명의자를 비운다 — createReservationCore). 빈 명의자 검사에만
            // 기대지 않고 명시적으로 건너뛴다 — 아래 2·3도 같다.
            if (res.externalLoan) continue;

            const targetUid = res.reservedByUid || res.userId;
            // 받는 사람이 이 예약의 기관 소속일 때만 보낸다 — 명의가 다른 기관 사람이면 건너뛴다(보안 점검 8번)
            if (targetUid && await isOrgMember(targetUid, res.organizationId)) {
                const title = "🚗 예약 임박";
                const body = `${res.vehicleDisplayName || "차량"} 예약이 ${res.startTime}에 시작됩니다.`;

                await sendPushToUser(targetUid, { title, body });
                await createInAppNotification(targetUid, "reservation_reminder", title, body, res.organizationId);

                // Slack DM(부가 채널) — 실패는 조용히 삼켜 FCM/인앱을 막지 않는다.
                const orgId = res.organizationId as string | undefined;
                if (orgId) {
                    let botToken = slackTokenByOrg.get(orgId);
                    if (botToken === undefined) {
                        botToken = await resolveOrgSlackBotToken(orgId);
                        slackTokenByOrg.set(orgId, botToken);
                    }
                    if (botToken) {
                        await sendSlackDMToUser(botToken, targetUid, `🚗 ${body}`);
                    }
                }

                await db.collection("reservations").doc(doc.id).update({
                    reminderSent: true,
                });

                reminderCount++;
            }
        }

        // === 2. 운행일지 미작성 알림 ===
        const completedSnap = await db.collection("reservations")
            .where("date", "==", todayStr)
            .where("status", "in", ["completed", "in_progress"])
            .get();

        let missedCount = 0;

        // 알림 대상 후보를 먼저 고른다 — 운행일지 존재 확인은 아래에서 한 번에 묶어서 한다.
        const missedCandidates = completedSnap.docs.filter((doc) => {
            const res = doc.data();
            const remindAfter = res.endTime && isOngoingQuickDrive(res)
                ? addMinutes(res.endTime, QUICK_DRIVE_REMINDER_GRACE_MIN)
                : res.endTime;
            if (remindAfter && remindAfter > currentTime) return false;
            if (res.driveLogReminderSent) return false;
            if (res.externalLoan) return false;
            return Boolean(res.reservedByUid || res.userId);
        });

        // 운행일지 존재 여부를 **후보 전체에 대해 한 번에** 조회한다.
        //
        // 예전에는 후보마다 `where(reservationId,==,id).limit(1)`을 따로 던졌다. Firestore는
        // **결과가 없는 쿼리에도 읽기 1건을 최소 과금**하므로, 일지를 아직 안 쓴 후보(= 알림을
        // 보내야 하는 바로 그 후보)가 많을수록 후보 수만큼 읽기가 그대로 청구됐다.
        // 묶으면 청크당 1회 왕복 + 실제로 존재하는 일지 수만큼만 읽는다.
        // 이 스케줄러는 평일 08~18시 매시(하루 11회) 돌아 예약 건수에 비례해 누적된다.
        const loggedReservationIds = new Set<string>();
        for (let i = 0; i < missedCandidates.length; i += IN_CHUNK) {
            const ids = missedCandidates.slice(i, i + IN_CHUNK).map((doc) => doc.id);
            const logsSnap = await db.collection("driveLogs")
                .where("reservationId", "in", ids)
                .get();
            for (const logDoc of logsSnap.docs) {
                const reservationId = logDoc.data().reservationId;
                if (typeof reservationId === "string") loggedReservationIds.add(reservationId);
            }
        }

        for (const doc of missedCandidates) {
            if (loggedReservationIds.has(doc.id)) continue; // 이미 작성됨

            const res = doc.data();
            const targetUid = (res.reservedByUid || res.userId) as string;
            if (!await isOrgMember(targetUid, res.organizationId)) continue;
            const title = "📝 운행일지 작성 알림";
            const body = isOngoingQuickDrive(res)
                ? `${res.vehicleDisplayName || "차량"} 운행을 마치셨다면 운행 종료 후 운행일지를 작성해주세요.`
                : `${res.vehicleDisplayName || "차량"} 운행이 종료되었습니다. 운행일지를 작성해주세요.`;

            await sendPushToUser(targetUid, { title, body });
            await createInAppNotification(targetUid, "drive_log_reminder", title, body, res.organizationId);

            await db.collection("reservations").doc(doc.id).update({
                driveLogReminderSent: true,
            });

            missedCount++;
        }

        // === 3. 미출발(No-show) 알림 ===
        const fifteenMinAgo = new Date(kstNow.getTime() - 15 * 60 * 1000);
        const agoHH = String(fifteenMinAgo.getHours()).padStart(2, "0");
        const agoMM = String(fifteenMinAgo.getMinutes()).padStart(2, "0");
        const fifteenMinAgoTime = `${agoHH}:${agoMM}`;

        const noShowSnap = await db.collection("reservations")
            .where("date", "==", todayStr)
            .where("status", "==", "reserved")
            .where("startTime", "<=", fifteenMinAgoTime)
            .get();

        let noShowCount = 0;

        // 알림 대상 후보를 먼저 고른다 — 다일 그룹 확인은 아래에서 한 번에 묶어서 한다.
        const noShowCandidates = noShowSnap.docs.filter((doc) => {
            const res = doc.data();
            if (res.noShowReminderSent) return false;
            if (res.externalLoan) return false;
            return Boolean(res.reservedByUid || res.userId);
        });

        // 다일(연속) 예약의 **둘째 날 이후**는 이 쿼리에 무조건 걸린다.
        //
        // 다일 예약은 하루당 문서 하나로 쪼개져 저장되고(첫날 = 실제 출발시각~23:59,
        // 중간 날 = 00:00~23:59, 마지막 날 = 00:00~반납시각), 같은 groupId를 공유한다.
        // 그래서 둘째 날 문서는 `startTime: "00:00"` · `status: "reserved"`인데, 운전자는
        // 이미 첫날 차를 가지고 나가 있고 운행일지는 돌아와서야 쓴다. 아침 첫 실행(08:00)에
        // 이 문서가 그대로 걸려 **운행 중인 사람에게 "아직 출발하지 않으셨나요?"가 간다.**
        // (#323이 붙인 driveLogReminderSent로는 못 막는다 — 그 표시는 일지를 쓴 뒤에야 붙고,
        //  이 알림은 일지를 쓰기 전인 아침에 나가기 때문이다.)
        //
        // 같은 groupId의 **앞선 날짜** 문서가 in_progress/completed면 이미 출발한 것으로 보고
        // 건너뛴다. 그룹 조회는 후보마다 따로 던지지 않는다 — Firestore는 결과가 없는 쿼리에도
        // 읽기 1건을 최소 과금하므로(§2와 같은 이유), groupId를 모아 `in` 절로 묶어
        // 청크당 1회만 왕복한다. 이 스케줄러는 평일 08~18시 매시(하루 11회) 돈다.
        //
        // completed도 근거로 본다. 이걸 빼면 **마지막 날 아침에 일지를 쓴 경우** 그 날
        // 문서에 헛알림이 되살아난다(일지는 출발한 날 문서를 가리키므로 첫날만 completed가 된다).
        //
        // 조기 반납으로 남은 날이 방치될 걱정은 여기서 하지 않는다 — 일지를 저장하면
        // 타지 않은 날은 cancelled로 정리되고(completeReservationGroupSiblings) 차량도 함께
        // 풀린다. cancelled는 이 쿼리의 `status == "reserved"`에 애초에 걸리지 않는다.
        //
        // 억제된 후보에는 noShowReminderSent를 붙이지 않으므로(진짜 미출발로 바뀌면 다시
        // 알려야 한다) 이 그룹 조회는 여행 기간 내내 매 실행마다 다시 나간다 — 그룹당
        // 문서 몇 건 규모라 감당 가능한 값으로 봤다.
        const groupIds = [...new Set(
            noShowCandidates
                .map((doc) => doc.data().groupId)
                .filter((id): id is string => typeof id === "string" && id !== "")
        )];

        // 그룹별 기관 — 형제 문서를 기관 경계 너머로 잘못 집계하지 않도록 대조용으로 쓴다.
        const orgByGroupId = new Map<string, unknown>();
        for (const doc of noShowCandidates) {
            const res = doc.data();
            if (typeof res.groupId === "string" && res.groupId) {
                orgByGroupId.set(res.groupId, res.organizationId);
            }
        }

        const startedGroupIds = new Set<string>();
        for (let i = 0; i < groupIds.length; i += IN_CHUNK) {
            const chunk = groupIds.slice(i, i + IN_CHUNK);
            const siblingsSnap = await db.collection("reservations")
                .where("groupId", "in", chunk)
                .get();

            for (const sibling of siblingsSnap.docs) {
                const sib = sibling.data();
                const gid = sib.groupId;
                if (typeof gid !== "string") continue;
                if (sib.organizationId !== orgByGroupId.get(gid)) continue; // 타 기관 문서는 무시
                if (sib.status !== "in_progress" && sib.status !== "completed") continue;
                // 앞선 날짜만 본다 — 오늘·이후 날짜는 "이미 출발했다"의 근거가 되지 못한다.
                if (typeof sib.date !== "string" || sib.date >= todayStr) continue;
                startedGroupIds.add(gid);
            }
        }

        for (const doc of noShowCandidates) {
            const res = doc.data();
            if (typeof res.groupId === "string" && startedGroupIds.has(res.groupId)) continue; // 운행 중인 다일 예약

            const targetUid = (res.reservedByUid || res.userId) as string;
            if (!await isOrgMember(targetUid, res.organizationId)) continue;
            const cancelUrl = `https://vehicle-drive-log.web.app?cancelReservation=${doc.id}`;
            const title = "🚨 예약 시작시간이 지났습니다";
            const body = `${res.vehicleDisplayName || "차량"} 예약(${res.startTime})이 시작되었으나 운행이 시작되지 않았습니다. 탭하여 예약을 취소하거나 유지하세요.`;

            await sendPushToUser(targetUid, { title, body }, {
                link: cancelUrl,
                reservationId: doc.id,
                action: "cancel_prompt",
            });
            await createInAppNotification(targetUid, "no_show_reminder", title, body, res.organizationId);

            await db.collection("reservations").doc(doc.id).update({
                noShowReminderSent: true,
            });

            noShowCount++;
        }

        logger.info(`[Reminder] Sent ${reminderCount} upcoming, ${missedCount} drive log, ${noShowCount} no-show reminders`);
    } catch (err: unknown) {
        logger.error("[Reminder] Failed:", (err as Error).message);
        captureError(err, { context: "reservationReminder", currentTime });
        throw err;
    }
}
