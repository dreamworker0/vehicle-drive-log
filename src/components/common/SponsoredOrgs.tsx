/**
 * SponsoredOrgs — 차량 지원 단체의 '지원 기관' 화면
 *
 * 운영자가 지원 단체로 지정한 기관에만 메뉴가 보인다(관리자는 왼쪽 메뉴, 직원은 더보기).
 * 실제 권한은 서버가 확인한다.
 */
import { useCallback, useEffect, useState } from 'react';
import { fetchSponsoredOrgs, type SponsoredOrg } from '../../lib/sponsoredOrgs';
import { captureError } from '../../lib/sentry';

export default function SponsoredOrgs() {
    const [orgs, setOrgs] = useState<SponsoredOrg[] | null>(null);
    const [failed, setFailed] = useState<false | 'denied' | 'error'>(false);

    const load = useCallback(async () => {
        setFailed(false);
        setOrgs(null);
        try {
            setOrgs(await fetchSponsoredOrgs());
        } catch (err) {
            // 지정이 풀린 뒤 주소를 직접 연 경우 — 정상적인 거절이라 오류로 보고하지 않는다
            if ((err as { code?: string }).code === 'functions/permission-denied') {
                setFailed('denied');
                return;
            }
            captureError(err, { context: 'SponsoredOrgs.load' });
            setFailed('error');
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    const vehicleCount = orgs?.reduce((sum, org) => sum + org.vehicles.length, 0) ?? 0;

    return (
        <div className="max-w-3xl mx-auto animate-fade-in">
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100">지원 기관</h1>
            <p className="text-sm text-surface-500 dark:text-surface-400 mt-1 mb-6 break-keep">
                [설정]의 [지원단체관리]에서 우리 단체를 고른 기관과 지원 차량입니다. 운행 기록은 보이지 않습니다.
            </p>

            {failed === 'denied' ? (
                <div className="glass-card p-6" role="alert">
                    <p className="text-sm text-surface-700 dark:text-surface-300">차량 지원 단체로 지정된 기관만 볼 수 있습니다.</p>
                </div>
            ) : failed ? (
                <div className="glass-card p-6 flex flex-wrap items-center justify-between gap-3" role="alert">
                    <p className="text-sm text-surface-700 dark:text-surface-300">지원 기관을 불러오지 못했습니다.</p>
                    <button type="button" onClick={() => void load()} className="btn-secondary min-h-[48px]">다시 시도</button>
                </div>
            ) : orgs === null ? (
                <div className="flex justify-center py-20"><div className="w-8 h-8 spinner" role="status" aria-label="불러오는 중" /></div>
            ) : orgs.length === 0 ? (
                <div className="glass-card p-6">
                    <p className="text-sm text-surface-600 dark:text-surface-300 break-keep">
                        아직 우리 단체를 고른 기관이 없습니다. 기관이 앱에 가입한 뒤 [설정]의 [지원단체관리]에서 고르면 여기에 나옵니다.
                    </p>
                </div>
            ) : (
                <div className="glass-card p-6">
                    <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-2">
                        기관 {orgs.length}곳 · 차량 {vehicleCount}대
                    </h2>
                    <ul className="divide-y divide-surface-100 dark:divide-surface-700">
                        {orgs.map((org, i) => (
                            <li key={`${org.name}-${i}`} className="py-3 sm:flex sm:justify-between sm:gap-4">
                                <p className="text-sm font-medium text-surface-900 dark:text-surface-100">{org.name}</p>
                                <div className="text-sm text-surface-600 dark:text-surface-300 sm:text-right">
                                    {org.vehicles.length === 0
                                        ? <p>표시할 지원 차량 없음</p>
                                        : org.vehicles.map((v, j) => <p key={j}>{[v.name, v.plateNumber].filter(Boolean).join(' ')}</p>)}
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}
