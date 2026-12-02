/**
 * aiProviders.test.ts — AI 공급자 설정 공용 모듈(shared/aiProviders)
 * 기본은 Gemini, 틀린 값은 기본으로 채우고, 저장 요청은 엄격하게 검사한다.
 */
import { describe, expect, it } from 'vitest';
import { AI_FEATURES, DEFAULT_AI_PROVIDERS, aiProvidersProblem, normalizeAiProviders } from '../../../shared/aiProviders';

describe('normalizeAiProviders', () => {
    it.each([undefined, null, 'claude', [], {}])('값이 없거나 틀리면(%j) 기본 Gemini', (raw) => {
        expect(normalizeAiProviders(raw)).toEqual(DEFAULT_AI_PROVIDERS);
    });

    it('알맞은 값은 그대로, 모르는 공급자는 기본으로', () => {
        expect(normalizeAiProviders({ askAI: 'claude' })).toEqual({ ...DEFAULT_AI_PROVIDERS, askAI: 'claude' });
        expect(normalizeAiProviders({ ocrDashboard: 'openai' })).toEqual(DEFAULT_AI_PROVIDERS);
    });

    it('기본값은 모든 기능이 Gemini — 처리방침·기관 공지 전에는 Claude로 나가지 않는다', () => {
        for (const f of AI_FEATURES) expect(DEFAULT_AI_PROVIDERS[f.key]).toBe('gemini');
        expect(Object.keys(DEFAULT_AI_PROVIDERS).sort()).toEqual(AI_FEATURES.map((f) => f.key).sort());
    });

    it('기능마다 화면 안내(쓰는 곳·가는 데이터·평가)가 있다', () => {
        for (const f of AI_FEATURES) {
            expect(f.where && f.dataSent && f.evaluation && f.claude && f.gemini).toBeTruthy();
        }
    });
});

describe('aiProvidersProblem', () => {
    it('모든 기능에 공급자가 있으면 문제 없음', () => {
        expect(aiProvidersProblem({ ...DEFAULT_AI_PROVIDERS, documentScreen: 'claude' })).toBeNull();
    });

    it.each([
        ['값 없음', undefined],
        ['배열', ['claude']],
        ['기능 빠짐', { askAI: 'claude' }],
        ['모르는 공급자', { ...DEFAULT_AI_PROVIDERS, assistant: 'openai' }],
        ['모르는 기능', { ...DEFAULT_AI_PROVIDERS, ocr: 'claude' }],
    ])('%s은 문구를 돌려준다', (_l, raw) => {
        expect(aiProvidersProblem(raw)).toEqual(expect.any(String));
    });
});
