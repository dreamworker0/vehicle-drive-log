/**
 * 기관 신청자 연락처(이름·이메일·전화번호) — 운영자(superAdmin)와 서버만 읽는 자리에 둔다.
 *
 * 예전에는 기관 문서(organizations/{orgId})에 applicantName·applicantEmail·applicantPhone을 함께
 * 저장했다. 기관 문서는 그 기관 직원 누구나 읽으므로, 직원이 신청 담당자의 휴대폰·이메일을 볼 수
 * 있었다(2026-12-13 보안 점검 11번). 이제 organizations/{orgId}/private/applicant에 따로 둔다.
 * 규칙은 운영자 읽기만 허용하고, 쓰기는 서버(Admin SDK)만 한다. 기관을 영구 삭제할 때는
 * recursiveDelete가 이 하위 문서까지 지운다(purgeOrganizationData).
 *
 * 옛 문서는 scripts/migrateApplicantContact.ts로 옮긴다. 옮기기 전 문서도 동작하도록
 * 읽을 때는 하위 문서 값이 없으면 기관 문서의 옛 필드를 쓴다.
 */
import { getFirestore, type DocumentReference } from "firebase-admin/firestore";

export interface ApplicantContact {
    applicantName?: string;
    applicantEmail?: string;
    applicantPhone?: string;
}

const FIELDS = ["applicantName", "applicantEmail", "applicantPhone"] as const;

/** 신청자 연락처 문서 위치 */
export function applicantContactRef(orgId: string): DocumentReference {
    return getFirestore().collection("organizations").doc(orgId).collection("private").doc("applicant");
}

/** 문서 데이터에서 연락처 세 칸만 문자열로 골라낸다 */
export function pickApplicantContact(data: Record<string, unknown> | undefined | null): ApplicantContact {
    const out: ApplicantContact = {};
    if (!data) return out;
    for (const key of FIELDS) {
        const v = data[key];
        if (typeof v === "string" && v) out[key] = v;
    }
    return out;
}

/**
 * 기관의 신청자 연락처를 읽는다. 하위 문서가 우선이고, 비어 있는 칸은 기관 문서의 옛 필드로 채운다.
 * @param orgData 이미 읽어 둔 기관 문서 데이터(옛 필드 폴백용). 없으면 폴백하지 않는다.
 */
export async function getApplicantContact(
    orgId: string,
    orgData?: Record<string, unknown> | null,
): Promise<ApplicantContact> {
    const snap = await applicantContactRef(orgId).get();
    return { ...pickApplicantContact(orgData), ...pickApplicantContact(snap.exists ? snap.data() : null) };
}
