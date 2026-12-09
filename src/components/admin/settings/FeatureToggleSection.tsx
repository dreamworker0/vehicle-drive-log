/**
 * FeatureToggleSection — Settings의 "기능 사용" 토글 섹션(표시 전용)
 * 기능을 도메인 그룹(차량 관리 / 운전자 기록 / 동승자)으로 묶고,
 * 각 입력·선택 방식 토글을 관련 기능 바로 아래에 종속 배치한다.
 * 각 토글 변경 시 부모의 onChange(=handleSave overrides)로 즉시 저장한다.
 * 방식 토글은 켜진 것만 직원 화면에 노출하며 최소 1개는 유지(마지막 하나 잠금)한다.
 */
import Toggle from '../../common/Toggle';

export interface FeatureToggleValues {
    requireReservationApproval: boolean;
    /** 승인제에서 바로 운행 허용(미설정=허용) */
    quickDriveWithApproval: boolean;
    hipassEnabled: boolean;
    maintenanceEnabled: boolean;
    maintenanceEmployeeAccess: boolean;
    allowedUsersEnabled: boolean;
    googleCalendarEnabled: boolean;
    driverSelectionEnabled: boolean;
    coDriverEnabled: boolean;
    passengerEnabled: boolean;
    // 입력 방식 개별 활성화
    passengerAllowList: boolean;
    passengerAllowSearch: boolean;
    passengerAllowCount: boolean;
    /** 예약 화면 동승자 입력(기본 꺼짐) */
    reservationPassengerEnabled: boolean;
    /** 주유(충전) 필요 표시(기본 꺼짐) */
    refuelFlagEnabled: boolean;
    /** 외부 대여 등록(기본 꺼짐) */
    externalLoanEnabled: boolean;
    /** 외부 연동(API)(기본 꺼짐) */
    externalApiEnabled: boolean;
    /** 24시간제 시각 입력(기본 꺼짐) */
    time24hEnabled: boolean;
    /** 운행 목적 필수(기본 꺼짐) */
    purposeRequiredEnabled: boolean;
    driverAllowList: boolean;
    driverAllowSearch: boolean;
}

interface FeatureToggleSectionProps {
    values: FeatureToggleValues;
    onChange: (patch: Partial<FeatureToggleValues>) => void;
}

type FeatureKey = 'requireReservationApproval' | 'externalLoanEnabled' | 'externalApiEnabled' | 'hipassEnabled' | 'maintenanceEnabled' | 'refuelFlagEnabled' | 'allowedUsersEnabled' | 'googleCalendarEnabled' | 'driverSelectionEnabled' | 'coDriverEnabled' | 'passengerEnabled' | 'time24hEnabled' | 'purposeRequiredEnabled';

