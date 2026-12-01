/**
 * setAiSettings — 시스템관리자가 기능마다 AI 공급자(Google Gemini·Anthropic Claude)를 고른다(2026-12-01).
 *
 * system/aiSettings에 쓴다(화면은 읽기만 — firestore.rules에서 system은 서버만 쓴다).
 * 누가 언제 무엇으로 바꿨는지 문서의 history에 최근 20건을 남긴다(기관 접속기록은 기관 단위라 여기 맞지 않는다).
 * 바꾼 설정은 AI를 부르는 함수 인스턴스마다 늦어도 1분 뒤 반영된다(core/aiSettings 기억 시간).
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "../../core/firebase";
import { AI_SETTINGS_DOC, clearAiSettingsCache } from "../../core/aiSettings";
import { log, requireSuperAdmin, wrapCallableHandler } from "../../utils/helpers";
import { aiProvidersProblem, normalizeAiProviders } from "../../../../shared/aiProviders";

const HISTORY_MAX = 20;

export const setAiSettings = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    wrapCallableHandler("setAiSettings", { rateLimitKey: "setAiSettings" }, async (request) => {
        requireSuperAdmin(request);

        const raw = (request.data as { providers?: unknown } | undefined)?.providers;
        const problem = aiProvidersProblem(raw);
        if (problem) throw new HttpsError("invalid-argument", problem);
        const providers = normalizeAiProviders(raw);

        const ref = db.collection("system").doc(AI_SETTINGS_DOC);
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const before = normalizeAiProviders(snap.get("providers"));
            const history = Array.isArray(snap.get("history")) ? (snap.get("history") as unknown[]) : [];
            tx.set(ref, {
                providers,
                updatedAt: FieldValue.serverTimestamp(),
                updatedBy: request.auth.uid,
                // serverTimestamp는 배열 안에 넣을 수 없어 서버 시각을 직접 적는다
                history: [{ at: Timestamp.now(), by: request.auth.uid, before, after: providers }, ...history].slice(0, HISTORY_MAX),
            });
        });
        clearAiSettingsCache();
        log("INFO", "setAiSettings", "AI 공급자 설정 변경", { actorUid: request.auth.uid, providers });
        return { providers };
    }),
);
