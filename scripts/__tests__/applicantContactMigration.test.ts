/**
 * 신청자 연락처 이전 계획(2026-12-13 보안 점검 11번) — 기관 문서 값을 하위 문서로 옮기되
 * 이미 하위 문서에 있는 값이 우선이다.
 */
import { describe, it, expect } from 'vitest';
import { planApplicantMove } from '../lib/applicantContactMigration';

describe('planApplicantMove', () => {
    it('기관 문서에 연락처 칸이 없으면 할 일이 없다', () => {
        expect(planApplicantMove({ name: '가나복지관' }, null)).toBeNull();
    });

    it('기관 문서의 값을 하위 문서로 옮기고 지울 칸을 알려 준다', () => {
        const plan = planApplicantMove({ name: '가', applicantName: '홍길동', applicantEmail: 'a@b.c', applicantPhone: '010' }, null);
        expect(plan).toEqual({
            fieldsOnOrg: ['applicantName', 'applicantEmail', 'applicantPhone'],
            contact: { applicantName: '홍길동', applicantEmail: 'a@b.c', applicantPhone: '010' },
            needsContactWrite: true,
        });
    });

    it('하위 문서에 이미 있는 값이 우선하고, 다 있으면 새로 쓸 필요가 없다', () => {
        const plan = planApplicantMove(
            { applicantName: '옛이름', applicantEmail: 'old@x.kr' },
            { applicantName: '새이름', applicantEmail: 'new@x.kr' },
        );
        expect(plan?.contact).toEqual({ applicantName: '새이름', applicantEmail: 'new@x.kr' });
        expect(plan?.needsContactWrite).toBe(false);
        expect(plan?.fieldsOnOrg).toEqual(['applicantName', 'applicantEmail']);
    });

    it('빈 문자열 칸도 기관 문서에서 지울 대상이지만 하위 문서로는 옮기지 않는다', () => {
        const plan = planApplicantMove({ applicantName: '', applicantPhone: '010' }, null);
        expect(plan?.fieldsOnOrg).toEqual(['applicantName', 'applicantPhone']);
        expect(plan?.contact).toEqual({ applicantPhone: '010' });
    });
});
