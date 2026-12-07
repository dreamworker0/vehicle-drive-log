/**
 * useFuelLogAdmin — 관리자용 주유 기록 관리 훅
 * FuelLogManager에서 사용하는 커스텀 훅
 *
 * 로드·삭제·합산은 useBaseFuelLog가 담당하고, 이 훅은 관리자 화면의 필터링과
 * 기록 정정(수정)만 얹는다.
 * (useHipassChargeAdmin ↔ useBaseHipassCharge와 같은 구조다. base 훅의 주석은 처음부터
 *  "일반 직원 훅과 관리자 훅에서 공통으로 사용"이라고 밝히고 있었지만 실제로는 직원 훅만
 *  쓰고 있어, 관리자 쪽이 같은 로드·삭제 로직을 따로 구현해 두 벌로 갈라져 있었다.)
 *
 * ## 왜 관리자가 남의 기록을 고치나
 * 지출결의서와 주유일지를 대조하다 주유량·금액 오류를 찾아도, 예전에는 **주유 당사자만**
 * 고칠 수 있었다. 관리자에게는 (되돌릴 수 없는) 삭제만 열려 있어 "지우고 직원에게 다시
 * 입력 요청"이라는 더 나쁜 우회를 쓰게 됐다. Rules는 처음부터 기관 관리자의 수정을
 * 허용하고 있었으므로(isOrgAdmin 분기) 막고 있던 것은 화면뿐이었다.
 *
 * ## 주유원도 바꿀 수 있다 (2026-12-07)
 * 처음에는 "누가 넣은 기록인가는 기록의 정체성이니 틀렸으면 지우고 다시 등록"으로 막았다.
 * 그런데 새 기록은 **등록한 사람이 곧 주유원**(Rules: driverUid == auth.uid)이라, 관리자가
 * 지우고 다시 넣으면 주유원이 관리자가 된다 — 관리자가 영수증을 모아 대신 넣었거나 다른
 * 직원 몫을 넣은 기록은 바로잡을 길이 없었다. 그래서 운영 요청으로 관리자에게만 연다.
 * 직원 본인은 여전히 못 바꾼다(Rules의 작성자 분기가 driverUid 변경을 막는다).
 * 관리자가 고치면 actorStamp가 마지막 수정자를 남겨(updateFuelLog) 목록에 '관리자 수정'
 * 표시가 뜬다. 고를 수 있는 사람은 같은 기관 직원뿐이다(getOrganizationMembers).
 */
import { useState, useMemo, useEffect } from 'react';
import { useAuth } from './useAuth';
import { useToast } from './useToast';
import type { FuelLog } from '../types/fuelLog';
import useBaseFuelLog from './base/useBaseFuelLog';
import { updateFuelLog, getOrganizationMembers } from '../lib/firestore';
import { captureError } from '../lib/sentry';
import type { User } from '../types/user';
import { validateNonNegativeFields, parseIntegerInput } from './utils/numberValidation';
import { roundFuelAmount } from '../lib/fuelFormat';

/** 수정 폼 값 — 입력 중에는 전부 문자열로 다룬다(저장 직전에 숫자로 바꾼다). */
export interface FuelLogEditForm {
    vehicleId: string;
    vehicleName: string;
    /** 주유원 — 관리자만 바꿀 수 있다 */
    driverUid: string;
    driverName: string;
    date: string;
    meterReading: string;
    fuelAmount: string;
    fuelCost: string;
    notes: string;
}

const EMPTY_FORM: FuelLogEditForm = {
    vehicleId: '', vehicleName: '', driverUid: '', driverName: '', date: '',
    meterReading: '', fuelAmount: '', fuelCost: '', notes: '',
};

