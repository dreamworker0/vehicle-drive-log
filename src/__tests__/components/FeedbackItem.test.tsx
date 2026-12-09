import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import FeedbackItem from '@/components/superAdmin/FeedbackItem';
import type { Feedback } from '@/types';

/**
 * 의견 관리 — 답변은 시스템 관리자가 직접 쓴다.
 * AI 답변 초안은 2026-10-16 운영자 요청으로 없앴다. 그 전에 만들어진 문서에 남은 aiDraft도
 * 답변 칸에 채우지 않는다.
 */
const baseProps = {
    expandedId: 'fb1',
    orgNames: {},
    copiedMessage: null,
    sendingReply: null,
    replyError: null,
    onToggleExpand: vi.fn(),
    onToggleResolve: vi.fn(),
    onSetDeleteTarget: vi.fn(),
    onSetSelectedImage: vi.fn(),
    onCopyMessage: vi.fn(),
    onSendReply: vi.fn(),
};

// 옛 문서 모양 — 타입에서 뺀 aiDraft가 데이터에는 남아 있을 수 있다
const legacyFeedback = {
    id: 'fb1',
    authorUid: 'u1',
    content: '',
    message: '수정 후 목록으로 돌아오면 좋겠어요',
    status: 'unread',
    aiDraft: '안녕하세요. 김종원입니다. 초안은 인공지능이 작성합니다.',
} as unknown as Feedback;

describe('FeedbackItem — 답변 작성', () => {
    it('AI 답변 초안 영역 없이 빈 답변 칸을 보여 준다(옛 aiDraft도 채우지 않는다)', () => {
        render(<FeedbackItem {...baseProps} fb={legacyFeedback} />);

        expect(screen.queryByText(/AI 답변 초안/)).toBeNull();
        expect(screen.queryByText('새로 생성')).toBeNull();
        const textarea = screen.getByLabelText(/답변 작성/) as HTMLTextAreaElement;
        expect(textarea.value).toBe('');
        expect(screen.getByRole('button', { name: /답변 발송/ })).toBeDisabled();
    });

    it('직접 쓴 답변을 발송한다', () => {
        const onSendReply = vi.fn();
        render(<FeedbackItem {...baseProps} onSendReply={onSendReply} fb={legacyFeedback} />);

        fireEvent.change(screen.getByLabelText(/답변 작성/), { target: { value: '반영했습니다.' } });
        fireEvent.click(screen.getByRole('button', { name: /답변 발송/ }));

        expect(onSendReply).toHaveBeenCalledWith('fb1', '반영했습니다.');
    });
});

describe('FeedbackItem — 마크다운', () => {
    it('질문을 마크다운으로 그리고, 요약 줄에는 기호 없이 보인다', () => {
        const fb = { ...legacyFeedback, message: ['**급해요**', '- 예약 화면'].join('\n') } as Feedback;
        const { container } = render(<FeedbackItem {...baseProps} fb={fb} />);
        expect(container.querySelector('strong')?.textContent).toBe('급해요');
        expect(container.querySelector('ul li')?.textContent).toBe('예약 화면');
        // 요약 줄은 기호를 걷은 글자 (답변 칸 아래 안내문에는 **굵게** 예시가 있어 전체 글로는 보지 않는다)
        expect(container.textContent).not.toContain('**급해요');
        expect(container.textContent).toContain('• 예약 화면');
    });

    it('답변 칸에 서식 단추가 있고, [미리보기]에서 직원에게 보일 모습을 보여 준다', () => {
        render(<FeedbackItem {...baseProps} fb={legacyFeedback} />);
        expect(screen.getByRole('toolbar', { name: '서식' })).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText(/답변 작성/), { target: { value: '**반영했습니다.**' } });
        fireEvent.click(screen.getByRole('button', { name: '미리보기' }));
        expect(screen.getByText('반영했습니다.').tagName).toBe('STRONG');
        // 미리 보는 동안에도 발송할 수 있다
        expect(screen.getByRole('button', { name: /답변 발송/ })).toBeEnabled();
    });

    it('발송된 답변을 마크다운으로 그린다', () => {
        const fb = { ...legacyFeedback, status: 'resolved', reply: ['1. 첫째', '2. 둘째'].join('\n') } as Feedback;
        const { container } = render(<FeedbackItem {...baseProps} fb={fb} />);
        expect(container.querySelectorAll('ol li')).toHaveLength(2);
    });
});