const FEATURE_META: Record<FeatureKey, { label: string; desc: string }> = {
    requireReservationApproval: { label: '예약 관리자 승인', desc: '켜면 직원 차량 예약이 즉시 확정되지 않고 관리자 승인을 거칩니다.' },
    externalLoanEnabled: { label: '외부 대여', desc: '이 앱을 쓰지 않는 기관에 차를 빌려줄 때 켜세요. 관리자의 차량 예약 화면에 \'외부 대여\' 등록이 생기고, 그 기간에는 직원이 예약할 수 없어요. 꺼도 이미 등록한 대여의 반납 처리는 할 수 있습니다. (기본 꺼짐)' },
    hipassEnabled: { label: '하이패스', desc: '끄면 운행일지 하이패스 입력과 차량관리 하이패스 탭, 관리자 하이패스 관리 메뉴가 숨겨집니다.' },
    maintenanceEnabled: { label: '수리·정비', desc: '끄면 차량관리 수리·정비 탭과 관리자 정비 기록 메뉴가 숨겨집니다.' },
    refuelFlagEnabled: { label: '주유·충전 필요 표시', desc: '운행일지에 "주유(충전) 필요" 체크를 추가하고, 표시된 차량은 예약할 때 안내가 뜹니다. 주유일지를 쓰면 자동으로 꺼지고, 관리자가 차량 관리에서 직접 끌 수도 있습니다. (기본 꺼짐)' },
    allowedUsersEnabled: { label: '사용 가능 직원 지정', desc: '끄면 차량 등록 시 특정 직원만 사용하도록 지정하는 항목이 숨겨집니다.' },
    googleCalendarEnabled: { label: 'Google 캘린더 연동', desc: '끄면 차량 등록 시 Google 캘린더 연동 항목이 숨겨집니다.' },
    driverSelectionEnabled: { label: '운전자 지정', desc: '끄면 운행일지에서 운전자를 바꿀 수 없고 항상 작성자로 기록됩니다.' },
    coDriverEnabled: { label: '공동 운전자', desc: '끄면 운행일지의 공동 운전자 입력이 숨겨집니다.' },
    passengerEnabled: { label: '동승자', desc: '끄면 운행일지의 동승자 입력이 숨겨집니다.' },
    time24hEnabled: { label: '24시간제 시각 입력', desc: '누락 운행 입력·운행일지 수정·차량 예약·외부 대여 반납의 시각 칸에 "1430"처럼 숫자만 쳐서 14:30으로 넣게 합니다(휴대폰은 숫자 키패드). 끄면 지금처럼 기기 설정에 따라 보통 오전/오후로 표시됩니다. 이미 적은 기록에는 영향이 없습니다. (기본 꺼짐)' },
    purposeRequiredEnabled: { label: '운행 목적 꼭 입력', desc: '운행일지·차량 예약·바로 운행에서 운행 목적(예: 은행 방문, 도시락 배달)을 비워 두면 저장되지 않습니다. 외부 대여 예약은 제외합니다. 이미 적은 기록에는 영향이 없습니다. (기본 꺼짐)' },
    externalApiEnabled: { label: '외부 연동(API)', desc: '기관에서 직접 만든 프로그램(구글 앱스 스크립트 등)이 차량별 누적 주행거리와 하이패스 잔액을 읽어 갈 수 있게 합니다. 켜면 바로 아래에 API 키 발급 카드가 생깁니다. 끄면 발급한 키도 바로 막힙니다. (기본 꺼짐)' },
};

/** 기능 on/off 한 줄(굵은 라벨) */
function FeatureRow({
    label, desc, checked, onChange,
}: { label: string; desc: string; checked: boolean; onChange: (next: boolean) => void }) {
    return (
        <div className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0">
                <p className="text-sm font-medium text-surface-800 dark:text-surface-200">{label}</p>
                <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">{desc}</p>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none flex-shrink-0">
                <span className={`text-xs font-medium ${!checked ? 'text-surface-500 dark:text-surface-400' : 'text-primary-600 dark:text-primary-400'}`}>
                    {checked ? '사용' : '사용 안함'}
                </span>
                <Toggle label={label} checked={checked} onChange={onChange} />
            </label>
        </div>
    );
}

