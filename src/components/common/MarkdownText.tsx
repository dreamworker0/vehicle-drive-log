import { Fragment, type MouseEvent, type ReactNode } from 'react';
import { parseMarkdown, type MdInline } from '../../lib/miniMarkdown';

/**
 * 마크다운 글 표시 — 피드백 질문·답변(운영자 화면)과 답변 알림(직원 종 모양)에 쓴다.
 *
 * 해석은 shared/miniMarkdown.ts가 하고, 여기서는 구조를 React 요소로만 옮긴다. 글자는 전부
 * 텍스트 노드로 들어가므로(dangerouslySetInnerHTML 없음) 직원이 쓴 질문에 HTML이 섞여도 실행되지 않는다.
 */
interface MarkdownTextProps {
    text: string;
    /** 'xs'는 알림 목록처럼 좁은 곳 */
    size?: 'sm' | 'xs';
    className?: string;
    /** 링크를 눌러도 감싼 카드의 클릭(알림 읽음 처리 등)이 함께 일어나지 않게 */
    stopLinkPropagation?: boolean;
}

const stop = (e: MouseEvent) => e.stopPropagation();

function renderInline(nodes: MdInline[], stopLink: boolean): ReactNode[] {
    return nodes.map((n, i) => {
        switch (n.type) {
            case 'text': return <Fragment key={i}>{n.text}</Fragment>;
            case 'strong': return <strong key={i} className="font-semibold text-surface-800 dark:text-surface-100">{renderInline(n.children, stopLink)}</strong>;
            case 'em': return <em key={i}>{renderInline(n.children, stopLink)}</em>;
            case 'code': return <code key={i} className="px-1 py-0.5 rounded bg-surface-100 dark:bg-surface-700 font-mono text-[0.9em]">{n.text}</code>;
            case 'link': return (
                <a
                    key={i}
                    href={n.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary-500 hover:text-primary-600 dark:text-primary-400 dark:hover:text-primary-300 underline break-all"
                    onClick={stopLink ? stop : undefined}
                >
                    {renderInline(n.children, stopLink)}
                </a>
            );
        }
    });
}

function withBreaks(lines: MdInline[][], stopLink: boolean): ReactNode[] {
    return lines.map((line, i) => (
        <Fragment key={i}>
            {i > 0 && <br />}
            {renderInline(line, stopLink)}
        </Fragment>
    ));
}

export default function MarkdownText({ text, size = 'sm', className = '', stopLinkPropagation = false }: MarkdownTextProps) {
    const blocks = parseMarkdown(text);
    const gap = size === 'xs' ? 'space-y-1' : 'space-y-2';
    const heading = size === 'xs' ? ['text-sm', 'text-sm', 'text-xs'] : ['text-base', 'text-base', 'text-sm'];

    return (
        <div className={`break-words ${gap} ${className}`}>
            {blocks.map((b, i) => {
                switch (b.type) {
                    case 'paragraph':
                        // 겹친 공백·줄 앞 들여쓰기를 살린다(예전 whitespace-pre-wrap 표시와 같게). 줄바꿈은 <br>이 맡는다
                        return <p key={i} className="whitespace-pre-wrap">{withBreaks(b.lines, stopLinkPropagation)}</p>;
                    case 'heading':
                        return <p key={i} className={`${heading[b.level - 1]} font-bold text-surface-800 dark:text-surface-100`}>{renderInline(b.children, stopLinkPropagation)}</p>;
                    case 'quote':
                        return <blockquote key={i} className="whitespace-pre-wrap pl-3 border-l-2 border-surface-300 dark:border-surface-600 text-surface-500 dark:text-surface-400">{withBreaks(b.lines, stopLinkPropagation)}</blockquote>;
                    case 'list': {
                        const items = b.items.map((it, k) => <li key={k}>{renderInline(it, stopLinkPropagation)}</li>);
                        return b.ordered
                            ? <ol key={i} start={b.start} className="list-decimal pl-5 space-y-0.5">{items}</ol>
                            : <ul key={i} className="list-disc pl-5 space-y-0.5">{items}</ul>;
                    }
                    case 'hr':
                        return <hr key={i} className="border-surface-200 dark:border-surface-600" />;
                }
            })}
        </div>
    );
}
