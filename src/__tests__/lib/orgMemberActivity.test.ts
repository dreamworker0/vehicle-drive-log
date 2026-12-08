/**
 * orgMemberActivity — 기관 관리 멤버 표의 '마지막 접속' 표기
 * 기준 시각: 2026-12-08 12:40 KST (03:40Z)
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({ firebaseFunctions: {} }));

import { formatLastActive } from '../../lib/orgMemberActivity';

const NOW = new Date('2026-12-08T03:40:00Z');

describe('formatLastActive', () => {
    it('기록이 없으면 "기록 없음"으로 눈에 띄게 표시한다', () => {
        expect(formatLastActive(null, NOW)).toMatchObject({ label: '기록 없음', stale: true });
        expect(formatLastActive(undefined, NOW)).toMatchObject({ label: '기록 없음', stale: true });
        expect(formatLastActive('not-a-date', NOW)).toMatchObject({ label: '기록 없음', stale: true });
    });

    it('1시간 안은 "1시간 이내" — 토큰 갱신 주기라 그보다 정확하지 않다', () => {
        expect(formatLastActive('2026-12-08T03:10:00Z', NOW)).toMatchObject({ label: '1시간 이내', stale: false });
    });

    it('오늘(KST)은 시각을 보여 준다', () => {
        expect(formatLastActive('2026-12-08T01:22:00Z', NOW).label).toBe('오늘 10:22');
    });

    it('날짜는 KST로 가른다 — UTC로는 같은 날이어도 KST 어제면 "어제"', () => {
        // 12-07 23:30 KST = 12-07 14:30Z
        expect(formatLastActive('2026-12-07T14:30:00Z', NOW).label).toBe('어제 23:30');
        // 12-08 00:10 KST = 12-07 15:10Z — UTC로는 어제지만 KST로는 오늘
        expect(formatLastActive('2026-12-07T15:10:00Z', NOW).label).toBe('오늘 00:10');
    });

    it('30일 안은 "N일 전", 넘으면 날짜와 함께 눈에 띄게', () => {
        expect(formatLastActive('2026-12-05T03:00:00Z', NOW)).toMatchObject({ label: '3일 전', stale: false });
        const old = formatLastActive('2026-10-01T03:00:00Z', NOW);
        expect(old.stale).toBe(true);
        expect(old.label).toMatch(/2026\. 10\. 1\./);
    });

    it('정확한 시각은 title로 준다', () => {
        expect(formatLastActive('2026-12-08T01:22:00Z', NOW).title).toMatch(/2026\. 12\. 8\./);
    });
});
