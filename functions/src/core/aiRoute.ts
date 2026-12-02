/**
 * aiRoute — AI를 쓰는 기능의 단일 호출 지점(2026-12-02).
 *
 * 시스템관리자가 기능마다 고른 공급자(core/aiSettings)대로 부른다.
 * - Gemini(기본): 기존 core/gemini 그대로.
 * - Claude: 기능별 모델(CLAUDE_CALLS)로 먼저 부르고, 실패하면 같은 입력으로 Gemini를 한 번 부른다.
 *   첨부 형식을 Claude가 받지 않으면(HEIC 등) Claude를 부르지 않고 바로 Gemini로 간다.
 * - 시스템관리자의 OCR 시험처럼 공급자를 직접 정해 부를 때는 provider로 덮어쓴다(설정은 바꾸지 않는다).
 *
 * 돌려주는 provider는 실제로 답한 쪽이다(Claude를 골랐어도 실패해 Gemini가 답했으면 'gemini').
 */
import { generateAiContent, type getGeminiClient } from "./gemini";
import { claudeAccepts, tryClaude, type AiAttachment, type ClaudeCall } from "./claude";
import { getAiProvider } from "./aiSettings";
import { ASK_AI_CLAUDE } from "../services/askAi/prompt";
import type { AiFeature, AiProvider } from "../../../shared/aiProviders";

type GeminiConfig = Parameters<ReturnType<typeof getGeminiClient>["models"]["generateContent"]>[0]["config"];

export const GEMINI_DEFAULT_MODEL = "gemini-3.1-flash-lite";

/**
 * 기능별 Claude 호출 설정. 화면 안내용 모델 이름은 shared/aiProviders.ts의 AI_FEATURES와 맞춘다.
 * 시간 제한은 각 함수의 제한 시간 안에서 실패 시 Gemini로 한 번 더 부를 여유를 남긴다.
 */
export const CLAUDE_CALLS: Record<AiFeature, ClaudeCall> = {
    // 2026-12-01 평가(scripts/eval-ask-ai.ts): Haiku 46/48 · Sonnet 48/48 · Gemini 39/48, Sonnet은 20배 비용
    askAI: { ...ASK_AI_CLAUDE },
    // 사진 판독 — 숫자 하나를 틀려도 주행거리 기록이 어긋나 복구 작업이 생긴다. 사진은 토큰이 적어(약 1.5천) Sonnet도 한 장 1센트 미만
    ocrDashboard: { model: "claude-sonnet-5-5", effort: "low", maxTokens: 2000, timeoutMs: 20_000 },
    // 접수 프리스크린은 전체 25초(SCREEN_TIMEOUT_MS) 안에 끝나야 한다 — Claude 12초 + Gemini 여유
    documentScreen: { model: "claude-sonnet-5-5", effort: "low", maxTokens: 2000, timeoutMs: 12_000 },
    // 메신저 — JSON 의도 파악·짧은 데이터 답
    assistant: { model: "claude-haiku-5-5", effort: "low", maxTokens: 2000, timeoutMs: 10_000 },
};

export interface AiRequest {
    prompt: string;
    attachments?: AiAttachment[];
    /** Gemini로 부를 때의 모델·설정 — 기존 호출부의 값을 그대로 */
    gemini?: { model?: string; config?: GeminiConfig };
    /** 설정을 무시하고 이 공급자로 부른다(시스템관리자 시험용). Claude 실패 시 Gemini로 넘어가는 것은 같다 */
    provider?: AiProvider;
}

export interface AiAnswer {
    text: string;
    provider: AiProvider;
}

export async function generateForFeature(
    feature: AiFeature,
    req: AiRequest,
    deps: { tryClaude: typeof tryClaude; generateAiContent: typeof generateAiContent; getAiProvider: typeof getAiProvider } = {
        tryClaude,
        generateAiContent,
        getAiProvider,
    },
): Promise<AiAnswer> {
    const attachments = req.attachments ?? [];
    const chosen = req.provider ?? (await deps.getAiProvider(feature));

    if (chosen === "claude" && attachments.every(claudeAccepts)) {
        const text = await deps.tryClaude(feature, req.prompt, CLAUDE_CALLS[feature], attachments);
        if (text !== null) return { text, provider: "claude" };
    }

    // 첨부가 하나면 예전 호출부처럼 단일 값으로 넘긴다(Gemini 요청 모양을 바꾸지 않는다)
    const geminiAttachments = attachments.length === 0 ? undefined : attachments.length === 1 ? attachments[0] : attachments;
    const text = await deps.generateAiContent(
        req.prompt,
        geminiAttachments,
        req.gemini?.model ?? GEMINI_DEFAULT_MODEL,
        req.gemini?.config,
    );
    return { text, provider: "gemini" };
}
