/**
 * vehicleSponsors — 차량을 지원한 외부 단체 목록과 해석
 *
 * 기관이 [설정]에서 고른다. 직접 쓰게 하면 '(재)바보의나눔', '바보의 나눔'처럼 제각각 적혀
 * 단체별로 모을 수 없으므로 정해진 목록에서만 고르게 한다.
 *
 * ⚠️ 이 값으로 단체에 보이는 것은 기관 이름과 고른 차량의 이름·번호뿐이다(getSponsoredOrgs).
 * 운행 기록을 열어 주는 근거로 쓰지 않는다 — 열람은 기관이 따로 보고할 때만 하기로 했다.
 */
import type { Organization } from '../types/organization';
import type { Vehicle } from '../types/vehicle';

/** id는 저장되는 값이라 바꾸지 않는다. 단체를 늘릴 때는 여기에 한 줄 더한다. */
export const VEHICLE_SPONSORS = [
    { id: 'babo', name: '바보의나눔' },
] as const;

type SponsorFields = Pick<Organization, 'vehicleSponsors'>;

/** 기관이 고른 지원 단체(없으면 undefined). 화면은 한 곳만 고르게 하지만 저장 형식은 여러 곳을 담을 수 있다. */
export function getSelectedSponsor(org?: SponsorFields | null) {
    return org?.vehicleSponsors?.find(s => VEHICLE_SPONSORS.some(v => v.id === s.id));
}

/** 이 단체를 고른 기관들 */
export function filterOrgsBySponsor<T extends SponsorFields>(orgs: T[], sponsorId: string): T[] {
    return orgs.filter(org => org.vehicleSponsors?.some(s => s.id === sponsorId));
}

/** 차량 이름과 번호 — 단체가 가진 명단과 맞춰 보려면 번호가 있어야 한다 */
export function vehicleLabel(v: Pick<Vehicle, 'displayName' | 'name' | 'plateNumber'>): string {
    return [v.displayName || v.name, v.plateNumber].filter(Boolean).join(' ');
}
