/**
 * aiProviders.test.ts — AI 공급자 설정 공용 모듈(shared/aiProviders)
 * 기본은 Gemini, 틀린 값은 기본으로 채우고, 저장 요청은 엄격하게 검사한다.
 */
import { describe, expect, it } from 'vitest';
import { AI_FEATURES, DEFAULT_AI_PROVIDERS, aiProvidersProblem, normalizeAiProviders } from '../../../shared/aiProviders';

describe('normalizeAiProviders', () => {
    it.each([undefined, null, 'claude', [], {}])('값이 없거나 틀리면(%j) 기본 Gemini', (raw) => {
        expect(normalizeAiProviders(raw)).toEqual({ askAI: 'gemini' });
    });

    it('알맞은 값은 그대로, 모르는 공급자는 기본으로', () => {
        expect(normalizeAiProviders({ askAI: 'claude' })).toEqual({ askAI: 'claude' });
        expect(normalizeAiProviders({ askAI: 'openai' })).toEqual({ askAI: 'gemini' });
    });

    it('기본값은 모든 기능이 Gemini — 처리방침·기관 공지 전에는 Claude로 나가지 않는다', () => {
        for (const f of AI_FEATURES) expect(DEFAULT_AI_PROVIDERS[f.key]).toBe('gemini');
    });
});

describe('aiProvidersProblem', () => {
    it('모든 기능에 공급자가 있으면 문제 없음', () => {
        expect(aiProvidersProblem({ askAI: 'claude' })).toBeNull();
    });

    it.each([
        ['값 없음', undefined],
        ['배열', ['claude']],
        ['기능 빠짐', {}],
        ['모르는 공급자', { askAI: 'openai' }],
        ['모르는 기능', { askAI: 'gemini', ocr: 'claude' }],
    ])('%s은 문구를 돌려준다', (_l, raw) => {
        expect(aiProvidersProblem(raw)).toEqual(expect.any(String));
    });
});
