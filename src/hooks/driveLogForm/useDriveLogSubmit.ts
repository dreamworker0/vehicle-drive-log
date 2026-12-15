/**
 * driveLogForm/useDriveLogSubmit.ts
 * 운행일지 폼의 제출 및 사용자 입력 핸들러 모음
 */
import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createFavorite, getFavorites, getLastVehicleDriveLog, getAdjacentDriveLogs } from '../../lib/firestore';
import { resolveStartKm } from './resolveStartKm';
import { invalidateDashboardCache } from '../useTodayDashboard';
import { submitDriveLog, getEmptyForm } from './submitDriveLog';
import { validateDriveLogForm, buildDriveTimestamp } from '../utils/driveLogValidation';
import { validateEditKmRange, validateNewLogNextKm } from './editKmRange';
import { validateDriveWindow } from './driveWindow';
import { findVehicleNameAsDestination } from './destinationGuard';
import { adjustAdjacentLogs } from './adjustAdjacentLogs';
import { getDriveLogLockError, canBypassDriveLogLock } from '../../lib/driveLogLock';
import { captureError } from '../../lib/sentry';
import type { User } from 'firebase/auth';
import type { User as UserDoc } from '../../types/user';
import type { Favorite } from '../../types/favorite';
import type { Vehicle } from '../../types/vehicle';
import type { DriveLogForm, LocationState } from './types';
import type { HipassCard } from '../../types/hipass';
import type { DriveLog } from '../../types/driveLog';
import { hasDurableLocalCache } from '../../lib/firebase';

export interface SubmitDeps {
    // State & Form
    form: DriveLogForm;
    setForm: React.Dispatch<React.SetStateAction<DriveLogForm>>;
    orgId: string | null | undefined;
    user: User | null;
    userData: UserDoc | null; // 구체적인 타입이 필요할 수 있음
    vehicles: Vehicle[];
    selectedVehicle: Vehicle | undefined;
    selectedPassengers: UserDoc[];
    setSelectedPassengers: React.Dispatch<React.SetStateAction<UserDoc[]>>;
    externalPassengerCount: number;
    setExternalPassengerCount: (v: number) => void;
    setExternalPassengerNames: (v: string) => void;
    externalPassengerNames: string;
    selectedCoDrivers: UserDoc[];
    setSelectedCoDrivers: React.Dispatch<React.SetStateAction<UserDoc[]>>;
    externalCoDriverNames: string;
    setExternalCoDriverNames: (v: string) => void;
    setFavorites: React.Dispatch<React.SetStateAction<Favorite[]>>;
    setShowFavSave: (v: boolean) => void;
    setFavName: (v: string) => void;
    setSuccess: (v: boolean) => void;
    
    // Flags
    isElectric: boolean;
    /** 기관이 운행 목적을 필수로 정했는가(새로 쓰는 기록에만 — 수정은 막지 않는다) */
    purposeRequired?: boolean;
    isRetroactive: boolean;
    isEditMode: boolean;
    editLog: DriveLog | null;
    /** 수정을 마치고 돌아갈 관리자 화면(검증된 앱 안 경로). 없으면 '내 기록' */
    editReturnTo?: string | null;
    reservationData: LocationState | null;
    hipassCard: HipassCard | null;
    favName: string;
    lastDriveLog: DriveLog | null;
    nextDriveLog: DriveLog | null;
    setLastDriveLog: React.Dispatch<React.SetStateAction<DriveLog | null>>;
    
    // Helpers
    showToast: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
    runWithRetry: <T>(
        key: string,
        asyncFn: () => Promise<T>,
        opts?: {
            errorMessage?: string;
            onError?: (err: unknown) => boolean | void;
            timeoutMs?: number;
            useBackoff?: boolean;
            baseDelayMs?: number;
        }
    ) => Promise<T | undefined>;
    startTransition: (scope: () => Promise<void>) => void;
    ocrSuccess: boolean;
    ocrRecognizedKm?: number | null;
    /** 운행일지에 남길 출발지 이름 — 분관을 등록하지 않은 기관에서는 undefined */
    startLocation?: string;
}

