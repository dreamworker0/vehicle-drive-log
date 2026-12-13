import { getFirestore } from "firebase-admin/firestore";
import { captureError } from "../../core/sentry";
import { log } from "../../utils/helpers";
import { getKSTDateString } from "../../utils/kstDate";
import { toDate } from "./kmChain";

/**
 * '바로 운행' 예약을 운행일지의 실제 날짜·시간으로 옮긴다.
 *
 * 바로 운행은 누르는 순간을 예약 시간으로 잡는다(useQuickDriveStart — 오늘 날짜, 지금 시각,
 * 끝 시각은 경로 소요 시간으로 추정). 그런데 운행을 **마친 뒤** 바로 운행을 눌러 기록하는
 * 직원이 많아, 일지의 실제 운행(어제 11:00~18:00)과 예약(오늘 07:32~09:32)이 어긋난다.
 * 캘린더 일정은 예약에서 만들어지므로 캘린더에는 **타지 않은 날·시간**이 뜨고, 탄 날은 빈다
 * (2026-12-09 장위종합사회복지관 신고: 8일 운행을 9일 아침에 적었더니 8일 캘린더가 비었다).
 *
 * 예약 날짜·시간은 Rules가 소유자 직접 쓰기를 막으므로(updateReservationSafe 전용) 서버에서
 * 고친다. 바꾸면 onReservationUpdated가 일정·시간 변경으로 보고 캘린더 일정을 옮긴다.
 *
 * **바로 운행 예약만** 옮긴다. 미리 잡은 예약은 관리자가 승인했거나 다른 사람이 보고 피해 간
 * 약속이라, 실제와 달라도 조용히 고치면 그 기록이 사라진다. 바로 운행 예약은 '지금 탄다'는
 * 표시일 뿐이라 일지가 정답이다.
 *
 * 하루 안에 끝난 운행만 옮긴다 — 예약 문서 하나는 하루짜리라 이틀에 걸친 운행을 담을 수 없다.
 *
 * 절대 던지지 않는다. 캘린더 표시를 맞추는 부가 작업이라, 실패가 km 동기화를 막으면 안 된다.
 */

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 예약에 옮겨 적을 실제 운행 일정 — 옮길 수 없는 일지면 null */
export interface ActualDriveSlot {
    date: string;
    startTime: string;
    endTime: string;
}

/**
 * 일지에서 실제 운행 일정(날짜·출발·도착 시각)을 읽는다.
 *
 * 일지의 도착일은 `timestamp`(도착 시각)가, 출발일은 이틀 이상 걸린 운행에서만 `startDate`가
 * 담는다(driveLogSchema 주석). 이틀에 걸쳤거나 시각이 없거나 도착이 출발보다 이르면 null이다.
 */
export function actualDriveSlot(data: Record<string, unknown>): ActualDriveSlot | null {
    if (!data.timestamp) return null;
    let arrival: Date;
    try {
        arrival = toDate(data.timestamp);
    } catch {
        return null;
    }
    if (Number.isNaN(arrival.getTime())) return null;
    const date = getKSTDateString(arrival);
    if (typeof data.startDate === "string" && data.startDate && data.startDate !== date) return null;
    const { startTime, endTime } = data;
    if (typeof startTime !== "string" || typeof endTime !== "string") return null;
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) return null;
    if (endTime <= startTime) return null;
    return { date, startTime, endTime };
}

/** 이 상태의 예약은 옮기지 않는다 — 취소·반려는 캘린더 일정이 없고, 승인 대기는 바로 운행에 생기지 않는다 */
const FROZEN_STATUSES = new Set(["cancelled", "rejected", "pending"]);

/** 일지가 저장됐는데 아직 끝나지 않은 것으로 남은 상태 — 옮기면서 완료로 닫는다 */
const OPEN_STATUSES = new Set(["in_progress", "in_use", "reserved"]);

/**
 * 이 일지를 쓴 사람이 그 예약을 옮겨도 되는가 — 예약자 본인, 또는 같은 기관 관리자.
 *
 * 일지의 reservationId는 클라이언트가 적는다. 예약자를 보지 않던 동안은 같은 기관 직원이 동료의
 * 바로 운행 예약 번호를 넣은 일지 한 건으로 그 예약을 원하는 날짜·시간으로 옮기고 완료로 닫을 수
 * 있었다 — 직원이 예약 일정을 직접 못 바꾸게 한 Rules 잠금(2026-10-03 감사 발견 1)을 돌아가는 길이었고,
 * 서버 쓰기라 감사기록에도 '알 수 없음'으로 남았다(2026-12-13 보안 점검 보통 4).
 * driverUid는 작성자가 남으로 지정할 수 있는 값이라 기준으로 쓰지 않는다.
 */
