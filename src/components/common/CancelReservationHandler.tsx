/**
 * CancelReservationHandler
 * URL에 ?cancelReservation=예약ID가 있을 때 취소 확인 다이얼로그를 표시
 *
 * 미출발 알림은 예약한 본인에게만 가므로 **본인 예약일 때만** 확인창을 띄운다. 예약 번호만 바꾼 링크를
 * 관리자에게 보내 동료의 예약을 취소시키는 일을 막는다(2026-12-13 보안 점검 15번) — 남의 예약은
 * 예약 화면에서 누구 예약인지 보고 취소한다.
 */
import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getReservationByIdAndOrg, cancelReservation } from '../../lib/firestore';
import { useAuth } from '../../hooks/useAuth';
import type { Reservation } from '../../types/reservation';

export default function CancelReservationHandler() {
    const [searchParams, setSearchParams] = useSearchParams();
    const reservationId = searchParams.get('cancelReservation');
    const [reservation, setReservation] = useState<Reservation | null>(null);
    const [loading, setLoading] = useState(!!reservationId);
    const [cancelling, setCancelling] = useState(false);
    const [result, setResult] = useState<'cancelled' | 'kept' | 'completed' | 'notMine' | 'error' | null>(null);
    const [ownerName, setOwnerName] = useState('');

    const { user, userData, loading: authLoading } = useAuth();
    const uid = user?.uid;

    // 예약 정보 조회
    useEffect(() => {
        if (!reservationId) return;
        if (authLoading) return;

        const orgId = userData?.organizationId;
        if (!orgId) {
            setResult('error');
            setLoading(false);
            return;
        }

        getReservationByIdAndOrg(reservationId, orgId)
            .then((res) => {
                // 운행을 마친 예약은 취소할 수 없다 — 알림 링크가 늦게 열려도 확인창을 띄우지 않는다
                if (res?.status === 'completed') {
                    setResult('completed');
                } else if (res && res.reservedByUid !== uid) {
                    setOwnerName(res.reservedByName || '');
                    setResult('notMine');
                } else if (res) {
                    setReservation(res);
                } else {
                    setResult('error');
                }
            })
            .catch(() => setResult('error'))
            .finally(() => setLoading(false));
    }, [reservationId, userData, uid, authLoading]);

    // URL 파라미터 제거
    const clearParam = useCallback(() => {
        searchParams.delete('cancelReservation');
        setSearchParams(searchParams, { replace: true });
    }, [searchParams, setSearchParams]);

    // 취소 처리
    const handleCancel = async () => {
        if (!reservationId) return;
        setCancelling(true);
        try {
            await cancelReservation(reservationId);
            setResult('cancelled');
        } catch {
            setResult('error');
        } finally {
            setCancelling(false);
        }
    };

    // 유지 처리
    const handleKeep = () => {
        setResult('kept');
    };

    // 닫기 (결과 화면에서)
    const handleClose = () => {
        setReservation(null);
        setResult(null);
        clearParam();
    };

    // 표시할 내용이 없으면 렌더링하지 않음
    if (!reservationId) return null;

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-white dark:bg-surface-800 rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden">
                {/* 로딩 */}
                {loading && (
                    <div className="p-8 text-center">
                        <div className="w-10 h-10 spinner mx-auto mb-3"></div>
                        <p className="text-surface-500 dark:text-surface-400 text-sm">예약 정보를 불러오는 중...</p>
                    </div>
                )}

                {/* 결과 표시 */}
                {result && (
                    <div className="p-8 text-center">
                        <div className="text-4xl mb-3">
                            {result === 'cancelled' ? '✅' : result === 'kept' ? '👍' : result === 'completed' ? '🏁' : result === 'notMine' ? '🔒' : '⚠️'}
                        </div>
                        <h3 className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-2">
                            {result === 'cancelled' && '예약이 취소되었습니다'}
                            {result === 'kept' && '예약이 유지됩니다'}
                            {result === 'completed' && '이미 운행이 끝난 예약입니다'}
                            {result === 'notMine' && '내 예약이 아닙니다'}
                            {result === 'error' && '처리할 수 없습니다'}
                        </h3>
                        <p className="text-sm text-surface-500 dark:text-surface-400 mb-6">
                            {result === 'cancelled' && '해당 예약이 성공적으로 취소되었습니다.'}
                            {result === 'kept' && '예약이 그대로 유지됩니다. 운행을 시작해주세요.'}
                            {result === 'completed' && '운행을 마친 예약은 취소할 수 없습니다.'}
                            {result === 'notMine' && `${ownerName ? `${ownerName} 님의 ` : '다른 직원의 '}예약입니다. 이 알림 링크로는 본인 예약만 취소할 수 있어요. 필요하면 예약 화면에서 확인해 주세요.`}
                            {result === 'error' && '예약을 찾을 수 없거나 이미 처리되었습니다.'}
                        </p>
                        <button
                            onClick={handleClose}
                            className="btn-primary w-full min-h-[48px]"
                        >
                            확인
                        </button>
                    </div>
                )}

                {/* 취소 확인 다이얼로그 */}
                {!loading && !result && reservation && (
                    <div>
                        {/* 헤더 */}
                        <div className="bg-gradient-to-r from-red-500 to-amber-500 p-5 text-white text-center">
                            <div className="text-3xl mb-2">🚨</div>
                            <h3 className="text-lg font-bold">예약 시작시간이 지났습니다</h3>
                        </div>

                        {/* 예약 정보 */}
                        <div className="p-5">
                            <div className="bg-surface-50 dark:bg-surface-700/50 rounded-xl p-4 mb-5 space-y-2">
                                <div className="flex justify-between text-sm">
                                    <span className="text-surface-500 dark:text-surface-400">차량</span>
                                    <span className="font-medium text-surface-900 dark:text-surface-100">
                                        {reservation.vehicleDisplayName || '차량'}
                                    </span>
                                </div>
                                <div className="flex justify-between text-sm">
                                    <span className="text-surface-500 dark:text-surface-400">날짜</span>
                                    <span className="font-medium text-surface-900 dark:text-surface-100">
                                        {reservation.date}
                                    </span>
                                </div>
                                <div className="flex justify-between text-sm">
                                    <span className="text-surface-500 dark:text-surface-400">시간</span>
                                    <span className="font-medium text-surface-900 dark:text-surface-100">
                                        {reservation.startTime} ~ {reservation.endTime}
                                    </span>
                                </div>
                                {reservation.destination && (
                                    <div className="flex justify-between text-sm">
                                        <span className="text-surface-500 dark:text-surface-400">목적지</span>
                                        <span className="font-medium text-surface-900 dark:text-surface-100">
                                            {reservation.destination}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <p className="text-sm text-surface-600 dark:text-surface-300 text-center mb-5">
                                운행을 시작하지 않으셨나요?<br />
                                예약을 취소하시겠습니까?
                            </p>

                            {/* 버튼 */}
                            <div className="flex gap-3">
                                <button
                                    onClick={handleKeep}
                                    disabled={cancelling}
                                    className="flex-1 py-3 px-4 rounded-xl border-2 border-surface-200 dark:border-surface-600 text-surface-700 dark:text-surface-200 font-semibold text-sm hover:bg-surface-50 dark:hover:bg-surface-700 transition-colors min-h-[48px]"
                                >
                                    계속 유지
                                </button>
                                <button
                                    onClick={handleCancel}
                                    disabled={cancelling}
                                    className="flex-1 py-3 px-4 rounded-xl bg-red-500 hover:bg-red-600 dark:bg-red-600 dark:hover:bg-red-700 text-white font-semibold text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2 min-h-[48px]"
                                >
                                    {cancelling ? (
                                        <>
                                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                            취소 중...
                                        </>
                                    ) : (
                                        '예약 취소'
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
