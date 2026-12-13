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
import { checkGlobalBudget, checkRateLimitByUid } from "../../utils/rateLimit";
import { GLOBAL_BUDGETS, getRateLimits } from "../../utils/constants";

export const askAI = onCall(
    {
        region: "asia-northeast3",
        secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY],
        timeoutSeconds: 30,
        memory: "256MiB",
        // 동시 실행 상한 — 한도를 뚫는 폭주가 와도 한꺼번에 도는 AI 호출 수를 묶는다
        maxInstances: 5,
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

        // 기관에 가입한 사람만 — 도우미 단추는 기관 화면(설정·더보기·의견 보내기)에만 있다.
        // 소속을 보지 않던 동안은 아무 구글 계정이나 하루 수천 번 부를 수 있었다(2026-12-13 보안 점검 보통 2).
        const token = request.auth!.token;
        if (!token.orgId && token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "기관에 가입한 뒤 사용할 수 있습니다.");
        }
        // 사람당 하루 상한 → 전체 하루 상한. 둘 다 넘으면 막는다(fail-closed — 비용 경로다).
        const daily = await getRateLimits("askAIDailyUser");
        await checkRateLimitByUid("askAIDailyUser", request.auth!.uid, daily.max, daily.windowSec, "closed");
        const budget = GLOBAL_BUDGETS.askAI;
        if (await checkGlobalBudget("askAI", budget.max, budget.windowSec)) {
            throw new HttpsError("resource-exhausted", "오늘은 AI 도우미 사용량이 많아 잠시 쉬고 있습니다. 오전 9시 이후에 다시 물어봐 주세요.");
        }

        const prompt = buildAskAiPrompt(question);

        const { text } = await generateForFeature("askAI", {
            prompt,
            gemini: { model: ASK_AI_GEMINI.model, config: { ...ASK_AI_GEMINI.config } },
        });

        return { answer: tidyAskAiAnswer(text) || ASK_AI_EMPTY_ANSWER };
    })
);
