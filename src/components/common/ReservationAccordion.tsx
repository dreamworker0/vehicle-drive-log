/**
 * ReservationAccordion — VehicleTimelineBar의 차량별 예약 상세 아코디언
 * 차량명/예약 블록 클릭 시 펼쳐지는 예약 목록(예약자·시간·목적지·경로 + 수정/취소).
 * 권한 표시는 UI 위임일 뿐이며, 실제 권한은 백엔드(Rules/Functions)에서 재검증된다.
 */
import type { Reservation } from '../../types/reservation';

interface ReservationAccordionProps {
    reservations: Reservation[];
    isExpanded: boolean;
    onEdit?: (res: Reservation) => void;
    onCancel?: (resId: string) => void;
    /** 외부 대여 반납 처리 — 관리자에게, 대여가 시작된 뒤에만 보인다 */
    onReturnLoan?: (res: Reservation) => void;
    /** 테스트용 — 기본은 지금 */
    now?: Date;
    user: { uid?: string; id?: string } | null;
    isAdmin: boolean;
    setShowForm?: (show: boolean) => void;
}

export default function ReservationAccordion({
    reservations, isExpanded, onEdit, onCancel, onReturnLoan, user, isAdmin, setShowForm, now,
}: ReservationAccordionProps) {
    if (!isExpanded || reservations.length === 0) return null;

    const at = now ?? new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const nowStr = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
    // 반납은 대여가 시작된 뒤에만 — 아직 나가지 않은 차를 돌려받을 수는 없다
    const canReturn = (r: Reservation) => Boolean(
        isAdmin && onReturnLoan && r.externalLoan
        && (r.status === 'reserved' || r.status === 'in_progress')
        && `${r.date} ${r.startTime}` <= nowStr,
    );

    return (
        <div className="ml-[72px] pl-2 mt-1 mb-1 border-l-2 border-primary-300 dark:border-primary-700 animate-fade-in">
            {reservations.map(r => {
                return (
                    <div key={r.id} className="py-1.5 first:pt-0.5 last:pb-0.5">
                        <div className="flex items-center justify-between gap-1">
                            <div className="text-[11px] text-surface-600 dark:text-surface-300 truncate">
                                <span className="font-medium">{r.reservedByName}</span>
                                <span className="mx-1 text-surface-300 dark:text-surface-600">|</span>
                                {r.startTime} ~ {r.endTime}
                                {r.destination && <span className="mx-1 text-surface-300 dark:text-surface-600">|</span>}
                                {r.destination && <span>{r.destination}</span>}
                                {r.purpose && <span>, {r.purpose}</span>}
                                {r.groupId && <span className="ml-1 text-primary-500 dark:text-primary-400" title="다일 예약">🔗</span>}
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                                {r.syncSource === 'calendar' && (
                                    <span className="text-[10px] px-1.5 py-0.5 bg-primary-100 text-primary-600 dark:bg-primary-900/40 dark:text-primary-300 rounded-full font-medium">
                                        📅
                                    </span>
                                )}
                                {r.externalLoan && (
                                    <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 rounded-full font-medium whitespace-nowrap">
                                        외부 대여
                                    </span>
                                )}
                                {canReturn(r) && (
                                    <button onClick={() => onReturnLoan?.(r)} className="text-[11px] leading-none py-0.5 text-amber-600 dark:text-amber-400 font-medium hover:underline min-w-[48px] min-h-[48px] flex items-center justify-center">반납 처리</button>
                                )}
                                {r.status === 'pending' && (
                                    <span className="text-[10px] px-1.5 py-0.5 badge-warning rounded-full font-medium whitespace-nowrap">
                                        승인 대기
                                    </span>
                                )}
                                {/* 시간이 지났다고 수정·취소를 감추지 않는다. 타지 않은 예약이
                                    기록에 그대로 남아 "취소할 방법이 없다"는 문의가 반복됐다.
                                    지난 시간으로 옮기는 것만 제출 시점에서 막는다(submitActions). */}
                                {(isAdmin || r.reservedByUid === user?.id || r.reservedByUid === user?.uid) && (
                                    <>
                                        <button onClick={() => { onEdit?.(r); setShowForm?.(true); }} className="text-[11px] leading-none py-0.5 text-primary-500 dark:text-primary-400 hover:underline min-w-[48px] min-h-[48px] flex items-center justify-center">수정</button>
                                        {/* 운행을 마친 예약은 취소하지 못한다 — 운행일지만 남고 예약이 사라진다 */}
                                        {r.status !== 'completed' && (
                                            <button onClick={() => onCancel?.(r.id)} className="text-[11px] leading-none py-0.5 text-red-500 dark:text-red-400 hover:underline min-w-[48px] min-h-[48px] flex items-center justify-center">취소</button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                        {r.routeDistance && (
                            <p className="text-[11px] text-primary-500 dark:text-primary-400 mt-0.5 flex items-center gap-2">
                                <span>🗺️ {Math.floor(r.routeDistance)}km</span>
                                <span>⏱ {r.routeDuration}분</span>
                                {(r.routeTollFee ?? 0) > 0 && <span>₩{r.routeTollFee?.toLocaleString()}</span>}
                            </p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
