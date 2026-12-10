import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import MarkdownText from './MarkdownText';
import { toggleWrap, toggleLinePrefix, insertLink, type EditResult } from '../../lib/markdownEditing';

/**
 * 마크다운 입력 칸 — 서식 단추 줄 + [쓰기]/[미리보기] 탭 (GitHub 댓글 칸과 같은 방식)
 *
 * 워드처럼 바로 보이는 편집기(WYSIWYG)는 쓰지 않는다. 라이브러리가 무겁고, 그 편집기가 만드는
 * 마크다운이 shared/miniMarkdown.ts의 해석과 어긋날 수 있다. 단추는 기호를 대신 쳐 줄 뿐이고,
 * 미리보기는 직원 알림·운영자 화면과 같은 MarkdownText로 그린다.
 *
 * 단축키: Ctrl/⌘+B 굵게, Ctrl/⌘+I 기울임, Ctrl/⌘+K 링크.
 */
interface MarkdownEditorProps {
    id: string;
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** 칸 아래 안내문 등의 id — textarea의 aria-describedby */
    describedBy?: string;
    textareaClassName?: string;
}

type Action = (text: string, start: number, end: number) => EditResult;

interface ToolButton {
    key: string;
    label: string;
    /** 단추에 보이는 글자 */
    glyph: string;
    glyphClass?: string;
    action: Action;
}

const TOOLS: ToolButton[] = [
    { key: 'bold', label: '굵게 (Ctrl+B)', glyph: 'B', glyphClass: 'font-bold', action: (t, s, e) => toggleWrap(t, s, e, '**', '굵은 글자') },
    { key: 'italic', label: '기울임 (Ctrl+I)', glyph: 'I', glyphClass: 'italic font-serif', action: (t, s, e) => toggleWrap(t, s, e, '*', '기울인 글자') },
    { key: 'heading', label: '제목', glyph: 'H', glyphClass: 'font-bold', action: (t, s, e) => toggleLinePrefix(t, s, e, 'heading') },
    { key: 'bullet', label: '목록', glyph: '•', glyphClass: 'text-lg leading-none', action: (t, s, e) => toggleLinePrefix(t, s, e, 'bullet') },
    { key: 'ordered', label: '번호 목록', glyph: '1.', action: (t, s, e) => toggleLinePrefix(t, s, e, 'ordered') },
    { key: 'quote', label: '인용', glyph: '❝', action: (t, s, e) => toggleLinePrefix(t, s, e, 'quote') },
    { key: 'code', label: '코드', glyph: '</>', glyphClass: 'font-mono text-xs', action: (t, s, e) => toggleWrap(t, s, e, '`', '코드') },
    { key: 'link', label: '링크 (Ctrl+K)', glyph: '🔗', action: insertLink },
];

const SHORTCUTS: Record<string, string> = { b: 'bold', i: 'italic', k: 'link' };

/**
 * 바뀐 부분만 브라우저 편집 명령으로 갈아 끼운다. 값을 통째로 바꾸면(React 상태) 되돌리기(Ctrl+Z) 기록에
 * 남지 않아, 서식을 잘못 넣고 되돌리면 그 전 타이핑까지 사라진다. 편집 명령은 사용자가 친 것처럼
 * 기록되고 input 이벤트를 내므로 onChange도 그대로 불린다.
 * execCommand는 표준에서 "낡음"으로 표시됐지만 textarea 되돌리기 기록에 넣는 방법이 이것뿐이고 주요 브라우저가
 * 모두 지원한다. 없거나 실패하면(결과가 기대와 다르면) false를 돌려주고, 부르는 쪽이 값을 바로 바꾼다.
 */
function replaceKeepingUndo(el: HTMLTextAreaElement, before: string, after: string): boolean {
    if (typeof document.execCommand !== 'function') return false;
    const max = Math.min(before.length, after.length);
    let head = 0;
    while (head < max && before[head] === after[head]) head++;
    let tail = 0;
    while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    const insert = after.slice(head, after.length - tail);
    el.focus();
    el.setSelectionRange(head, before.length - tail);
    let ok: boolean;
    try {
        ok = insert ? document.execCommand('insertText', false, insert) : document.execCommand('delete');
    } catch {
        ok = false;
    }
    return ok && el.value === after;
}

