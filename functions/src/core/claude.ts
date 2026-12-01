/**
 * Anthropic Claude 호출 — 시스템관리자가 AI 설정에서 Claude를 고른 기능만 쓴다(2026-12-01).
 *
 * - temperature는 보내지 않는다(최신 Claude 모델은 기본값이 아닌 값을 400으로 거부한다). 생각 깊이는 effort로만 정한다.
 * - 재시도는 하지 않는다(maxRetries 0) — 실패하면 부르는 쪽이 곧바로 Gemini로 넘어가야 함수 제한 시간 안에 끝난다.
 * - 거절(refusal)·길이 초과·빈 답도 실패로 본다(Gemini로 넘어감).
 */
import Anthropic from "@anthropic-ai/sdk";
import { ANTHROPIC_API_KEY } from "./params";
import { log } from "../utils/helpers";

export interface ClaudeCall {
    model: string;
    effort: "low" | "medium" | "high";
    /** 생각과 답을 합친 상한 — 생각도 여기서 쓰므로 답 길이보다 넉넉히 둔다 */
    maxTokens: number;
    timeoutMs: number;
    system?: string;
}

let client: Anthropic | null = null;

function getClient(): Anthropic {
    const apiKey = ANTHROPIC_API_KEY.value();
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY가 설정되지 않았습니다");
    if (!client) client = new Anthropic({ apiKey, maxRetries: 0 });
    return client;
}

/** 평문 답을 받는다 — 실패하면 예외 */
export async function generateClaudeText(prompt: string, c: ClaudeCall): Promise<string> {
    const res = await getClient().messages.create(
        {
            model: c.model,
            max_tokens: c.maxTokens,
            output_config: { effort: c.effort },
            ...(c.system ? { system: c.system } : {}),
            messages: [{ role: "user", content: prompt }],
        },
        { timeout: c.timeoutMs },
    );
    if (res.stop_reason === "refusal") throw new Error(`Claude가 답을 거절함(${res.stop_details?.category ?? "분류 없음"})`);
    if (res.stop_reason === "max_tokens") throw new Error("Claude 답이 길이 한도에 걸려 잘림");
    const text = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
    if (!text) throw new Error("Claude 답이 비어 있음");
    return text;
}

/**
 * Claude를 먼저 부른다 — 답하면 그 글, 실패하면 null(부르는 쪽이 Gemini로 넘어간다).
 * 실패는 서버 기록에 남긴다(질문 내용 없이 모델·오류 문구만).
 */
export async function tryClaude(
    fn: string,
    prompt: string,
    c: ClaudeCall,
    claude: typeof generateClaudeText = generateClaudeText,
): Promise<string | null> {
    try {
        return await claude(prompt, c);
    } catch (err) {
        log("WARNING", fn, "Claude 실패 — Gemini로 다시 시도", { model: c.model, error: (err as Error).message.slice(0, 300) });
        return null;
    }
}
