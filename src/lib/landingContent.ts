/**
 * landingContent — 랜딩 화면의 소개 문구
 *
 * 랜딩 화면(LandingPage)과 빌드 때 만드는 llms.txt(scripts/lib/staticPages.tsx)가 함께 쓴다.
 * 기능·대상·승인 기간을 두 곳에 따로 적으면 어긋나므로 여기서만 고친다.
 */

export const LANDING_DESCRIPTION = 'AI 계기판 인식, 예약, 길안내, 정비, 통계, 출력까지. 사회복지기관·비영리단체를 위한 무료 차량 관리 서비스.';

export const ELIGIBLE_EXCLUDED = '영리 기업 및 종교단체, 학교, 병원은 이용 대상이 아닙니다';

export const APPROVAL_TIME = 'AI가 서류를 확인해 빠르면 바로 승인되고, 직접 확인이 필요하면 영업일 기준 1~2일 안에 처리해 드립니다.';

/** 검색엔진·AI가 무료 웹 앱임을 알아보게 하는 구조화 데이터 */
export const LANDING_JSON_LD = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: '차량 운행일지',
    url: 'https://drivelog.socialprism.co.kr/',
    description: LANDING_DESCRIPTION,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    inLanguage: 'ko',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
    audience: { '@type': 'Audience', audienceType: '사회복지기관·비영리단체' },
};

export interface Feature {
    icon: string;
    title: string;
    desc: string;
}

export const FEATURES: Feature[] = [
    {
        icon: '🤖',
        title: 'AI 계기판 인식',
        desc: '계기판을 촬영하면 AI가 주행거리를 자동으로 읽어 입력합니다. 전기차 배터리 잔량도 한 번에 인식.',
    },
    {
        icon: '📝',
        title: '운행일지 자동화',
        desc: '즐겨찾기·바로 운행으로 반복 입력은 터치 한 번에. 예약 연동 시 차량·목적지·시간이 자동으로 채워집니다.',
    },
    {
        icon: '📅',
        title: '차량 예약 시스템',
        desc: '타임라인에서 빈 시간을 골라 예약하면 끝. 구글 캘린더와 양방향 동기화되어 일정 관리가 더 편리합니다.',
    },
    {
        icon: '🗺️',
        title: '길안내 앱 연동',
        desc: '네이버맵·카카오맵·티맵 중 원하는 앱을 골라 길안내를 시작하세요. 예상 거리·시간·톨비도 미리 확인.',
    },
    {
        icon: '📊',
        title: '통계·분석·출력',
        desc: '월별 운행 추이, 차량별 연비·정비비, 이상 운행 감지까지 분석 리포트로 한눈에. PDF·Excel로 바로 다운로드하세요.',
    },
    {
        icon: '🔧',
        title: '정비 기록 관리',
        desc: '정기 점검, 부품 교체, 수리 이력을 차량별로 체계적으로 관리합니다. 정비 중 차량 사용 자동 차단.',
    },
];

export interface Step {
    num: string;
    title: string;
    desc: string;
}

export const STEPS: Step[] = [
    {
        num: '1',
        title: '기관 신청',
        desc: '고유번호증 사진 한 장이면 AI가 자동 심사합니다. 빠르면 바로 승인돼요.',
    },
    {
        num: '2',
        title: '직원 초대',
        desc: '링크를 직원에게 공유하세요. 구글 로그인만으로 바로 합류.',
    },
    {
        num: '3',
        title: '바로 사용',
        desc: '차량 등록 후 예약하고, 운행하고, 일지를 자동 작성하세요.',
    },
];

export interface SubFeature {
    icon: string;
    label: string;
}

export const SUB_FEATURES: SubFeature[] = [
    { icon: '⭐', label: '즐겨찾기·바로 운행' },
    { icon: '📆', label: '구글 캘린더 연동' },
    { icon: '🔔', label: '푸시 알림' },
    { icon: '📴', label: '오프라인 지원' },
    { icon: '🌙', label: '다크 모드' },
    { icon: '🔠', label: '글꼴 크기 조절' },
    { icon: '🔒', label: '기관별 데이터 격리' },
    { icon: '💾', label: '매일 자동 백업' },
    { icon: '📖', label: '사용 매뉴얼·영상 가이드' },
    { icon: '💬', label: '의견 보내기' },
];
