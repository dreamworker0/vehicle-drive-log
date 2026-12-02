/**
 * Anthropic Claude 호출 — 시스템관리자가 AI 설정에서 Claude를 고른 기능만 쓴다(2026-12-01).
 * 기능에서 직접 부르지 않고 core/aiRoute를 거친다(설정 확인·실패 시 Gemini).
 *
 * - temperature는 보내지 않는다(최신 Claude 모델은 기본값이 아닌 값을 400으로 거부한다). 생각 깊이는 effort로만 정한다.
 * - 재시도는 하지 않는다(maxRetries 0) — 실패하면 부르는 쪽이 곧바로 Gemini로 넘어가야 함수 제한 시간 안에 끝난다.
 * - 거절(refusal)·길이 초과·빈 답도 실패로 본다(Gemini로 넘어감).
 * - 사진은 JPEG·PNG·GIF·WebP, 문서는 PDF만 받는다. 다른 형식(HEIC 등)은 부르기 전에 걸러 Gemini로 보낸다.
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

/** Gemini의 inlineData와 같은 모양 — 기존 호출부가 넘기던 값을 그대로 받는다 */
export interface AiAttachment {
    mimeType: string;
    data: string;
}

const CLAUDE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * 사진의 실제 형식을 앞부분 바이트로 가린다 — 모르는 형식이면 null.
 * 앱이 'image/webp'라고 보내도 WebP를 만들지 못하는 브라우저(사파리 등)는 PNG를 보낸다.
 * Gemini는 넘어가지만 Claude는 적힌 형식과 다르면 400으로 거절한다(2026-12-02 계기판 판독 17건).
 */
export function sniffImageType(base64: string): string | null {
    const b = Buffer.from(base64.slice(0, 24), "base64");
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
    if (b.length >= 4 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
    if (b.length >= 4 && b.toString("latin1", 0, 4) === "GIF8") return "image/gif";
    if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
    return null;
}

/** Claude에 보낼 형식 — 사진은 실제 바이트 기준, 가릴 수 없으면 적힌 형식 그대로 */
function claudeMediaType(att: AiAttachment): string {
    if (att.mimeType === "application/pdf") return att.mimeType;
    return sniffImageType(att.data) ?? att.mimeType;
}

/** Claude가 이 첨부를 받는지 — 못 받으면 Claude를 부르지 않고 Gemini로 간다 */
export function claudeAccepts(att: AiAttachment): boolean {
    const type = claudeMediaType(att);
    return CLAUDE_IMAGE_TYPES.has(type) || type === "application/pdf";
}

function toBlock(att: AiAttachment): Anthropic.ContentBlockParam {
    if (att.mimeType === "application/pdf") {
        return { type: "document", source: { type: "base64", media_type: "application/pdf", data: att.data } };
    }
    return {
        type: "image",
        source: { type: "base64", media_type: claudeMediaType(att) as Anthropic.Base64ImageSource["media_type"], data: att.data },
    };
}

let client: Anthropic | null = null;

function getClient(): Anthropic {
    const apiKey = ANTHROPIC_API_KEY.value();
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY가 설정되지 않았습니다");
    if (!client) client = new Anthropic({ apiKey, maxRetries: 0 });
    return client;
}

/** 평문 답을 받는다 — 첨부(사진·PDF)는 지시문 앞에 둔다. 실패하면 예외 */
export async function generateClaudeText(prompt: string, c: ClaudeCall, attachments: AiAttachment[] = []): Promise<string> {
    const content: Anthropic.ContentBlockParam[] = [...attachments.map(toBlock), { type: "text", text: prompt }];
    const res = await getClient().messages.create(
        {
            model: c.model,
            max_tokens: c.maxTokens,
            output_config: { effort: c.effort },
            ...(c.system ? { system: c.system } : {}),
            messages: [{ role: "user", content: attachments.length ? content : prompt }],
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
 * 실패는 서버 기록에 남긴다(입력 내용 없이 모델·오류 문구만).
 */
export async function tryClaude(
    fn: string,
    prompt: string,
    c: ClaudeCall,
    attachments: AiAttachment[] = [],
    claude: typeof generateClaudeText = generateClaudeText,
): Promise<string | null> {
    try {
        return await claude(prompt, c, attachments);
    } catch (err) {
        log("WARNING", fn, "Claude 실패 — Gemini로 다시 시도", { model: c.model, error: (err as Error).message.slice(0, 300) });
        return null;
    }
}

/** 헬스 체크용 — 모델 목록 1건 조회(토큰 비용 없음). 키가 없거나 막혔으면 예외 */
export async function pingClaude(timeoutMs: number): Promise<void> {
    await getClient().models.list({ limit: 1 }, { timeout: timeoutMs });
}
