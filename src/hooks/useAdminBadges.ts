/**
 * useAdminBadges — 사이드바 배지 카운트 실시간 구독 훅
 * 차량(활성만), 직원, 하이패스 카드, 오늘 예약(취소 제외) 수를 반환한다.
 */
import { useState, useEffect } from 'react';
import { collection, query, where, getDocs, getCountFromServer } from 'firebase/firestore';
import { auth, db, getAppCheckBlock, getRecentlyResolvedAppCheckBlock, onAppCheckRecovered } from '../lib/firebase';
import { captureError, captureWarning } from '../lib/sentry';
import { isAuthExpiredError } from '../lib/callableRetry';
import { refreshToken } from '../lib/tokenRefresh';
import { useAuth } from './useAuth';
import { toLocalDateStr } from '../lib/dateUtils';
import { cachedQuery } from '../lib/firestore/cache';

/** 막힘이 풀린 직후 도착한 거절도 App Check 탓으로 보는 창 (accessDenied.ts와 같은 값) */
const RECENT_APP_CHECK_RESOLVE_MS = 60_000;

interface AdminBadges {
    vehicleCount: number | null;
    employeeCount: number | null;
    hipassCount: number | null;
    reservationCount: number | null;
}

export default function useAdminBadges(): AdminBadges {
    const { userData } = useAuth();
    const [vehicleCount, setVehicleCount] = useState<number | null>(null);
    const [employeeCount, setEmployeeCount] = useState<number | null>(null);
    const [hipassCount, setHipassCount] = useState<number | null>(null);
    const [reservationCount, setReservationCount] = useState<number | null>(null);

    useEffect(() => {
        const orgId = userData?.organizationId;
        if (!orgId) return;

        let isMounted = true;
        let stopWaitingForAppCheck: (() => void) | null = null;

        const clearCounts = () => {
            if (!isMounted) return;
            setVehicleCount(null);
            setEmployeeCount(null);
            setHipassCount(null);
            setReservationCount(null);
        };

        /**
         * 실패를 처리한다 — 인증이 잠깐 막힌 경우는 다시 세고, 결함으로 보고하지 않는다.
         *
         * 탭을 오래 뒤에 두었다가 돌아오면(삼성 인터넷에서 잦다) 보안 인증(App Check)이 잠깐
         * 막히거나 로그인 토큰이 만료돼, 숫자 세기가 `unauthenticated`("Missing or invalid
         * authentication.")로 거절된다. 앱 결함이 아닌데 오류로 보고됐고 배지는 빈 채로 남았다
         * (JAVASCRIPT-REACT-70, 2026-12-16: recaptcha-error와 같은 순간 401).
         *  - App Check가 막혀 있으면 풀리는 순간 한 번 다시 센다.
         *  - 토큰 만료면 토큰을 갱신하고 한 번 다시 센다.
         *  - 다시 세도 안 되면 그때 경고로만 남긴다 — 배지 숫자는 없어도 쓰는 데 지장이 없다.
         */
        const handleFailure = async (err: unknown, isRetry: boolean) => {
            const block = getAppCheckBlock();
            if (!isRetry && block) {
                clearCounts();
                stopWaitingForAppCheck?.();
                const off = onAppCheckRecovered(() => {
                    off();
                    stopWaitingForAppCheck = null;
                    if (isMounted) void fetchCounts(true);
                });
                stopWaitingForAppCheck = off;
                return;
            }
            if (!isRetry && isAuthExpiredError(err) && auth.currentUser) {
                await refreshToken(auth.currentUser).catch(() => { /* 다시 세기에서 판가름한다 */ });
                if (isMounted) await fetchCounts(true);
                return;
            }

            const appCheck = block ?? getRecentlyResolvedAppCheckBlock(RECENT_APP_CHECK_RESOLVE_MS);
            if (appCheck || isAuthExpiredError(err)) {
                captureWarning('[AdminBadges] 인증이 막혀 배지 숫자를 세지 못함', {
                    orgId,
                    appCheckCode: appCheck?.code ?? 'none',
                    code: (err as { code?: string } | null)?.code ?? 'unknown',
                    isRetry,
                });
            } else {
                captureError(err, { context: 'useAdminBadges.fetch', orgId });
            }
            clearCounts();
        };

        const fetchCounts = async (isRetry = false): Promise<void> => {
            try {
                // 활성 차량 수 (5분 캐시 적용)
                const activeVehicles = await cachedQuery(
                    `adminBadges:vehicles:${orgId}`,
                    async () => {
                        const vehicleQ = query(
                            collection(db, 'vehicles'),
                            where('organizationId', '==', orgId)
                        );
                        const vSnap = await getDocs(vehicleQ);
                        return vSnap.docs.filter(d => !d.data().retired?.isRetired);
                    },
                    300_000, // 5분 캐시
                );
                
                // 직원 수 (getCountFromServer로 최적화)
                const employeeQ = query(
                    collection(db, 'users'),
                    where('organizationId', '==', orgId)
                );
                const employeeSnap = await getCountFromServer(employeeQ);
                
                // 하이패스 카드 수 (getCountFromServer로 최적화)
                const hipassQ = query(
                    collection(db, 'hipassCards'),
                    where('organizationId', '==', orgId)
                );
                const hipassSnap = await getCountFromServer(hipassQ);
                
                // 오늘 예약 수 (5분 캐시 적용)
                const today = toLocalDateStr();
                const activeReservations = await cachedQuery(
                    `adminBadges:reservations:${orgId}:${today}`,
                    async () => {
                        const reservationQ = query(
                            collection(db, 'reservations'),
                            where('organizationId', '==', orgId),
                            where('date', '==', today)
                        );
                        const rSnap = await getDocs(reservationQ);
                        // 바로 운행은 예약 없이 출발한 운행이라 '예약' 배지에서 뺀다 (관리자 홈 카드와 같은 기준)
                        return rSnap.docs.filter(d => d.data().status !== 'cancelled' && !d.data().isQuickDrive);
                    },
                    300_000, // 5분 캐시
                );

                if (isMounted) {
                    setVehicleCount(activeVehicles.length);
                    setEmployeeCount(employeeSnap.data().count);
                    setHipassCount(hipassSnap.data().count);
                    setReservationCount(activeReservations.length);
                }
            } catch (err) {
                await handleFailure(err, isRetry);
            }
        };

        void fetchCounts();

        // 선택적: 백그라운드 5분 단위 폴링 (원치 않으면 주석 처리가 가능하며, 가장 비용이 적습니다)
        // 현재는 첫 마운트(화면 로드) 시에만 불러오는 가장 경제적인 방식(1번 옵션)을 구현합니다.

        return () => {
            isMounted = false;
            stopWaitingForAppCheck?.();
        };
    }, [userData?.organizationId]);

    return { vehicleCount, employeeCount, hipassCount, reservationCount };
}
