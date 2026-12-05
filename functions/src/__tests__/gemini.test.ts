/**
 * core/gemini — 진짜 @google/genai SDK가 보내는 요청 주소를 확인한다(SDK는 가짜로 대신하지 않는다).
 *
 * 다른 테스트는 모두 SDK를 가짜로 대신하므로, SDK 메이저 상향이 실제 호출을 바꿔도 초록으로 남는다.
 * `@google/genai` 3.0은 기본 API 버전을 v1beta → v1로 바꿨다 — 이 테스트가 우리가 고정한 v1beta로
 * 나가는지, 응답 글을 그대로 돌려주는지 fetch 단계에서 본다. 키·네트워크는 쓰지 않는다.
 */
jest.mock("../core/params", () => ({ GEMINI_API_KEY: { value: () => "test-key" } }));

import { generateAiContent, GEMINI_API_VERSION } from "../core/gemini";

describe("generateAiContent — 실제 SDK 요청", () => {
    const realFetch = global.fetch;
    let calls: { url: string; init?: RequestInit }[];

    beforeEach(() => {
        calls = [];
        global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            calls.push({ url: input instanceof Request ? input.url : String(input), init });
            return new Response(
                JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "  12345  " }] } }] }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }) as typeof fetch;
    });

    afterEach(() => {
        global.fetch = realFetch;
    });

    it("v1beta 엔드포인트로 generateContent를 부른다 — SDK 3의 기본값(v1)이 아니다", async () => {
        expect(GEMINI_API_VERSION).toBe("v1beta");
        const text = await generateAiContent("계기판 숫자를 읽어라", { mimeType: "image/jpeg", data: "AAAA" });

        expect(calls).toHaveLength(1);
        const url = new URL(calls[0].url);
        expect(url.hostname).toBe("generativelanguage.googleapis.com");
        expect(url.pathname).toBe("/v1beta/models/gemini-3.1-flash-lite:generateContent");
        expect(text).toBe("12345");
    });

    it("사진과 지시문을 한 요청에 싣고, 키는 주소가 아니라 헤더로 보낸다", async () => {
        await generateAiContent("지시문", [
            { mimeType: "image/png", data: "BBBB" },
            { mimeType: "image/jpeg", data: "CCCC" },
        ]);
        const { url, init } = calls[0];
        expect(url).not.toContain("test-key");
        const headers = new Headers(init?.headers);
        expect(headers.get("x-goog-api-key")).toBe("test-key");

        const body = JSON.parse(String(init?.body)) as { contents: { parts: Record<string, unknown>[] }[] };
        const parts = body.contents.flatMap((c) => c.parts);
        expect(parts).toEqual([
            { inlineData: { mimeType: "image/png", data: "BBBB" } },
            { inlineData: { mimeType: "image/jpeg", data: "CCCC" } },
            { text: "지시문" },
        ]);
    });
});