/** 새 기록 직후 기록 조회의 상한 — 넘으면 검사를 건너뛰고 저장한다(저장이 느려지지 않게). */
const NEXT_LOG_LOOKUP_TIMEOUT_MS = 3000;

/**
 * 저장할 시각(`buildDriveTimestamp`, 서버가 쓰는 timestamp와 같은 값) 바로 뒤의 기록을 찾는다.
 * 실패·시간 초과면 null — 검사를 못 했을 뿐 저장을 막을 이유는 아니다.
 */
async function findNextDriveLogAt(orgId: string, vehicleId: string, form: DriveLogForm): Promise<DriveLog | null> {
    const timestamp = buildDriveTimestamp(form.driveDate, form.endTime, form.startTime, form.endDate);
    if (isNaN(timestamp.getTime())) return null;
    try {
        const lookup = getAdjacentDriveLogs(orgId, vehicleId, { id: '', timestamp } as DriveLog).then(r => r.next);
        const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), NEXT_LOG_LOOKUP_TIMEOUT_MS));
        return await Promise.race([lookup, timeout]);
    } catch {
        return null;
    }
}

export function useDriveLogSubmit(deps: SubmitDeps) {
    const navigate = useNavigate();
    const {
        form, setForm, orgId, user, userData, vehicles, selectedVehicle,
        selectedPassengers, setSelectedPassengers, externalPassengerCount, setExternalPassengerCount,
        externalPassengerNames, setExternalPassengerNames,
        selectedCoDrivers, setSelectedCoDrivers, externalCoDriverNames, setExternalCoDriverNames,
        setFavorites, setShowFavSave, setFavName, setSuccess,
        isElectric, purposeRequired = false, isRetroactive, isEditMode, editLog, editReturnTo, reservationData, hipassCard, favName,
        lastDriveLog, nextDriveLog, setLastDriveLog,
        showToast, runWithRetry, startTransition, ocrSuccess, ocrRecognizedKm, startLocation
    } = deps;

    const [confirmStartKm, setConfirmStartKm] = useState<{ original: number, suggested: number } | null>(null);
    /** 저장 전에 한 번 물어야 하는 것. null이면 물어볼 것이 없다. */
    const [confirmBeforeSave, setConfirmBeforeSave] = useState<{ vehicleName: string } | null>(null);
    /**
     * 확인을 이미 받았는가. state가 아니라 ref인 이유는 확인 직후 **같은 흐름에서 다시**
     * `handleSubmit`을 부르기 때문이다 — state였다면 그 호출이 보는 값은 아직 갱신 전이라
     * 모달이 무한히 다시 뜬다.
     */
    const submitConfirmedRef = useRef(false);
    // 직후 기록 조회를 기다리는 동안은 아직 startTransition 전이라 저장 단추가 잠기지 않는다 — 두 번 눌러 두 번 저장되지 않게 막는다.
    const checkingNextRef = useRef(false);
    const [kmRangeError, setKmRangeError] = useState<string | null>(null);

    const handleVehicleSelect = useCallback(async (vehicleId: string) => {
        const v = vehicles.find(veh => veh.id === vehicleId);
        const [km, lastLog] = await Promise.all([
            resolveStartKm(orgId!, vehicleId, {
                driveDate: form.driveDate,
                startTime: form.startTime,
                vehicle: v || null,
            }),
            getLastVehicleDriveLog(orgId!, vehicleId, isEditMode && editLog ? editLog.id : undefined)
        ]);
        setLastDriveLog(lastLog);
        setForm(prev => ({
            ...prev,
            vehicleId,
            vehicleName: v?.displayName || v?.name || '',
            startKm: km,
        }));
    }, [orgId, form.driveDate, form.startTime, vehicles, isEditMode, editLog, setForm, setLastDriveLog]);

    const handleFavoriteSelect = useCallback((fav: Favorite) => {
        // 폼에 채울 값은 `destination` 하나다 — getFavorites가 옛 문서(주소만·별칭만 있던 문서)까지
        // 보정해서 돌려준다. 뒤의 폴백은 그 보정을 거치지 않은 값이 들어오는 경우의 방어선이다.
        // 예전에는 `fav.address || fav.destination`이라 주소 없이 별칭만 저장한 즐겨찾기에서
        // undefined가 들어가, 다음 렌더의 form.destination.trim()에서 화면이 통째로 죽었다.
        setForm(prev => ({ ...prev, destination: fav.destination || fav.address || fav.name || '' }));
    }, [setForm]);

    const handleSaveFavorite = useCallback(async () => {
        if (!(form.destination || '').trim() || !user) return;
        try {
            await createFavorite({
                userId: user.uid,
                name: (favName || '').trim() || (form.destination || '').trim(),
                address: (form.destination || '').trim(),
                organizationId: orgId || '',
            });
        } catch (err) {
            console.error('즐겨찾기 저장 실패:', err);
            captureError(err, { context: 'useDriveLogForm.saveFavorite', destination: form.destination, orgId });
            showToast('즐겨찾기 저장에 실패했습니다.', 'error');
            return;
        }
        // 저장 뒤 목록 재조회 실패를 "저장 실패"로 알리면 창이 열린 채 남아 다시 눌러 중복 저장된다 — 따로 다룬다
        setShowFavSave(false);
        setFavName('');
        showToast('즐겨찾기에 저장되었습니다.', 'success');
        try {
            setFavorites(await getFavorites(user.uid));
        } catch {
            // 목록은 다음에 다시 읽는다
        }
    }, [form.destination, user, favName, orgId, setFavorites, setShowFavSave, setFavName, showToast]);

    const togglePassenger = useCallback((member: UserDoc) => {
        setSelectedPassengers(prev => {
            const exists = prev.find(p => p.id === member.id);
            if (exists) return prev.filter(p => p.id !== member.id);
            return [...prev, member];
        });
    }, [setSelectedPassengers]);

    const toggleCoDriver = useCallback((member: UserDoc) => {
        setSelectedCoDrivers(prev => {
            const exists = prev.find(p => p.id === member.id);
            if (exists) return prev.filter(p => p.id !== member.id);
            return [...prev, member];
        });
    }, [setSelectedCoDrivers]);

    // 대표 운전자 선택 (기본값=작성자 본인)
    const handleSelectDriver = useCallback((driverUid: string, driverName: string) => {
        setForm(prev => ({ ...prev, driverUid, driverName }));
    }, [setForm]);

    // 폼 리셋 시 입력값 초기화 + 대표 운전자를 작성자 본인으로 재주입
    const resetInputs = useCallback(() => {
        setForm({
            ...getEmptyForm(),
            driverUid: user?.uid || '',
            driverName: userData?.name || user?.displayName || user?.email || '',
        });
        setSelectedPassengers([]);
        setExternalPassengerCount(0);
        // 직접 입력한 동승자 이름도 함께 비운다. 예전에는 이 한 줄이 빠져 있어 이어서 쓰는
        // 다음 일지에 앞 운행의 이용자 이름이 그대로 남았다(공동 운전자 쪽은 지우고 있었다).
        // 이제는 이름이 탑승인원에도 세어지므로 인원수까지 함께 틀어진다.
        setExternalPassengerNames('');
        setSelectedCoDrivers([]);
        setExternalCoDriverNames('');
    }, [setForm, user, userData, setSelectedPassengers, setExternalPassengerCount, setExternalPassengerNames, setSelectedCoDrivers, setExternalCoDriverNames]);

    // submitDriveLog 재시도 중 발생한 에러 처리. true 반환 시 재시도 중단(에러 무시).
    const handleSubmitError = useCallback((err: unknown): boolean | void => {
        const errObj = err as { code?: string; originalStartKm?: number; suggestedStartKm?: number };
        if (errObj && errObj.code === 'REQUIRES_START_KM_CONFIRMATION') {
            setConfirmStartKm({
                original: errObj.originalStartKm ?? 0,
                suggested: errObj.suggestedStartKm ?? 0
            });
            return true; // 에러 무시하고 재시도 중단 (모달 표시)
        }

        const isDuplicate = err instanceof Error && err.message?.includes('중복');
        const isTimeout = err instanceof Error && err.message?.includes('TIMEOUT');

        if (isDuplicate || isTimeout) {
            console.warn(`[useDriveLogForm] ${err instanceof Error ? err.message : '알 수 없는 경고'}`);
        } else {
            console.error('운행일지 저장 실패:', err);
        }

        if (isDuplicate || isTimeout) {
            if (isTimeout) {
                // 타임아웃은 **실패가 아니라 모름**이다. 8초 안에 응답을 못 받았을 뿐,
                // 걸어 둔 쓰기는 그대로 진행 중이다.
                //
                // 다만 "저장했다"고 말해도 되는지는 로컬 캐시가 내구성이 있느냐에 달렸다.
                // persistent면 Firestore가 미전송 쓰기를 IndexedDB에 남겨 다음 접속에 재전송하므로
                // 사실상 저장된 것이 맞다. 사생활 보호 모드 등으로 memory 캐시로 떨어졌다면
                // **탭을 닫는 순간 사라진다** — 그때도 초록색으로 "저장했습니다"라고 말하면
                // 사라진 기록을 저장됐다고 믿게 만든다.
                showToast(
                    hasDurableLocalCache()
                        ? '네트워크 지연으로 운행일지를 로컬에 임시 저장했습니다. 연결 시 동기화됩니다.'
                        : '네트워크 지연으로 저장 여부를 확인하지 못했습니다. 이 기기는 임시 보관이 되지 않으니 [내 기록]에서 저장됐는지 확인해 주세요.',
                    hasDurableLocalCache() ? 'success' : 'warning',
                );
            } else {
                showToast('요청된 내용이 정상 반영되어 이미 목록에 저장되었습니다.', 'success');
            }

            setSuccess(true);
            if (reservationData?.reservationId || reservationData?.actualStartTime) {
                // 오늘 화면을 새로 받게 한다. 이 길에서만 빠져 있어, 저장 직전에 받아 둔
                // '운행 중' 화면이 그대로 떠 운행 종료를 다시 누르게 만들었다.
                invalidateDashboardCache();
                navigate('/employee/today', { replace: true });
            } else if (isEditMode) {
                navigate(editReturnTo || '/employee/my-records', { replace: true });
            } else {
                resetInputs();
                setTimeout(() => setSuccess(false), 2000);
            }
            return true;
        }
        return false;
    }, [reservationData, isEditMode, editReturnTo, navigate, showToast, setSuccess, resetInputs]);

    const handleSubmit = useCallback(async (e: React.FormEvent | Event) => {
        if (e && 'preventDefault' in e) e.preventDefault();

        const validation = validateDriveLogForm(form, { isElectric, purposeRequired: purposeRequired && !isEditMode });
        if (!validation.valid) {
            showToast(validation.message as string, 'warning');
            return;
        }

        // ── 운행 구간 검증: 도착이 출발보다 이르면 막는다 ──
        // 원래 없던 검증이다. 없을 때는 오타든 다일 운행이든 조용히 저장되고,
        // timestamp가 실제 운행보다 이른 시각을 가리켰다.
        const windowError = validateDriveWindow(form);
        if (windowError) {
            showToast(windowError, 'warning');
            return;
        }

        // ── 수정 잠금: 운행일로부터 60일이 지난 기록은 쓰기·고치기를 막는다(운영자 제외) ──
        // 서버 규칙이 최종으로 막지만, 거기까지 가면 '알 수 없는 오류'로만 보인다 — 이유를 먼저 알린다.
        const lockError = getDriveLogLockError({
            role: userData?.role,
            isEditMode,
            editLog,
            arrivalDate: form.endDate || form.driveDate,
        });
        if (lockError) {
            showToast(lockError, 'warning');
            return;
        }

        // ── 목적지 칸 검사 (신규 작성에만) ──
        //
        // 수정 모드는 제외한다 — 과거 기록을 손보는 중이라 빈칸이 의도인 경우가 많고,
        // 여기서 붙잡으면 정정 자체를 방해한다. 근거는 destinationGuard.ts 머리말.
        //
        // **막지 않고 묻는다.** 처음에는 "목적지 = 차량명은 의도일 수 없다"며 저장을 막았는데,
        // 판정은 어디까지나 휴리스틱이다. 차량을 건물 이름으로 부르는 다지점 기관("복지관",
        // "본관")에서는 지관 → 본관 운행의 목적지가 정말 그 이름이고, 막으면 **사실과 다른
        // 문자열을 적어야만 저장되는** 막다른 길이 된다. 정확한 기록이라는 목적과 정반대다.
        if (!isEditMode && !submitConfirmedRef.current) {
            const vehicleNameHit = findVehicleNameAsDestination(form.destination, selectedVehicle);
            if (vehicleNameHit) {
                setConfirmBeforeSave({ vehicleName: vehicleNameHit });
                return;
            }
        }
        // 이 저장 한 건에만 유효하다. 여기서 바로 내려 두면 오프라인·실패로 폼이 남는 경로에서도
        // 다음 저장이 다시 묻는다(resetInputs만 믿으면 그 경로에서 확인이 조용히 건너뛰어진다).
        submitConfirmedRef.current = false;

        // ── 수정 모드 범위 검증: 직전/직후 기록의 범위 안에 있는지 확인 ──
        if (isEditMode) {
            const rangeError = validateEditKmRange(form, lastDriveLog, nextDriveLog);
            if (rangeError) {
                setKmRangeError(rangeError);
                return;
            }
        }

        // ── 새 기록: 도착 km가 바로 다음 기록의 도착 km보다 크면 막는다 ──
        // 화면의 nextDriveLog는 그날 0시 기준이라 같은 날 앞선 기록을 잡을 수 있다. 서버가 '다음 기록'을
        // 고르는 기준(이 기록의 timestamp보다 뒤)과 맞추려고 저장할 시각으로 다시 조회한다.
        // 오프라인이거나 조회가 늦으면 검사를 건너뛴다 — 저장을 막지 않고, 서버의 밀기가 안전장치로 남는다.
        if (!isEditMode && orgId && form.vehicleId && (typeof navigator === 'undefined' || navigator.onLine)) {
            if (checkingNextRef.current) return;
            checkingNextRef.current = true;
            let next: DriveLog | null;
            try {
                next = await findNextDriveLogAt(orgId, form.vehicleId, form);
            } finally {
                checkingNextRef.current = false;
            }
            const nextKmError = validateNewLogNextKm(form, next);
            if (nextKmError) {
                setKmRangeError(nextKmError);
                return;
            }
        }

        const suggestedStartKm = lastDriveLog 
            ? Number(lastDriveLog.endKm || 0) 
            : Number(selectedVehicle?.currentKm || 0);
        const isManuallyCorrected = Number(form.startKm || 0) !== suggestedStartKm;

        startTransition(async () => {
            try {
                const result = await runWithRetry(
                    'submit-drive-log',
                    () => submitDriveLog({
                        form, orgId, user: user!, userData, selectedVehicle,
                        selectedPassengers, externalPassengerCount, externalPassengerNames,
                        selectedCoDrivers, externalCoDriverNames, isRetroactive,
                        ocrUsed: ocrSuccess, ocrRecognizedKm, favoriteUsed: false, isElectric, isEditMode, editLog,
                        reservationData, hipassCard,
                        isManuallyCorrected,
                        originalStartKm: isManuallyCorrected ? suggestedStartKm : undefined,
                        startLocation,
                    }),
                    {
                        timeoutMs: 8000,
                        onError: handleSubmitError,
                    }
                );

                if (!result) return;

                // ── 수정 모드: 인접 기록 자동 조정 (직전 endKm, 직후 startKm) ──
                if (isEditMode) {
                    const adjustMessages = await adjustAdjacentLogs({
                        lastDriveLog,
                        nextDriveLog,
                        startKm: Number(form.startKm || 0),
                        endKm: Number(form.endKm || 0),
                        canEditLocked: canBypassDriveLogLock(userData?.role),
                    });
                    if (adjustMessages.length > 0) {
                        showToast(`인접 기록이 자동 조정되었습니다: ${adjustMessages.join(', ')}`, 'info');
                    }
                }

                if (result.syncResult?.updated) {
                    showToast(`다음 기록의 출발 km가 ${result.syncResult.oldStartKm?.toLocaleString()} → ${result.syncResult.newStartKm?.toLocaleString()}으로 자동 갱신되었습니다.`, 'info');
                }
                if (result.correctedKm) {
                    showToast(`동시 작성 감지: 출발 km가 최신 기준인 ${result.correctedKm.oldStartKm?.toLocaleString()} → ${result.correctedKm.correctedStartKm?.toLocaleString()}(으)로 자동 일치되어 저장되었습니다.`, 'info');
                }
                if (result.backgroundWarning) {
                    showToast(result.backgroundWarning, 'warning');
                }
                // 사용자가 요청하지 않은 변경이라 반드시 알린다. 조기 반납으로 남은 날이
                // 취소되는데 조용히 넘어가면, 운행 종료를 잘못 누른 사람은 예약이 사라진
                // 것을 모른 채 다음 날 차를 찾으러 간다.
                if (result.cancelledReservationDays) {
                    showToast(`타지 않은 나머지 ${result.cancelledReservationDays}일 예약을 함께 취소했습니다.`, 'info');
                }

                if (result.offline) {
                    setSuccess(true);
                    showToast(result.message!, 'info');
                    if (result.shouldResetForm) {
                        resetInputs();
                    }
                    setTimeout(() => setSuccess(false), 3000);
                    return;
                }

                setSuccess(true);
                if (result.shouldNavigate === 'my-records') {
                    showToast(result.message || '운행일지가 수정되었습니다.', 'success');
                    // 관리자 일지관리에서 열었으면 그 목록(같은 필터)으로 돌아간다
                    navigate(editReturnTo || '/employee/my-records', { replace: true });
                } else if (result.shouldNavigate === 'today') {
                    showToast(result.message || '예약 운행일지가 저장되었습니다.', 'success');
                    invalidateDashboardCache();
                    navigate('/employee/today', { replace: true });
                } else if (result.shouldResetForm) {
                    resetInputs();
                    setSuccess(false);
                }
            } catch (err: unknown) {
                console.error('운행일지 과정 중 예상치 못한 오류:', err);
                showToast('알 수 없는 오류가 발생했습니다.', 'error');
            }
        });
    }, [
        form, isElectric, purposeRequired, showToast, startTransition, runWithRetry, editReturnTo,
        orgId, user, userData, selectedVehicle, selectedPassengers, externalPassengerCount,
        externalPassengerNames, selectedCoDrivers, externalCoDriverNames, isRetroactive,
        ocrSuccess, ocrRecognizedKm, isEditMode, editLog, startLocation,
        reservationData, hipassCard, handleSubmitError, setSuccess, navigate, resetInputs,
        lastDriveLog, nextDriveLog
    ]);

    const handleConfirmStartKm = useCallback(() => {
        if (!confirmStartKm) return;
        setForm(prev => ({ ...prev, startKm: String(confirmStartKm.suggested) }));
        setConfirmStartKm(null);
        setTimeout(() => {
            handleSubmit(new Event('submit') as unknown as React.FormEvent);
        }, 50);
    }, [confirmStartKm, setForm, handleSubmit]);

    const handleCancelConfirm = useCallback(() => {
        setConfirmStartKm(null);
    }, []);

    /** "이대로 저장" — 확인 표시를 남기고 같은 제출을 다시 태운다. */
    const handleConfirmBeforeSave = useCallback(() => {
        submitConfirmedRef.current = true;
        setConfirmBeforeSave(null);
        handleSubmit(new Event('submit') as unknown as React.FormEvent);
    }, [handleSubmit]);

    /** "고치기" — 확인 표시를 남기지 않는다. 고친 뒤 다시 저장하면 그때 또 묻는다. */
    const handleCancelBeforeSave = useCallback(() => {
        setConfirmBeforeSave(null);
    }, []);

    const handleDismissKmRangeError = useCallback(() => {
        setKmRangeError(null);
    }, []);

    return {
        confirmStartKm,
        confirmBeforeSave,
        handleConfirmBeforeSave,
        handleCancelBeforeSave,
        kmRangeError,
        handleDismissKmRangeError,
        handleConfirmStartKm,
        handleCancelConfirm,
        handleVehicleSelect,
        handleFavoriteSelect,
        handleSaveFavorite,
        togglePassenger,
        toggleCoDriver,
        handleSelectDriver,
        handleSubmit
    };
}
