/**
 * actions/submitActions.ts
 * 예약 생성/수정 (handleSubmit) — 단일 / 다일 / 반복 예약 모두 처리
 */
import {
    createReservationSafe,
    updateReservation,
    detachFromRecurringGroup,
    deleteReservationGroup,
    deleteRecurringGroup,
    cancelRecurringGroup,
    getReservationsByDateRange,
} from '../../../lib/firestore';
import { format, startOfMonth, endOfMonth, eachDayOfInterval } from 'date-fns';
import { isNetworkUnavailableError } from '../../../lib/callableRetry';
import { buildMultiDaySlots, findOverlappingReservation, findOwnerOverlappingReservation, getCurrentTimeStr, getTodayStr } from '../../utils/reservationUtils';
import { composeReservationPassengers, MAX_PASSENGERS } from '../../utils/reservationPassengers';
import { isVehicleRestrictedForUser } from '../../../lib/vehicleUtils';
import { generateRecurringDates, generateRecurringGroupId } from '../../utils/recurringUtils';
import type { Reservation } from '../../../types/reservation';
import { invalidateDashboardCache } from '../../useTodayDashboard';
import type { ActionDeps } from './types';

/**
 * 예약 문서에 공통으로 들어가는 필드를 한 곳에서 만든다.
 *
 * 저장 경로가 여섯 갈래(단건 생성·수정 · 다일 생성·수정 · 반복 생성·수정 · 전환)이고 각자
 * 같은 조립을 반복하고 있었다. 필드를 하나 늘릴 때마다 여섯 번 복사해야 했고, 한 곳을
 * 빠뜨리면 **그 경로에서만 값이 조용히 사라진다.**
 *
 * 폼 상태를 통째로(`...form`) 넘기지 않는 것도 의도다. 폼에는 저장 대상이 아닌 입력 보조
 * 필드(반복 설정, 동승자 직접 입력 원문 등)가 섞여 있어 그대로 보내면 예약 문서를 오염시킨다.
 */
function buildReservationBaseData(
    deps: ActionDeps,
    { vehicleName, organizationId, routeData, passengers }: {
        vehicleName: string;
        /** 호출부에서 이미 존재를 확인한 값 (deps.userData는 null 허용 타입이라 여기서 다시 받는다) */
        organizationId: string;
        routeData: Partial<Pick<Reservation, 'routeDistance' | 'routeDuration' | 'routeTollFee'>>;
        passengers: Partial<Reservation>;
    },
) {
    const { form, user, userData, reservationSource } = deps;
    // 외부 대여는 명의자가 없다 — 명의자·표시 이름은 서버가 정한다(createReservationCore의 externalLoan).
    const owner = form.externalLoan
        ? { reservedByUid: '', externalLoan: { borrowerOrg: form.externalLoan.borrowerOrg.trim(), driverName: form.externalLoan.driverName.trim() } }
        : {
            reservedByUid: form.reservedByUid || user.uid,
            reservedByName: form.reservedByName || userData.name || user.email || '익명',
        };
    return {
        vehicleId: form.vehicleId,
        vehicleName,
        destination: form.destination,
        purpose: form.purpose,
        ...owner,
        organizationId,
        ...routeData,
        ...passengers,
        ...(reservationSource ? { source: reservationSource } : {}),
    };
}

/**
 * 승인제 기관에서 승인된 예약의 일정·차량을 바꾸면 서버가 승인 대기로 되돌린다.
 * 사용자는 "수정되었습니다"만 보고 확정이라고 믿기 쉬우므로 그 사실을 함께 알린다.
 */
function reapprovalNotice(result: { requiresReapproval?: boolean } | undefined) {
    return result?.requiresReapproval ? ' 일정이 바뀌어 관리자 승인을 다시 기다립니다.' : '';
}