export default function MarkdownEditor({ id, value, onChange, placeholder, describedBy, textareaClassName = '' }: MarkdownEditorProps) {
    const [mode, setMode] = useState<'write' | 'preview'>('write');
    const ref = useRef<HTMLTextAreaElement>(null);
    // 단추로 글을 바꾼 뒤 되돌릴 선택 범위 — 값이 다시 그려진 다음에 걸어야 한다
    const pendingSelection = useRef<[number, number] | null>(null);

    useLayoutEffect(() => {
        const sel = pendingSelection.current;
        const el = ref.current;
        if (!sel || !el) return;
        pendingSelection.current = null;
        el.focus();
        el.setSelectionRange(sel[0], sel[1]);
    }, [value]);

    const apply = (action: Action) => {
        const el = ref.current;
        if (!el) return;
        const result = action(value, el.selectionStart, el.selectionEnd);
        // 글이 그대로면 다시 그려지지 않아 위 레이아웃 이펙트가 돌지 않는다. 그때 걸어 둔 선택은
        // 다음 입력 때 커서를 옛 자리로 끌어가므로, 바로 걸고 끝낸다.
        if (result.text === value) {
            el.focus();
            el.setSelectionRange(result.selectionStart, result.selectionEnd);
            return;
        }
        pendingSelection.current = [result.selectionStart, result.selectionEnd];
        if (!replaceKeepingUndo(el, value, result.text)) onChange(result.text);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const toolKey = SHORTCUTS[e.key.toLowerCase()];
        const tool = toolKey && TOOLS.find(t => t.key === toolKey);
        if (!tool) return;
        e.preventDefault();
        apply(tool.action);
    };

    const tabClass = (active: boolean) =>
        `px-3 py-1.5 min-h-[36px] rounded-lg text-sm font-medium transition-colors ${active
            ? 'bg-white dark:bg-surface-700 text-surface-800 dark:text-surface-100 shadow-sm'
            : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'}`;

    return (
        <div className="rounded-xl border border-surface-200 dark:border-surface-600 bg-white dark:bg-surface-700 focus-within:ring-2 focus-within:ring-primary-300 dark:focus-within:ring-primary-700 transition-all">
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 border-b border-surface-200 dark:border-surface-600 bg-surface-50 dark:bg-surface-800/60 rounded-t-xl">
                <div className="flex gap-1 p-0.5 rounded-lg bg-surface-100 dark:bg-surface-800">
                    <button type="button" aria-pressed={mode === 'write'} onClick={() => setMode('write')} className={tabClass(mode === 'write')}>
                        쓰기
                    </button>
                    <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')} className={tabClass(mode === 'preview')}>
                        미리보기
                    </button>
                </div>
                {mode === 'write' && (
                    <div className="flex flex-wrap gap-0.5" role="toolbar" aria-label="서식">
                        {TOOLS.map(t => (
                            <button
                                key={t.key}
                                type="button"
                                title={t.label}
                                aria-label={t.label}
                                // 단추를 눌러도 입력 칸의 선택이 풀리지 않게 한다
                                onMouseDown={e => e.preventDefault()}
                                onClick={() => apply(t.action)}
                                className="min-w-[36px] min-h-[36px] px-2 rounded-lg text-sm text-surface-600 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
                            >
                                <span aria-hidden="true" className={t.glyphClass}>{t.glyph}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {mode === 'write' ? (
                <textarea
                    id={id}
                    ref={ref}
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder={placeholder}
                    aria-describedby={describedBy}
                    className={`block w-full p-3 rounded-b-xl bg-transparent border-0 focus:ring-0 focus:outline-none resize-y text-sm md:text-base text-surface-700 dark:text-surface-300 ${textareaClassName}`}
                />
            ) : (
                <div className="p-3 min-h-[200px]" aria-live="polite">
                    {value.trim()
                        ? <MarkdownText text={value} className="text-sm md:text-base text-surface-700 dark:text-surface-300" />
                        : <p className="text-sm text-surface-400 dark:text-surface-500">미리 볼 내용이 없어요.</p>}
                </div>
            )}
        </div>
    );
}
