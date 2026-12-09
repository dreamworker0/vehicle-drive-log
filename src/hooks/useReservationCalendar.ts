import { useCallback, useMemo } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import { useConfirm } from './useConfirm';
import { format, addMonths, subMonths, startOfMonth, endOfMonth } from 'date-fns';
import { getReservationsByDateRange } from '../lib/firestore';
import { useReservationData } from './reservationCalendar/useReservationData';
import { useReservationForm } from './reservationCalendar/useReservationForm';
import { useRouteInfo } from './reservationCalendar/useRouteInfo';
import {
    handleSubmit as handleSubmitAction,
    handleEdit as handleEditAction,
    handleCancel as handleCancelAction,
    handleSaveFavorite as handleSaveFavoriteAction,
} from './reservationCalendar/reservationActions';
import type { Reservation } from '../types/reservation';

export default function useReservationCalendar({ isAdmin = false } = {}) {
    const { user, userData, orgFeatures, orgSites } = useAuth();
    const { showToast } = useToast();
    const { confirm } = useConfirm();

    // ── Form state (dates, editing state, UI toggles) ──
    const formHook = useReservationForm();
    const {
        currentMonth, setCurrentMonth,
        selectedDate, setSelectedDate,
        showForm, setShowForm,
        sideTab, setSideTab,
        submitting, setSubmitting,
        editingReservation, setEditingReservation,
        editingGroupId, setEditingGroupId,
        editingRecurringGroupId, setEditingRecurringGroupId,
        reservationSource,
        form, setForm,
        endTimeTouched, setEndTimeTouched,
        showFavSave, setShowFavSave,
        favName, setFavName,
        todayStr, isPastDate, isToday,
        getCurrentTimeStr, getMinStartTime,
        handleDateSelect, handleOpenForm: rawHandleOpenForm,
        resetFormState,
    } = formHook;

    // 예약 폼에서 동승자를 미리 입력하는 기관인지 (기관 설정, 기본 꺼짐)
    const reservationPassengerOn = orgFeatures.passenger && orgFeatures.reservationPassenger;

    // ── Data loading (vehicles, reservations, holidays, members, favorites) ──
    const dataHook = useReservationData({
        user, userData, isAdmin, showToast, currentMonth,
        needsMembers: reservationPassengerOn,
        calendarSyncEnabled: orgFeatures.googleCalendar,
    });
    const {
        vehicles, reservations, setReservations, loading,
        favorites, setFavorites, holidays, members, orgAddress,
        calendarDays, syncNow, syncing, lastSyncAt,
    } = dataHook;

    // ── Route info (tmap debounce, auto end-time) ──
    const { routeInfo, setRouteInfo, routeLoading, suggestedEndTime, freeRoadRoute, freeRoadLoading, handleFetchFreeRoad, departureSiteName } = useRouteInfo({
        form, setForm, orgAddress, orgSites, vehicles, endTimeTouched,
    });

    // ── Derived values ──
    const monthLabel = format(currentMonth, 'yyyy년 M월');
    const prevMonth = () => setCurrentMonth(subMonths(currentMonth, 1));
    const nextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));

    const selectedReservations = useMemo(() =>
        reservations.filter(r => r.date === selectedDate)
            .sort((a, b) => a.startTime.localeCompare(b.startTime)),
        [reservations, selectedDate]);

    // ── Wrap handleOpenForm to also clear routeInfo ──
    const handleOpenForm = (defaultVehicleId?: unknown) => {
        const result = rawHandleOpenForm(defaultVehicleId);
        if (result?.shouldClearRouteInfo) {
            setRouteInfo(null);
        }
    };

    // ── Action wrappers (forward deps) ──
    const handleSubmit = (e: React.FormEvent) =>
        handleSubmitAction(e, {
            user: user!,
            userData: userData!,
            form, selectedDate, currentMonth,
            vehicles, reservations, holidays,
            routeInfo, reservationSource, members,
            purposeRequired: orgFeatures.purposeRequired,
            editingReservation, editingGroupId, editingRecurringGroupId,
            showToast, confirm,
            setSubmitting, setReservations, resetFormState, setRouteInfo,
        });

    const handleEdit = (res: Reservation) =>
        handleEditAction(res, {
            reservations, members,
            setEditingReservation, setEditingGroupId, setEditingRecurringGroupId,
            setSelectedDate, setForm, setShowForm, setEndTimeTouched,
        });

    const handleCancel = (id: string) =>
        handleCancelAction(id, {
            reservations, userData, showToast, confirm, setReservations,
        });

    // 외부 대여 반납 — 모달이 운행일지를 쓰고 예약 묶음을 닫은 뒤 이 달 목록을 다시 읽는다
    const reloadReservations = useCallback(async () => {
        if (!userData?.organizationId) return;
        const start = format(startOfMonth(currentMonth), 'yyyy-MM-dd');
        const end = format(endOfMonth(currentMonth), 'yyyy-MM-dd');
        setReservations(await getReservationsByDateRange(userData.organizationId, start, end) as Reservation[]);
    }, [userData?.organizationId, currentMonth, setReservations]);

    const handleSaveFavorite = () =>
        handleSaveFavoriteAction({
            user: user!, userData, form, favName,
            showToast, setFavorites, setShowFavSave, setFavName,
        });

    const getNavigationDeeplink = (dest: string) => {
        return `https://map.kakao.com/link/to/${dest}`;
    };

    return {
        vehicles, loading, form, setForm,
        selectedDate, showForm, setShowForm,
        sideTab, setSideTab,
        submitting, editingReservation, editingGroupId, editingRecurringGroupId,
        favorites, routeInfo, routeLoading, suggestedEndTime, freeRoadRoute, freeRoadLoading, handleFetchFreeRoad,
        endTimeTouched, setEndTimeTouched,
        departureSiteName,
        showFavSave, setShowFavSave,
        favName, setFavName,
        calendarDays, monthLabel, todayStr,
        selectedReservations, isPastDate, isToday,
        user, members,
        reservationPassengerOn, orgFeatures,
        prevMonth, nextMonth,
        handleDateSelect,
        handleSubmit, handleEdit, handleCancel, handleSaveFavorite, handleOpenForm,
        getCurrentTimeStr, getMinStartTime,
        getNavigationDeeplink,
        holidays, reservations,
        syncNow, syncing, lastSyncAt,
        reloadReservations, orgId: userData?.organizationId,
    };
}
