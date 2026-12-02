/**
 * aiRoute.test.ts — 기능별 AI 공급자 선택(core/aiRoute)
 *
 * 지키는 것:
 *  - 설정이 Gemini면 Claude를 부르지 않는다(기본)
 *  - Claude를 고르면 기능별 모델로 같은 지시문·첨부를 보내고, 실패(null)하면 같은 입력으로 Gemini를 부른다
 *  - Claude가 받지 않는 첨부(HEIC 등)면 Claude를 건너뛴다
 *  - provider로 덮어쓰면 설정을 읽지 않는다 / 돌려주는 provider는 실제로 답한 쪽
 *  - Gemini 호출 모양은 예전과 같다(첨부 하나는 단일 값, 없으면 undefined, 기본 모델)
 */
jest.mock('../core/gemini', () => ({ generateAiContent: jest.fn() }));
jest.mock('../core/aiSettings', () => ({ getAiProvider: jest.fn() }));
jest.mock('../core/params', () => ({ ANTHROPIC_API_KEY: { value: () => 'k' }, GEMINI_API_KEY: { value: () => 'k' } }));
jest.mock('../utils/helpers', () => ({ log: jest.fn() }));

import { CLAUDE_CALLS, GEMINI_DEFAULT_MODEL, generateForFeature } from '../core/aiRoute';

const tryClaude = jest.fn();
const generateAiContent = jest.fn();
const getAiProvider = jest.fn();
const deps = { tryClaude, generateAiContent, getAiProvider } as unknown as Parameters<typeof generateForFeature>[2];
const jpeg = { mimeType: 'image/jpeg', data: 'aGk=' };

beforeEach(() => {
    jest.clearAllMocks();
    getAiProvider.mockResolvedValue('gemini');
    generateAiContent.mockResolvedValue('gemini 답');
});

describe('generateForFeature', () => {
    it('설정이 Gemini면 Claude를 부르지 않고, 예전 모양 그대로 Gemini를 부른다', async () => {
        await expect(generateForFeature('ocrDashboard', { prompt: 'p', attachments: [jpeg] }, deps))
            .resolves.toEqual({ text: 'gemini 답', provider: 'gemini' });
        expect(getAiProvider).toHaveBeenCalledWith('ocrDashboard');
        expect(tryClaude).not.toHaveBeenCalled();
        expect(generateAiContent).toHaveBeenCalledWith('p', jpeg, GEMINI_DEFAULT_MODEL, undefined);
    });

    it('첨부가 없으면 undefined, 여럿이면 배열 — Gemini 모델·설정은 호출부 값을 쓴다', async () => {
        await generateForFeature('assistant', { prompt: 'p', gemini: { config: { temperature: 0 } } }, deps);
        expect(generateAiContent).toHaveBeenLastCalledWith('p', undefined, GEMINI_DEFAULT_MODEL, { temperature: 0 });
        await generateForFeature('documentScreen', { prompt: 'p', attachments: [jpeg, jpeg], gemini: { model: 'm' } }, deps);
        expect(generateAiContent).toHaveBeenLastCalledWith('p', [jpeg, jpeg], 'm', undefined);
    });

    it('Claude를 고르면 기능별 모델로 지시문·첨부를 보내고 Gemini는 부르지 않는다', async () => {
        getAiProvider.mockResolvedValue('claude');
        tryClaude.mockResolvedValue('claude 답');
        await expect(generateForFeature('documentScreen', { prompt: 'p', attachments: [{ mimeType: 'application/pdf', data: 'x' }] }, deps))
            .resolves.toEqual({ text: 'claude 답', provider: 'claude' });
        expect(tryClaude).toHaveBeenCalledWith('documentScreen', 'p', CLAUDE_CALLS.documentScreen, [{ mimeType: 'application/pdf', data: 'x' }]);
        expect(generateAiContent).not.toHaveBeenCalled();
    });

    it('Claude가 실패하면(null) 같은 입력으로 Gemini가 답한다', async () => {
        getAiProvider.mockResolvedValue('claude');
        tryClaude.mockResolvedValue(null);
        await expect(generateForFeature('ocrDashboard', { prompt: 'p', attachments: [jpeg] }, deps))
            .resolves.toEqual({ text: 'gemini 답', provider: 'gemini' });
        expect(generateAiContent).toHaveBeenCalledWith('p', jpeg, GEMINI_DEFAULT_MODEL, undefined);
    });

    it('Claude가 받지 않는 첨부(HEIC)면 Claude를 건너뛴다', async () => {
        getAiProvider.mockResolvedValue('claude');
        await generateForFeature('ocrDashboard', { prompt: 'p', attachments: [{ mimeType: 'image/heic', data: 'x' }] }, deps);
        expect(tryClaude).not.toHaveBeenCalled();
        expect(generateAiContent).toHaveBeenCalled();
    });

    it('provider로 덮어쓰면 설정을 읽지 않는다', async () => {
        tryClaude.mockResolvedValue('claude 답');
        await expect(generateForFeature('ocrDashboard', { prompt: 'p', attachments: [jpeg], provider: 'claude' }, deps))
            .resolves.toMatchObject({ provider: 'claude' });
        expect(getAiProvider).not.toHaveBeenCalled();

        getAiProvider.mockResolvedValue('claude');
        await expect(generateForFeature('ocrDashboard', { prompt: 'p', attachments: [jpeg], provider: 'gemini' }, deps))
            .resolves.toMatchObject({ provider: 'gemini' });
        expect(tryClaude).toHaveBeenCalledTimes(1);
    });

    it('모든 기능에 Claude 설정이 있고, 시간 제한은 함수 제한 안에서 Gemini로 넘어갈 여유를 남긴다', () => {
        for (const c of Object.values(CLAUDE_CALLS)) {
            expect(c.model).toMatch(/^claude-/);
            expect(c.timeoutMs).toBeLessThanOrEqual(20_000);
        }
        // 접수 프리스크린 전체 25초(SCREEN_TIMEOUT_MS) 안에 Gemini 여유가 남아야 한다
        expect(CLAUDE_CALLS.documentScreen.timeoutMs).toBeLessThanOrEqual(12_000);
    });
});
