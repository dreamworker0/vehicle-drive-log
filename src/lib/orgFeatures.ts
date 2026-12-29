/**
 * orgFeatures — 기관별 기능 사용 토글 해석
 *
 * organization 문서의 *Enabled 플래그는 "미설정(undefined)=켜짐, false만 꺼짐" 규칙이다.
 * (기존 기관은 플래그가 없으므로 전부 켜진 상태로 동작 → 회귀 없음)
 *
 * ⚠️ 예외: `reservationPassenger`만 **opt-in**(미설정=꺼짐)이다. 아래 주석 참고.
 */
import type { Organization } from '../types/organization';

export interface OrgFeatures {
    /** 하이패스 사용 */
    hipass: boolean;
    /** 수리·정비 사용 */
    maintenance: boolean;
    /** 수리·정비를 일반 직원도 사용(끄면 관리자 전용) */
    maintenanceEmployeeAccess: boolean;
    /** 차량별 사용 가능 직원 지정 사용 */
    allowedUsers: boolean;
    /** Google 캘린더 연동 사용 */
    googleCalendar: boolean;
    /** 운행일지 대표 운전자 지정(변경) 사용 */
    driverSelection: boolean;
    /** 운행일지 공동 운전자 사용 */
    coDriver: boolean;
    /** 운행일지 동승자 기록 사용 */
    passenger: boolean;
    /** 동승자: 직원 목록 직접 선택 허용 */
    passengerAllowList: boolean;
    /** 동승자: 검색으로 선택 허용 */
    passengerAllowSearch: boolean;
    /** 동승자: 인원 숫자 허용 */
    passengerAllowCount: boolean;
    /**
     * 운행일지보다 앞선 자리 — 예약 화면 · 바로 운행 — 에서도 동승자를 미리 입력
     * (opt-in — 미설정이면 꺼짐). 이름에 reservation이 남은 것은 저장 필드
     * `reservationPassengerEnabled`와 맞추기 위해서다.
     */
    reservationPassenger: boolean;
    /**
     * 주유(충전) 필요 표시 (opt-in — 미설정이면 꺼짐).
     * 운행일지 체크박스와 예약 화면 배지를 함께 연다.
     */
    refuelFlag: boolean;
    /** 외부 대여 등록 (opt-in — 미설정이면 꺼짐). 이미 등록된 대여의 표시·반납은 이 값과 무관 */
    externalLoan: boolean;
    /** 외부 연동(API) — 읽기 전용 조회 키 발급 (opt-in — 미설정이면 꺼짐) */
    externalApi: boolean;
    /** 시각 칸을 숫자만 치는 24시간제 칸으로 그린다 (opt-in — 미설정이면 꺼짐, 기기 기본 시각 입력) */
    time24h: boolean;
    /** 운행 목적 필수 (opt-in — 미설정이면 꺼짐). 운행일지·예약·바로 운행에서 목적을 비워 두면 저장하지 않는다 */
    purposeRequired: boolean;
    /** 운전자(대표·공동): 목록 직접 선택 허용 */
    driverAllowList: boolean;
    /** 운전자(대표·공동): 검색 선택 허용. 둘 다 켜지면 후보 8명 기준 자동 전환 */
    driverAllowSearch: boolean;
    /**
     * 일반 직원의 바로 운행 사용. 승인제(`requireReservationApproval`)를 켜고
     * `quickDriveWithApproval`을 끈 기관만 꺼진다. 기관 관리자는 이 값과 무관하게 쓸 수 있다.
     */
    quickDrive: boolean;
    /** 이 기관이 차량 지원 단체로 지정됐는가 — 관리자 메뉴와 직원 더보기에 '지원 기관'이 나온다. 운영자가 정한다 */
    sponsorView: boolean;
}

/** 전 기능 켜짐 기본값(슈퍼관리자·기관 미구독 등). */
export const ALL_FEATURES_ON: OrgFeatures = {
    hipass: true,
    maintenance: true,
    maintenanceEmployeeAccess: true,
    allowedUsers: true,
    googleCalendar: true,
    driverSelection: true,
    coDriver: true,
    passenger: true,
    passengerAllowList: true,
    passengerAllowSearch: true,
    passengerAllowCount: true,
    reservationPassenger: true,
    refuelFlag: true,
    externalLoan: true,
    externalApi: true,
    // 기능이 아니라 표시 방식이다 — '전부 켜짐'에서도 지금 화면(기기 기본 시각 입력)을 유지한다
    time24h: false,
    // 입력을 강제하는 규칙이다 — '전부 켜짐'에서도 기관이 고르기 전까지는 강제하지 않는다
    purposeRequired: false,
    driverAllowList: true,
    driverAllowSearch: true,
    quickDrive: true,
    // 기능이 아니라 자격이다 — 지정된 기관에서만 켜진다
    sponsorView: false,
};

