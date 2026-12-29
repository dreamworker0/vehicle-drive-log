import { z } from 'zod';
import { timestampSchema } from './common';

export const orgStatusSchema = z.enum(['pending', 'approved', 'rejected', 'deleted']);
export const withdrawReasonSchema = z.enum(['no_longer_needed', 'too_difficult', 'missing_features', 'other']);

export const organizationSchema = z.object({
    name: z.string().catch(''),
    address: z.string().optional().catch(undefined),
    phone: z.string().optional().catch(undefined),
    representativeName: z.string().optional().catch(undefined),
    adminEmail: z.string().optional().catch(undefined),
    applicantUid: z.string().catch(''),
    /**
     * 신청자 연락처 세 칸(applicantEmail·applicantName·applicantPhone)은 **기관 문서에 저장하지 않는다** —
     * organizations/{orgId}/private/applicant(운영자·서버 전용)에 있다(2026-12-13 보안 점검 11번).
     * 운영자 화면은 attachApplicantContacts로 이 칸을 채워 쓴다. 옛 문서 호환을 위해 칸은 남겨 둔다.
     */
    applicantEmail: z.string().optional().catch(undefined),
    applicantName: z.string().optional().catch(undefined),
    applicantPhone: z.string().optional().catch(undefined),
    message: z.string().optional().catch(undefined),
    approvalLine: z.array(z.object({
        title: z.string().catch(''),
        /** 전결 — 인쇄물의 서명 칸에 사선과 '전결'을 찍는다. 없으면 빈 서명 칸 */
        delegated: z.boolean().optional().catch(undefined),
    })).optional().catch(undefined),
    hideApprovalLine: z.boolean().optional().catch(undefined),
    requireReservationApproval: z.boolean().optional().catch(undefined),
    /**
     * 승인제 기관에서 바로 운행 허용(미설정=허용). 승인이 꺼진 기관에서는 의미가 없다.
     * 끄면 직원 화면에서 바로 운행이 사라지고 서버도 거부한다 — 승인 대기로 바꾸지 않는다
     * (바로 운행은 '지금 출발'이라 승인을 기다리면 의미가 없다). 기관 관리자는 영향받지 않는다.
     */
    quickDriveWithApproval: z.boolean().optional().catch(undefined),
    // ── 기능 사용 토글(미설정=켜짐). resolveOrgFeatures로 해석 ──
    /** 하이패스 사용(운행일지 하이패스 입력 + 차량관리 하이패스 탭 + 관리자 하이패스 관리) */
    hipassEnabled: z.boolean().optional().catch(undefined),
    /** 수리·정비 사용(차량관리 정비 탭 + 관리자 정비 기록) */
    maintenanceEnabled: z.boolean().optional().catch(undefined),
    /** 수리·정비를 일반 직원도 사용(미설정=허용). 끄면 관리자만 정비 기록 */
    maintenanceEmployeeAccess: z.boolean().optional().catch(undefined),
    /** 차량별 사용 가능 직원 지정(차량 등록 폼 노출, 미설정=사용) */
    allowedUsersEnabled: z.boolean().optional().catch(undefined),
    /** Google 캘린더 연동(차량 등록 폼 노출, 미설정=사용) */
    googleCalendarEnabled: z.boolean().optional().catch(undefined),
    /** 운행일지 대표 운전자 지정(변경) 사용 */
    driverSelectionEnabled: z.boolean().optional().catch(undefined),
    /** 운행일지 공동 운전자 사용 */
    coDriverEnabled: z.boolean().optional().catch(undefined),
    /** 운행일지 동승자 기록 사용 */
    passengerEnabled: z.boolean().optional().catch(undefined),
    // ── 입력 방식 개별 활성화(미설정=켜짐). 최소 1개는 유지 ──
    /** 동승자: 직원 목록에서 직접 선택 */
    passengerAllowList: z.boolean().optional().catch(undefined),
    /** 동승자: 검색으로 선택(이름 직접 입력) */
    passengerAllowSearch: z.boolean().optional().catch(undefined),
    /** 동승자: 인원 숫자만 입력 */
    passengerAllowCount: z.boolean().optional().catch(undefined),
    /**
     * 예약 화면에서도 동승자를 미리 입력 (미설정=**꺼짐**).
     * 다른 플래그와 반대로 opt-in인 이유는 orgFeatures.ts 주석 참고.
     */
    reservationPassengerEnabled: z.boolean().optional().catch(undefined),
    /**
     * 주유(충전) 필요 표시 사용 (미설정=**꺼짐**).
     *
     * reservationPassenger와 같은 opt-in이다. 켜짐 기본으로 두면 전기차도 아니고
     * 하이패스 카드도 없는 차량의 운행일지에 **없던 카드가 갑자기 생긴다**
     * (VehicleStatusSection은 그 조건에서 아무것도 그리지 않는다).
     */
    refuelFlagEnabled: z.boolean().optional().catch(undefined),
    /**
     * 외부 대여(앱을 쓰지 않는 기관에 차를 빌려준 기간 등록) — **opt-in**(미설정=꺼짐).
     * 빌려주는 기관은 드물어, 켜짐 기본이면 모든 관리자 예약 화면에 쓰지 않는 줄이 생긴다.
     * 서버(createReservationCore)도 꺼진 기관의 새 대여 등록을 거부한다. 이미 등록된 대여는
     * 꺼도 표시·수정·반납 처리가 그대로 된다.
     */
    externalLoanEnabled: z.boolean().optional().catch(undefined),
    /**
     * 외부 연동(API) — **opt-in**(미설정=꺼짐). 기관이 자체 도구(구글 앱스 스크립트 등)에서
     * 차량 누적 주행거리·하이패스 잔액을 읽어 가는 읽기 전용 API(GET /api/v1/vehicles).
     * 서버(vehicleStatusApi·manageExternalApiKey)도 이 값이 true일 때만 응답·발급한다.
     * 끄면 발급한 키가 남아 있어도 바로 막힌다.
     */
    externalApiEnabled: z.boolean().optional().catch(undefined),
    /**
     * 24시간제 시각 입력 — **opt-in**(미설정=꺼짐). 켜면 운행일지·예약·외부 대여 반납의 시각 칸을
     * 숫자만 치는 칸("1430" → 14:30)으로 그린다(TimeInput). 끄면 브라우저 기본 시각 입력(기기 설정을 따름, 보통 오전/오후).
     * 저장 형식("HH:mm")은 같아 화면 모양만 바뀐다.
     */
    time24hEnabled: z.boolean().optional().catch(undefined),
    /**
     * 운행 목적 필수 — **opt-in**(미설정=꺼짐). 켜면 운행일지·차량 예약·바로 운행에서 목적을 비워 두고
     * 저장할 수 없다(외부 대여 예약은 제외 — 목적은 빌려 간 기관이 정한다). 화면 검사만 하고 서버는 막지 않는다.
     */
    purposeRequiredEnabled: z.boolean().optional().catch(undefined),
    /** 운전자(대표·공동): 직원 목록에서 직접 선택 */
    driverAllowList: z.boolean().optional().catch(undefined),
    /** 운전자(대표·공동): 검색으로 선택. 목록·검색 둘 다 켜지면 후보 8명 기준 자동 전환 */
    driverAllowSearch: z.boolean().optional().catch(undefined),
    status: orgStatusSchema.catch('pending'),
    inviteCode: z.string().optional().catch(undefined),
    uniqueNumber: z.string().optional().catch(undefined),
    /** @deprecated 레거시 — 토큰 포함 다운로드 URL. 신규 문서는 uniqueNumberImagePath 사용 (2026-07-18 P0-3) */
    uniqueNumberImageUrl: z.string().optional().catch(undefined),
    /** 증빙서류 Storage 경로. 표시용 URL은 getOrgDocumentUrl 콜러블로 온디맨드 발급 */
    uniqueNumberImagePath: z.string().optional().catch(undefined),
    aiVerified: z.boolean().optional().catch(undefined),
    aiVerifyDetail: z.object({
        documentType: z.string().optional().catch(undefined),
        uniqueNumber: z.string().optional().catch(undefined),
        extractedName: z.string().optional().catch(undefined),
        nameMatch: z.boolean().optional().catch(undefined),
        address: z.string().optional().catch(undefined),
        rejected: z.boolean().optional().catch(undefined),
        reason: z.string().optional().catch(undefined),
        /** 비영리 증빙인데 자동 승인하지 않은 이유 (서버 manualReviewReason) — 대기 카드에 표시 */
        reviewReason: z.string().optional().catch(undefined),
    }).optional().catch(undefined),
    /**
     * 접수 단계(submitOrgApplication)에서 판별한 증빙서류 결과.
     * 비영리 증빙으로 확인된 신청만 문서가 만들어지므로, 여기 남는 값은 통과한 판별 결과다.
     * autoVerifyDocument가 이 값을 재사용해 같은 서류를 두 번 OCR하지 않는다.
     */
    ocrPrescreen: z.object({
        documentType: z.string().optional().catch(undefined),
        uniqueNumber: z.string().nullable().optional().catch(undefined),
        extractedName: z.string().nullable().optional().catch(undefined),
        address: z.string().nullable().optional().catch(undefined),
        nameMatch: z.boolean().optional().catch(undefined),
        bizScore: z.number().optional().catch(undefined),
        screenedAt: timestampSchema.optional().catch(undefined),
    }).optional().catch(undefined),
    /**
     * 약관·처리방침 동의 기록 (위탁 계약 성립 근거 — 약관 제9조).
     * 여기서 빠지면 createZodConverter의 fromFirestore가 unknown key를 조용히 제거해
     * (Zod z.object 기본 동작) Firestore에 저장돼 있어도 앱에서는 항상 undefined가 된다.
     * 저장만 되고 조회가 불가능해지므로 입증 자료로 쓸 수 없다.
     */
    consent: z.object({
        terms: z.boolean().catch(false),
        privacy: z.boolean().catch(false),
        termsVersion: z.string().catch(''),
        privacyVersion: z.string().catch(''),
        agreedAt: timestampSchema.optional().catch(undefined),
        source: z.literal('reconsent').optional().catch(undefined),
        agreedByUid: z.string().optional().catch(undefined),
    }).optional().catch(undefined),
    createdAt: timestampSchema.optional().catch(undefined),
    approvedAt: timestampSchema.optional().catch(undefined),
    rejectedAt: timestampSchema.optional().catch(undefined),
    deletedAt: timestampSchema.nullable().optional().catch(null),
    /** 삭제(탈퇴) 주체 — 'admin'은 관리자 자발적 해지, 'superAdmin'은 운영자 정리 */
    deletedBy: z.enum(['admin', 'superAdmin']).optional().catch(undefined),
    /** 자발적 탈퇴 사유 */
    withdrawReason: withdrawReasonSchema.optional().catch(undefined),
    /** 사유가 'other'일 때 자유 입력 상세 */
    withdrawReasonDetail: z.string().optional().catch(undefined),
    firstEmployeeRegisteredAt: timestampSchema.optional().catch(undefined),
    timeToFirstEmployeeDays: z.number().optional().catch(undefined),
    /**
     * 분관·별관 등 **추가 출발지(차고지)** 목록.
     *
     * 기관 주소(`address`)는 고유번호증에서 읽은 본관 주소라 관리자가 고칠 수 없고, 그 하나가
     * 예약·바로 운행의 경로 계산 출발지로 고정돼 있었다. 분관에 세워 둔 차량은 실제 출발지가
     * 다른데도 본관 기준으로 거리·소요시간·통행료가 잡혀 값이 전부 어긋난다.
     * 여기에는 **본관을 넣지 않는다** — 본관은 `address`가 그대로 첫 출발지가 된다
     * (`src/lib/orgSites.ts`의 `resolveOrgSites`).
     */
    sites: z.array(z.object({
        /** 기관 안에서만 유일하면 되는 식별자. 차량 문서의 `siteId`가 이 값을 가리킨다 */
        id: z.string().catch(''),
        name: z.string().catch(''),
        address: z.string().catch(''),
    })).optional().catch(undefined),
    /**
     * 차량을 지원한 외부 단체와 그 단체가 지원한 차량. 단체 id는 `src/lib/vehicleSponsors.ts` 목록의 값이다.
     * 단체에는 기관 이름과 이 차량의 이름·번호만 보인다. 운행 기록을 열어 주는 동의가 아니다.
     */
    vehicleSponsors: z.array(z.object({
        id: z.string().catch(''),
        vehicleIds: z.array(z.string()).catch([]),
    })).optional().catch(undefined),
    /**
     * 이 기관이 **차량을 지원하는 단체 자신**일 때의 단체 id(없거나 빈 값이면 보통 기관). 운영자만 정한다(Rules).
     * 이 기관의 관리자와 직원은 그 단체를 고른 기관의 이름과 지원 차량을 본다(getSponsoredOrgs).
     */
    actsAsSponsorId: z.string().optional().catch(undefined),
    /** 지도 표시용 위도 */
    lat: z.coerce.number().optional().catch(undefined),
    /** 지도 표시용 경도 */
    lng: z.coerce.number().optional().catch(undefined),
});

export type OrganizationSchemaType = z.infer<typeof organizationSchema>;
