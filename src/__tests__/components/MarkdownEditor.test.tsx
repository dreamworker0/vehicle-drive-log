import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import MarkdownEditor from '@/components/common/MarkdownEditor';

/** 서식 단추 줄 + 입력 칸·미리보기 나란히 */
function Harness({ initial = '' }: { initial?: string }) {
    const [value, setValue] = useState(initial);
    return (
        <>
            <label htmlFor="ed">답변</label>
            <MarkdownEditor id="ed" value={value} onChange={setValue} />
        </>
    );
}

const textarea = () => screen.getByLabelText('답변') as HTMLTextAreaElement;

describe('MarkdownEditor', () => {
    it('글자를 고르고 [굵게]를 누르면 감싸고, 그 글자를 계속 선택해 둔다', () => {
        render(<Harness initial="반영했습니다" />);
        const el = textarea();
        el.setSelectionRange(0, 2);
        fireEvent.click(screen.getByRole('button', { name: /굵게/ }));
        expect(el.value).toBe('**반영**했습니다');
        expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('반영');
    });

    it('[목록]은 커서가 있는 줄 앞에 기호를 붙인다', () => {
        render(<Harness initial="첫째" />);
        textarea().setSelectionRange(0, 0);
        fireEvent.click(screen.getByRole('button', { name: '목록' }));
        expect(textarea().value).toBe('- 첫째');
    });

    it('Ctrl+B 단축키로도 굵게가 된다', () => {
        render(<Harness initial="가나" />);
        const el = textarea();
        el.setSelectionRange(0, 2);
        fireEvent.keyDown(el, { key: 'b', ctrlKey: true });
        expect(el.value).toBe('**가나**');
    });

    it('입력 칸과 미리보기가 함께 보이고, 탭 없이 서식대로 그려진다', () => {
        render(<Harness initial={'**중요**\n- 하나'} />);
        const preview = screen.getByRole('region', { name: '미리보기' });
        expect(within(preview).getByText('중요').tagName).toBe('STRONG');
        expect(screen.getByRole('toolbar')).toBeInTheDocument();
        expect(textarea().value).toBe('**중요**\n- 하나');
        expect(screen.queryByRole('button', { name: '미리보기' })).toBeNull();
    });

    it('글을 고치면 미리보기도 따라 바뀐다', () => {
        render(<Harness initial="처음" />);
        fireEvent.change(textarea(), { target: { value: '*바뀜*' } });
        const preview = screen.getByRole('region', { name: '미리보기' });
        expect(within(preview).getByText('바뀜').tagName).toBe('EM');
    });

    it('빈 글이면 미리보기에 안내가 뜬다', () => {
        render(<Harness />);
        expect(screen.getByText('입력하면 여기에 바로 보여요.')).toBeInTheDocument();
    });

    it('빈 칸에서 [목록]을 누르면 기호가 붙고 커서가 그 뒤에 온다', () => {
        render(<Harness />);
        const el = textarea();
        el.setSelectionRange(0, 0);
        fireEvent.click(screen.getByRole('button', { name: '목록' }));
        expect(el.value).toBe('- ');
        expect([el.selectionStart, el.selectionEnd]).toEqual([2, 2]);
    });

    it('단추가 글을 바꾸지 않았을 때 남은 선택 범위가 다음 입력에서 커서를 끌어가지 않는다', () => {
        // 빈 줄만 고른 채 [목록] — 붙일 줄이 없어 글이 그대로다
        render(<Harness initial={'가\n\n\n나'} />);
        const el = textarea();
        el.setSelectionRange(2, 4);
        fireEvent.click(screen.getByRole('button', { name: '목록' }));
        expect(el.value).toBe('가\n\n\n나');

        // 이어서 글을 치면 커서는 친 자리(끝)에 있어야 한다 — 옛 선택으로 튀면 안 된다
        fireEvent.change(el, { target: { value: '가\n\n\n나다' } });
        expect(el.value).toBe('가\n\n\n나다');
        expect([el.selectionStart, el.selectionEnd]).toEqual([6, 6]);
    });

    describe('되돌리기(Ctrl+Z) 기록', () => {
        // jsdom에는 편집 명령이 없다 — 브라우저처럼 선택 범위를 갈아 끼우고 input 이벤트를 내는 가짜를 둔다
        const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        let exec: ReturnType<typeof vi.fn>;
        beforeEach(() => {
            exec = vi.fn((cmd: string, _ui?: boolean, arg?: string) => {
                const el = document.activeElement as HTMLTextAreaElement;
                const insert = cmd === 'insertText' ? arg ?? '' : '';
                const at = el.selectionStart;
                valueSetter.call(el, el.value.slice(0, at) + insert + el.value.slice(el.selectionEnd));
                el.setSelectionRange(at + insert.length, at + insert.length);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                return true;
            });
            Object.defineProperty(document, 'execCommand', { value: exec, configurable: true, writable: true });
        });
        afterEach(() => {
            delete (document as { execCommand?: unknown }).execCommand;
        });

        // 값을 통째로 바꾸면(React 상태) 브라우저 되돌리기 기록에 남지 않아, 서식을 잘못 넣고 Ctrl+Z를
        // 누르면 그 전 타이핑까지 사라진다. 편집 명령으로 바뀐 부분만 갈아 끼워야 기록에 남는다.
        it('서식 단추는 바뀐 부분만 편집 명령으로 갈아 끼운다', () => {
            render(<Harness initial="반영했습니다" />);
            const el = textarea();
            el.setSelectionRange(0, 2);
            fireEvent.click(screen.getByRole('button', { name: /굵게/ }));
            expect(exec).toHaveBeenCalledWith('insertText', false, '**반영**');
            expect(el.value).toBe('**반영**했습니다');
            expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('반영');
        });

        it('기호를 벗기는 것도 편집 명령으로 한다', () => {
            render(<Harness initial="**반영**했" />);
            const el = textarea();
            el.setSelectionRange(2, 4);
            fireEvent.click(screen.getByRole('button', { name: /굵게/ }));
            expect(exec).toHaveBeenCalled();
            expect(el.value).toBe('반영했');
            expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('반영');
        });

        it('편집 명령이 실패하면 예전처럼 값을 바로 바꾼다', () => {
            exec.mockImplementation(() => false);
            render(<Harness initial="가나" />);
            const el = textarea();
            el.setSelectionRange(0, 2);
            fireEvent.click(screen.getByRole('button', { name: /기울임/ }));
            expect(el.value).toBe('*가나*');
        });
    });
});
