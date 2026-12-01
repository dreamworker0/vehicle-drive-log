/**
 * askAI — AI에게 물어보기 Cloud Function
 *
 * FAQ 데이터 + 사용 설명서를 컨텍스트로 활용하여 사용자 질문에 답변한다.
 * 기본은 Gemini flash-lite. 시스템관리자가 AI 설정에서 Claude를 고르면 Claude가 먼저 답하고,
 * 실패하면(크레딧 소진·장애·시간 초과·거절) 그 자리에서 Gemini로 다시 시도한다(2026-12-01).
 * 지시문은 services/askAi/prompt.ts — 평가 스크립트(scripts/eval-ask-ai.ts)와 같은 것을 쓴다.
 */
import { ANTHROPIC_API_KEY, GEMINI_API_KEY } from "../../core/params";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { generateAiContent } from "../../core/gemini";
import { tryClaude } from "../../core/claude";
import { getAiProvider } from "../../core/aiSettings";
import { wrapCallableHandler } from "../../utils/helpers";
import { ASK_AI_CLAUDE, ASK_AI_EMPTY_ANSWER, ASK_AI_GEMINI, buildAskAiPrompt, tidyAskAiAnswer } from "../../services/askAi/prompt";

export const askAI = onCall(
    {
        region: "asia-northeast3",
        secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY],
        timeoutSeconds: 30,
        memory: "256MiB",
        enforceAppCheck: true,
        cors: true,
    },
    wrapCallableHandler("askAI", { rateLimitKey: "askAI", rateLimitFailMode: "closed" }, async (request) => {
        const question = (request.data as { question?: string })?.question?.trim();

        if (!question) {
            throw new HttpsError("invalid-argument", "질문을 입력해주세요.");
        }

        if (question.length > 500) {
            throw new HttpsError("invalid-argument", "질문은 500자 이내로 입력해주세요.");
        }

        const prompt = buildAskAiPrompt(question);

        // Claude를 고른 경우 먼저 부르고, 실패하면 아래 Gemini로 넘어간다
        const claudeText = (await getAiProvider("askAI")) === "claude"
            ? await tryClaude("askAI", prompt, ASK_AI_CLAUDE)
            : null;

        const text = claudeText ?? await generateAiContent(
            prompt,
            undefined,
            ASK_AI_GEMINI.model,
            { ...ASK_AI_GEMINI.config },
        );

        return { answer: tidyAskAiAnswer(text) || ASK_AI_EMPTY_ANSWER };
    })
);
