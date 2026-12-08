/**
 * 기관 멤버별 마지막 접속 시각 (superAdmin 기관 관리 화면 전용)
 *
 * 서버 콜러블 getOrgMemberActivity가 Firebase Auth의 로그인·토큰 갱신 시각 중 늦은 값을 준다.
 * 토큰은 1시간마다 갱신되므로 정확도는 1시간 단위다 — 그래서 1시간 안은 "1시간 이내"로 뭉뚱그린다.
 */
import { httpsCallable } from 'firebase/functions';
import { firebaseFunctions } from './firebase';

/** uid → 마지막 접속 ISO 시각(기록 없으면 null) */
export type MemberLastActiveMap = Record<string, string | null>;

export async function fetchOrgMemberActivity(orgId: string): Promise<MemberLastActiveMap> {
    const callable = httpsCallable<{ orgId: string }, { lastActive: MemberLastActiveMap }>(
        firebaseFunctions,
        'getOrgMemberActivity',
        { timeout: 30000 },
    );
    const result = await callable({ orgId });
    return result.data.lastActive ?? {};
}

const TZ = 'Asia/Seoul';
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 이 기간 넘게 접속이 없으면 눈에 띄게 표시한다 */
export const STALE_DAYS = 30;

/** KST 기준 날짜 문자열(YYYY-MM-DD) */
function kstDate(d: Date): string {
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}

function kstTime(d: Date): string {
    return d.toLocaleTimeString('ko-KR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
}

export interface LastActiveLabel {
    /** 표에 보이는 짧은 글 */
    label: string;
    /** 마우스를 올리면 보이는 정확한 시각 */
    title: string;
    /** 오래 접속하지 않았거나 기록이 없음 */
    stale: boolean;
}

export function formatLastActive(iso: string | null | undefined, now: Date = new Date()): LastActiveLabel {
    const at = iso ? new Date(iso) : null;
    if (!at || Number.isNaN(at.getTime())) {
        return { label: '기록 없음', title: '로그인 기록이 없거나 계정이 삭제됐습니다', stale: true };
    }
    const title = at.toLocaleString('ko-KR', { timeZone: TZ });
    const diff = now.getTime() - at.getTime();
    if (diff < HOUR_MS) return { label: '1시간 이내', title, stale: false };

    // 달력 날짜 차이(KST) — 어제 23시와 오늘 1시는 '어제'다.
    const days = Math.round(
        (Date.parse(kstDate(now)) - Date.parse(kstDate(at))) / DAY_MS,
    );
    if (days <= 0) return { label: `오늘 ${kstTime(at)}`, title, stale: false };
    if (days === 1) return { label: `어제 ${kstTime(at)}`, title, stale: false };
    if (days < STALE_DAYS) return { label: `${days}일 전`, title, stale: false };
    return {
        label: at.toLocaleDateString('ko-KR', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' }),
        title,
        stale: true,
    };
}