async function mayMoveReservation(r: Record<string, unknown>, data: Record<string, unknown>): Promise<boolean> {
    const author = data.createdByUid;
    if (typeof author !== "string" || !author) return false;
    if (r.reservedByUid === author) return true;
    const user = await getFirestore().collection("users").doc(author).get();
    const u = user.exists ? (user.data() ?? {}) : {};
    return u.role === "admin" && u.organizationId === r.organizationId;
}

export async function alignQuickDriveReservation(
    context: string,
    logId: string,
    data: Record<string, unknown>,
): Promise<"moved" | "skipped"> {
    const reservationId = data.reservationId;
    if (typeof reservationId !== "string" || !reservationId) return "skipped";
    const slot = actualDriveSlot(data);
    if (!slot) return "skipped";

    try {
        const ref = getFirestore().collection("reservations").doc(reservationId);
        const snap = await ref.get();
        if (!snap.exists) return "skipped";
        const r = snap.data() ?? {};

        if (r.isQuickDrive !== true) return "skipped";
        // 다른 기관·다른 차량의 예약은 건드리지 않는다 (일지의 reservationId는 클라이언트가 적는다)
        if (r.organizationId !== data.organizationId || r.vehicleId !== data.vehicleId) return "skipped";
        if (typeof r.status === "string" && FROZEN_STATUSES.has(r.status)) return "skipped";
        // 바로 운행은 다일 그룹을 만들지 않는다. 혹시 붙어 있으면 형제 날짜가 어긋나므로 두고 본다.
        if (r.groupId || r.recurringGroupId) return "skipped";
        if (r.date === slot.date && r.startTime === slot.startTime && r.endTime === slot.endTime) return "skipped";
        if (!await mayMoveReservation(r, data)) {
            log("WARNING", context, "남의 바로 운행 예약을 가리키는 일지 — 예약을 옮기지 않음", {
                logId, reservationId, author: data.createdByUid,
            });
            return "skipped";
        }

        // 아직 '운행 중'이면 함께 완료로 닫는다. 일지가 있으니 운행은 끝났다(화면의 자가 치유
        // useTodayDashboard와 같은 판단). 완료 쓰기가 실패했거나 아직 닿지 않은 채 날짜만 지난날로
        // 옮기면, 오늘 이후 예약만 읽는 자가 치유가 그 예약을 다시 찾지 못해 '운행 중'으로 영영 남는다.
        // 뒤늦게 닿는 클라이언트의 완료 쓰기는 completed → completed라 Rules가 그대로 통과시킨다.
        const update: Record<string, string> = { date: slot.date, startTime: slot.startTime, endTime: slot.endTime };
        if (typeof r.status === "string" && OPEN_STATUSES.has(r.status)) update.status = "completed";

        // 스탬프(lastEditId)는 찍지 않는다 — 서버 쓰기라 감사기록은 행위자 '알 수 없음'으로 남고,
        // 예약자에게 '다른 사람이 예약을 바꿨다'는 알림도 가지 않는다(notifyTargetOnOthersEdit).
        await ref.update(update);
        log("INFO", context, "바로 운행 예약을 일지의 실제 일정으로 옮김", {
            logId, reservationId,
            from: `${r.date} ${r.startTime}~${r.endTime}`,
            to: `${slot.date} ${slot.startTime}~${slot.endTime}`,
        });
        return "moved";
    } catch (error) {
        captureError(error, { context: `${context}.alignQuickDriveReservation`, logId, reservationId });
        return "skipped";
    }
}

/** 수정이 실제 운행 일정(또는 연결된 예약)을 바꿨는가 — 아니면 예약을 다시 읽지 않는다 */
export function driveSlotChanged(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
    if (before.reservationId !== after.reservationId) return true;
    const a = actualDriveSlot(before);
    const b = actualDriveSlot(after);
    return JSON.stringify(a) !== JSON.stringify(b);
}
