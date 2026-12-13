/**
 * aiCallables.test.ts — Gemini를 부르는 콜러블(askAI·ocrDashboard)
 * - 지키는 것(ocr-cost-security): 로그인 필수, **분 단위 상한을 fail-closed로**, OCR은 사용자·기관
 *   일일 한도까지 — 상한에 걸리면 Gemini를 부르지 않는다. 입력 크기 상한, 응답 파싱의 안전한 기본값
 * - wrapCallableHandler는 실제 코드. 카운터(checkRateLimitByUid)와 일일 한도(checkDailyOcrQuota)는 목 —
 *   일일 한도 함수 자체의 규칙(사용자 → 기관, fail-closed, 문구)은 rateLimit.test가 원본으로 검사한다
 */

const mockGenerateAiContent = jest.fn();
const mockCheckRateLimitByUid = jest.fn().mockResolvedValue(undefined);
const mockCheckDailyOcrQuota = jest.fn().mockResolvedValue(undefined);
// 서비스 전체 하루 예산(askAI) — true면 초과. 기본은 여유
const mockCheckGlobalBudget = jest.fn().mockResolvedValue(false);

jest.mock('../core/gemini', () => ({
    generateAiContent: (...args: unknown[]) => mockGenerateAiContent(...args),
}));
jest.mock('../core/params', () => ({ GEMINI_API_KEY: {}, ANTHROPIC_API_KEY: {} }));
// AI 공급자 설정 — 기본 Gemini. Claude 경로는 아래 'askAI — Claude 설정' 묶음에서 바꾼다
const mockGetAiProvider = jest.fn().mockResolvedValue('gemini');
jest.mock('../core/aiSettings', () => ({ getAiProvider: (...args: unknown[]) => mockGetAiProvider(...args) }));
const mockTryClaude = jest.fn();
jest.mock('../core/claude', () => ({ tryClaude: (...args: unknown[]) => mockTryClaude(...args), claudeAccepts: () => true }));
jest.mock('../utils/rateLimit', () => ({
    checkRateLimitByUid: (...args: unknown[]) => mockCheckRateLimitByUid(...args),
    checkDailyOcrQuota: (...args: unknown[]) => mockCheckDailyOcrQuota(...args),
    checkGlobalBudget: (...args: unknown[]) => mockCheckGlobalBudget(...args),
}));
jest.mock('../utils/constants', () => ({
    ...jest.requireActual('../utils/constants'),
    getRateLimits: jest.fn(async (key: string) => ({ max: key.startsWith('ocrDaily') ? 20 : 5, windowSec: key.startsWith('ocrDaily') ? 86400 : 60 })),
}));
jest.mock('../utils/faqData', () => ({ buildFaqPromptText: () => '[FAQ] 앱 설치 방법…' }));
jest.mock('../core/sentry', () => ({ captureError: jest.fn(), flushSentry: jest.fn().mockResolvedValue(undefined) }));
jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ getFirestore: jest.fn(), FieldValue: {} }));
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

import { askAI } from '../handlers/callable/askAI';
import { ocrDashboard } from '../handlers/callable/ocrDashboard';
import { MAX_BASE64_SIZE } from '../utils/constants';

type Handler = (req: Record<string, unknown>) => Promise<Record<string, unknown>>;
const ask = askAI as unknown as Handler;
const ocr = ocrDashboard as unknown as Handler;
const employee = { uid: 'u1', token: { orgId: 'org1', role: 'employee' } };
// 계기판 OCR은 파일 앞부분(매직 바이트)으로 사진인지 본다 — 테스트 이미지도 실제 PNG·JPEG 머리로 시작한다
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAE=';
const JPEG_B64 = '/9j/4AAQSkZJRgABAQAAAQ==';
const PDF_B64 = Buffer.from('%PDF-1.7 fake document').toString('base64');
const exhausted = () => {
    const { HttpsError } = jest.requireMock('firebase-functions/v2/https');
    return new HttpsError('resource-exhausted', '요청이 너무 많습니다.');
};

