/**
 * claude.test.ts — core/claude (Anthropic 호출)
 *
 * 지키는 것: temperature를 보내지 않는다(최신 모델은 400), 재시도 0(실패하면 곧바로 Gemini),
 * 거절·잘림·빈 답은 실패로 본다, tryClaude는 실패를 삼키고 null + 기록(질문 내용 없이).
 */

const mockCreate = jest.fn();
const mockCtor = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
    __esModule: true,
    default: class {
        messages = { create: (...args: unknown[]) => mockCreate(...args) };
        constructor(opts: unknown) {
            mockCtor(opts);
        }
    },
}));
jest.mock('../core/params', () => ({ ANTHROPIC_API_KEY: { value: () => 'sk-test' } }));
const mockLog = jest.fn();
jest.mock('../utils/helpers', () => ({ log: (...args: unknown[]) => mockLog(...args) }));

import { generateClaudeText, tryClaude } from '../core/claude';

const CALL = { model: 'claude-haiku-5-5', effort: 'low', maxTokens: 2000, timeoutMs: 12_000 } as const;
const ok = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] });

beforeEach(() => jest.clearAllMocks());

describe('generateClaudeText', () => {
    it('effort만 보내고 temperature는 보내지 않는다 — 재시도 0, 시간 제한 전달', async () => {
        mockCreate.mockResolvedValueOnce(ok('  답  '));
        await expect(generateClaudeText('질문', CALL)).resolves.toBe('답');
        const [body, opts] = mockCreate.mock.calls[0];
        expect(body).toEqual({
            model: 'claude-haiku-5-5',
            max_tokens: 2000,
            output_config: { effort: 'low' },
            messages: [{ role: 'user', content: '질문' }],
        });
        expect(body).not.toHaveProperty('temperature');
        expect(opts).toEqual({ timeout: 12_000 });
    });

    it.each([
        ['거절', { stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }, /거절/],
        ['길이 한도', { stop_reason: 'max_tokens', content: [{ type: 'text', text: '잘린' }] }, /길이/],
        ['빈 답', ok('   '), /비어/],
    ])('%s은 실패로 본다', async (_l, res, msg) => {
        mockCreate.mockResolvedValueOnce(res);
        await expect(generateClaudeText('q', CALL)).rejects.toThrow(msg);
    });
});

describe('tryClaude', () => {
    it('성공하면 답을 돌려준다', async () => {
        const fake = jest.fn().mockResolvedValue('답');
        await expect(tryClaude('askAI', 'q', CALL, [], fake)).resolves.toBe('답');
        expect(mockLog).not.toHaveBeenCalled();
    });

    it('실패하면 null — 질문 내용 없이 모델·오류만 기록한다', async () => {
        const fake = jest.fn().mockRejectedValue(new Error('credit balance is too low'));
        await expect(tryClaude('askAI', '민감한 질문', CALL, [], fake)).resolves.toBeNull();
        expect(mockLog).toHaveBeenCalledWith('WARNING', 'askAI', expect.any(String), {
            model: 'claude-haiku-5-5',
            error: 'credit balance is too low',
        });
        expect(JSON.stringify(mockLog.mock.calls)).not.toContain('민감한 질문');
    });
});
