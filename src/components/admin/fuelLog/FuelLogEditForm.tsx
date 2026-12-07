/**
 * FuelLogEditForm — 관리자용 주유 기록 정정 폼
 *
 * 지출결의서와 대조하다 발견한 주유량·금액 오류를 관리자가 직접 고치는 자리다.
 * 새 기록을 만드는 폼이 아니라 **이미 있는 기록을 고치는 폼**이므로 수정 중일 때만 뜬다.
 * 주유원도 관리자가 바꿀 수 있다(useFuelLogAdmin 주석 참고) — 같은 기관 직원 중에서 고른다.
 */
import { memo, useEffect, useId, useRef } from 'react';
import type { FuelLog } from '../../../types/fuelLog';
import type { Vehicle } from '../../../types/vehicle';
import type { User } from '../../../types/user';
import type { FuelLogEditForm as FormData } from '../../../hooks/useFuelLogAdmin';
import { stripNegative } from '../../../hooks/utils/numberValidation';
import { limitFuelDecimals } from '../../../lib/fuelFormat';
import { isChargeableFuel } from '../../../lib/vehicleModelData';

interface Props {
    record: FuelLog;
    form: FormData;
    setForm: React.Dispatch<React.SetStateAction<FormData>>;
    vehicles: Vehicle[];
    /** 주유원 후보 — 같은 기관 직원 */
    members: User[];
    saving: boolean;
    onSubmit: (e: React.FormEvent) => void;
    onVehicleSelect: (vehicleId: string) => void;
    onDriverSelect: (driverUid: string) => void;
    onCancel: () => void;
}