export default function useFuelLogAdmin() {
    const { user, userData } = useAuth();
    const orgId = userData?.organizationId;
    const { showToast } = useToast();

    // organizationId는 기관 미소속 시 null이므로 undefined로 좁혀 넘긴다(base 훅이 스킵 처리).
    const { vehicles, records, setRecords, loading, calculateStats, handleDeleteBase } = useBaseFuelLog(orgId ?? undefined);

    const [filters, setFilters] = useState({
        search: '',
        vehicleId: '',
        startDate: '',
        endDate: '',
    });

    // 수정 상태 — 편집 중인 기록과 폼
    const [editingRecord, setEditingRecord] = useState<FuelLog | null>(null);
    const [form, setForm] = useState<FuelLogEditForm>(EMPTY_FORM);
    const [saving, setSaving] = useState(false);

    // 주유원 후보 — 같은 기관 직원(5분 캐시). 못 불러와도 다른 칸은 고칠 수 있어야 하므로
    // 실패는 알리지 않고 비워 둔다(폼은 기록에 남은 주유원 하나만 보여 준다).
    const [members, setMembers] = useState<User[]>([]);
    useEffect(() => {
        if (!orgId) return;
        let alive = true;
        getOrganizationMembers(orgId)
            .then(list => { if (alive) setMembers(list as User[]); })
            .catch(err => captureError(err, { context: 'useFuelLogAdmin.loadMembers', orgId }));
        return () => { alive = false; };
    }, [orgId]);

    const filteredRecords = useMemo(() => {
        return records
            .filter(r => {
                if (filters.vehicleId && r.vehicleId !== filters.vehicleId) return false;
                if (filters.startDate && r.date < filters.startDate) return false;
                if (filters.endDate && r.date > filters.endDate) return false;
                if (filters.search) {
                    const s = filters.search.toLowerCase();
                    return (
                        r.vehicleName?.toLowerCase().includes(s) ||
                        r.driverName?.toLowerCase().includes(s)
                    );
                }
                return true;
            })
            .map(r => {
                const v = vehicles.find(v => v.id === r.vehicleId);
                return {
                    ...r,
                    vehicleType: v?.vehicleType || null,
                    fuelType: (r.fuelType || v?.fuelType || 'gasoline') as 'gasoline' | 'electric',
                };
            });
    }, [records, filters, vehicles]);

    // 합계는 필터링된 목록 기준이다 — 화면에 보이는 것과 숫자가 어긋나면 안 된다.
    const { cost: totalCost, amount: totalAmount } = useMemo(
        () => calculateStats(filteredRecords),
        [filteredRecords, calculateStats],
    );

    const resetFilters = () => setFilters({ search: '', vehicleId: '', startDate: '', endDate: '' });

    // 관리자는 기관 전체 기록을 삭제할 수 있으므로 본인 확인(checkingUid)을 넘기지 않는다.
    const handleDelete = (rec: FuelLog) => handleDeleteBase(rec);

    // ── 기록 정정 ──

    const handleEdit = (rec: FuelLog) => {
        setEditingRecord(rec);
        setForm({
            vehicleId: rec.vehicleId,
            vehicleName: rec.vehicleName || '',
            driverUid: rec.driverUid,
            driverName: rec.driverName || '',
            date: rec.date,
            // `|| ''`가 아니라 null 검사다 — 0으로 저장된 옛 기록이 빈 칸으로 채워지면
            // 필수값 검사에 걸려 그 기록은 아예 고칠 수 없게 된다.
            meterReading: rec.meterReading != null ? String(rec.meterReading) : '',
            fuelAmount: rec.fuelAmount != null ? String(rec.fuelAmount) : '',
            fuelCost: rec.fuelCost != null ? String(rec.fuelCost) : '',
            notes: rec.notes || '',
        });
    };

    const handleCancelEdit = () => {
        setEditingRecord(null);
        setForm(EMPTY_FORM);
    };

    const handleVehicleSelect = (vehicleId: string) => {
        const v = vehicles.find(v => v.id === vehicleId);
        setForm(prev => ({
            ...prev,
            vehicleId,
            // 차량 목록에 없는(삭제된) 차량을 그대로 다시 고른 경우엔 기록에 남아 있던
            // 이름을 지우지 않는다 — 지우면 목록·내보내기에서 차량이 빈칸이 된다.
            vehicleName: v?.displayName || (vehicleId === prev.vehicleId ? prev.vehicleName : ''),
        }));
    };

    const handleDriverSelect = (driverUid: string) => {
        const m = members.find(m => m.id === driverUid);
        setForm(prev => ({
            ...prev,
            driverUid,
            // 목록에 없는(퇴사 등) 원래 주유원을 그대로 다시 고르면 이름을 지우지 않는다
            driverName: m?.name || (driverUid === editingRecord?.driverUid ? editingRecord?.driverName || '' : ''),
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingRecord) return;

        if (!form.vehicleId || !form.driverUid || !form.date || !form.meterReading || !form.fuelAmount || !form.fuelCost) {
            showToast('모든 필수 항목을 입력해주세요.', 'warning');
            return;
        }

        const negativeError = validateNonNegativeFields([
            { label: '주유미터', value: form.meterReading },
            { label: '주유량', value: form.fuelAmount },
            { label: '주유금액', value: form.fuelCost },
        ]);
        if (negativeError) {
            showToast(negativeError, 'warning');
            return;
        }

        // 직원 폼과 달리 '차량 현재 누적 km보다 작다'는 경고는 걸지 않는다 — 관리자가 고치는
        // 것은 대개 지난 기록이라 현재 km보다 작은 게 정상이고, 매번 뜨면 경고가 소음이 된다.

        setSaving(true);
        try {
            const selectedVehicle = vehicles.find(v => v.id === form.vehicleId);
            const payload = {
                vehicleId: form.vehicleId,
                vehicleName: form.vehicleName,
                // 바꾸지 않았으면 보내지 않는다 — 주유원을 건드리지 않은 수정까지 그 칸을 덮어쓸 이유가 없다
                ...(form.driverUid !== editingRecord.driverUid
                    ? { driverUid: form.driverUid, driverName: form.driverName }
                    : {}),
                date: form.date,
                meterReading: parseIntegerInput(form.meterReading),
                fuelType: selectedVehicle?.fuelType || editingRecord.fuelType || 'gasoline',
                // 저장 길목에서 자릿수를 맞춘다 — 입력 칸만 제한하면 기존 값을 그대로 되쓸 때 통과한다.
                fuelAmount: roundFuelAmount(form.fuelAmount),
                fuelCost: parseIntegerInput(form.fuelCost),
                notes: form.notes.trim() || '',
            };

            await updateFuelLog(editingRecord.id, payload);

            // 목록을 다시 불러오지 않고 그 자리만 갱신한다(읽기 비용 절약).
            // lastEditedByUid는 updateFuelLog가 심는 값과 같은 것을 화면에도 반영한다 —
            // 저장 직후부터 '관리자 수정' 표시가 보여야 한다.
            setRecords(prev => prev.map(r => (
                r.id === editingRecord.id ? { ...r, ...payload, lastEditedByUid: user?.uid } : r
            )));
            showToast('주유 기록이 수정되었습니다.', 'success');
            handleCancelEdit();
        } catch (err) {
            console.error('주유 기록 수정 실패:', err);
            showToast('수정에 실패했습니다.', 'error');
        } finally {
            setSaving(false);
        }
    };

    return {
        vehicles, loading,
        filters, setFilters, resetFilters,
        filteredRecords, totalCost, totalAmount,
        handleDelete,
        // 정정
        editingRecord, form, setForm, saving,
        members,
        handleEdit, handleCancelEdit, handleVehicleSelect, handleDriverSelect, handleSubmit,
    };
}
