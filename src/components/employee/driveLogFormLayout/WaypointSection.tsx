import { memo } from 'react';
import type { DriveLogForm, LocationState } from '../../../hooks/driveLogForm/types';
import type { Favorite } from '../../../types/favorite';
import PurposeChips from '../../common/PurposeChips';

interface WaypointSectionProps {
    reservationData: LocationState | null;
    isEditMode: boolean;
    form: DriveLogForm;
    setForm: (f: DriveLogForm) => void;
    favorites: Favorite[];
    showFavSave: boolean;
    setShowFavSave: (show: boolean) => void;
    favName: string;
    setFavName: (name: string) => void;
    handleFavoriteSelect: (fav: Favorite) => void;
    handleSaveFavorite: () => void;
    /** 기관이 운행 목적을 필수로 정했는가(설정 › 기능 사용, 기본 꺼짐) */
    purposeRequired?: boolean;
}

const WaypointSection = memo(function WaypointSection({
    reservationData,
    isEditMode,
    form,
    setForm,
    favorites,
    showFavSave,
    setShowFavSave,
    favName,
    setFavName,
    handleFavoriteSelect,
    handleSaveFavorite,
    purposeRequired = false,
}: WaypointSectionProps) {
    const purposeField = (
        <div>
            <label htmlFor="purpose" className="label">운행 목적{purposeRequired && <> <span className="text-red-500 dark:text-red-400">*</span></>}</label>
            <input
                id="purpose"
                type="text"
                value={form.purpose}
                onChange={e => setForm({ ...form, purpose: e.target.value })}
                className="input min-h-[48px]"
                placeholder="출장"
                required={purposeRequired}
            />
            <PurposeChips value={form.purpose} onSelect={text => setForm({ ...form, purpose: text })} />
        </div>
    );

    // 예약 데이터가 있거나 수정 모드이더라도 운행 목적과 행선지를 직접 입력해야 할 때 표시.
    // ⚠️ 출발지·세운 곳은 이 조건에 걸리면 안 되므로 SiteSection으로 분리했다 — 예약이 채우지
    // 못하는 값인데, 예약 → 도착 → 일지가 가장 흔한 경로다.
    //
    // 단, 기관이 목적을 필수로 정했는데 예약에 목적이 없으면(설정을 켜기 전에 잡은 예약 등) 목적 칸만
    // 보인다. 숨기면 저장이 "목적을 입력해주세요"로 막히는데 입력할 자리가 없다.
    // 판정은 폼 값이 아니라 **예약의 원래 값**으로 한다 — 폼 값으로 하면 한 글자 치는 순간 칸이 사라진다.
    if (reservationData?.vehicleId && !isEditMode) {
        return purposeRequired && !reservationData.purpose?.trim() ? purposeField : null;
    }

    // 행선지는 즐겨찾기 선택 등 외부 경로로 채워지므로 빈 값을 방어한다 — 렌더 중 trim()이
    // 터지면 폼 전체가 사라져 운행일지를 아예 쓸 수 없게 된다.
    const destination = form.destination || '';

    return (
        <div className="space-y-4">
            {purposeField}
            <div>
                <label htmlFor="destination" className="label">행선지</label>
                <div className="flex items-center gap-1.5">
                    <input
                        id="destination"
                        type="text"
                        value={destination}
                        onChange={e => setForm({ ...form, destination: e.target.value })}
                        className="input min-h-[48px] flex-1"
                        placeholder="서울시청"
                    />
                    {/* 즐겨찾기 저장 아이콘 버튼 */}
                    {destination.trim() && !favorites.some((f: Favorite) => f.destination === destination.trim() || f.name === destination.trim()) && (
                        <button
                            type="button"
                            onClick={() => setShowFavSave(!showFavSave)}
                            className={`flex-shrink-0 w-12 h-12 min-w-[48px] min-h-[48px] rounded-lg flex items-center justify-center transition-all ${showFavSave
                                ? 'bg-amber-100 text-amber-600 border border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700'
                                : 'bg-surface-100 dark:bg-surface-800 text-amber-500 dark:text-amber-400 border border-surface-200 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-600 dark:bg-surface-700 dark:border-surface-600 dark:text-amber-400 dark:hover:bg-amber-900/30'
                                }`}
                            title="즐겨찾기에 저장"
                        >
                            {showFavSave ? '⭐' : '☆'}
                        </button>
                    )}
                </div>
                {/* 즐겨찾기 저장 폼 */}
                {showFavSave && (
                    <div className="mt-2 p-3 rounded-lg bg-amber-50 border border-amber-200 dark:bg-amber-900/20 dark:border-amber-800 animate-fade-in">
                        <div className="flex items-center gap-2">
                            <input
                                type="text"
                                value={favName}
                                onChange={e => setFavName(e.target.value)}
                                className="input flex-1 min-h-[48px] text-sm py-1.5"
                                placeholder="별칭 (예: 김OO 어르신 댁)"
                                aria-label="즐겨찾기 별칭"
                            />
                            <button
                                type="button"
                                onClick={handleSaveFavorite}
                                className="btn-primary btn-sm whitespace-nowrap min-h-[48px]"
                            >
                                저장
                            </button>
                        </div>
                    </div>
                )}
                {/* 즐겨찾기 칩 */}
                {favorites.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                        {favorites.map((fav: Favorite) => (
                            <button
                                key={fav.id}
                                type="button"
                                onClick={() => handleFavoriteSelect(fav)}
                                className={`px-3 py-2 min-h-[48px] rounded-full text-xs font-medium border transition-all flex items-center justify-center ${destination === fav.destination
                                    ? 'bg-amber-100 dark:bg-amber-900/30 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400'
                                    : 'bg-surface-50 dark:bg-surface-800 border-surface-200 dark:border-surface-600 text-surface-600 dark:text-surface-400 hover:border-amber-300 dark:hover:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-900/20'
                                    }`}
                            >
                                ⭐ {fav.name}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
});

export default WaypointSection;
