/**
 * 신청자 연락처 이전 계획 — 순수 함수(테스트 대상). 실행은 scripts/migrateApplicantContact.ts.
 *
 * 기관 문서의 applicantName·applicantEmail·applicantPhone을 organizations/{orgId}/private/applicant로
 * 옮긴다(2026-12-13 보안 점검 11번). 이미 하위 문서에 있는 값이 우선이다 — 새 신청은 처음부터
 * 하위 문서에 쓰고, 기관 문서에는 옛 값이 남아 있을 수 있다.
 */
export const APPLICANT_FIELDS = ['applicantName', 'applicantEmail', 'applicantPhone'] as const;
export type ApplicantField = typeof APPLICANT_FIELDS[number];
export type ApplicantValues = Partial<Record<ApplicantField, string>>;

export interface ApplicantMovePlan {
    /** 기관 문서에 남아 있는 칸(빈 문자열 포함) — 지울 대상 */
    fieldsOnOrg: ApplicantField[];
    /** 하위 문서에 쓸 값(기관 문서 값 위에 하위 문서 값을 덮은 결과) */
    contact: ApplicantValues;
    /** 하위 문서에 새로 써야 하는지(기관 문서에만 있는 값이 있는지) */
    needsContactWrite: boolean;
}

const pick = (data: Record<string, unknown> | null | undefined): ApplicantValues => {
    const out: ApplicantValues = {};
    if (!data) return out;
    for (const key of APPLICANT_FIELDS) {
        const v = data[key];
        if (typeof v === 'string' && v) out[key] = v;
    }
    return out;
};

/** 기관 문서와 기존 하위 문서로 이전 계획을 세운다. 기관 문서에 칸이 없으면 null(할 일 없음). */
export function planApplicantMove(
    orgData: Record<string, unknown>,
    existingContact: Record<string, unknown> | null,
): ApplicantMovePlan | null {
    const fieldsOnOrg = APPLICANT_FIELDS.filter((k) => k in orgData);
    if (fieldsOnOrg.length === 0) return null;
    const fromOrg = pick(orgData);
    const fromContact = pick(existingContact);
    const contact = { ...fromOrg, ...fromContact };
    const needsContactWrite = (Object.keys(fromOrg) as ApplicantField[]).some((k) => !fromContact[k]);
    return { fieldsOnOrg, contact, needsContactWrite };
}