type OrgFeatureFields = Pick<
    Organization,
    'hipassEnabled' | 'maintenanceEnabled' | 'maintenanceEmployeeAccess' | 'allowedUsersEnabled' | 'googleCalendarEnabled'
    | 'driverSelectionEnabled' | 'coDriverEnabled' | 'passengerEnabled'
    | 'passengerAllowList' | 'passengerAllowSearch' | 'passengerAllowCount' | 'reservationPassengerEnabled'
    | 'refuelFlagEnabled' | 'externalLoanEnabled' | 'externalApiEnabled' | 'time24hEnabled' | 'purposeRequiredEnabled'
    | 'driverAllowList' | 'driverAllowSearch'
    | 'requireReservationApproval' | 'quickDriveWithApproval' | 'actsAsSponsorId'
>;

/**
 * 기관 문서(또는 그 일부)에서 기능 사용 여부를 해석한다.
 * 각 플래그가 명시적으로 false일 때만 꺼짐으로 간주한다.
 */
export function resolveOrgFeatures(org?: Partial<OrgFeatureFields> | null): OrgFeatures {
    return {
        hipass: org?.hipassEnabled !== false,
        maintenance: org?.maintenanceEnabled !== false,
        maintenanceEmployeeAccess: org?.maintenanceEmployeeAccess !== false,
        allowedUsers: org?.allowedUsersEnabled !== false,
        googleCalendar: org?.googleCalendarEnabled !== false,
        driverSelection: org?.driverSelectionEnabled !== false,
        coDriver: org?.coDriverEnabled !== false,
        passenger: org?.passengerEnabled !== false,
        passengerAllowList: org?.passengerAllowList !== false,
        passengerAllowSearch: org?.passengerAllowSearch !== false,
        passengerAllowCount: org?.passengerAllowCount !== false,
        // 이 한 줄만 `=== true`다. 나머지처럼 "미설정=켜짐"으로 두면 **모든 기관의 예약·바로 운행
        // 화면에 새 입력란이 예고 없이 나타난다.** 둘 다 전 직원이 매일 쓰는 자리라,
        // 켤지 말지는 기관이 정하게 한다.
        reservationPassenger: org?.reservationPassengerEnabled === true,
        // 이 줄도 `=== true`다(위와 같은 이유). 켜짐 기본으로 두면 전기차도 아니고 하이패스
        // 카드도 없는 차량의 운행일지에 **없던 카드가 갑자기 생긴다** — VehicleStatusSection은
        // 그 조건에서 아무것도 그리지 않기 때문이다.
        refuelFlag: org?.refuelFlagEnabled === true,
        // 이 줄도 `=== true`다. 차를 빌려주는 기관은 드물다 — 켜짐 기본이면 모든 관리자의 예약
        // 화면에 쓰지 않는 '외부 대여' 줄이 생긴다(2026-10-17 운영 의견).
        externalLoan: org?.externalLoanEnabled === true,
        // 이 줄도 `=== true`다. 자체 도구를 만드는 기관은 드물고, 켜면 키 발급 카드가 설정에 생긴다.
        // 서버도 같은 기준으로 막는다(vehicleStatusApi·manageExternalApiKey).
        externalApi: org?.externalApiEnabled === true,
        // 이 줄도 `=== true`다. 켜짐 기본이면 모든 기관의 시각 칸 모양이 예고 없이 바뀐다.
        time24h: org?.time24hEnabled === true,
        // 이 줄도 `=== true`다. 켜짐 기본이면 목적을 적지 않던 기관의 저장이 갑자기 막힌다.
        purposeRequired: org?.purposeRequiredEnabled === true,
        driverAllowList: org?.driverAllowList !== false,
        driverAllowSearch: org?.driverAllowSearch !== false,
        // 승인이 꺼진 기관은 바로 운행을 막을 이유가 없다 — 하위 설정이 남아 있어도 무시한다
        quickDrive: !(org?.requireReservationApproval === true && org?.quickDriveWithApproval === false),
        sponsorView: Boolean(org?.actsAsSponsorId),
    };
}

/**
 * 바로 운행 버튼을 보여 줄지. 기관 관리자는 승인권자라 자기 운행을 승인받을 이유가 없어
 * 기관 설정과 무관하게 쓸 수 있다(서버 createReservationCore도 같은 기준).
 */
export function canUseQuickDrive(features: Pick<OrgFeatures, 'quickDrive'>, role?: string | null): boolean {
    return features.quickDrive || role === 'admin';
}
