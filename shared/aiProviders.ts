/**
 * aiProviders — AI 공급자 설정 (프론트엔드 · Cloud Functions 공용 원본, 2026-12-01·02)
 *
 * 시스템관리자가 AI를 쓰는 기능마다 Google Gemini 또는 Anthropic Claude를 고른다.
 * - 저장: Firestore system/aiSettings (읽기 시스템관리자, 쓰기 서버 setAiSettings만).
 * - 기본은 모두 Gemini. Claude를 고른 기능은 Claude를 먼저 부르고, 실패하면(크레딧 소진·장애·시간 초과·거절,
 *   Claude가 받지 않는 파일 형식) 그 자리에서 Gemini로 다시 시도한다 — 사용자는 차이를 모른다.
 * - 실제 호출은 functions/src/core/aiRoute.ts 한 곳을 거친다. 기능마다 쓰는 Claude 모델도 거기서 정한다.
 *
 * Claude로 바꾸면 그 기능의 입력(dataSent)이 Anthropic(미국)으로 간다 — 개인정보 처리방침에
 * Anthropic을 처리 위탁·국외 이전 대상으로 적고 기관에 알린 뒤에 바꾼다.
 */

export type AiProvider = 'gemini' | 'claude';
export type AiFeature = 'askAI' | 'ocrDashboard' | 'documentScreen' | 'assistant';

export interface AiFeatureInfo {
    key: AiFeature;
    /** 화면 이름 — 앱 안의 기능 이름과 같게 */
    label: string;
    /** 어디서 쓰는지 (화면 안내용) */
    where: string;
    /** Claude로 바꾸면 Anthropic으로 가는 것 (화면 안내용) */
    dataSent: string;
    /** 이 기능에 쓰는 모델 (화면 안내용 — 실제 값은 functions/src/core/aiRoute.ts) */
    gemini: string;
    claude: string;
    /** Claude 품질을 두 공급자 비교로 확인했는지와 그 방법 (화면 안내용) */
    evaluation: string;
}

export const AI_FEATURES: readonly AiFeatureInfo[] = [
    {
        key: 'askAI',
        label: 'AI에게 물어보기',
        where: '설정·더보기의 사용법 질문',
        dataSent: '사용자가 쓴 질문',
        gemini: 'Gemini 3.1 Flash Lite',
        claude: 'Claude Haiku 5.5',
        evaluation: '평가함(12-01, 가상 질문 48회): Claude 46 · Gemini 39',
    },
    {
        key: 'ocrDashboard',
        label: '계기판 주행거리 판독',
        where: '운행일지 작성의 계기판 사진',
        dataSent: '계기판 사진',
        gemini: 'Gemini 3.1 Flash Lite',
        claude: 'Claude Sonnet 5.5',
        evaluation: '평가 전 — OCR 시험 화면에서 같은 사진으로 두 AI를 비교해 보세요',
    },
    {
        key: 'documentScreen',
        label: '기관 증빙서류 판별',
        where: '기관 가입 신청의 고유번호증·사업자등록증 판별(접수·자동 검증·AI 재분석)',
        dataSent: '증빙서류 사진·PDF와 신청 기관명',
        gemini: 'Gemini 3.1 Flash Lite',
        claude: 'Claude Sonnet 5.5',
        evaluation: '평가 전 — 실제 서류로 비교한 적 없음',
    },
    {
        key: 'assistant',
        label: '메신저 도우미(Slack)',
        where: 'Slack 예약·조회 대화',
        dataSent: '메신저 메시지, 기관 차량 이름, 데이터 질문이면 기관 예약 목록(예약자 이름·목적지)',
        gemini: 'Gemini 3.1 Flash Lite',
        claude: 'Claude Haiku 5.5',
        evaluation: '평가 전 — 가상 메시지로 비교한 적 없음',
    },
];

export type AiProviders = Record<AiFeature, AiProvider>;

/** 설정 문서가 없거나 값이 빠졌을 때 — 지금까지처럼 모두 Gemini */
export const DEFAULT_AI_PROVIDERS: AiProviders = {
    askAI: 'gemini',
    ocrDashboard: 'gemini',
    documentScreen: 'gemini',
    assistant: 'gemini',
};

export const isAiProvider = (v: unknown): v is AiProvider => v === 'gemini' || v === 'claude';

/** 저장된 값(또는 요청 값) → 빠진·틀린 값은 기본(Gemini)으로 채운 설정 */
export function normalizeAiProviders(raw: unknown): AiProviders {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const out: AiProviders = { ...DEFAULT_AI_PROVIDERS };
    for (const f of AI_FEATURES) {
        const v = o[f.key];
        if (isAiProvider(v)) out[f.key] = v;
    }
    return out;
}

/** 요청 값 검사 — 모든 기능에 gemini·claude 중 하나가 있어야 한다. 문제가 있으면 사용자에게 보일 문구 */
export function aiProvidersProblem(raw: unknown): string | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'AI 설정 값이 올바르지 않습니다.';
    const o = raw as Record<string, unknown>;
    const known = new Set<string>(AI_FEATURES.map((f) => f.key));
    if (Object.keys(o).some((k) => !known.has(k))) return '알 수 없는 기능이 들어 있습니다.';
    for (const f of AI_FEATURES) if (!isAiProvider(o[f.key])) return `'${f.label}'의 AI를 골라 주세요.`;
    return null;
}

export const PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Google Gemini', claude: 'Anthropic Claude' };
