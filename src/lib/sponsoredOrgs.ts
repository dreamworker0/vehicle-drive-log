/**
 * 차량 지원 단체가 보는 '지원 기관' 목록 — 서버 콜러블 getSponsoredOrgs 호출
 */
import { httpsCallable } from 'firebase/functions';
import { firebaseFunctions } from './firebase';

export interface SponsoredOrg {
    name: string;
    vehicles: Array<{ name: string; plateNumber: string }>;
}

export async function fetchSponsoredOrgs(): Promise<SponsoredOrg[]> {
    const call = httpsCallable<void, { orgs: SponsoredOrg[] }>(firebaseFunctions, 'getSponsoredOrgs', { timeout: 30000 });
    return (await call()).data.orgs;
}
