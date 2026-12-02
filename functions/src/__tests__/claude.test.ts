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

import { claudeAccepts, generateClaudeText, sniffImageType, tryClaude } from '../core/claude';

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

describe('사진 형식 — 적힌 형식이 아니라 실제 바이트 기준(2026-12-02 계기판 판독 400)', () => {
    const b64 = (bytes: number[], tail = 'AAAA') => Buffer.concat([Buffer.from(bytes), Buffer.from(tail)]).toString('base64');
    const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const JPEG = b64([0xff, 0xd8, 0xff, 0xe0]);
    const GIF = b64([...Buffer.from('GIF89a')]);
    const WEBP = b64([...Buffer.from('RIFF'), 0x10, 0, 0, 0, ...Buffer.from('WEBPVP8 ')]);
    const HEIC = b64([0, 0, 0, 0x18, ...Buffer.from('ftypheic')]);

    it.each([
        ['PNG', PNG, 'image/png'],
        ['JPEG', JPEG, 'image/jpeg'],
        ['GIF', GIF, 'image/gif'],
        ['WebP', WEBP, 'image/webp'],
        ['HEIC(모름)', HEIC, null],
        ['빈 값', '', null],
    ])('%s', (_l, data, expected) => {
        expect(sniffImageType(data)).toBe(expected);
    });

    it('webp라고 적힌 PNG는 image/png로 보낸다', async () => {
        mockCreate.mockResolvedValueOnce(ok('12345'));
        await generateClaudeText('읽어 줘', CALL, [{ mimeType: 'image/webp', data: PNG }]);
        const [body] = mockCreate.mock.calls[0];
        expect(body.messages[0].content[0]).toEqual({
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: PNG },
        });
    });

    it('바이트로 가릴 수 없으면 적힌 형식 그대로 보낸다', async () => {
        mockCreate.mockResolvedValueOnce(ok('답'));
        await generateClaudeText('q', CALL, [{ mimeType: 'image/jpeg', data: 'AAAA' }]);
        expect(mockCreate.mock.calls[0][0].messages[0].content[0].source.media_type).toBe('image/jpeg');
    });

    it('받을지도 실제 형식으로 정한다 — HEIC는 Gemini로, 확장자만 다른 JPEG·PNG는 Claude로', () => {
        expect(claudeAccepts({ mimeType: 'image/webp', data: PNG })).toBe(true);
        expect(claudeAccepts({ mimeType: 'image/heic', data: HEIC })).toBe(false);
        expect(claudeAccepts({ mimeType: 'image/heic', data: JPEG })).toBe(true);
        expect(claudeAccepts({ mimeType: 'application/pdf', data: 'JVBERi0x' })).toBe(true);
    });
});
