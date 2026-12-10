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

/** pos에서 dir 쪽(-1 = 앞, 1 = 뒤)으로 붙어 있는 별표 개수 */
function starRun(text: string, pos: number, dir: -1 | 1): number {
    let n = 0;
    let i = dir === 1 ? pos : pos - 1;
    while (i >= 0 && i < text.length && text[i] === '*') {
        n++;
        i += dir;
    }
    return n;
}

/**
 * 선택한 글자를 기호로 감싼다(굵게 `**`, 기울임 `*`, 코드 `` ` ``).
 * 이미 감싸져 있으면 벗긴다. 선택이 없으면 자리표시 글자를 넣고 그것을 선택해 바로 덮어 쓰게 한다.
 */
export function toggleWrap(text: string, start: number, end: number, marker: string, placeholder: string): EditResult {
    const selected = text.slice(start, end);
    const m = marker.length;

    if (marker === '*' || marker === '**') {
        // 별표는 하나(기울임)와 둘(굵게)이 같은 글자라, "바깥에 별표가 붙어 있다"만 보면 굵은 글자에
        // [기울임]을 눌렀을 때 굵게의 별표 하나를 떼어 낸다. 붙은 별표 개수로 무엇이 걸려 있는지 본다:
        // 1 = 기울임, 2 = 굵게, 3 = 둘 다. 걸려 있으면 자기 몫만 벗기고, 아니면 감싼다.
        const has = (run: number) => (m === 1 ? run === 1 || run === 3 : run === 2 || run === 3);
        const outer = Math.min(starRun(text, start, -1), starRun(text, end, 1));
        if (has(outer)) {
            return {
                text: text.slice(0, start - m) + selected + text.slice(end + m),
                selectionStart: start - m,
                selectionEnd: end - m,
            };
        }
        const innerRun = Math.min(starRun(selected, 0, 1), starRun(selected, selected.length, -1));
        if (outer === 0 && selected.length > innerRun * 2 && has(innerRun)) {
            const inner = selected.slice(m, selected.length - m);
            return { text: text.slice(0, start) + inner + text.slice(end), selectionStart: start, selectionEnd: start + inner.length };
        }
        // 선택 안에 다른 별표 서식이 통째로 들어 있으면 그 바깥에 감싼다: [**굵게**] + 기울임 → ***굵게***
        if (outer === 0 && innerRun > 0 && selected.length > innerRun * 2) {
            return {
                text: text.slice(0, start) + marker + selected + marker + text.slice(end),
                selectionStart: start + m + innerRun,
                selectionEnd: end + m - innerRun,
            };
        }
    } else {
        // 선택 바깥에 기호가 붙어 있으면 벗긴다: `[글자]`
        if (start >= m && text.slice(start - m, start) === marker && text.slice(end, end + m) === marker) {
            return {
                text: text.slice(0, start - m) + selected + text.slice(end + m),
                selectionStart: start - m,
                selectionEnd: end - m,
            };
        }
        // 선택 안에 기호까지 들어 있으면 벗긴다: [`글자`]
        if (selected.length >= m * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
            const inner = selected.slice(m, selected.length - m);
            return { text: text.slice(0, start) + inner + text.slice(end), selectionStart: start, selectionEnd: start + inner.length };
        }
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
    // start가 0이면 lastIndexOf(…, -1)이 0번 자리의 줄바꿈을 찾아 다음 줄로 넘어간다 — 맨 앞은 0이다
    const lineStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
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
    // 떼기는 글이 있는 줄이 하나라도 있고 그 줄들에 모두 기호가 있을 때만이다. 빈 줄 하나뿐이면
    // (빈 칸에서 새 목록을 시작) 붙이는 쪽이다 — 아니면 단추가 아무 일도 하지 않는다.
    const allHave = lines.some(l => l.trim()) && lines.every(l => !l.trim() || re.test(l));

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
