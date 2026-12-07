/**
 * FuelLogTab — 직원용 차량 관리 화면
 * 상단 탭 전환: 주유 | 충전 (하이패스) | 정비
 */
import { useState, useEffect, useId } from 'react';
import useFuelLog from '../../hooks/useFuelLog';
import { useAuth } from '../../hooks/useAuth';
import { VEHICLE_TYPE_ICONS, getVehicleColor } from '../../lib/constants';
import { SkeletonBox, SkeletonList } from '../common/Skeleton';
import AdminEditedBadge from '../common/AdminEditedBadge';
import VehicleSelector from './VehicleSelector';
import useVehiclePriority from '../../hooks/useVehiclePriority';
import HipassChargeTab from './HipassChargeTab';
import MaintenanceTab from './MaintenanceTab';
import { isChargeableFuel } from '../../hooks/useVehicleManager';
import { stripNegative } from '../../hooks/utils/numberValidation';
import { formatFuelAmount, limitFuelDecimals } from '../../lib/fuelFormat';

type TabType = 'fuel' | 'charge' | 'maintenance';

export default function FuelLogTab() {
    const [activeTab, setActiveTab] = useState<TabType>('fuel');
    const { orgFeatures, userData, isSuperAdmin } = useAuth();
    // 정비 탭 노출: 기능 켜짐 && (일반 직원 사용 허용 || 관리자·슈퍼관리자)
    const isAdmin = userData?.role === 'admin' || isSuperAdmin;
    const canSeeMaintenance = orgFeatures.maintenance && (orgFeatures.maintenanceEmployeeAccess || isAdmin);

    // 기관 설정에서 꺼진 탭이 활성 상태면 주유 탭으로 되돌린다.
    useEffect(() => {
        if ((activeTab === 'charge' && !orgFeatures.hipass) || (activeTab === 'maintenance' && !canSeeMaintenance)) {
            setActiveTab('fuel');
        }
    }, [activeTab, orgFeatures.hipass, canSeeMaintenance]);

    const {
        vehicles, loading, showForm, setShowForm,
        saving, form, setForm, enrichedRecords,
        totalCost, totalAmount, selectedVehicleKm,
        isChargeable,
        editingId, handleEdit, handleCancelEdit,
        handleSubmit, handleDelete, handleVehicleSelect,
        currentUid,
        ocrLoading, ocrError, ocrSuccess, ocrImageUrl, cameraInputRef, handleOcrCapture,
    } = useFuelLog();
    const { usageCounts } = useVehiclePriority();
    const vehicleLabelId = useId();
    const dateId = useId();
    const meterId = useId();
    const notesId = useId();

    if (loading) {
        return (
            <div className="max-w-lg mx-auto animate-fade-in">
                <SkeletonBox className="h-7 w-36 mb-1" />
                <SkeletonBox className="h-4 w-24 mb-6" />
                <SkeletonList count={3} />
            </div>
        );
    }

    return (
        <div className="max-w-lg mx-auto animate-fade-in">
            {/* 페이지 제목 */}
            <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-3">차량 관리</h1>

            {/* 탭 전환 */}
            <div className="flex bg-surface-100 dark:bg-surface-800 rounded-xl p-1 mb-4">
                <button
                    onClick={() => setActiveTab('fuel')}
                    className={`flex-1 py-2 min-h-[48px] text-sm font-medium rounded-lg transition-all ${
                        activeTab === 'fuel'
                            ? 'bg-white dark:bg-surface-700 text-surface-900 dark:text-surface-100 shadow-sm'
                            : 'text-surface-600 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-300'
                    }`}
                >
                    ⛽ 주유
                </button>
                {orgFeatures.hipass && (
                    <button
                        onClick={() => setActiveTab('charge')}
                        className={`flex-1 py-2 min-h-[48px] text-sm font-medium rounded-lg transition-all ${
                            activeTab === 'charge'
                                ? 'bg-white dark:bg-surface-700 text-surface-900 dark:text-surface-100 shadow-sm'
                                : 'text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-300'
                        }`}
                    >
                        💳 하이패스
                    </button>
                )}
                {canSeeMaintenance && (
                    <button
                        onClick={() => setActiveTab('maintenance')}
                        className={`flex-1 py-2 min-h-[48px] text-sm font-medium rounded-lg transition-all ${
                            activeTab === 'maintenance'
                                ? 'bg-white dark:bg-surface-700 text-surface-900 dark:text-surface-100 shadow-sm'
                                : 'text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-300'
                        }`}
                    >
                        🔧 수리ㆍ정비
                    </button>
                )}
            </div>

            {/* 충전 탭 */}
            {orgFeatures.hipass && activeTab === 'charge' && <HipassChargeTab />}

            {/* 정비 탭 */}
            {canSeeMaintenance && activeTab === 'maintenance' && <MaintenanceTab />}

            {/* 주유 탭 */}
            {activeTab === 'fuel' && (
                <>
                    {/* 헤더 */}
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">
                                {enrichedRecords.length}건
                                {totalAmount > 0 && ` · ${totalAmount.toLocaleString()}L`}
                                {totalCost > 0 && ` · ${totalCost.toLocaleString()}원`}
                            </p>
                        </div>
                        <button
                            onClick={() => {
                                if (showForm) { handleCancelEdit(); } else { setShowForm(true); }
                            }}
                            className="btn-primary btn-sm flex items-center gap-1 min-h-[48px]"
                        >
                            {showForm ? '✕ 닫기' : '⛽ 주유 등록'}
                        </button>
                    </div>

                    {/* 입력 폼 */}
                    {showForm && (
                        <form onSubmit={handleSubmit} className="glass-card p-4 mb-4 space-y-3 animate-fade-in">
                        <h2 className="font-semibold text-sm text-surface-800 dark:text-surface-200">
                                {editingId ? (isChargeable ? '✏️ 충전 기록 수정' : '✏️ 주유 기록 수정') : (isChargeable ? '새 충전 기록' : '새 주유 기록')}
                            </h2>

                            {/* 차량 선택 — VehicleSelector 재사용 */}
                            <div role="group" aria-labelledby={vehicleLabelId}>
                                <span id={vehicleLabelId} className="label text-xs">🚘 차량 <span className="text-red-500 dark:text-red-400">*</span></span>
                                <VehicleSelector
                                    vehicles={vehicles}
                                    selectedVehicleId={form.vehicleId}
                                    onSelect={handleVehicleSelect}
                                    usageCounts={usageCounts}
                                />
                            </div>

                            {/* 날짜 */}
                            <div>
                                <label htmlFor={dateId} className="label text-xs">📅 날짜 <span className="text-red-500 dark:text-red-400">*</span></label>
                                <input
                                    id={dateId}
                                    type="date"
                                    value={form.date}
                                    onChange={e => setForm({ ...form, date: e.target.value })}
                                    className="input min-h-[48px]"
                                    required
                                />
                            </div>

                            {/* 주유미터 (현재 km) + 촬영 버튼 */}
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label htmlFor={meterId} className="label text-xs mb-0">🔢 주유미터 (현재 km) <span className="text-red-500 dark:text-red-400">*</span></label>
                                    <button
                                        type="button"
                                        onClick={() => cameraInputRef.current?.click()}
                                        disabled={ocrLoading}
                                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[48px] rounded-lg text-xs font-medium bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 border border-primary-200 dark:border-primary-700 hover:bg-primary-100 dark:hover:bg-primary-800/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {ocrLoading ? (
                                            <>
                                                <div className="w-3.5 h-3.5 spinner" />
                                                인식 중...
                                            </>
                                        ) : (
                                            <>
                                                📷 계기판 촬영
                                            </>
                                        )}
                                    </button>
                                    <input
                                        ref={cameraInputRef}
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        className="hidden"
                                        onChange={handleOcrCapture}
                                    />
                                </div>
                                <input
                                    id={meterId}
                                    type="number" inputMode="numeric"
                                    min="0"
                                    value={form.meterReading}
                                    onChange={e => setForm({ ...form, meterReading: stripNegative(e.target.value) })}
                                    className="input min-h-[48px]"
                                    placeholder="45000"
                                    required
                                />
                                {selectedVehicleKm > 0 && (
                                    <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">
                                        📍 현재 누적: <span className="font-medium">{selectedVehicleKm.toLocaleString()} km</span>
                                    </p>
                                )}
                                {form.meterReading && Number(form.meterReading) < 0 && (
                                    <p className="text-xs text-red-500 dark:text-red-400 mt-1">
                                        ⚠️ 주유미터는 0 이상이어야 합니다
                                    </p>
                                )}
                                {form.meterReading && Number(form.meterReading) >= 0 && selectedVehicleKm > 0 && parseInt(form.meterReading) < selectedVehicleKm && (
                                    <p className="text-xs text-amber-500 dark:text-amber-400 mt-1">
                                        ⚠️ 입력값이 현재 누적 km보다 작습니다
                                    </p>
                                )}
                                {ocrLoading && (
                                    <p className="text-xs text-primary mt-1 animate-pulse">📷 계기판 인식 중...</p>
                                )}
                                {ocrSuccess && (
                                    <p className="text-xs text-emerald-500 dark:text-emerald-400 mt-1">✅ 계기판 인식 완료</p>
                                )}
                                {ocrImageUrl && (
                                    <div className="mt-3 mb-1 animate-fade-in relative rounded-lg overflow-hidden border border-surface-200 dark:border-surface-700 bg-black max-h-48 flex items-center justify-center">
                                        <img src={`data:image/jpeg;base64,${ocrImageUrl}`} alt="계기판 캡처" className="max-w-full max-h-48 object-contain" />
                                        <div className="absolute top-0 right-0 left-0 p-2 bg-gradient-to-b from-black/60 to-transparent flex justify-between items-center text-white text-xs">
                                            <span className="font-medium drop-shadow-md">원본 촬영 이미지</span>
                                        </div>
                                    </div>
                                )}
                                {ocrError && (
                                    <p className="text-xs text-red-500 dark:text-red-400 mt-1">{ocrError}</p>
                                )}
                            </div>

                            {/* 주유량 + 주유금액 */}
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="label text-xs">{isChargeable ? '⚡ 충전량 (kWh/kg)' : '⛽ 주유량 (L)'} <span className="text-red-500 dark:text-red-400">*</span></label>
                                    <input
                                        type="number" inputMode="decimal"
                                        step="0.001"
                                        min="0"
                                        value={form.fuelAmount}
                                        onChange={e => setForm({ ...form, fuelAmount: limitFuelDecimals(stripNegative(e.target.value)) })}
                                        className="input min-h-[48px]"
                                        placeholder={isChargeable ? '30.5' : '40.5'}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="label text-xs">{isChargeable ? '💰 충전금액 (원)' : '💰 주유금액 (원)'} <span className="text-red-500 dark:text-red-400">*</span></label>
                                    <input
                                        type="number" inputMode="numeric"
                                        min="0"
                                        value={form.fuelCost}
                                        onChange={e => setForm({ ...form, fuelCost: stripNegative(e.target.value) })}
                                        className="input min-h-[48px]"
                                        placeholder="65000"
                                        required
                                    />
                                </div>
                            </div>

                            {/* 비고 */}
                            <div>
                                <label htmlFor={notesId} className="label text-xs">📝 비고</label>
                                <textarea
                                    id={notesId}
                                    value={form.notes}
                                    onChange={e => setForm({ ...form, notes: e.target.value })}
                                    className="input min-h-[60px] resize-none"
                                    placeholder="특이사항이 있으면 작성해주세요"
                                    rows={2}
                                />
                            </div>

                            <div className="flex justify-end gap-2 pt-1">
                                {editingId && (
                                    <button type="button" onClick={handleCancelEdit} className="btn-secondary btn-sm min-h-[48px]">
                                        취소
                                    </button>
                                )}
                                <button type="submit" disabled={saving} className="btn-primary btn-sm min-h-[48px]">
                                    {saving ? '저장 중...' : editingId ? '수정 완료' : (isChargeable ? '충전 기록 저장' : '주유 기록 저장')}
                                </button>
                            </div>
                        </form>
                    )}

                    {/* 기록 리스트 (기관 전체) */}
                    {enrichedRecords.length === 0 ? (
                        <div className="glass-card p-12 text-center">
                            <div className="text-4xl mb-3">⛽</div>
                            <p className="text-surface-500 dark:text-surface-400 font-medium">아직 주유 기록이 없어요</p>
                            <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">차량 주유 후 기록을 등록하면 연료 사용량을 한눈에 볼 수 있어요</p>
                            {!showForm && (
                                <button
                                    onClick={() => setShowForm(true)}
                                    className="mt-4 btn-primary btn-sm text-sm min-h-[48px]"
                                >
                                    ⛽ 첫 주유 기록 등록하기
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-2">
                            {enrichedRecords.map(rec => {
                                const vehicleIcon = rec.vehicleType ? (VEHICLE_TYPE_ICONS[rec.vehicleType] || '🚗') : '🚗';
                                const isOwn = rec.driverUid === currentUid;
                                return (
                                    <div
                                        key={rec.id}
                                        onClick={() => isOwn && handleEdit(rec)}
                                        onKeyDown={(e) => {
                                            if ((e.key === 'Enter' || e.key === ' ') && isOwn) {
                                                e.preventDefault();
                                                handleEdit(rec);
                                            }
                                        }}
                                        role={isOwn ? "button" : undefined}
                                        tabIndex={isOwn ? 0 : undefined}
                                        className={`glass-card p-3.5 flex items-center gap-3 transition-all
                                            ${isOwn ? 'cursor-pointer hover:ring-2 hover:ring-primary/30 active:scale-[0.99]' : ''}
                                            ${editingId === rec.id ? 'ring-2 ring-primary' : ''}`}
                                    >
                                        {/* 차량 아이콘 */}
                                        <div className={`w-9 h-9 rounded-xl ${getVehicleColor(rec.vehicleId)} flex items-center justify-center text-lg flex-shrink-0`}>
                                            {vehicleIcon}
                                        </div>

                                        {/* 정보 */}
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-bold text-sm text-surface-900 dark:text-surface-100">{rec.vehicleName}</span>
                                                <span className="text-xs text-surface-500 dark:text-surface-400">{rec.driverName}</span>
                                                <AdminEditedBadge lastEditedByUid={rec.lastEditedByUid} ownerUid={rec.driverUid} />
                                            </div>
                                            <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">
                                                {rec.date} · {rec.meterReading?.toLocaleString()} km
                                            </p>
                                        </div>

                                        {/* 금액/리터 + 삭제 */}
                                        <div className="flex flex-col items-end gap-0.5 flex-shrink-0">
                                            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                                                {formatFuelAmount(rec.fuelAmount)}
                                                {isChargeableFuel(rec.fuelType) ? (rec.fuelType === 'hydrogen' ? 'kg' : 'kWh') : 'L'}
                                            </span>
                                            <span className="text-xs text-surface-500 dark:text-surface-400">
                                                {rec.fuelCost?.toLocaleString()}원
                                            </span>
                                            {isOwn && (
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleDelete(rec); }}
                                                    className="text-[10px] text-surface-500 dark:text-surface-400 hover:text-red-500 dark:hover:text-red-400 transition-colors mt-0.5 min-w-[48px] min-h-[48px] flex items-center justify-center"
                                                    aria-label="기록 삭제"
                                                >
                                                    삭제
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
