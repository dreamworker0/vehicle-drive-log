/**
 * applicantContact — 신청자 연락처는 운영자 전용 하위 문서가 우선, 옛 문서는 기관 문서 필드로 폴백
 * (2026-12-13 보안 점검 11번)
 */
const mockContactGet = jest.fn();
const mockPaths: string[] = [];
jest.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({
        collection: (c: string) => ({
            doc: (o: string) => ({
                collection: (p: string) => ({
                    doc: (d: string) => { mockPaths.push(`${c}/${o}/${p}/${d}`); return { get: mockContactGet }; },
                }),
            }),
        }),
    }),
}));

import { getApplicantContact, pickApplicantContact } from '../services/organization/applicantContact';

describe('applicantContact', () => {
    beforeEach(() => { jest.clearAllMocks(); mockPaths.length = 0; });

    it('organizations/{orgId}/private/applicant를 읽는다', async () => {
        mockContactGet.mockResolvedValue({ exists: false });
        await getApplicantContact('org1');
        expect(mockPaths).toEqual(['organizations/org1/private/applicant']);
    });

    it('하위 문서 값이 기관 문서의 옛 필드보다 우선한다', async () => {
        mockContactGet.mockResolvedValue({ exists: true, data: () => ({ applicantName: '새이름', applicantPhone: '010-2222-3333' }) });

        const c = await getApplicantContact('org1', { applicantName: '옛이름', applicantEmail: 'old@x.kr', applicantPhone: '010-0000-0000' });

        // 하위 문서에 없는 칸(이메일)은 옛 필드로 채운다 — 옮기기 전 문서도 동작
        expect(c).toEqual({ applicantName: '새이름', applicantEmail: 'old@x.kr', applicantPhone: '010-2222-3333' });
    });

    it('하위 문서가 없으면 기관 문서의 옛 필드를 쓴다', async () => {
        mockContactGet.mockResolvedValue({ exists: false });
        const c = await getApplicantContact('org1', { applicantName: '옛이름' });
        expect(c).toEqual({ applicantName: '옛이름' });
    });

    it('연락처 세 칸의 비어 있지 않은 문자열만 고른다', () => {
        expect(pickApplicantContact({ applicantName: '', applicantEmail: 3, applicantPhone: '010', name: '기관' }))
            .toEqual({ applicantPhone: '010' });
        expect(pickApplicantContact(undefined)).toEqual({});
    });
});