/** 하위 방식 토글 한 줄(일반 라벨) */
function MethodRow({
    label, desc, checked, onChange, disabled,
}: { label: string; desc?: string; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
    return (
        <div className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0">
                <p className="text-sm text-surface-700 dark:text-surface-300">{label}</p>
                {desc && <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">{desc}</p>}
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none flex-shrink-0">
                <span className={`text-xs font-medium ${!checked ? 'text-surface-500 dark:text-surface-400' : 'text-primary-600 dark:text-primary-400'}`}>
                    {checked ? '사용' : '사용 안함'}
                </span>
                <Toggle label={label} checked={checked} onChange={onChange} disabled={disabled} />
            </label>
        </div>
    );
}

/** 도메인 그룹 소제목 */
function GroupTitle({ children }: { children: React.ReactNode }) {
    return (
        <p className="text-xs font-semibold uppercase tracking-wide text-surface-500 dark:text-surface-400 mb-1">
            {children}
        </p>
    );
}

/** 상위 기능에 종속되는 방식 블록(들여쓰기 + 좌측 연결선) */
function MethodGroup({ caption, children }: { caption: string; children: React.ReactNode }) {
    return (
        <div className="mt-1 mb-1 ml-1 pl-3 border-l-2 border-surface-200 dark:border-surface-700">
            <p className="text-xs font-medium text-surface-500 dark:text-surface-400 pt-1">{caption}</p>
            {children}
        </div>
    );
}

export default function FeatureToggleSection({ values, onChange }: FeatureToggleSectionProps) {
    const passengerOnCount = [values.passengerAllowList, values.passengerAllowSearch, values.passengerAllowCount].filter(Boolean).length;
    const driverOnCount = [values.driverAllowList, values.driverAllowSearch].filter(Boolean).length;

    // 마지막 하나를 끄려는 시도는 무시(항상 1개 이상 유지)
    const guard = (key: keyof FeatureToggleValues, next: boolean, onCount: number) => {
        if (!next && onCount <= 1) return;
        onChange({ [key]: next });
    };

    const feature = (key: FeatureKey) => (
        <FeatureRow
            label={FEATURE_META[key].label}
            desc={FEATURE_META[key].desc}
            checked={values[key]}
            onChange={(next) => onChange({ [key]: next })}
        />
    );

    return (
        <div className="glass-card p-6 mb-6">
            <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100 mb-1">기능 사용 설정</h2>
            <p className="text-xs text-surface-500 dark:text-surface-400 mb-5">
                💡 기관에서 쓰지 않는 기능을 끄면 관련 입력·탭·메뉴가 직원 화면에서 사라져 더 깔끔해집니다. (기본값은 모두 켜짐)
            </p>

            {/* 차량 예약 */}
            <div className="mb-5">
                <GroupTitle>🗓️ 차량 예약</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {/* 승인을 **맨 아래**에 둔다 — 아래 [바로 운행] 하위 설정이 목록 뒤에 붙어 승인에만 걸린다(차량 관리의 수리·정비와 같은 이유) */}
                    {feature('externalLoanEnabled')}
                    {feature('requireReservationApproval')}
                </div>
                {values.requireReservationApproval && (
                    <MethodGroup caption="바로 운행 · 예약 관리자 승인에 적용">
                        <MethodRow
                            label="바로 운행은 승인 없이 허용"
                            desc={values.quickDriveWithApproval
                                ? '바로 운행은 이미 출발하는 운행이라 승인 없이 시작되고, 관리자에게 출발 알림이 갑니다.'
                                : '직원 화면에서 바로 운행이 사라집니다. 직원은 미리 예약 후 승인을 받아야 출발할 수 있어요. 기관 관리자는 계속 바로 운행을 쓸 수 있습니다.'}
                            checked={values.quickDriveWithApproval}
                            onChange={(next) => onChange({ quickDriveWithApproval: next })}
                        />
                    </MethodGroup>
                )}
            </div>

            {/* 차량 관리 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>🚐 차량 관리</GroupTitle>
                {/*
                  * 수리·정비를 **맨 아래**에 둔다. 아래 접근 범위가 수리·정비에만 걸리는데,
                  * 목록 끝이 다른 기능이면 그 기능의 하위 설정처럼 읽힌다.
                  * (주유·충전 필요 표시를 뒤에 붙였다가 실제로 그렇게 보였다.)
                  */}
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('hipassEnabled')}
                    {feature('refuelFlagEnabled')}
                    {feature('maintenanceEnabled')}
                </div>
                {values.maintenanceEnabled && (
                    <MethodGroup caption="접근 범위 · 수리·정비에 적용">
                        <MethodRow
                            label="일반 직원도 사용"
                            desc="끄면 관리자만 정비를 기록하고, 일반 직원 화면의 수리·정비 탭이 숨겨집니다."
                            checked={values.maintenanceEmployeeAccess}
                            onChange={(next) => onChange({ maintenanceEmployeeAccess: next })}
                        />
                    </MethodGroup>
                )}
            </div>

            {/* 차량 등록 옵션 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>🚗 차량 등록 옵션</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('allowedUsersEnabled')}
                    {feature('googleCalendarEnabled')}
                </div>
            </div>

            {/* 운전자 기록 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>🚗 운전자 기록</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('driverSelectionEnabled')}
                    {feature('coDriverEnabled')}
                </div>
                {(values.driverSelectionEnabled || values.coDriverEnabled) && (
                    <MethodGroup caption="선택 방식 · 대표·공동 운전자에 적용. 둘 다 켜면 후보 8명 이하는 목록, 초과는 검색으로 자동 전환 (최소 1개)">
                        <MethodRow
                            label="직접 선택(목록)" desc="후보를 목록으로 보여주고 클릭해 선택"
                            checked={values.driverAllowList}
                            onChange={(next) => guard('driverAllowList', next, driverOnCount)}
                            disabled={values.driverAllowList && driverOnCount <= 1}
                        />
                        <MethodRow
                            label="검색으로 선택" desc="이름을 검색해 선택(인원이 많은 기관에 적합)"
                            checked={values.driverAllowSearch}
                            onChange={(next) => guard('driverAllowSearch', next, driverOnCount)}
                            disabled={values.driverAllowSearch && driverOnCount <= 1}
                        />
                    </MethodGroup>
                )}
            </div>

            {/* 동승자 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>🧑‍🤝‍🧑 동승자</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('passengerEnabled')}
                </div>
                {values.passengerEnabled && (
                    <MethodGroup caption="입력 방식 · 켠 방식만 동승자 입력에 표시 (최소 1개)">
                        <MethodRow
                            label="직원 직접 선택" desc="전체 직원 목록에서 클릭해 선택"
                            checked={values.passengerAllowList}
                            onChange={(next) => guard('passengerAllowList', next, passengerOnCount)}
                            disabled={values.passengerAllowList && passengerOnCount <= 1}
                        />
                        <MethodRow
                            label="검색으로 선택" desc="이름을 검색해 선택(인원이 많은 기관에 적합)"
                            checked={values.passengerAllowSearch}
                            onChange={(next) => guard('passengerAllowSearch', next, passengerOnCount)}
                            disabled={values.passengerAllowSearch && passengerOnCount <= 1}
                        />
                        <MethodRow
                            label="인원 숫자" desc="이름 없이 동승 인원 수만 입력"
                            checked={values.passengerAllowCount}
                            onChange={(next) => guard('passengerAllowCount', next, passengerOnCount)}
                            disabled={values.passengerAllowCount && passengerOnCount <= 1}
                        />
                    </MethodGroup>
                )}
                {/* 입력 '방식'이 아니라 입력 '위치'를 여는 항목이라 방식 그룹과 분리한다.
                    운행일지는 항상 받고, 그보다 앞선 자리(예약 · 바로 운행)에서도 미리 받을지를 정한다.
                    다른 토글과 달리 기본값이 꺼짐이다 — 예약·바로 운행은 전 직원이 매일 쓰는 자리라
                    새 입력란이 예고 없이 나타나지 않게 기관이 켜서 쓴다(orgFeatures.ts 주석). */}
                {values.passengerEnabled && (
                    <MethodGroup caption="입력 위치 · 동승자에 적용">
                        <MethodRow
                            label="예약·바로 운행에서 미리 입력"
                            desc="예약 폼과 바로 운행 화면에 동승자 입력을 추가합니다. 적어 두면 운행일지 작성 시 자동으로 채워지고, 실제 탑승은 운행일지에서 확정합니다."
                            checked={values.reservationPassengerEnabled}
                            onChange={(next) => onChange({ reservationPassengerEnabled: next })}
                        />
                    </MethodGroup>
                )}
            </div>

            {/* 운행 목적 — 입력을 강제하는 규칙이다. 기관 전체(관리자·직원)에 같이 적용된다 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>📝 운행 목적</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('purposeRequiredEnabled')}
                </div>
            </div>

            {/* 시각 입력 — 기능이 아니라 입력 칸의 모양이다. 기관 전체(관리자·직원)에 같이 적용된다 */}
            <div className="mb-5 pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>⏰ 시각 입력</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('time24hEnabled')}
                </div>
            </div>

            {/* 외부 연동 — 직원 화면과 무관한 관리자 전용 기능이라 맨 끝에 둔다 */}
            <div className="pt-5 border-t border-surface-100 dark:border-surface-700">
                <GroupTitle>🔌 외부 연동</GroupTitle>
                <div className="divide-y divide-surface-100 dark:divide-surface-700">
                    {feature('externalApiEnabled')}
                </div>
            </div>
        </div>
    );
}
