/**
 * VehicleSponsorSection — 설정의 '지원단체관리' 카드
 *
 * 외부 단체가 지원한 차량을 표시해 둔다. 고르지 않은 기관에는 아무 변화가 없다.
 * 로직은 useVehicleSponsor 훅에 위임.
 */
import { useVehicleSponsor } from '../../../hooks/useVehicleSponsor';
import { VEHICLE_SPONSORS, vehicleLabel } from '../../../lib/vehicleSponsors';
import type { Organization } from '../../../types/organization';

interface VehicleSponsorSectionProps {
    orgId: string;
    org: Organization | null;
}

export default function VehicleSponsorSection({ orgId, org }: VehicleSponsorSectionProps) {
    const {
        sponsorId, setSponsorId, vehicleIds, toggleVehicle, choices,
        loadingVehicles, loadFailed, loadVehicles, dirty, saving, save,
    } = useVehicleSponsor(orgId, org);

    return (
        <div className="glass-card p-6 mb-6">
            <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-4">지원단체관리</h2>
            <p className="text-xs text-surface-500 dark:text-surface-400 mb-4 break-keep">
                재단 등에서 지원받은 차량이 있으면 단체와 차량을 골라 주세요. 해당하지 않는 기관은 그대로 두시면 됩니다.
            </p>

            <label htmlFor="vehicle-sponsor" className="label">지원 단체</label>
            <select
                id="vehicle-sponsor"
                value={sponsorId}
                onChange={e => setSponsorId(e.target.value)}
                className="input min-h-[48px]"
            >
                <option value="">선택 안 함</option>
                {VEHICLE_SPONSORS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>

            {sponsorId && (
                <fieldset className="mt-4">
                    <legend className="label">지원받은 차량</legend>
                    {loadingVehicles && <div className="w-5 h-5 spinner" role="status" aria-label="차량을 불러오는 중" />}
                    {loadFailed && (
                        <div className="flex items-center justify-between gap-3">
                            <p className="text-sm text-red-600 dark:text-red-400">차량을 불러오지 못했습니다.</p>
                            <button type="button" onClick={() => void loadVehicles()} className="btn-secondary min-h-[48px] flex-shrink-0">
                                다시 시도
                            </button>
                        </div>
                    )}
                    {!loadingVehicles && !loadFailed && (choices.length === 0 ? (
                        <p className="text-sm text-surface-600 dark:text-surface-300 break-keep">
                            아직 등록한 차량이 없습니다. 지금은 단체만 저장하고, [차량 관리]에서 차량을 등록한 뒤 여기서 골라 주세요.
                        </p>
                    ) : (
                        <div className="space-y-2">
                            {choices.map(v => (
                                <label key={v.id} className="flex items-center gap-3 px-3 min-h-[48px] bg-surface-50 dark:bg-surface-800 rounded-xl cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={vehicleIds.includes(v.id)}
                                        onChange={() => toggleVehicle(v.id)}
                                        className="w-5 h-5 accent-primary-600 flex-shrink-0"
                                    />
                                    <span className="text-sm text-surface-800 dark:text-surface-200 min-w-0 break-words">
                                        {vehicleLabel(v)}{v.retired?.isRetired ? ' (폐차)' : ''}
                                    </span>
                                </label>
                            ))}
                        </div>
                    ))}
                    <p className="text-xs text-surface-500 dark:text-surface-400 mt-3 break-keep">
                        저장하면 지원 단체의 직원들이 우리 기관의 이름과 체크한 차량의 이름·번호를 볼 수 있습니다. 운행 기록은 공개되지 않습니다.
                    </p>
                </fieldset>
            )}

            {(dirty || saving) && (
                <div className="flex justify-end mt-4">
                    <button
                        type="button"
                        onClick={() => void save()}
                        disabled={saving || loadingVehicles || (sponsorId !== '' && loadFailed)}
                        className="btn-primary min-h-[48px]"
                    >
                        {saving ? (<><div className="w-4 h-4 spinner" />저장 중...</>) : '지원 단체 저장'}
                    </button>
                </div>
            )}
        </div>
    );
}