export default memo(function FuelLogEditForm({
    record, form, setForm, vehicles, members, saving, onSubmit, onVehicleSelect, onDriverSelect, onCancel,
}: Props) {
    // 활성 직원만 고르게 하되, 기록에 남은 주유원이 목록에 없으면(퇴사·비활성) 그 사람도 한 줄로 남긴다 —
    // 없으면 select가 빈 값이 되어 금액만 고치려던 관리자가 주유원을 바꾸도록 강요당한다(차량과 같은 이유).
    const driverOptions = members
        .filter(m => m.status !== 'disabled')
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const driverMissing = !!form.driverUid && !driverOptions.some(m => m.id === form.driverUid);
    const selectedVehicle = vehicles.find(v => v.id === form.vehicleId);
    const isChargeable = isChargeableFuel(selectedVehicle?.fuelType);

    // 수정 버튼은 목록 아래쪽에 있을 수 있는데 폼은 화면 맨 위에 열린다 —
    // 스크롤을 옮겨 주지 않으면 눌러도 아무 일이 없는 것처럼 보인다.
    const formRef = useRef<HTMLFormElement>(null);
    useEffect(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [record.id]);

    const vehicleSelectId = useId();
    const driverSelectId = useId();
    const dateId = useId();
    const meterId = useId();
    const amountId = useId();
    const costId = useId();
    const notesId = useId();

    return (
        <form ref={formRef} onSubmit={onSubmit} className="glass-card p-5 mb-6 space-y-4 animate-fade-in border-l-4 border-primary-400">
            <div>
                <h2 className="font-semibold text-surface-800 dark:text-surface-200">주유 기록 수정</h2>
                <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">
                    {record.driverName || '직원'}님이 {record.date}에 등록한 기록입니다.
                    수정하면 목록에 '관리자 수정' 표시가 남습니다.
                </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                    <label className="label" htmlFor={driverSelectId}>주유원 <span className="text-red-500 dark:text-red-400">*</span></label>
                    <select id={driverSelectId} value={form.driverUid} onChange={e => onDriverSelect(e.target.value)} className="input min-h-[48px]" required>
                        {driverMissing && (
                            <option value={form.driverUid}>{form.driverName || record.driverName || '(목록에 없는 직원)'}</option>
                        )}
                        {driverOptions.map(m => (<option key={m.id} value={m.id}>{m.name}</option>))}
                    </select>
                    {form.driverUid !== record.driverUid && (
                        <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                            {record.driverName || '직원'}님 기록이 {form.driverName || '선택한 직원'}님 기록으로 바뀝니다.
                        </p>
                    )}
                </div>
                <div>
                    <label className="label" htmlFor={vehicleSelectId}>차량 <span className="text-red-500 dark:text-red-400">*</span></label>
                    <select id={vehicleSelectId} value={form.vehicleId} onChange={e => onVehicleSelect(e.target.value)} className="input min-h-[48px]" required>
                        <option value="">선택</option>
                        {/* 차량이 삭제된 기록도 고칠 수 있어야 한다 — 목록에 없는 차량이면
                            기록에 남아 있는 이름으로 항목을 하나 만들어 준다. 없으면 select가
                            빈 값이 되고 required에 걸려, 금액만 고치려던 관리자가 차량을
                            바꾸도록 강요당한다. */}
                        {form.vehicleId && !vehicles.some(v => v.id === form.vehicleId) && (
                            <option value={form.vehicleId}>{form.vehicleName || '(삭제된 차량)'}</option>
                        )}
                        {vehicles.map(v => (<option key={v.id} value={v.id}>{v.displayName}</option>))}
                    </select>
                </div>
                <div>
                    <label className="label" htmlFor={dateId}>날짜 <span className="text-red-500 dark:text-red-400">*</span></label>
                    <input
                        id={dateId}
                        type="date"
                        value={form.date}
                        onChange={e => setForm(prev => ({ ...prev, date: e.target.value }))}
                        className="input min-h-[48px]"
                        required
                    />
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                    <label className="label" htmlFor={meterId}>주유미터 (km) <span className="text-red-500 dark:text-red-400">*</span></label>
                    <input
                        id={meterId}
                        type="number" inputMode="numeric"
                        min="0"
                        value={form.meterReading}
                        onChange={e => setForm(prev => ({ ...prev, meterReading: stripNegative(e.target.value) }))}
                        className="input min-h-[48px]"
                        placeholder="45000"
                        required
                    />
                </div>
                <div>
                    <label className="label" htmlFor={amountId}>{isChargeable ? '충전량 (kWh/kg)' : '주유량 (L)'} <span className="text-red-500 dark:text-red-400">*</span></label>
                    <input
                        id={amountId}
                        type="number" inputMode="decimal"
                        step="0.001"
                        min="0"
                        value={form.fuelAmount}
                        onChange={e => setForm(prev => ({ ...prev, fuelAmount: limitFuelDecimals(stripNegative(e.target.value)) }))}
                        className="input min-h-[48px]"
                        placeholder="40.5"
                        required
                    />
                </div>
                <div>
                    <label className="label" htmlFor={costId}>{isChargeable ? '충전금액 (원)' : '주유금액 (원)'} <span className="text-red-500 dark:text-red-400">*</span></label>
                    <input
                        id={costId}
                        type="number" inputMode="numeric"
                        min="0"
                        value={form.fuelCost}
                        onChange={e => setForm(prev => ({ ...prev, fuelCost: stripNegative(e.target.value) }))}
                        className="input min-h-[48px]"
                        placeholder="65000"
                        required
                    />
                </div>
            </div>

            <div>
                <label className="label" htmlFor={notesId}>비고</label>
                <textarea
                    id={notesId}
                    value={form.notes}
                    onChange={e => setForm(prev => ({ ...prev, notes: e.target.value }))}
                    className="input min-h-[60px] resize-none"
                    placeholder="정정 사유를 남겨 두면 나중에 대조하기 쉽습니다"
                    rows={2}
                />
            </div>

            <div className="flex justify-end gap-2">
                <button type="button" onClick={onCancel} className="btn-secondary min-h-[48px]">취소</button>
                <button type="submit" disabled={saving} className="btn-primary min-h-[48px]">
                    {saving ? '저장 중...' : '수정 완료'}
                </button>
            </div>
        </form>
    );
});
