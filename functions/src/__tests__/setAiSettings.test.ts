/**
 * setAiSettings.test.ts — AI 공급자 설정 저장(시스템관리자) + 설정 읽기(core/aiSettings)
 *
 * 지키는 것:
 *  - 시스템관리자만 바꾼다, 틀린 값·모르는 기능은 저장하지 않는다
 *  - 누가 무엇에서 무엇으로 바꿨는지 최근 20건을 남긴다
 *  - 저장한 인스턴스는 기억을 지운다 / 설정을 못 읽으면 Gemini로 간다(기능이 멈추지 않게)
 */

const docData = new Map<string, Record<string, unknown> | undefined>();
const mockTxSet = jest.fn();
const mockDocGet = jest.fn();

function snapOf(data: Record<string, unknown> | undefined) {
    return { get: (k: string) => data?.[k] };
}

jest.mock('../core/firebase', () => ({
    db: {
        collection: () => ({
            doc: (id: string) => ({ id, get: () => mockDocGet(id) }),
        }),
        runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
                get: async (ref: { id: string }) => snapOf(docData.get(ref.id)),
                set: (...args: unknown[]) => mockTxSet(...args),
            }),
    },
}));

jest.mock('firebase-admin/firestore', () => ({
    FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' },
    Timestamp: { now: () => 'NOW' },
}));

jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_opts: unknown, handler: (req: unknown) => unknown) => handler,
    HttpsError: class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    },
}));

const mockLog = jest.fn();
jest.mock('../utils/helpers', () => {
    const { HttpsError } = jest.requireMock('firebase-functions/v2/https');
    return {
        log: (...args: unknown[]) => mockLog(...args),
        // 래퍼는 통과시킨다(레이트리밋은 rateLimit.test·aiCallables.test가 본다)
        wrapCallableHandler: (_n: string, _o: unknown, h: (r: unknown) => unknown) => h,
        requireSuperAdmin: (req: { auth?: { token?: { role?: string } } }) => {
            if (req?.auth?.token?.role !== 'superAdmin') throw new HttpsError('permission-denied', '시스템 관리자만');
        },
    };
});

import { setAiSettings } from '../handlers/callable/setAiSettings';
import { DEFAULT_AI_PROVIDERS } from '../../../shared/aiProviders';

/** 기본(모두 Gemini)에서 askAI만 바꾼 설정 */
const withAskAI = (p: 'gemini' | 'claude') => ({ ...DEFAULT_AI_PROVIDERS, askAI: p });
import { clearAiSettingsCache, getAiProvider } from '../core/aiSettings';

type Handler = (req: Record<string, unknown>) => Promise<Record<string, unknown>>;
const save = setAiSettings as unknown as Handler;
const superAdmin = { uid: 'sa1', token: { role: 'superAdmin' } };

beforeEach(() => {
    jest.clearAllMocks();
    docData.clear();
    clearAiSettingsCache();
});

describe('setAiSettings', () => {
    it('시스템관리자가 아니면 저장하지 않는다', async () => {
        await expect(save({ auth: { uid: 'a1', token: { role: 'admin' } }, data: { providers: withAskAI('claude') } }))
            .rejects.toMatchObject({ code: 'permission-denied' });
        expect(mockTxSet).not.toHaveBeenCalled();
    });

    it.each([
        ['값 없음', undefined],
        ['배열', ['claude']],
        ['모르는 공급자', { askAI: 'openai' }],
        ['모르는 기능', { ...DEFAULT_AI_PROVIDERS, ocr: 'claude' }],
        ['기능 빠짐', { askAI: 'claude' }],
    ])('%s은 거부한다', async (_label, providers) => {
        await expect(save({ auth: superAdmin, data: { providers } })).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(mockTxSet).not.toHaveBeenCalled();
    });

    it('저장하고 바뀌기 전·후를 기록 맨 앞에 남긴다(최근 20건)', async () => {
        const old = Array.from({ length: 20 }, (_, i) => ({ at: i }));
        docData.set('aiSettings', { providers: withAskAI('gemini'), history: old });

        await expect(save({ auth: superAdmin, data: { providers: withAskAI('claude') } }))
            .resolves.toEqual({ providers: withAskAI('claude') });

        const [, written] = mockTxSet.mock.calls[0];
        expect(written).toMatchObject({ providers: withAskAI('claude'), updatedBy: 'sa1', updatedAt: 'SERVER_TIMESTAMP' });
        expect(written.history).toHaveLength(20);
        expect(written.history[0]).toEqual({ at: 'NOW', by: 'sa1', before: withAskAI('gemini'), after: withAskAI('claude') });
        expect(written.history[1]).toEqual({ at: 0 });
    });

    it('저장한 인스턴스는 기억을 지워 바로 새 값을 쓴다', async () => {
        mockDocGet.mockResolvedValueOnce(snapOf({ providers: { askAI: 'gemini' } }));
        await expect(getAiProvider('askAI')).resolves.toBe('gemini');

        await save({ auth: superAdmin, data: { providers: withAskAI('claude') } });
        mockDocGet.mockResolvedValueOnce(snapOf({ providers: { askAI: 'claude' } }));
        await expect(getAiProvider('askAI')).resolves.toBe('claude');
    });
});

describe('core/aiSettings', () => {
    it('문서가 없으면 Gemini', async () => {
        mockDocGet.mockResolvedValueOnce(snapOf(undefined));
        await expect(getAiProvider('askAI')).resolves.toBe('gemini');
    });

    it('1분 안에는 문서를 다시 읽지 않는다', async () => {
        mockDocGet.mockResolvedValueOnce(snapOf({ providers: { askAI: 'claude' } }));
        await getAiProvider('askAI');
        await expect(getAiProvider('askAI')).resolves.toBe('claude');
        expect(mockDocGet).toHaveBeenCalledTimes(1);
    });

    it('읽기에 실패하면 Gemini로 가고 기록을 남긴다', async () => {
        mockDocGet.mockRejectedValueOnce(new Error('unavailable'));
        await expect(getAiProvider('askAI')).resolves.toBe('gemini');
        expect(mockLog).toHaveBeenCalledWith('WARNING', 'aiSettings', expect.any(String), expect.anything());
    });
});
