/**
 * askAI — AI에게 물어보기 Cloud Function
 *
 * FAQ 데이터 + 사용 설명서를 컨텍스트로 활용하여 사용자 질문에 답변한다.
 * 공급자는 시스템관리자 AI 설정을 따른다(core/aiRoute — 기본 Gemini, Claude는 실패 시 Gemini).
 * 지시문은 services/askAi/prompt.ts — 평가 스크립트(scripts/eval-ask-ai.ts)와 같은 것을 쓴다.
 */
import { ANTHROPIC_API_KEY, GEMINI_API_KEY } from "../../core/params";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { generateForFeature } from "../../core/aiRoute";
import { wrapCallableHandler } from "../../utils/helpers";
import { ASK_AI_EMPTY_ANSWER, ASK_AI_GEMINI, buildAskAiPrompt, tidyAskAiAnswer } from "../../services/askAi/prompt";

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

        const { text } = await generateForFeature("askAI", {
            prompt,
            gemini: { model: ASK_AI_GEMINI.model, config: { ...ASK_AI_GEMINI.config } },
        });

        return { answer: tidyAskAiAnswer(text) || ASK_AI_EMPTY_ANSWER };
    })
);
