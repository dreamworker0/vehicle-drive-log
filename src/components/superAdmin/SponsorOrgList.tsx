/**
 * SponsorOrgList — 기관 관리의 '지원 단체' 탭
 *
 * 단체별로 어느 기관의 어느 차량이 지원받았는지 보여 준다. 단체가 가진 명단과 맞춰 보는 용도다.
 * 차량은 이 탭을 열었을 때, 단체를 고른 기관 것만 읽는다.
 */
import { useEffect, useState } from 'react';
import { getVehicles } from '../../lib/firestore';
import { VEHICLE_SPONSORS, filterOrgsBySponsor, vehicleLabel } from '../../lib/vehicleSponsors';
import type { Organization } from '../../types';
import type { Vehicle } from '../../types/vehicle';

export default function SponsorOrgList({ organizations }: { organizations: Organization[] }) {
    const [vehiclesByOrg, setVehiclesByOrg] = useState<Record<string, Vehicle[] | 'error'>>({});

    useEffect(() => {
        let cancelled = false;
        const targets = organizations.filter(org => org.vehicleSponsors?.some(s => s.vehicleIds.length > 0));
        // 한 기관을 못 읽어도 나머지는 보여 준다 (오류 보고 없이 그 줄에만 표시)
        void Promise.all(targets.map(async org =>
            [org.id, await getVehicles(org.id).catch(() => 'error' as const)] as const,
        )).then(entries => {
            if (!cancelled) setVehiclesByOrg(Object.fromEntries(entries));
        });
        return () => { cancelled = true; };
    }, [organizations]);

    const describe = (org: Organization, ids: string[]): string => {
        if (ids.length === 0) return '차량을 아직 고르지 않음';
        const vehicles = vehiclesByOrg[org.id];
        if (!vehicles) return '불러오는 중...';
        if (vehicles === 'error') return '차량을 불러오지 못함';
        const names = vehicles.filter(v => ids.includes(v.id)).map(vehicleLabel);
        return names.length > 0 ? names.join(', ') : '고른 차량이 삭제됨';
    };

    return (
        <div className="space-y-4">
            {VEHICLE_SPONSORS.map(sponsor => {
                const orgs = filterOrgsBySponsor(organizations, sponsor.id)
                    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
                const viewers = organizations.filter(org => org.actsAsSponsorId === sponsor.id);
                return (
                    <section key={sponsor.id} className="glass-card p-6">
                        <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-4">
                            {sponsor.name} ({orgs.length}곳)
                        </h2>
                        <p className="text-sm text-surface-600 dark:text-surface-300 mb-4 break-keep">
                            {viewers.length > 0
                                ? `이 목록을 볼 수 있는 단체 계정: ${viewers.map(o => o.name).join(', ')}`
                                : '단체 계정이 아직 지정되지 않았습니다. 그 기관 카드의 연필 버튼에서 지정할 수 있습니다.'}
                        </p>
                        {orgs.length === 0 ? (
                            <p className="text-sm text-surface-500 dark:text-surface-400">
                                아직 이 단체를 고른 기관이 없습니다. 기관 관리자가 [설정]의 [차량 지원 단체]에서 고르면 여기에 나옵니다.
                            </p>
                        ) : (
                            <ul className="divide-y divide-surface-100 dark:divide-surface-700">
                                {orgs.map(org => (
                                    <li key={org.id} className="py-3 sm:flex sm:justify-between sm:gap-4">
                                        <p className="text-sm font-medium text-surface-900 dark:text-surface-100">{org.name}</p>
                                        <p className="text-sm text-surface-600 dark:text-surface-300 sm:text-right">
                                            {describe(org, org.vehicleSponsors?.find(s => s.id === sponsor.id)?.vehicleIds ?? [])}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                );
            })}
        </div>
    );
}
