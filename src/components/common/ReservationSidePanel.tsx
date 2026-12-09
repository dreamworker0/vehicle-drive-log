/**
 * ReservationSidePanel — 예약 사이드 패널 (예약 폼 + 예약 목록)
 * ReservationCalendar에서 추출된 서브 컴포넌트
 */
import React, { useRef, useMemo, useCallback, useId } from 'react';
import { calcEndTime } from '../../hooks/utils/reservationUtils';
import { generateRecurringDates } from '../../hooks/utils/recurringUtils';
import VehicleSelector from './reservation/VehicleSelector';
import DestinationInput from './reservation/DestinationInput';
import RouteInfoPanel from './reservation/RouteInfoPanel';
import RecurringReservationPanel from './reservation/RecurringReservationPanel';
import ReservationTabContent from './reservation/ReservationTabContent';
import ReservationTypeSelector from './reservation/ReservationTypeSelector';
import ExternalLoanFields from './reservation/ExternalLoanFields';
import ReservationPassengerField from './reservation/ReservationPassengerField';
import PurposeChips from './PurposeChips';
import TimeInput from './TimeInput';
import type { Vehicle } from '../../types/vehicle';
import type { Favorite } from '../../types/favorite';
import type { Reservation, ReservationForm, PassengerFormValues } from '../../types/reservation';
import type { User as UserDoc } from '../../types/user';

interface Props {
    selectedDate: string;
    sideTab: 'list' | 'completed';
    setSideTab: (tab: 'list' | 'completed') => void;
    showForm: boolean;
    setShowForm: (show: boolean) => void;
    form: ReservationForm;
    setForm: React.Dispatch<React.SetStateAction<ReservationForm>>;
    vehicles: Vehicle[];
    favorites: Favorite[];
    selectedReservations: Reservation[];
    isPastDate: boolean;
    isToday: boolean;
    submitting: boolean;
    editingReservation: Reservation | null;
    editingGroupId?: string | null;
    routeInfo: { distance: number; duration: number; tollFee?: number; hasToll?: boolean; isMulti?: boolean } | null;
    /** 선택한 차량의 출발지 이름 — 분관이 없는 기관에서는 빈 문자열 */
    departureSiteName?: string;
    routeLoading: boolean;
    /** 경로 기준 권장 종료시간 — 덮어쓰지 않고 제안만 한다. 없으면 null */
    suggestedEndTime: string | null;
    /** 종료시간을 사람이 정했는가 — true면 시작시간을 바꿔도 종료시간을 건드리지 않는다 */
    endTimeTouched: boolean;
    /** 종료시간을 사람이 정했다고 표시 — 이후 경로 자동 계산이 그 값을 덮지 않는다 */
    setEndTimeTouched: (v: boolean) => void;
    freeRoadRoute?: { distance: number; duration: number; tollFee: number } | null;
    freeRoadLoading?: boolean;
    onFetchFreeRoad?: () => void;
    user: { uid?: string; id?: string } | null;
    isAdmin?: boolean;
    /** 기관이 외부 대여를 켰는가(설정 › 기능 사용). 수정 중인 기존 대여는 이 값과 무관하게 보인다 */
    externalLoanEnabled?: boolean;
    /** 기관 설정 › 24시간제 시각 입력 */
    time24h?: boolean;
    /** 기관이 운행 목적을 필수로 정했는가 — 목적 칸에 * 표시(검사는 저장 쪽) */
    purposeRequired?: boolean;
    members?: UserDoc[];
    getCurrentTimeStr: () => string;
    getMinStartTime: () => string;
    getNavigationDeeplink: (dest: string) => string;
    onSubmit: (e: React.FormEvent) => Promise<void>;
    onEdit: (res: Reservation) => void;
    onCancel: (id: string) => Promise<void>;
    /** 외부 대여 반납 처리 열기 — 관리자 전용(ReservationCalendar가 모달을 띄운다) */
    onReturnLoan?: (res: Reservation) => void;
    onSlotClick: (vehicleId: string, startTime: string, endTime: string) => void;
    showFavSave: boolean;
    setShowFavSave: (show: boolean) => void;
    favName: string;
    setFavName: (name: string) => void;
    onSaveFavorite: () => Promise<void>;
    onOpenForm: (defaultVehicleId?: string) => void;
    /** 사용자별 차량 사용 횟수 (useVehiclePriority에서 제공) */
    usageCounts?: Map<string, number>;
    recentDestinations?: string[];
    /** 공휴일 목록 (반복 예약에서 사용) */
    holidays?: { date: string; name: string }[];
    /** 전체 예약 목록 (반복 예약 충돌 검사용) */
    allReservations?: Reservation[];
    /** 편집 중인 반복 그룹 ID */
    editingRecurringGroupId?: string | null;
    /** 예약 시 동승자 미리 입력 사용 (기관 설정, 기본 꺼짐) */
    passengerEnabled?: boolean;
    passengerAllowList?: boolean;
    passengerAllowSearch?: boolean;
    passengerAllowCount?: boolean;
}

