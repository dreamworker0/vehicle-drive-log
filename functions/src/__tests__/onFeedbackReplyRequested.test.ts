/**
 * onFeedbackReplyRequested.test.ts — 승인된 답변 발송 요청 처리
 * 지키는 것: 같은 이벤트가 두 번 와도 한 번만 발송, 결과 기록, 끝나면 답변 원문 삭제
 */
let requestData: Record<string, unknown> | undefined;
const mockUpdate = jest.fn().mockResolvedValue(undefined);
const mockDeliver = jest.fn();

jest.mock('firebase-admin/firestore', () => {
    const ref = { update: (d: unknown) => mockUpdate(d) };
    return {
        getFirestore: () => ({
            collection: () => ({ doc: () => ref }),
            runTransaction: (fn: (tx: unknown) => unknown) => fn({
                get: async () => ({ data: () => requestData }),
                update: (_ref: unknown, d: Record<string, unknown>) => { requestData = { ...requestData, ...d }; },
            }),
        }),
        FieldValue: { serverTimestamp: () => 'NOW', delete: () => 'DELETE' },
    };
});
jest.mock('../services/feedback/deliverFeedbackReply', () => ({
    deliverFeedbackReply: (...args: unknown[]) => mockDeliver(...args),
}));
jest.mock('../core/params', () => ({ GMAIL_APP_PASSWORD: {} }));
jest.mock('firebase-functions/logger', () => ({ error: jest.fn() }));
jest.mock('firebase-functions/v2/firestore', () => ({
    onDocumentCreated: (_opts: unknown, handler: unknown) => handler,
}));

import { onFeedbackReplyRequested } from '../handlers/triggers/onFeedbackReplyRequested';

const run = () => (onFeedbackReplyRequested as unknown as (e: unknown) => Promise<void>)({ params: { feedbackId: 'f1' } });

describe('onFeedbackReplyRequested', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        requestData = { status: 'pending', replyText: ' 답변 ' };
        mockDeliver.mockResolvedValue({ appNotified: true, email: 'sent' });
    });

    it('답변을 보내고 결과를 남기며 원문은 지운다', async () => {
        await run();
        expect(mockDeliver).toHaveBeenCalledWith('f1', '답변');
        expect(mockUpdate).toHaveBeenCalledWith({
            status: 'sent', appNotified: true, email: 'sent', replyText: 'DELETE', finishedAt: 'NOW',
        });
    });

    it('같은 이벤트가 다시 와도 한 번만 보낸다', async () => {
        await run();
        await run();
        expect(mockDeliver).toHaveBeenCalledTimes(1);
    });

    it('발송이 거절되면 이유를 남긴다', async () => {
        mockDeliver.mockRejectedValue(new Error('이미 답변이 발송된 의견입니다.'));
        await run();
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({
            status: 'failed', error: '이미 답변이 발송된 의견입니다.', replyText: 'DELETE',
        }));
    });

    it('보낸 뒤 결과 기록만 실패하면 발송 실패로 바꾸지 않는다', async () => {
        mockUpdate.mockRejectedValueOnce(new Error('unavailable'));
        await expect(run()).rejects.toThrow('unavailable');
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    });

    it('빈 답변은 보내지 않는다', async () => {
        requestData = { status: 'pending', replyText: '  ' };
        await run();
        expect(mockDeliver).not.toHaveBeenCalled();
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    });
});
