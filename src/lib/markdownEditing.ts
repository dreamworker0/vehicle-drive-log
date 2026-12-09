/**
 * 마크다운 서식 단추의 동작 — 글과 선택 범위를 받아 바뀐 글과 새 선택 범위를 돌려준다.
 *
 * 화면(MarkdownEditor)과 떼어 둔 이유: 선택 범위 계산이 틀리기 쉬운 부분이라 순수 함수로 두고
 * 테스트로 고정한다. 문법은 shared/miniMarkdown.ts가 읽는 것만 만든다.
 */

export interface EditResult {
    text: string;
    selectionStart: number;
    selectionEnd: number;
}

/**
 * 선택한 글자를 기호로 감싼다(굵게 `**`, 기울임 `*`, 코드 `` ` ``).
 * 이미 감싸져 있으면 벗긴다. 선택이 없으면 자리표시 글자를 넣고 그것을 선택해 바로 덮어 쓰게 한다.
 */
export function toggleWrap(text: string, start: number, end: number, marker: string, placeholder: string): EditResult {
    const selected = text.slice(start, end);
    const m = marker.length;

    // 선택 바깥에 기호가 붙어 있으면 벗긴다: **[글자]**
    if (start >= m && text.slice(start - m, start) === marker && text.slice(end, end + m) === marker) {
        return {
            text: text.slice(0, start - m) + selected + text.slice(end + m),
            selectionStart: start - m,
            selectionEnd: end - m,
        };
    }
    // 선택 안에 기호까지 들어 있으면 벗긴다: [**글자**]
    if (selected.length >= m * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
        const inner = selected.slice(m, selected.length - m);
        return { text: text.slice(0, start) + inner + text.slice(end), selectionStart: start, selectionEnd: start + inner.length };
    }

    // 선택 앞뒤 공백은 기호 밖으로 뺀다 — '**글자 **'는 굵게로 읽히지 않는다
    const lead = selected.length - selected.trimStart().length;
    const trail = selected.length - selected.trimEnd().length;
    const core = selected.trim() || placeholder;
    const before = text.slice(0, start) + selected.slice(0, lead);
    const after = selected.slice(selected.length - trail) + text.slice(end);
    const coreStart = before.length + m;
    return {
        text: before + marker + core + marker + after,
        selectionStart: coreStart,
        selectionEnd: coreStart + core.length,
    };
}

/** 선택이 걸친 줄 전체의 [시작, 끝) */
function lineRange(text: string, start: number, end: number): [number, number] {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    // 줄 끝에서 선택이 끝나면(다음 줄 맨 앞) 그 다음 줄은 넣지 않는다
    const effectiveEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
    const nl = text.indexOf('\n', effectiveEnd);
    return [lineStart, nl === -1 ? text.length : nl];
}

export type LineStyle = 'heading' | 'bullet' | 'ordered' | 'quote';

const LINE_PREFIX_RE: Record<LineStyle, RegExp> = {
    heading: /^#{1,3}\s+/,
    bullet: /^\s*[-*+]\s+/,
    ordered: /^\s*\d{1,3}[.)]\s+/,
    quote: /^\s*>\s?/,
};

/**
 * 선택이 걸친 줄마다 앞에 기호를 붙인다(제목 `## `, 목록 `- `, 번호 `1. `, 인용 `> `).
 * 모든 줄에 이미 붙어 있으면 뗀다. 번호는 1부터 차례로 매긴다. 다른 줄 기호(목록 → 번호)는 바꿔 단다.
 */
export function toggleLinePrefix(text: string, start: number, end: number, style: LineStyle): EditResult {
    const [from, to] = lineRange(text, start, end);
    const lines = text.slice(from, to).split('\n');
    const re = LINE_PREFIX_RE[style];
    const allHave = lines.every(l => !l.trim() || re.test(l));

    let n = 0;
    const next = lines.map(l => {
        if (allHave) return l.replace(re, '');
        if (!l.trim() && lines.length > 1) return l;
        // 다른 줄 기호가 붙어 있으면 떼고 새로 단다
        const bare = Object.values(LINE_PREFIX_RE).reduce((s, r) => s.replace(r, ''), l);
        n += 1;
        const prefix = style === 'heading' ? '## ' : style === 'bullet' ? '- ' : style === 'ordered' ? `${n}. ` : '> ';
        return prefix + bare;
    }).join('\n');

    const result = text.slice(0, from) + next + text.slice(to);
    // 한 줄에 커서만 있었으면 커서를 줄 끝에 둔다(바로 이어 쓰게). 여러 줄이면 바뀐 줄 전체를 선택한다.
    if (start === end && lines.length === 1) {
        const caret = from + next.length;
        return { text: result, selectionStart: caret, selectionEnd: caret };
    }
    return { text: result, selectionStart: from, selectionEnd: from + next.length };
}

/**
 * 링크를 넣는다. 선택한 글자가 주소면 그것을 주소로, 아니면 글자로 쓴다.
 * 주소 자리(또는 글자 자리)를 선택해 두어 바로 붙여 넣게 한다.
 */
export function insertLink(text: string, start: number, end: number): EditResult {
    const selected = text.slice(start, end).trim();
    const isUrl = /^(https?:\/\/|mailto:)\S+$/i.test(selected);
    if (isUrl) {
        const inserted = `[링크 글자](${selected})`;
        return { text: text.slice(0, start) + inserted + text.slice(end), selectionStart: start + 1, selectionEnd: start + 1 + '링크 글자'.length };
    }
    const label = selected || '링크 글자';
    const inserted = `[${label}](https://)`;
    const urlStart = start + label.length + 3;
    return {
        text: text.slice(0, start) + inserted + text.slice(end),
        selectionStart: urlStart,
        selectionEnd: urlStart + 'https://'.length,
    };
}