export default function ReservationSidePanel({
    selectedDate,
    sideTab,
    setSideTab,
    showForm,
    setShowForm,
    form,
    setForm,
    vehicles,
    favorites,
    selectedReservations,
    isPastDate,
    isToday,
    submitting,
    editingReservation,
    editingGroupId,
    routeInfo,
    departureSiteName = '',
    routeLoading,
    suggestedEndTime,
    endTimeTouched,
    setEndTimeTouched,
    freeRoadRoute,
    freeRoadLoading,
    onFetchFreeRoad,
    user,
    isAdmin = false,
    externalLoanEnabled = false,
    time24h = false,
    purposeRequired = false,
    members = [],
    getCurrentTimeStr,
    onSubmit,
    onEdit,
    onCancel,
    onReturnLoan,
    onSlotClick,
    showFavSave,
    setShowFavSave,
    favName,
    setFavName,
    onSaveFavorite,
    onOpenForm,
    usageCounts,
    recentDestinations = [],
    holidays = [],
    allReservations = [],
    editingRecurringGroupId,
    passengerEnabled = false,
    passengerAllowList = true,
    passengerAllowSearch = true,
    passengerAllowCount = true,
}: Props) {
    const destinationRef = useRef<HTMLInputElement>(null);
    const fieldId = useId();

    const handleDestinationChange = useCallback((destination: string) => {
        setForm(prev => ({ ...prev, destination }));
    }, [setForm]);

    // 동승자 입력의 부분 갱신 — memo된 입력 컴포넌트가 매 렌더 리렌더되지 않도록 참조를 고정한다.
    const handlePassengerChange = useCallback((patch: PassengerFormValues) => {
        setForm(prev => ({ ...prev, ...patch }));
    }, [setForm]);

    // 폐차 제외 + 사용 빈도순 정렬
    const sortedActiveVehicles = useMemo(() => {
        const filtered = vehicles.filter(v => !v.retired?.isRetired);
        if (!usageCounts || usageCounts.size === 0) return filtered;
        return [...filtered].sort((a, b) => (usageCounts.get(b.id) || 0) - (usageCounts.get(a.id) || 0));
    }, [vehicles, usageCounts]);

    // 실제로 오늘 날짜가 예약 대상에 포함되는지 여부 (다일/반복 예약 대응)
    const actualIsToday = useMemo(() => {
        if (!isToday) return false;
        if (form.isRecurring) {
            // 반복 예약일 경우, 실제 예약될 날짜 리스트에 오늘(selectedDate)이 포함되어 있는지 검사
            const recurringStartDate = form.recurringStartDate || selectedDate;
            const dates = generateRecurringDates({
                startDate: recurringStartDate,
                endDate: form.recurringEndDate || recurringStartDate,
                selectedDays: form.recurringDays || [],
                holidays: holidays || [],
                excludeHolidays: form.excludeHolidays ?? true,
                excludedDates: form.excludedDates,
            });
            return dates.includes(selectedDate);
        }
        return isToday;
    }, [isToday, form.isRecurring, form.recurringStartDate, selectedDate, form.recurringEndDate, form.recurringDays, holidays, form.excludeHolidays, form.excludedDates]);

    // 반복 예약에는 하한을 걸지 않는다. 오늘이 반복 날짜에 포함돼 있다는 이유로 `min`을 현재
    // 시각으로 잡으면, 내일 이후 날짜에 유효한 오전 시간대를 **브라우저 기본 검증이 막아**
    // 폼 제출 자체가 되지 않는다. 오늘 회차가 이미 지난 경우는 제출 시점에 판정한다
    // (handleSubmit — 안내와 함께 차단하고, 미리보기에서 오늘을 제외하면 통과한다).
    const effectiveMinTime = actualIsToday && !form.isRecurring ? getCurrentTimeStr() : '00:00';

    // 반복 그룹을 수정하다가 반복 체크를 끈 상태 = 전환 (handleSubmit이 같은 조건으로 판정한다).
    // 다일 체크 여부로 목적지가 갈린다 — 단건 전환 vs 다일(연속) 전환.
    const isMultiDaySelected = !!form.endDate && form.endDate > selectedDate && !form.isRecurring;
    const isConvertingRecurring = !!editingRecurringGroupId && !form.isRecurring && !!editingReservation;
    const isRecurringToSingle = isConvertingRecurring && !isMultiDaySelected;
    const isRecurringToMultiDay = isConvertingRecurring && isMultiDaySelected;

    // 다일 전환의 일수 (첫날 포함)
    const multiDayCount = useMemo(() => {
        if (!isRecurringToMultiDay || !form.endDate) return 0;
        const start = new Date(selectedDate + 'T00:00');
        const end = new Date(form.endDate + 'T00:00');
        return Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    }, [isRecurringToMultiDay, form.endDate, selectedDate]);

    // 전환 시 취소될 나머지 회차 수 (남는 회차 1건은 제외)
    const recurringSiblingCount = useMemo(() => {
        if (!editingRecurringGroupId || !editingReservation) return 0;
        return allReservations.filter(r =>
            r.recurringGroupId === editingRecurringGroupId
            && r.status !== 'cancelled'
            && r.id !== editingReservation.id
        ).length;
    }, [allReservations, editingRecurringGroupId, editingReservation]);

    // 예약자 드롭다운 — 지금 명의에 해당하는 구성원과, 캘린더 일정의 이름과 명의가 어긋나는지
    const ownerMember = members.find(m => m.id === form.reservedByUid);
    // 일정 제목의 이름과 명의가 다르고 아직 예약자를 바꾸지 않았을 때만 안내한다
    const calendarNameMismatch = !!editingReservation
        && editingReservation.syncSource === 'calendar'
        && !!ownerMember
        && form.reservedByUid === editingReservation.reservedByUid
        && !!editingReservation.reservedByName
        && ownerMember.name !== editingReservation.reservedByName;

    if (!selectedDate) {
        return (
            <div className="glass-card p-8 text-center">
                <div className="text-3xl mb-2">📅</div>
                <p className="text-sm text-surface-500 dark:text-surface-400">날짜를 선택하세요</p>
            </div>
        );
    }

    const activeRes = selectedReservations.filter(r => r.status !== 'completed' && r.status !== 'cancelled');
    const completedRes = selectedReservations.filter(r => r.status === 'completed');

    return (
        <div className="glass-card p-4">
            {/* 날짜 헤더 + 예약하기 버튼 */}
            <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-surface-900 dark:text-surface-100">
                    {new Date(selectedDate + 'T00:00').toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short' })}
                </h3>
                {!isPastDate && (
                    <button
                        onClick={() => onOpenForm(showForm ? undefined : sortedActiveVehicles[0]?.id)}
                        className={`text-xs font-medium px-4 py-2 min-h-[48px] rounded-lg transition-all ${showForm
                            ? 'bg-surface-200 text-surface-600 dark:bg-surface-600 dark:text-surface-300'
                            : 'bg-primary-500 text-white hover:bg-primary-600 shadow-sm'
                            }`}
                    >
                        {showForm ? '닫기' : '+ 예약'}
                    </button>
                )}
            </div>

            {/* 예약 폼 (슬라이드다운)
                지난 날짜에도 **수정 중일 때는** 폼을 연다. 지난 날짜에 새 예약을 만드는 길은
                여전히 닫혀 있지만(위 '+ 예약' 버튼 숨김), 이미 있는 예약의 수정까지 막으면
                목록의 '수정' 버튼이 눌러도 아무 일도 일어나지 않는 죽은 버튼이 된다. */}
            {showForm && (!isPastDate || !!editingReservation) && (
                <div className="mb-4 p-3 rounded-xl bg-primary-50/50 border border-primary-100 dark:bg-surface-700/50 dark:border-surface-600 animate-fade-in">
                    <form onSubmit={onSubmit} className="space-y-4">
                        <VehicleSelector
                            vehicles={sortedActiveVehicles}
                            selectedVehicleId={form.vehicleId}
                            onSelect={vehicleId => setForm(prev => ({ ...prev, vehicleId }))}
                            usageCounts={usageCounts}
                            destinationRef={destinationRef}
                        />
                        {/* 외부 대여 — 관리자 전용. 일반 예약을 수정할 때는 보이지 않는다(대여로 바꾸려면 새로 등록) */}
                        {isAdmin && (editingReservation ? Boolean(editingReservation.externalLoan) : externalLoanEnabled) && (
                            <ExternalLoanFields form={form} setForm={setForm} locked={Boolean(editingReservation)} />
                        )}
                        {/* 관리자 모드: 예약자 선택 드롭다운 — 외부 대여는 명의자가 없어 숨긴다 */}
                        {isAdmin && editingReservation && !form.externalLoan && members.length > 0 && (
                            <div>
                                <label htmlFor={`${fieldId}-owner`} className="label text-xs">예약자</label>
                                <select
                                    id={`${fieldId}-owner`}
                                    value={form.reservedByUid || ''}
                                    onChange={e => {
                                        const selected = members.find(m => m.id === e.target.value);
                                        setForm({ ...form, reservedByUid: e.target.value, reservedByName: selected?.name || '' });
                                    }}
                                    className="input text-sm min-h-[48px]"
                                >
                                    {/* 명의가 구성원 목록에 없으면(캘린더 예약 등) 빈 칸을 보인다.
                                        없으면 브라우저가 첫 구성원을 골라 놓은 것처럼 보여 실제 명의와 화면이 어긋난다. */}
                                    {!ownerMember && (
                                        <option value={form.reservedByUid || ''} disabled>
                                            {form.reservedByName ? `${form.reservedByName} (구성원 아님)` : '예약자 선택'}
                                        </option>
                                    )}
                                    {members.map(m => (
                                        <option key={m.id} value={m.id}>
                                            {m.name || m.email} {m.role === 'admin' ? '(관리자)' : ''}
                                        </option>
                                    ))}
                                </select>
                                {calendarNameMismatch && (
                                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                                        📅 캘린더 일정에는 <strong>{editingReservation?.reservedByName}</strong> 님으로 적혀 있지만, 예약은 일정을 등록한 <strong>{ownerMember?.name}</strong> 님 명의예요. 실제로 운전하실 분으로 골라 주세요.
                                    </p>
                                )}
                            </div>
                        )}
                        <div>
                            <DestinationInput
                                destination={form.destination}
                                onChangeDestination={handleDestinationChange}
                                ref={destinationRef}
                                favorites={favorites}
                                recentDestinations={recentDestinations}
                                showFavSave={showFavSave}
                                setShowFavSave={setShowFavSave}
                                favName={favName}
                                setFavName={setFavName}
                                onSaveFavorite={onSaveFavorite}
                            />
                            {/* 경로 정보 */}
                            <RouteInfoPanel
                                routeInfo={routeInfo}
                                routeLoading={routeLoading}
                                freeRoadRoute={freeRoadRoute}
                                freeRoadLoading={freeRoadLoading}
                                onFetchFreeRoad={onFetchFreeRoad}
                                departureSiteName={departureSiteName}
                            />
                        </div>
                        <div>
                            <label htmlFor={`${fieldId}-purpose`} className="label text-sm font-medium">📝 목적{purposeRequired && !form.externalLoan && <> <span className="text-red-500 dark:text-red-400">*</span></>}</label>
                            <input
                                id={`${fieldId}-purpose`}
                                type="text"
                                value={form.purpose}
                                onChange={e => setForm({ ...form, purpose: e.target.value })}
                                className="input w-full mt-1 text-sm min-h-[48px]"
                                placeholder="출장, 외근 등"
                            />
                            <PurposeChips value={form.purpose} onSelect={text => setForm({ ...form, purpose: text })} />
                        </div>

                        {/* 동승자(예정) — 기관이 켠 경우에만. 기본은 접혀 있다.
                            여기 값은 운행일지 작성 화면의 초기값이 될 뿐, 확정 기록은 운행일지다. */}
                        {passengerEnabled && (
                            <ReservationPassengerField
                                values={form}
                                onChange={handlePassengerChange}
                                members={members}
                                allowList={passengerAllowList}
                                allowSearch={passengerAllowSearch}
                                allowCount={passengerAllowCount}
                                hint={<>
                                    예약 시점의 <strong>예정 인원</strong>입니다. 운행일지를 쓸 때 자동으로 채워지고, 실제 탑승은 그때 확정합니다.
                                    {form.isRecurring && ' 반복 예약은 모든 회차에 같은 인원이 적용됩니다.'}
                                </>}
                            />
                        )}

                        {/* 다일/반복 예약 체크박스 + 다일 날짜 선택 */}
                        <ReservationTypeSelector
                            form={form}
                            setForm={setForm}
                            selectedDate={selectedDate}
                            editingRecurringGroupId={editingRecurringGroupId}
                            hideRecurring={Boolean(form.externalLoan)}
                        />

                        {/* 반복 → 단건/다일 전환 안내
                            무엇이 남고 무엇이 사라지는지 저장 전에 밝힌다. 반복 체크를 끄면
                            패널이 사라지므로, 안내가 없으면 "그래서 어느 날짜가 남나"를 알 수 없다. */}
                        {isRecurringToSingle && editingReservation && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-900/20 dark:border-amber-800/40 animate-fade-in">
                                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">📌 단건 예약으로 전환</p>
                                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                    {new Date(editingReservation.date + 'T00:00').toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })} 예약만 남고,
                                    같은 반복 그룹의 나머지 {recurringSiblingCount}건은 취소됩니다.
                                </p>
                            </div>
                        )}
                        {isRecurringToMultiDay && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-900/20 dark:border-amber-800/40 animate-fade-in">
                                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">📌 다일(연속) 예약으로 전환</p>
                                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                    {selectedDate} ~ {form.endDate} <strong>{multiDayCount}일간</strong> 이어지는 예약 한 건이 되고,
                                    반복 그룹의 나머지 {recurringSiblingCount}건은 취소됩니다.
                                </p>
                                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-500">
                                    중간 날짜는 하루 종일 차량이 배정됩니다 (첫날 {form.startTime} 출발 ~ 마지막 날 {form.endTime} 반납).
                                </p>
                            </div>
                        )}

                        {/* 반복 예약 설정 패널 */}
                        {form.isRecurring && (
                            <RecurringReservationPanel
                                form={form}
                                setForm={setForm}
                                selectedDate={selectedDate}
                                holidays={holidays}
                                allReservations={allReservations}
                                editingRecurringGroupId={editingRecurringGroupId}
                            />
                        )}

                        {/* 시작/종료 시간
                            입력 도중의 값으로 판정해 되돌리지 않는다. time 입력은 오전/오후·시·분을
                            **한 칸씩** 바꾸며 그때마다 onChange를 부르는데, 중간값이 조건에 걸린다고
                            state 갱신을 건너뛰면 입력이 곧바로 이전 값으로 되돌아간다. 그래서 오후
                            11:30을 오전으로 바꾸거나 이른 시간으로 옮기는 것 자체가 불가능했다.
                            유효성은 제출 시점(handleSubmit)에서 판정한다. */}
                        <div>
                            <span id={`${fieldId}-time`} className="label text-sm font-medium mb-1">⏰ 운행 시간</span>
                            <div role="group" aria-labelledby={`${fieldId}-time`} className="flex items-center gap-2 mt-1">
                                <TimeInput
                                    ariaLabel="시작 시간"
                                    use24h={time24h}
                                    value={form.startTime}
                                    min={effectiveMinTime}
                                    onChange={val => {
                                        if (!val) return; // 브라우저가 입력 중간에 보내는 빈 값은 무시
                                        // 종료시간을 사람이 정해 뒀으면 건드리지 않는다 — 09:00~18:00을
                                        // 잡아 둔 사람이 시작을 옮겼다고 18:00을 버릴 이유가 없다.
                                        // 바꾸고 싶으면 아래 제안 줄을 누르면 된다.
                                        if (endTimeTouched) {
                                            setForm({ ...form, startTime: val });
                                            return;
                                        }
                                        // 경로를 모를 때도 종료시간은 따라 움직여야 한다(시작 + 1시간).
                                        // 안 움직이면 시작을 늦춘 순간 종료 < 시작이 되어 저장이 막힌다.
                                        setForm({ ...form, startTime: val, endTime: calcEndTime(val, routeInfo?.duration || 0) });
                                    }}
                                    className="input flex-1 text-base font-medium px-2 text-center min-h-[48px]"
                                />
                                <span className="text-surface-400 dark:text-surface-500 font-bold px-1 text-lg">~</span>
                                <TimeInput
                                    ariaLabel="종료 시간"
                                    use24h={time24h}
                                    value={form.endTime}
                                    onChange={val => {
                                        if (!val) return;
                                        // 직접 고른 값이다. 이후 경로 조회가 끝나도 덮지 않는다.
                                        setEndTimeTouched(true);
                                        setForm({ ...form, endTime: val });
                                    }}
                                    className="input flex-1 text-base font-medium px-2 text-center min-h-[48px]"
                                />
                            </div>
                            {/* 경로가 바뀌어도 사람이 정한 종료시간을 덮지 않는다 — 대신 여기서 권한다.
                                자동으로 채운 경우에는 계산값과 폼의 값이 같아 이 줄이 뜨지 않는다.
                                다일·반복 예약에서는 훅이 null을 주므로 역시 뜨지 않는다(칸의 뜻이 다르다). */}
                            {suggestedEndTime && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEndTimeTouched(true);
                                        setForm({ ...form, endTime: suggestedEndTime });
                                    }}
                                    className="mt-2 w-full flex items-center justify-between gap-2 rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-900/20 px-3 py-2 text-left text-xs text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors min-h-[40px]"
                                >
                                    <span>🕒 경로 기준 예상 종료 <strong className="font-semibold">{suggestedEndTime}</strong></span>
                                    <span className="shrink-0 font-semibold underline">적용</span>
                                </button>
                            )}
                        </div>
                        <button type="submit" disabled={submitting} className={`w-full btn-sm min-h-[48px] ${form.isRecurring ? 'bg-purple-500 hover:bg-purple-600 dark:hover:bg-purple-500 text-white rounded-xl py-2 font-semibold transition-colors disabled:opacity-50' : 'btn-primary'}`}>
                            {submitting
                                ? (isRecurringToSingle || isRecurringToMultiDay ? '전환 중...' : editingRecurringGroupId ? '반복 예약 수정 중...' : editingGroupId ? '다일 예약 수정 중...' : editingReservation ? '수정 중...' : form.isRecurring ? '반복 예약 생성 중...' : '예약 중...')
                                : (isRecurringToSingle ? '단건 예약으로 전환' : isRecurringToMultiDay ? '다일 예약으로 전환' : editingRecurringGroupId ? '반복 예약 수정' : editingGroupId ? '다일 예약 수정' : editingReservation ? '예약 수정' : form.isRecurring ? '반복 예약 확정' : '예약 확정')}
                        </button>
                    </form>
                </div>
            )}

            <ReservationTabContent
                sideTab={sideTab}
                setSideTab={setSideTab}
                activeRes={activeRes}
                completedRes={completedRes}
                sortedActiveVehicles={sortedActiveVehicles}
                selectedReservations={selectedReservations}
                onSlotClick={onSlotClick}
                isPastDate={isPastDate}
                isToday={isToday}
                onEdit={onEdit}
                onCancel={onCancel}
                onReturnLoan={onReturnLoan}
                user={user}
                isAdmin={isAdmin}
                setShowForm={setShowForm}
            />
        </div>
    );
}
