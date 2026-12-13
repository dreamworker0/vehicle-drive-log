/**
 * createReservationSafe — Firestore Transaction으로 예약 중복 방지
 *
 * 실제 검증·생성 로직은 services/reservation/createReservationCore.ts에 있고,
 * 이 콜러블은 인증 확인과 actorUid/actorOrgId 주입만 담당하는 얇은 래퍼다.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { checkRateLimitByUid } from "../../utils/rateLimit";
import { getRateLimits } from "../../utils/constants";
import { createReservationTx } from "../../services/reservation/createReservationCore";
import * as logger from "firebase-functions/logger";

export const createReservationSafe = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }
        // 사람당 시간 한도 — 캘린더 사용량을 지키는 상한이다(2026-12-13 보안 점검 보통 7).
        // 카운터 장애로 예약을 막지는 않는다(fail-open).
        const limit = await getRateLimits("createReservationSafe");
        await checkRateLimitByUid("createReservationSafe", request.auth.uid, limit.max, limit.windowSec);

        const {
            organizationId,
            vehicleId,
            vehicleName,
            reservedByName,
            date,
            startTime,
            endTime,
            purpose,
            destination,
            routeDistance,
            routeDuration,
            routeTollFee,
            groupId,
            recurringGroupId,
            source,
            // 명의자 지정 — 관리자가 직원 예약을 대행·수정할 때만 호출자와 달라진다.
            // 권한 판정은 코어(createReservationTx)가 한다.
            reservedByUid,
            // 동승자(예정) — 검증(인원 상한·정수)은 코어가 한다
            passengerUids,
            passengerNames,
            passengerCount,
            // 바로 운행 여부 — 화면이 보내던 값을 여기서 받지 않아 줄곧 버려졌다
            isQuickDrive,
            // 외부 대여(앱 미등록 기관) — 관리자 권한·형식 검증은 코어가 한다
            externalLoan,
        } = request.data;

        const { reservationId } = await createReservationTx({
            organizationId,
            vehicleId,
            vehicleName,
            reservedByName,
            date,
            startTime,
            endTime,
            purpose,
            destination,
            routeDistance,
            routeDuration,
            routeTollFee,
            groupId,
            recurringGroupId,
            source,
            reservedByUid,
            passengerUids,
            passengerNames,
            passengerCount,
            isQuickDrive,
            externalLoan,
            actorUid: request.auth.uid,
            actorOrgId: request.auth.token.orgId,
            actorRole: request.auth.token.role,
        });

        logger.info(`Reservation created safely: ${reservationId} (${vehicleName}, ${date} ${startTime}-${endTime})`);
        return { success: true, reservationId };
    }
);
