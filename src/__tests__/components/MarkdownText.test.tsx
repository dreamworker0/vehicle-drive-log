import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MarkdownText from '@/components/common/MarkdownText';

/** 피드백 질문·답변 표시 — 서식은 살리고, 글 안의 HTML은 실행하지 않는다 */
describe('MarkdownText', () => {
    it('굵게·목록·링크를 그린다', () => {
        const { container } = render(<MarkdownText text={['**중요**', '- 하나', '- 둘', '', '[안내](https://a.kr)'].join('\n')} />);
        expect(container.querySelector('strong')?.textContent).toBe('중요');
        expect(container.querySelectorAll('ul li')).toHaveLength(2);
        const link = screen.getByRole('link', { name: '안내' });
        expect(link).toHaveAttribute('href', 'https://a.kr');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('글 안의 HTML은 글자로만 보인다', () => {
        const { container } = render(<MarkdownText text={'<img src=x onerror="alert(1)"> <script>alert(1)</script>'} />);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('script')).toBeNull();
        expect(container.textContent).toContain('<img src=x');
    });

    it('stopLinkPropagation이면 링크 클릭이 감싼 카드로 올라가지 않는다', () => {
        const onCard = vi.fn();
        // 알림 종의 알림 카드처럼, 눌리면 읽음 처리하는 바깥 요소
        render(
            <div role="button" tabIndex={0} onClick={onCard} onKeyDown={onCard}>
                <MarkdownText text="https://a.kr" stopLinkPropagation />
            </div>,
        );
        fireEvent.click(screen.getByRole('link'));
        expect(onCard).not.toHaveBeenCalled();
    });
});
