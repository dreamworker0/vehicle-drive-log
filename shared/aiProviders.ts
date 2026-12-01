/**
 * aiProviders — AI 공급자 설정 (프론트엔드 · Cloud Functions 공용 원본, 2026-12-01)
 *
 * 시스템관리자가 기능마다 Google Gemini 또는 Anthropic Claude를 고른다.
 * - 저장: Firestore system/aiSettings (읽기 시스템관리자, 쓰기 서버 setAiSettings만).
 * - 기본은 Gemini. Claude를 고른 기능은 Claude를 먼저 부르고, 실패하면(크레딧 소진·장애·시간 초과·거절)
 *   그 자리에서 Gemini로 다시 시도한다 — 사용자는 차이를 모른다.
 * - 고를 수 있는 기능은 두 회사 모델로 같은 문제를 풀어 비교한 것만 둔다(scripts/eval-ask-ai.ts).
 *   지금은 'AI에게 물어보기' 하나다. 계기판·서류 판독과 메신저 도우미는 언제나 Gemini를 쓴다.
 *
 * Claude로 바꾸면 사용자가 쓴 질문이 Anthropic(미국)으로 간다 — 개인정보 처리방침에
 * Anthropic을 처리 위탁·국외 이전 대상으로 적고 기관에 알린 뒤에 바꾼다.
 */

export type AiProvider = 'gemini' | 'claude';
export type AiFeature = 'askAI';

export interface AiFeatureInfo {
    key: AiFeature;
    /** 화면 이름 — 앱 안의 기능 이름과 같게 */
    label: string;
    /** 이 기능에 쓰는 모델 (화면 안내용) */
    gemini: string;
    claude: string;
}

export const AI_FEATURES: readonly AiFeatureInfo[] = [
    { key: 'askAI', label: 'AI에게 물어보기', gemini: 'Gemini 3.1 Flash Lite', claude: 'Claude Haiku 5.5' },
];

export type AiProviders = Record<AiFeature, AiProvider>;

/** 설정 문서가 없거나 값이 빠졌을 때 — 지금까지처럼 Gemini */
export const DEFAULT_AI_PROVIDERS: AiProviders = { askAI: 'gemini' };

const isProvider = (v: unknown): v is AiProvider => v === 'gemini' || v === 'claude';

/** 저장된 값(또는 요청 값) → 빠진·틀린 값은 기본(Gemini)으로 채운 설정 */
export function normalizeAiProviders(raw: unknown): AiProviders {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const out: AiProviders = { ...DEFAULT_AI_PROVIDERS };
    for (const f of AI_FEATURES) {
        const v = o[f.key];
        if (isProvider(v)) out[f.key] = v;
    }
    return out;
}

/** 요청 값 검사 — 모든 기능에 gemini·claude 중 하나가 있어야 한다. 문제가 있으면 사용자에게 보일 문구 */
export function aiProvidersProblem(raw: unknown): string | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'AI 설정 값이 올바르지 않습니다.';
    const o = raw as Record<string, unknown>;
    const known = new Set<string>(AI_FEATURES.map((f) => f.key));
    if (Object.keys(o).some((k) => !known.has(k))) return '알 수 없는 기능이 들어 있습니다.';
    for (const f of AI_FEATURES) if (!isProvider(o[f.key])) return `'${f.label}'의 AI를 골라 주세요.`;
    return null;
}

export const PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Google Gemini', claude: 'Anthropic Claude' };
