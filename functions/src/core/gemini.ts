import { GEMINI_API_KEY } from "./params";
import { GoogleGenAI } from "@google/genai";

// Secret Manager(defineSecret) — 이 값을 쓰는 함수는 옵션에 `secrets: [GEMINI_API_KEY]`를 선언해야 한다.
const geminiApiKey = GEMINI_API_KEY;

/**
 * Gemini API 버전 — `v1beta`로 고정한다.
 * `@google/genai` 3.0부터 기본값이 `v1beta` → `v1`로 바뀌었고, 일부 모델(별칭·preview)과 기능은 `v1beta`에만
 * 있다. 2.x 시절과 같은 엔드포인트를 쓰도록 고정해 SDK 메이저 상향이 실제 호출을 바꾸지 않게 한다.
 * 단위 테스트는 SDK를 가짜로 대신하므로 이 값은 `gemini.test.ts`가 실제 요청 주소로 확인한다.
 * `v1`로 옮기려면 쓰는 모델·설정(구조화 출력 등)이 `v1`에 있는지 먼저 확인한다.
 */
export const GEMINI_API_VERSION = "v1beta";

let aiInstance: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
    if (!aiInstance) {
        aiInstance = new GoogleGenAI({ apiKey: geminiApiKey.value(), apiVersion: GEMINI_API_VERSION });
    }
    return aiInstance;
}

export async function generateAiContent(
    prompt: string,
    image?: { mimeType: string; data: string } | Array<{ mimeType: string; data: string }>,
    model = "gemini-3.1-flash-lite",
    config?: Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"]
): Promise<string> {
    const ai = getGeminiClient();
    const contents: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];
    
    if (image) {
        if (Array.isArray(image)) {
            image.forEach(img => {
                contents.push({
                    inlineData: {
                        mimeType: img.mimeType,
                        data: img.data,
                    }
                });
            });
        } else {
            contents.push({
                inlineData: {
                    mimeType: image.mimeType,
                    data: image.data,
                }
            });
        }
    }
    
    contents.push({ text: prompt });
    
    const response = await ai.models.generateContent({
        model,
        contents,
        config,
    });
    
    return response.text?.trim() || "";
}