beforeEach(() => {
    jest.clearAllMocks();
    mockCheckRateLimitByUid.mockResolvedValue(undefined);
    mockCheckDailyOcrQuota.mockResolvedValue(undefined);
    mockGetAiProvider.mockResolvedValue('gemini');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('askAI', () => {
    it('로그인하지 않으면 Gemini를 부르지 않는다', async () => {
        await expect(ask({ auth: null, data: { question: '설치?' } })).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('분 단위 상한을 fail-closed로 건다 — 걸리면 Gemini를 부르지 않는다', async () => {
        mockCheckRateLimitByUid.mockRejectedValueOnce(exhausted());
        await expect(ask({ auth: employee, data: { question: '설치?' } })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockCheckRateLimitByUid).toHaveBeenCalledWith('askAI', 'u1', 5, 60, 'closed');
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    // 2026-12-13 보안 점검 보통 2 — 하루 한도가 없어 한 계정이 분당 한도로 종일 돌릴 수 있었다
    it('기관 소속이 없는 계정은 거부한다 — 시스템 관리자는 예외', async () => {
        await expect(ask({ auth: { uid: 'x', token: {} }, data: { question: '설치?' } })).rejects.toMatchObject({ code: 'permission-denied' });
        expect(mockGenerateAiContent).not.toHaveBeenCalled();

        mockGenerateAiContent.mockResolvedValueOnce('답');
        await expect(ask({ auth: { uid: 'root', token: { role: 'superAdmin' } }, data: { question: '설치?' } })).resolves.toEqual({ answer: '답' });
    });

    it('사람당 하루 상한을 fail-closed로 건다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('답');
        await ask({ auth: employee, data: { question: '설치?' } });
        expect(mockCheckRateLimitByUid).toHaveBeenCalledWith('askAIDailyUser', 'u1', 5, 60, 'closed');
    });

    it('서비스 전체 하루 예산을 넘으면 resource-exhausted — Gemini를 부르지 않는다', async () => {
        mockCheckGlobalBudget.mockResolvedValueOnce(true);
        await expect(ask({ auth: employee, data: { question: '설치?' } })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockCheckGlobalBudget).toHaveBeenCalledWith('askAI', 1000, 86400);
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it.each([['빈 질문', '   '], ['질문 없음', undefined], ['500자 초과', '가'.repeat(501)]])('%s은 거부한다', async (_label, question) => {
        await expect(ask({ auth: employee, data: { question } })).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('FAQ·설명서와 다듬은 질문으로 짧게 답하게 한다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('홈 화면에 추가하세요.\nFAQ[app-install]');
        await expect(ask({ auth: employee, data: { question: '  앱 설치는?  ' } })).resolves.toEqual({ answer: '홈 화면에 추가하세요.\nFAQ[app-install]' });

        const [prompt, images, model, options] = mockGenerateAiContent.mock.calls[0];
        expect(prompt).toContain('[FAQ] 앱 설치 방법');
        expect(prompt).toContain('[사용 설명서 요약 — 관리자 기능]');
        expect(prompt).toContain('"앱 설치는?"');
        expect(images).toBeUndefined();
        expect(model).toBe('gemini-3.1-flash-lite');
        expect(options).toEqual({ maxOutputTokens: 500, temperature: 0.3 });
    });

    it('빈 응답이면 건의하기 안내로 대신한다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('');
        const { answer } = await ask({ auth: employee, data: { question: '?' } });
        expect(answer).toContain('건의하기');
    });

    it('Gemini 오류는 원인 없이 internal로 감싼다', async () => {
        mockGenerateAiContent.mockRejectedValueOnce(new Error('API key invalid: AIza-secret'));
        await expect(ask({ auth: employee, data: { question: '?' } })).rejects.toMatchObject({
            code: 'internal', message: expect.not.stringContaining('secret'),
        });
    });
});

describe('askAI — Claude 설정', () => {
    it('기본(Gemini)이면 Claude를 부르지 않는다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('답');
        await ask({ auth: employee, data: { question: '설치?' } });
        expect(mockGetAiProvider).toHaveBeenCalledWith('askAI');
        expect(mockTryClaude).not.toHaveBeenCalled();
    });

    it('Claude를 고르면 같은 지시문으로 Claude가 답하고 Gemini는 부르지 않는다', async () => {
        mockGetAiProvider.mockResolvedValueOnce('claude');
        mockTryClaude.mockResolvedValueOnce('Claude 답\nFAQ[app-install]');
        await expect(ask({ auth: employee, data: { question: ' 앱 설치는? ' } })).resolves.toEqual({ answer: 'Claude 답\nFAQ[app-install]' });

        const [fn, prompt, call] = mockTryClaude.mock.calls[0];
        expect(fn).toBe('askAI');
        expect(prompt).toContain('[FAQ] 앱 설치 방법');
        expect(prompt).toContain('"앱 설치는?"');
        expect(call).toMatchObject({ model: expect.stringMatching(/^claude-/), effort: 'low' });
        // 함수 제한(30초) 안에 Gemini로 한 번 더 부를 여유를 남긴다
        expect(call.timeoutMs).toBeLessThanOrEqual(15_000);
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('Claude가 실패하면(null) 같은 지시문으로 Gemini가 답한다', async () => {
        mockGetAiProvider.mockResolvedValueOnce('claude');
        mockTryClaude.mockResolvedValueOnce(null);
        mockGenerateAiContent.mockResolvedValueOnce('Gemini 답');
        await expect(ask({ auth: employee, data: { question: '설치?' } })).resolves.toEqual({ answer: 'Gemini 답' });
        expect(mockGenerateAiContent.mock.calls[0][0]).toBe(mockTryClaude.mock.calls[0][1]);
        expect(mockGenerateAiContent.mock.calls[0][2]).toBe('gemini-3.1-flash-lite');
    });

    it('답의 꾸밈 기호(**·`)는 지우고 FAQ 토큰·목록 줄은 그대로 둔다 — 답 창은 마크다운을 그리지 않는다', async () => {
        mockGetAiProvider.mockResolvedValueOnce('claude');
        mockTryClaude.mockResolvedValueOnce('**[프로젝트 설정]**에서 `DRIVELOG_API_KEY`를 바꾸세요.' + String.fromCharCode(10) + '- 목록 줄' + String.fromCharCode(10) + 'FAQ[external-api]');
        const { answer } = await ask({ auth: employee, data: { question: '키 교체?' } });
        expect(answer).toBe(['[프로젝트 설정]에서 DRIVELOG_API_KEY를 바꾸세요.', '- 목록 줄', 'FAQ[external-api]'].join(String.fromCharCode(10)));
    });

    it('분 단위 상한에 걸리면 Claude도 부르지 않는다', async () => {
        // Once로 두면 쓰이지 않은 값이 다음 테스트로 넘어간다 — beforeEach가 gemini로 되돌린다
        mockGetAiProvider.mockResolvedValue('claude');
        mockCheckRateLimitByUid.mockRejectedValueOnce(exhausted());
        await expect(ask({ auth: employee, data: { question: '설치?' } })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockTryClaude).not.toHaveBeenCalled();
    });
});

describe('ocrDashboard — 판독 AI 직접 지정(OCR 시험)', () => {
    it('시스템관리자는 provider로 Claude를 정할 수 있고, 실제로 답한 AI를 돌려준다', async () => {
        mockTryClaude.mockResolvedValueOnce('{"km": 777}');
        const res = await ocr({ auth: { uid: 'sa', token: { role: 'superAdmin' } }, data: { imageBase64: PNG_B64, mimeType: 'image/png', provider: 'claude' } });
        expect(res).toMatchObject({ km: 777, provider: 'claude' });
        expect(mockTryClaude.mock.calls[0][0]).toBe('ocrDashboard');
        expect(mockTryClaude.mock.calls[0][3]).toEqual([{ mimeType: 'image/png', data: PNG_B64 }]);
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('다른 역할이 보낸 provider는 무시하고 AI 설정(Gemini)을 따른다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('{"km": 1}');
        const res = await ocr({ auth: employee, data: { imageBase64: PNG_B64, provider: 'claude' } });
        expect(res).toMatchObject({ provider: 'gemini' });
        expect(mockTryClaude).not.toHaveBeenCalled();
    });
});

describe('ocrDashboard', () => {
    const image = { imageBase64: PNG_B64, mimeType: 'image/png' };

    it('로그인하지 않으면 거부한다', async () => {
        await expect(ocr({ auth: null, data: image })).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(mockCheckRateLimitByUid).not.toHaveBeenCalled();
    });

    it('분 단위 상한(fail-closed) 뒤 토큰의 uid·기관으로 일일 한도를 건다', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('{"km": 12345}');
        await ocr({ auth: employee, data: image });

        expect(mockCheckRateLimitByUid).toHaveBeenCalledWith('ocrDashboard', 'u1', 5, 60, 'closed');
        expect(mockCheckDailyOcrQuota).toHaveBeenCalledWith('u1', 'org1', { max: 20, windowSec: 86400 }, { max: 20, windowSec: 86400 });
        expect(mockCheckRateLimitByUid.mock.invocationCallOrder[0]).toBeLessThan(mockCheckDailyOcrQuota.mock.invocationCallOrder[0]);
    });

    it('분 단위 상한에 걸리면 일일 한도도 쓰지 않는다', async () => {
        mockCheckRateLimitByUid.mockRejectedValueOnce(exhausted());
        await expect(ocr({ auth: employee, data: image })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockCheckDailyOcrQuota).not.toHaveBeenCalled();
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('일일 한도에 걸리면 Gemini를 부르지 않는다', async () => {
        mockCheckDailyOcrQuota.mockRejectedValueOnce(exhausted());
        await expect(ocr({ auth: employee, data: image })).rejects.toMatchObject({ code: 'resource-exhausted' });
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('기관에 가입하지 않은 계정은 거부하고 일일 한도·AI를 쓰지 않는다(2026-12-13 보안 점검 13번)', async () => {
        await expect(ocr({ auth: { uid: 'u1', token: {} }, data: image })).rejects.toMatchObject({ code: 'permission-denied' });
        expect(mockCheckDailyOcrQuota).not.toHaveBeenCalled();
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    it('운영자는 기관 없이도 쓴다(OCR 시험 화면) — 일일 한도의 기관 자리는 undefined', async () => {
        mockGenerateAiContent.mockResolvedValueOnce('{"km": 1}');
        await ocr({ auth: { uid: 'sa', token: { role: 'superAdmin' } }, data: image });
        expect(mockCheckDailyOcrQuota.mock.calls[0][1]).toBeUndefined();
    });

    it('이미지가 없거나 크기 상한을 넘으면 거부한다', async () => {
        await expect(ocr({ auth: employee, data: {} })).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(ocr({ auth: employee, data: { imageBase64: 'a'.repeat(MAX_BASE64_SIZE + 1) } }))
            .rejects.toMatchObject({ code: 'invalid-argument' });
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
        // 2026-10-16 — 검증 전에 일일 한도를 세서 잘못된 요청도 하루 OCR 한 번을 깎았다
        expect(mockCheckDailyOcrQuota).not.toHaveBeenCalled();
    });

    it('일반 차량은 km만, 전기차는 km와 배터리를 묻는다', async () => {
        mockGenerateAiContent.mockResolvedValue('{"km": 1}');
        await ocr({ auth: employee, data: image });
        await ocr({ auth: employee, data: { ...image, isElectric: true } });

        expect(mockGenerateAiContent.mock.calls[0][0]).toContain('{"km": 숫자}');
        expect(mockGenerateAiContent.mock.calls[0][0]).not.toContain('배터리 잔량');
        expect(mockGenerateAiContent.mock.calls[1][0]).toContain('{"km": 숫자, "battery": 숫자}');
    });

    it('선언한 형식이 아니라 파일 앞부분으로 본 실제 형식으로 넘긴다(WebP를 요청해도 JPEG가 나오는 브라우저 — #656)', async () => {
        mockGenerateAiContent.mockResolvedValue('{"km": 1}');
        await ocr({ auth: employee, data: image });
        await ocr({ auth: employee, data: { imageBase64: JPEG_B64, mimeType: 'image/webp' } });
        expect(mockGenerateAiContent.mock.calls[0][1]).toEqual({ mimeType: 'image/png', data: PNG_B64 });
        expect(mockGenerateAiContent.mock.calls[1][1]).toEqual({ mimeType: 'image/jpeg', data: JPEG_B64 });
    });

    it('사진이 아니면(PDF·알 수 없는 파일) 이미지라고 적어 보내도 거부하고 한도·AI를 쓰지 않는다', async () => {
        await expect(ocr({ auth: employee, data: { imageBase64: PDF_B64, mimeType: 'image/jpeg' } }))
            .rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(ocr({ auth: employee, data: { imageBase64: 'aGVsbG8gd29ybGQgdGhpcyBpcyB0ZXh0' } }))
            .rejects.toMatchObject({ code: 'invalid-argument' });
        expect(mockCheckDailyOcrQuota).not.toHaveBeenCalled();
        expect(mockGenerateAiContent).not.toHaveBeenCalled();
    });

    describe('응답 파싱', () => {
        it.each([
            ['JSON', '{"km": 12345, "battery": 80}', 12345, 80],
            ['앞뒤 설명이 붙은 JSON', '판독 결과입니다:\n```json\n{"km": 54321}\n```', 54321, null],
            ['판독 불가(null)', '{"km": null, "battery": null}', null, null],
            ['JSON이 아예 없음', '숫자를 읽을 수 없습니다', null, null],
        ])('%s', async (_label, text, km, battery) => {
            mockGenerateAiContent.mockResolvedValueOnce(text);
            await expect(ocr({ auth: employee, data: { ...image, isElectric: true } })).resolves.toEqual({ km, battery, raw: text, provider: 'gemini' });
        });

        it('깨진 JSON이면 숫자만 뽑는다(전기차는 두 번째 숫자를 배터리로)', async () => {
            mockGenerateAiContent.mockResolvedValueOnce('{"km": 23456, "battery": 77,,}');
            await expect(ocr({ auth: employee, data: { ...image, isElectric: true } }))
                .resolves.toMatchObject({ km: 23456, battery: 77 });

            mockGenerateAiContent.mockResolvedValueOnce('{"km": 23456,,}');
            await expect(ocr({ auth: employee, data: image })).resolves.toMatchObject({ km: 23456, battery: null });
        });

        // 2026-10-16 — 문자열 값에 Number()를 그대로 써서 NaN이 나갔고, 화면은 km != null만 보고
        // 도착 km 칸에 "NaN"을 채웠다
        it.each([
            ['콤마가 든 문자열', '{"km": "12,345", "battery": "80"}', 12345, 80],
            ['소수점·단위가 붙은 문자열', '{"km": "12,345.6 km", "battery": "80%"}', 12345, 80],
            ['소수점 숫자', '{"km": 12345.9, "battery": 79.5}', 12345, 79],
            ['숫자가 없는 문자열', '{"km": "읽을 수 없음", "battery": "?"}', null, null],
            ['음수', '{"km": -5, "battery": -1}', null, null],
            ['범위 밖(배터리 100 초과·오도미터 7자리 초과)', '{"km": 123456789, "battery": 150}', null, null],
            ['숫자도 문자열도 아님', '{"km": true, "battery": [80]}', null, null],
        ])('%s는 NaN 없이 정수나 null로', async (_label, text, km, battery) => {
            mockGenerateAiContent.mockResolvedValueOnce(text);
            const result = await ocr({ auth: employee, data: { ...image, isElectric: true } });
            expect(result).toMatchObject({ km, battery });
            expect(Number.isNaN(result.km)).toBe(false);
            expect(Number.isNaN(result.battery)).toBe(false);
        });

        it('깨진 JSON에서도 콤마가 든 숫자를 쪼개지 않는다', async () => {
            mockGenerateAiContent.mockResolvedValueOnce('{"km": 12,345, "battery": 80,,}');
            await expect(ocr({ auth: employee, data: { ...image, isElectric: true } }))
                .resolves.toMatchObject({ km: 12345, battery: 80 });
        });
    });
});
