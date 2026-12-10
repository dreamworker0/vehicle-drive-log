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

    // 건의 글은 예전에 whitespace-pre-wrap으로 보였다. 마크다운으로 그리면서 겹친 공백·줄 앞 들여쓰기가
    // 하나로 뭉개지면, 표처럼 줄을 맞춰 쓴 글이 흐트러진다.
    it('문단·인용 안의 겹친 공백과 줄 앞 들여쓰기를 살린다', () => {
        const { container } = render(<MarkdownText text={'이름    전화\n  들여쓴 줄\n\n> 인용  두칸'} />);
        const p = container.querySelector('p')!;
        expect(p.textContent).toBe('이름    전화  들여쓴 줄');
        expect(p.className).toContain('whitespace-pre-wrap');
        expect(container.querySelector('blockquote')!.className).toContain('whitespace-pre-wrap');
    });

    it('링크 글자가 주소여도 a 안에 a가 생기지 않는다', () => {
        const { container } = render(<MarkdownText text="[https://a.kr](https://b.kr)" />);
        const links = container.querySelectorAll('a');
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveAttribute('href', 'https://b.kr');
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
