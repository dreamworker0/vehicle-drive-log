/**
 * AI 공급자 설정 읽기 — system/aiSettings(시스템관리자가 setAiSettings로 바꾼다, 2026-12-01).
 *
 * 함수 인스턴스마다 1분 기억한다(AI를 부를 때마다 문서를 읽지 않게). 바꾼 설정은 늦어도 1분 뒤 반영된다.
 * 문서가 없거나 값이 빠졌거나 읽기에 실패하면 Gemini — 원래부터 검증된 흐름으로 가고,
 * 설정 문제로 AI 기능이 멈추지 않게 한다.
 */
import { db } from "./firebase";
import { log } from "../utils/helpers";
import {
    DEFAULT_AI_PROVIDERS,
    normalizeAiProviders,
    type AiFeature,
    type AiProvider,
    type AiProviders,
} from "../../../shared/aiProviders";

export const AI_SETTINGS_DOC = "aiSettings";
const CACHE_MS = 60_000;
let memo: { at: number; value: AiProviders } | null = null;

export async function getAiProviders(): Promise<AiProviders> {
    if (memo && Date.now() - memo.at < CACHE_MS) return memo.value;
    try {
        const snap = await db.collection("system").doc(AI_SETTINGS_DOC).get();
        const value = normalizeAiProviders(snap.get("providers"));
        memo = { at: Date.now(), value };
        return value;
    } catch (err) {
        log("WARNING", "aiSettings", "AI 설정을 읽지 못해 Gemini를 씀", { error: (err as Error).message });
        return { ...DEFAULT_AI_PROVIDERS };
    }
}

export async function getAiProvider(feature: AiFeature): Promise<AiProvider> {
    return (await getAiProviders())[feature];
}

/** 설정을 바꾼 함수 인스턴스는 기억을 바로 지운다(테스트에서도 쓴다) */
export function clearAiSettingsCache(): void {
    memo = null;
}