export async function handleSubmit(e: React.FormEvent, deps: ActionDeps) {
    e.preventDefault();
    const {
        user, userData, form, selectedDate, currentMonth,
        vehicles, reservations, holidays, routeInfo, members = [],
        editingReservation, editingGroupId, editingRecurringGroupId,
        showToast, confirm, setSubmitting, setReservations, resetFormState, setRouteInfo,
        purposeRequired = false,
    } = deps;

    if (!user || !userData?.organizationId) return;
    // 외부 대여는 목적지를 모를 수 있다(빌려 간 기관이 정한다) — 대신 기관명·운전자가 필수다
    const externalLoan = form.externalLoan;
    if (!form.vehicleId || (!externalLoan && !form.destination) || !form.startTime || !form.endTime) {
        showToast('필수 정보를 입력해주세요.', 'warning');
        return;
    }
    // 기관이 [운행 목적 꼭 입력]을 켰을 때만. 외부 대여는 목적을 빌려 간 기관이 정하므로 제외한다
    if (purposeRequired && !externalLoan && !form.purpose?.trim()) {
        showToast('운행 목적을 입력해주세요. (예: 은행 방문, 도시락 배달)', 'warning');
        return;
    }
    if (externalLoan && (!externalLoan.borrowerOrg.trim() || !externalLoan.driverName.trim())) {
        showToast('빌려 가는 기관명과 운전자(담당자) 이름을 입력해주세요.', 'warning');
        return;
    }
    if (externalLoan && form.isRecurring) {
        showToast('외부 대여는 반복 예약으로 등록할 수 없습니다. 며칠이면 다일 예약을 쓰세요.', 'warning');
        return;
    }

    // 다일 예약 여부 판단
    const isRecurring = !!form.isRecurring;
    const effectiveEndDate = form.endDate || selectedDate;
    const isMultiDay = !isRecurring && effectiveEndDate > selectedDate;

    // 반복 그룹 수정 중에 반복을 끄면 = 전환. 다일 체크 여부로 목적지가 갈린다.
    //  · 다일 체크 없음 → **단건 전환**: 수정을 누른 그 회차만 남기고 나머지는 취소 (폼이 그 날짜를 명시한다)
    //  · 다일 체크 있음 → **다일 전환**: 그룹 전체를 시작일~종료일 연속 예약 한 건으로 바꾼다
    const isRecurringToSingle = !!editingRecurringGroupId && !isRecurring && !isMultiDay;
    const isRecurringToMultiDay = !!editingRecurringGroupId && !isRecurring && isMultiDay;
    if ((isRecurringToSingle || isRecurringToMultiDay) && !editingReservation) {
        // 대상 회차를 특정할 수 없으면 진행하지 않는다 (도달 불가에 가깝지만 조용히 지우는 것보다 낫다)
        showToast('전환할 예약을 찾을 수 없습니다. 목록에서 수정을 다시 눌러주세요.', 'warning');
        return;
    }

    // 다일 전환의 첫날은 폼이 '시작일'로 보여 주는 selectedDate(= 그룹의 첫 회차)다.
    // 그 회차 문서를 지우지 않고 첫날로 고쳐 쓰므로(실행부 주석 참고) 대상을 여기서 찾아 둔다.
    // 이미 운행이 끝난(completed) 회차는 기록을 덮어쓰게 되므로 대상에서 뺀다.
    const multiDayAnchor = isRecurringToMultiDay
        ? (reservations.find(r =>
            r.recurringGroupId === editingRecurringGroupId
            && r.date === selectedDate
            && r.status !== 'cancelled'
            && r.status !== 'completed') ?? null)
        : null;
    if (isRecurringToMultiDay && !multiDayAnchor) {
        showToast('전환할 시작일 예약을 찾을 수 없습니다. 목록에서 수정을 다시 눌러주세요.', 'warning');
        return;
    }

    // 다일 전환이 만들 날짜별 구간 — 검증(충돌)과 실제 생성이 같은 목록을 봐야 한다
    const multiDaySlots = isRecurringToMultiDay
        ? buildMultiDaySlots(selectedDate, effectiveEndDate, form.startTime, form.endTime)
        : [];

    // 반복 예약 대상 날짜 — 검증(지난 시간·충돌)과 실제 생성이 같은 목록을 봐야 한다
    const recurringStartDate = form.recurringStartDate || selectedDate;
    const recurringDates = isRecurring
        ? generateRecurringDates({
            startDate: recurringStartDate,
            endDate: form.recurringEndDate || recurringStartDate,
            selectedDays: form.recurringDays || [],
            holidays: holidays.map(h => ({ date: h.date, name: h.name })),
            excludeHolidays: form.excludeHolidays ?? true,
            excludedDates: form.excludedDates,
        })
        : [];

    // 시간 유효성은 입력 중이 아니라 여기서 판정한다.
    // 입력 도중의 중간값으로 되돌리면 오전↔오후 전환조차 불가능해진다(ReservationSidePanel 주석).
    //
    // 여러 날이면 시작 시각은 첫날, 종료 시각은 마지막 날의 것이라 비교할 대상이 아니다 — 예전에는
    // 여기서 막혀 "오후에 가져가 다음 날 오전에 반납"(14:00 → 이튿날 11:00)을 만들 수 없었다(외부 대여에서
    // 흔한 모양). 날짜별 구간(buildMultiDaySlots)은 각각 시작 < 종료이고 서버가 구간마다 다시 본다.
    if (!isMultiDay && !isRecurringToMultiDay && form.endTime <= form.startTime) {
        showToast('종료 시간은 시작 시간보다 늦어야 합니다.', 'warning');
        return;
    }

    // 지난 시간으로 옮기는 것만 막는다. 이미 시작 시간이 지난 예약의 목적지·차량만 고치는 것은
    // 막을 이유가 없으므로, 시간을 실제로 바꿨을 때(또는 신규 생성일 때)만 판정한다.
    const startTimeChanged = !editingReservation || form.startTime !== editingReservation.startTime;
    const firstTargetDate = isRecurringToSingle
        ? editingReservation!.date          // 전환은 남길 회차의 날짜에서 일어난다
        : isRecurring ? recurringDates[0] : selectedDate;
    if (startTimeChanged && firstTargetDate === getTodayStr() && form.startTime < getCurrentTimeStr()) {
        showToast(
            isRecurring
                ? '오늘 회차의 시작 시간이 이미 지났습니다. 미리보기에서 오늘 날짜를 제외하거나 시작일·시간을 조정해주세요.'
                : '이미 지난 시간으로는 예약할 수 없습니다.',
            'warning',
        );
        return;
    }

    // 업무 시간 외 (18:00 ~ 익일 08:59) 예약 확인
    if (form.startTime >= '18:00' || form.startTime < '09:00') {
        const isConfirmed = await confirm({
            title: '예약 시간 확인',
            message: '저녁 6시 이후나 아침 9시 이전 예약이 맞습니까?',
            confirmText: '예',
            cancelText: '아니요',
            confirmColor: 'primary',
        });
        if (!isConfirmed) {
            return;
        }
    }

    // 같은 차량이 같은 시간대에 이미 예약되어 있는지 검증 (클라이언트 사전 검사)
    //
    // 그룹 수정은 기존 예약을 지우고 다시 만드는 방식이라 **수정 중인 그룹 자신은 충돌이 아니다.**
    // 단건 excludeId만 넘기면 그룹의 나머지 날짜가 그대로 걸려 시간을 바꿀 수 없다.
    if (isRecurring) {
        // 반복 예약은 selectedDate가 아니라 실제로 만들어질 날짜들을 봐야 한다.
        // (selectedDate는 반복 기간 밖일 수 있어, 그 날의 남의 예약 때문에 엉뚱하게 막히던 자리다.)
        const conflictDate = recurringDates.find(dateStr => findOverlappingReservation(reservations, {
            vehicleId: form.vehicleId,
            date: dateStr,
            startTime: form.startTime,
            endTime: form.endTime,
            excludeRecurringGroupId: editingRecurringGroupId,
        }));
        if (conflictDate) {
            showToast(`${conflictDate}에 해당 차량이 이미 예약되어 있습니다. 미리보기에서 그 날짜를 제외하거나 시간을 조정해주세요.`, 'warning');
            return;
        }
    } else if (isRecurringToMultiDay) {
        // 전환은 여러 날을 한꺼번에 만든다. 첫날만 보고 시작하면 중간 날짜에서 막히는데,
        // 그때는 이미 반복 그룹을 취소한 뒤라 되돌릴 것이 없다. **전 구간을 먼저** 확인한다.
        // 같은 그룹의 회차는 전환과 함께 취소되므로 충돌로 보지 않는다.
        const conflictSlot = multiDaySlots.find(slot => findOverlappingReservation(reservations, {
            vehicleId: form.vehicleId,
            date: slot.date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            excludeRecurringGroupId: editingRecurringGroupId,
        }));
        if (conflictSlot) {
            showToast(`${conflictSlot.date}에 해당 차량이 이미 예약되어 있습니다. 기간이나 시간을 조정해주세요.`, 'warning');
            return;
        }
    } else {
        const vehicleOverlap = findOverlappingReservation(reservations, {
            // 전환은 selectedDate(그룹 첫 날)가 아니라 남길 회차의 날짜를 검사한다
            vehicleId: form.vehicleId,
            date: isRecurringToSingle ? editingReservation!.date : selectedDate,
            startTime: form.startTime,
            endTime: isMultiDay ? '23:59' : form.endTime,
            excludeId: editingReservation?.id || null,
            excludeGroupId: editingGroupId,
            // 나머지 회차는 전환과 함께 취소되므로 충돌로 보지 않는다
            excludeRecurringGroupId: isRecurringToSingle ? editingRecurringGroupId : null,
        });
        if (vehicleOverlap) {
            showToast(`해당 차량은 ${vehicleOverlap.startTime} ~ ${vehicleOverlap.endTime}에 이미 예약되어 있습니다.`, 'warning');
            return;
        }
    }

    // 되돌릴 수 없는 전환이므로 남는 날짜와 취소 건수를 밝히고 확인을 받는다
    if (isRecurringToSingle) {
        const siblingCount = reservations.filter(r =>
            r.recurringGroupId === editingRecurringGroupId
            && r.status !== 'cancelled'
            && r.id !== editingReservation!.id
        ).length;
        const isConfirmed = await confirm({
            title: '단건 예약으로 전환',
            message: `${editingReservation!.date} 예약만 남기고 나머지 ${siblingCount}건을 취소합니다.\n계속하시겠습니까?`,
            confirmText: '전환',
            confirmColor: 'danger',
        });
        if (!isConfirmed) return;
    }

    if (isRecurringToMultiDay) {
        const siblingCount = reservations.filter(r =>
            r.recurringGroupId === editingRecurringGroupId
            && r.status !== 'cancelled'
            && r.id !== multiDayAnchor!.id
        ).length;
        const isConfirmed = await confirm({
            title: '다일 예약으로 전환',
            message: `${selectedDate} ~ ${effectiveEndDate} (${multiDaySlots.length}일간) 연속 예약으로 바꾸고, 반복 예약 ${siblingCount}건을 취소합니다.\n계속하시겠습니까?`,
            confirmText: '전환',
            confirmColor: 'danger',
        });
        if (!isConfirmed) return;
    }

    // 한 사람은 같은 시간에 차량 한 대만 예약한다 — 차량이 달라도 사람이 겹치면 막는다.
    // 위 차량 검사와 **같은 제외 규칙**을 쓰므로, 수정 중인 자기 예약·그룹은 충돌이 아니다.
    // 서버 코어(createReservationCore)가 같은 규칙으로 다시 판정한다.
    // 외부 대여는 명의자가 없어 이 검사의 대상이 아니다(서버도 건너뛴다)
    const ownerUid = form.reservedByUid || user.uid;
    const ownerName = form.reservedByName || userData.name || '해당 직원';
    // 다일은 **전 구간**을 본다. 첫날만 보고 시작하면 중간 날짜에서 서버가 거부하는데,
    // 그때는 앞 날짜 예약이 이미 만들어진 뒤라 반쪽짜리 그룹이 남는다.
    const ownerConflictSlots = isRecurring
        ? recurringDates.map(dateStr => ({ date: dateStr, startTime: form.startTime, endTime: form.endTime }))
        : isRecurringToMultiDay
            ? multiDaySlots
            : isRecurringToSingle
                ? [{ date: editingReservation!.date, startTime: form.startTime, endTime: form.endTime }]
                : isMultiDay
                    ? buildMultiDaySlots(selectedDate, effectiveEndDate, form.startTime, form.endTime)
                    : [{ date: selectedDate, startTime: form.startTime, endTime: form.endTime }];

    for (const slot of externalLoan ? [] : ownerConflictSlots) {
        const ownerOverlap = findOwnerOverlappingReservation(reservations, {
            reservedByUid: ownerUid,
            date: slot.date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            excludeId: editingReservation?.id || null,
            excludeGroupId: editingGroupId,
            excludeRecurringGroupId: isRecurring || isRecurringToSingle || isRecurringToMultiDay
                ? editingRecurringGroupId
                : null,
        });
        if (ownerOverlap) {
            showToast(
                `${ownerName}님은 ${slot.date} ${ownerOverlap.startTime} ~ ${ownerOverlap.endTime}에 ${ownerOverlap.vehicleName || '다른 차량'} 예약이 있습니다. 한 사람은 같은 시간에 한 대만 예약할 수 있습니다.`,
                'warning',
            );
            return;
        }
    }

    // 동승자 인원 상한 (서버 createReservationCore도 같은 값으로 재검증한다)
    const passengerTotal = (form.passengerUids?.length || 0)
        + (form.passengerExternalNames ? form.passengerExternalNames.split(',').filter(n => n.trim()).length : 0);
    if (passengerTotal > MAX_PASSENGERS) {
        showToast(`동승자는 최대 ${MAX_PASSENGERS}명까지 지정할 수 있습니다.`, 'warning');
        return;
    }

    // 차량별 사용 가능 직원 제한 검증 (UI 비활성의 방어적 이중 체크, 서버 콜러블에서도 재검증됨)
    const selectedVehicle = vehicles.find(v => v.id === form.vehicleId);
    // 외부 대여는 기관 구성원이 운전하지 않으므로 사용 제한의 대상이 아니다(서버도 같다)
    if (!externalLoan && selectedVehicle && isVehicleRestrictedForUser(selectedVehicle, user.uid)) {
        showToast('이 차량은 지정된 직원만 예약할 수 있습니다.', 'warning');
        return;
    }

    setSubmitting(true);
    try {
        const vehicleName = selectedVehicle?.displayName || selectedVehicle?.name || '';

        // 경로 정보 (routeInfo가 있으면 포함)
        const routeData = routeInfo ? {
            routeDistance: routeInfo.distance,
            routeDuration: routeInfo.duration,
            routeTollFee: routeInfo.tollFee || 0,
        } : {};

        // 동승자(예정) — 생성은 값이 있을 때만 필드를 만들고, 수정은 빈 값도 명시적으로 보낸다.
        // 수정에서 undefined로 두면 updateReservation이 걸러 내 **지운 동승자가 그대로 남는다.**
        const passengers = composeReservationPassengers(form, members);
        const passengersForUpdate = composeReservationPassengers(form, members, { clearWhenEmpty: true });
        const baseData = buildReservationBaseData(deps, {
            vehicleName,
            organizationId: userData.organizationId!,
            routeData,
            passengers,
        });

        if (isRecurringToSingle) {
            // ── 반복 → 단건 전환 ──
            // 순서가 중요하다. 먼저 나머지를 취소하고, 남길 회차를 마지막에 떼어낸다.
            // 반대로 하면 떼어낸 뒤 취소가 실패했을 때 단건과 살아 있는 반복 회차가 함께 남아
            // 사용자가 무엇이 유효한지 알 수 없다. 이 순서라면 두 번째가 실패해도 남는 것은
            // "아직 그룹에 속한 예약 1건"이고, 다시 전환하면 된다.
            //
            // 삭제가 아니라 **취소**인 이유: Rules의 예약 delete는 소유자 본인만 허용한다.
            // 기관 관리자가 직원의 반복 예약을 전환하는 경로를 막지 않으려면 update여야 한다.
            // 취소는 기록이 남는다는 점에서도 이 작업에 더 맞다(무엇이 왜 사라졌는지 보인다).
            const cancelled = await cancelRecurringGroup(
                editingRecurringGroupId!,
                userData.organizationId!,
                editingReservation!.id,
            );
            const detached = await detachFromRecurringGroup(editingReservation!.id, {
                ...baseData,
                ...passengersForUpdate,
                startTime: form.startTime,
                endTime: form.endTime,
            });
            showToast(`${editingReservation!.date} 단건 예약으로 전환되었습니다. (반복 ${cancelled}건 취소)${reapprovalNotice(detached)}`);
        } else if (isRecurringToMultiDay) {
            // ── 반복 → 다일 전환 ──
            // 순서는 단건 전환과 같은 이유로 정해진다. 먼저 만들면 아직 살아 있는 반복 회차와
            // 같은 차량·같은 날짜가 겹쳐 서버가 거부하므로, **취소가 반드시 앞**이다.
            // 그다음 남긴 첫날 회차를 새 다일 그룹으로 옮기고, 둘째 날부터를 만든다.
            const newGroupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const cancelled = await cancelRecurringGroup(
                editingRecurringGroupId!,
                userData.organizationId!,
                multiDayAnchor!.id,
            );

            // 첫날은 남긴 회차를 **고쳐 쓴다**. 지우고 다시 만들면 삭제 권한(소유자 한정)에 걸리고
            // 명의가 호출자에게 넘어간다 — 단건 전환이 detach를 쓰는 것과 같은 이유다.
            await detachFromRecurringGroup(multiDayAnchor!.id, {
                ...baseData,
                ...passengersForUpdate,
                startTime: multiDaySlots[0].startTime,
                endTime: multiDaySlots[0].endTime,
                groupId: newGroupId,
            });

            for (const slot of multiDaySlots.slice(1)) {
                await createReservationSafe({
                    ...baseData,
                    groupId: newGroupId,
                    date: slot.date,
                    startTime: slot.startTime,
                    endTime: slot.endTime,
                });
            }
            showToast(`${multiDaySlots.length}일간 다일 예약으로 전환되었습니다. (반복 ${cancelled}건 취소)`);
        } else if (editingReservation && editingGroupId) {
            // ── 다일 예약 그룹 수정: 기존 그룹 삭제 → 새 그룹 재생성 ──
            await deleteReservationGroup(editingGroupId, userData.organizationId!);

            const newGroupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const effectiveEndDateForGroup = form.endDate || selectedDate;
            const startD = new Date(selectedDate + 'T00:00');
            const endD = new Date(effectiveEndDateForGroup + 'T00:00');
            const days = eachDayOfInterval({ start: startD, end: endD });
            const totalDays = days.length;

            for (let i = 0; i < totalDays; i++) {
                const dayStr = format(days[i], 'yyyy-MM-dd');
                const dayStartTime = i === 0 ? form.startTime : '00:00';
                const dayEndTime = i === totalDays - 1 ? form.endTime : '23:59';
                await createReservationSafe({
                    ...baseData,
                    groupId: newGroupId,
                    date: dayStr,
                    startTime: dayStartTime,
                    endTime: dayEndTime,
                });
            }
            showToast(`${totalDays}일간 다일 예약이 수정되었습니다.`);
        } else if (editingReservation && !editingRecurringGroupId) {
            // 반복 그룹 수정은 아래 전용 블록이 그룹째 다시 만든다.
            // 이 분기가 그것까지 받아 단건 저장을 시도하면, 폼에 남은 반복 설정 필드가
            // 예약 문서에 섞여 들어가거나 undefined 값으로 저장이 실패한다.
            const updated = await updateReservation(editingReservation.id, {
                ...baseData,
                ...passengersForUpdate,
                startTime: form.startTime,
                endTime: form.endTime,
            });
            showToast(`예약이 수정되었습니다.${reapprovalNotice(updated)}`);
        } else if (isMultiDay) {
            // ── 다일 연속 예약 생성 ──
            const groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const startD = new Date(selectedDate + 'T00:00');
            const endD = new Date(effectiveEndDate + 'T00:00');
            const days = eachDayOfInterval({ start: startD, end: endD });
            const totalDays = days.length;

            for (let i = 0; i < totalDays; i++) {
                const dayStr = format(days[i], 'yyyy-MM-dd');
                const dayStartTime = i === 0 ? form.startTime : '00:00';
                const dayEndTime = i === totalDays - 1 ? form.endTime : '23:59';
                await createReservationSafe({
                    ...baseData,
                    groupId,
                    date: dayStr,
                    startTime: dayStartTime,
                    endTime: dayEndTime,
                });
            }
            showToast(`${totalDays}일간 다일 예약이 완료되었습니다.`);
        } else if (!isRecurring) {
            // ── 단일 날짜 예약 (기존 로직) ──
            // 반복 예약은 아래 전용 블록에서 모든 날짜를 일괄 생성하므로 여기서 단일 생성하지 않는다.
            // (과거 이 분기가 selectedDate에 단일 예약을 먼저 만들어 반복 루프 첫 날짜와 409 충돌을 일으켰음)
            await createReservationSafe({
                ...baseData,
                date: selectedDate,
                startTime: form.startTime,
                endTime: form.endTime,
            });
            showToast('예약이 완료되었습니다.');
        }

        // ── 반복 예약 생성 ──
        if (isRecurring && !editingRecurringGroupId && !editingReservation) {
            if (recurringDates.length === 0) {
                showToast('반복 예약할 날짜가 없습니다. 요일과 기간을 확인해주세요.', 'warning');
                setSubmitting(false);
                return;
            }

            const rGroupId = generateRecurringGroupId();

            // 충돌이 아닌 날짜만 생성 (사용자가 미리보기에서 확인함)
            for (const dateStr of recurringDates) {
                await createReservationSafe({
                    ...baseData,
                    recurringGroupId: rGroupId,
                    startTime: form.startTime,
                    endTime: form.endTime,
                    date: dateStr,
                });
            }
            showToast(`🔄 반복 예약 ${recurringDates.length}건이 생성되었습니다.`);
        }

        // ── 반복 예약 그룹 수정 ──
        // 전환(반복 → 단건)은 위에서 이미 끝났으므로 여기 들어오면 안 된다.
        if (editingRecurringGroupId && isRecurring) {
            // 삭제보다 검증이 **먼저**다. 지우고 나서 만들 날짜가 없다는 것을 알면
            // 그룹만 사라지고 아무것도 남지 않는다 (되돌릴 방법이 없다).
            if (recurringDates.length === 0) {
                showToast('반복 예약할 날짜가 없습니다.', 'warning');
                setSubmitting(false);
                return;
            }

            await deleteRecurringGroup(editingRecurringGroupId, userData.organizationId!);

            const rGroupId = generateRecurringGroupId();

            for (const dateStr of recurringDates) {
                await createReservationSafe({
                    ...baseData,
                    recurringGroupId: rGroupId,
                    startTime: form.startTime,
                    endTime: form.endTime,
                    date: dateStr,
                });
            }
            showToast(`🔄 반복 예약 ${recurringDates.length}건이 수정되었습니다.`);
        }

        // 목록 새로고침
        const start = format(startOfMonth(currentMonth), 'yyyy-MM-dd');
        const end = format(endOfMonth(currentMonth), 'yyyy-MM-dd');
        const res = await getReservationsByDateRange(userData.organizationId, start, end);
        setReservations(res as Reservation[]);

        invalidateDashboardCache();
        resetFormState();
        setRouteInfo(null);
    } catch (error: unknown) {
        // Cloud Function already-exists 에러 처리
        const firebaseErr = error as { code?: string; message?: string };
        const errMsg = firebaseErr?.code === 'functions/already-exists'
            ? firebaseErr.message || '예약 처리에 실패했습니다.'
            : error instanceof Error ? error.message : '예약 처리에 실패했습니다.';
        // 연결 없음은 고장이 아니라 상황이라 경고로 띄운다 (문구는 NetworkUnavailableError가 담아 온다)
        showToast(errMsg, isNetworkUnavailableError(error) ? 'warning' : 'error');
    } finally {
        setSubmitting(false);
    }
}
