/**
 * 작은 마크다운 해석기 — 피드백 질문·답변 표시용
 *
 * 운영자 화면·직원 앱 알림(프론트)과 답변 이메일·푸시(Cloud Functions)가 **같은 해석**을 쓰도록
 * 여기 하나만 둔다. 화면마다 따로 해석하면 앱에서는 목록인데 메일에서는 별표가 보이는 식으로 어긋난다.
 *
 * 외부 라이브러리(react-markdown 등)를 쓰지 않는 이유:
 *  - 앱 번들 예산이 빠듯하고, 서버 이메일 쪽에도 같은 것을 따로 들여야 한다.
 *  - 필요한 문법은 몇 가지뿐이다.
 *
 * 지원: 문단·줄바꿈 / # 제목(1~3) / -·*·+ 목록 / 1. 번호 목록 / > 인용 / --- 구분선 /
 *       **굵게** / *기울임* / `코드` / [글자](주소) / 맨 주소 자동 링크
 *
 * **HTML은 해석하지 않는다.** 결과는 문자열이 아니라 구조(AST)이고, 그리는 쪽이 글자를 글자로만
 * 넣는다(React는 자동 이스케이프, 이메일은 renderMarkdownEmailHtml이 이스케이프). 직원이 쓴 질문을
 * 그대로 그려도 스크립트가 끼어들 수 없다. 링크는 http·https·mailto만 링크로 만든다.
 */

export type MdInline =
    | { type: 'text'; text: string }
    | { type: 'strong'; children: MdInline[] }
    | { type: 'em'; children: MdInline[] }
    | { type: 'code'; text: string }
    | { type: 'link'; href: string; children: MdInline[] };

export type MdBlock =
    | { type: 'paragraph'; lines: MdInline[][] }
    | { type: 'heading'; level: 1 | 2 | 3; children: MdInline[] }
    | { type: 'list'; ordered: boolean; start: number; items: MdInline[][] }
    | { type: 'quote'; lines: MdInline[][] }
    | { type: 'hr' };

const HEADING_RE = /^(#{1,3})\s+(.*)$/;
const BULLET_RE = /^\s*[-*+]\s+(.*)$/;
const ORDERED_RE = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;

/** 링크로 만들어도 되는 주소인가 — javascript: 같은 것은 글자로 남긴다 */
export function isSafeHref(href: string): boolean {
    return /^(https?:\/\/|mailto:)/i.test(href.trim());
}

// ── 인라인 ──
//
// 정규식을 매번 남은 글 처음부터 돌리면, 닫히지 않은 기호(**, `, [)가 많은 긴 줄에서 시작점마다 줄 끝까지
// 다시 훑어 시간이 글 길이의 제곱으로 는다(한 줄 2만 자에 1초 넘게 멈췄다 — 답변은 길이 제한이 없다).
// 그래서 (1) 기호별 "다음 위치" 표를 한 번 만들어 두고 한 번 훑어 찾으며, (2) 종류별로 찾은 자리를 기억해
// 그 자리를 지나칠 때만 다시 찾는다. 규칙(어디서 무엇이 맞는가)은 예전 정규식과 같다.

interface InlineMatch {
    index: number;
    length: number;
    node: MdInline;
}

/** 맨 주소 — 끝에 붙은 문장부호(.,)!?)는 주소에서 뺀다 */
const URL_RE = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/g;

const WS_RE = /\s/;
const isWs = (c: string | undefined) => c !== undefined && WS_RE.test(c);
/** 서식이 될 수 있는 글자가 하나도 없으면 표를 만들 것도 없이 글자 그대로다 */
const MAYBE_INLINE_RE = /[*`[]|https?:\/\//;

/** table[k] = k 이상에서 pred가 참인 첫 자리(없으면 글 길이) */
function nextTable(text: string, pred: (c: string, k: number) => boolean): Int32Array {
    const n = text.length;
    const t = new Int32Array(n + 2).fill(n);
    for (let k = n - 1; k >= 0; k--) t[k] = pred(text[k], k) ? k : t[k + 1];
    return t;
}

class InlineScanner {
    readonly n: number;
    // 기호별 "다음 위치" 표 — 쓰는 것만 처음 쓸 때 만든다(짧은 글을 수없이 읽으므로)
    private tables = new Map<string, Int32Array>();

    constructor(private readonly text: string) {
        this.n = text.length;
    }

    private table(key: string, pred: (c: string, k: number) => boolean): Int32Array {
        let t = this.tables.get(key);
        if (!t) {
            t = nextTable(this.text, pred);
            this.tables.set(key, t);
        }
        return t;
    }

    private get star() { return this.table('star', c => c === '*'); }
    private get tick() { return this.table('tick', c => c === '`'); }
    private get open() { return this.table('open', c => c === '['); }
    private get close() { return this.table('close', c => c === ']'); }
    private get nl() { return this.table('nl', c => c === '\n'); }
    /** ')' 또는 공백 — 링크 주소가 끝나는 자리 */
    private get stop() { return this.table('stop', c => c === ')' || isWs(c)); }
    /** 굵게를 닫을 수 있는 '**' — 바로 앞 글자가 공백이 아니다 */
    private get strongClose() {
        const text = this.text;
        return this.table('strongClose', (c, k) => c === '*' && text[k + 1] === '*' && k > 0 && !isWs(text[k - 1]));
    }

    /** `코드` — 비어 있지 않고 줄을 넘지 않는다 */
    code(from: number): InlineMatch | null {
        const { text, n } = this;
        let i = this.tick[from];
        while (i < n) {
            const j = this.tick[i + 1];
            if (j >= n) return null;
            if (j > i + 1 && this.nl[i + 1] >= j) {
                return { index: i, length: j - i + 1, node: { type: 'code', text: text.slice(i + 1, j) } };
            }
            i = j;
        }
        return null;
    }

    /** [글자](주소) — 글자는 첫 ']'까지(줄을 넘지 않음), 주소는 ')'나 공백까지 */
    link(from: number): InlineMatch | null {
        const { text, n } = this;
        let i = this.open[from];
        while (i < n) {
            const j = this.close[i + 1];
            if (j >= n) return null;
            if (j > i + 1 && this.nl[i + 1] >= j && text[j + 1] === '(') {
                const h = j + 2;
                const k = this.stop[h];
                if (k < n && k > h && text[k] === ')') {
                    const label = text.slice(i + 1, j);
                    const href = text.slice(h, k);
                    const raw = text.slice(i, k + 1);
                    return isSafeHref(href)
                        ? { index: i, length: raw.length, node: { type: 'link', href, children: parseInline(label, false) } }
                        // 안전하지 않은 주소는 글자 그대로 둔다(대괄호까지) — 무엇을 적었는지는 보이게
                        : { index: i, length: raw.length, node: { type: 'text', text: raw } };
                }
            }
            i = this.open[i + 1];
        }
        return null;
    }

    /** ***굵은 기울임*** — 별표 셋으로 열고 닫는다(안쪽에 별표 없음) */
    triple(from: number, allowLinks: boolean, atPos: boolean): InlineMatch | null {
        const { text, n } = this;
        const tryAt = (i: number): InlineMatch | null => {
            if (text[i + 1] !== '*' || text[i + 2] !== '*' || text[i + 3] === '*' || isWs(text[i + 3]) || i + 3 >= n) return null;
            const e = this.star[i + 3];
            if (e >= n || this.nl[i + 3] < e || isWs(text[e - 1])) return null;
            if (text[e + 1] !== '*' || text[e + 2] !== '*' || text[e + 3] === '*') return null;
            const inner = parseInline(text.slice(i + 3, e), allowLinks);
            return { index: i, length: e + 3 - i, node: { type: 'strong', children: [{ type: 'em', children: inner }] } };
        };
        if (atPos) return text[from] === '*' ? tryAt(from) : null;
        for (let i = this.star[from]; i < n; i = this.star[i + 1]) {
            if (i > 0 && text[i - 1] === '*') continue;
            const m = tryAt(i);
            if (m) return m;
        }
        return null;
    }

    /** **굵게** — 여는 '**' 뒤는 공백이 아니고, 닫는 '**' 앞도 공백이 아니다(가장 가까운 것) */
    strong(from: number, allowLinks: boolean): InlineMatch | null {
        const { text, n } = this;
        for (let i = this.star[from]; i < n; i = this.star[i + 1]) {
            if (text[i + 1] !== '*' || i + 2 >= n || isWs(text[i + 2])) continue;
            const c = this.strongClose[i + 3];
            if (c >= n) return null;
            if (this.nl[i + 2] < c) continue;
            return { index: i, length: c + 2 - i, node: { type: 'strong', children: parseInline(text.slice(i + 2, c), allowLinks) } };
        }
        return null;
    }

    /**
     * *기울임* — 별표 하나. 여는 별표 앞은 별표가 아니고(줄 처음은 된다), 뒤는 공백·별표가 아니다.
     * 안쪽에 별표가 없으므로 닫는 별표는 다음 별표다. 그 뒤에 별표가 또 붙으면 기울임이 아니다.
     */
    em(from: number, allowLinks: boolean, atPos: boolean): InlineMatch | null {
        const { text, n } = this;
        const tryAt = (s: number): InlineMatch | null => {
            const next = text[s + 1];
            if (next === undefined || next === '*' || isWs(next)) return null;
            const e = this.star[s + 1];
            if (e >= n || this.nl[s + 1] < e || isWs(text[e - 1]) || text[e + 1] === '*') return null;
            return { index: s, length: e - s + 1, node: { type: 'em', children: parseInline(text.slice(s + 1, e), allowLinks) } };
        };
        if (atPos) return text[from] === '*' ? tryAt(from) : null;
        for (let s = this.star[from]; s < n; s = this.star[s + 1]) {
            if (s > 0 && text[s - 1] === '*') continue;
            const m = tryAt(s);
            if (m) return m;
            // 닫을 별표가 아예 없으면 뒤에서도 없다
            if (this.star[s + 1] >= n) return null;
        }
        return null;
    }

    url(from: number): InlineMatch | null {
        URL_RE.lastIndex = from;
        const m = URL_RE.exec(this.text);
        return m ? { index: m.index, length: m[0].length, node: { type: 'link', href: m[0], children: [{ type: 'text', text: m[0] }] } } : null;
    }
}

type Kind = 'code' | 'link' | 'triple' | 'strong' | 'em' | 'url';
/** 같은 자리에서 시작하면 이 순서가 이긴다 */
const KINDS: Kind[] = ['code', 'link', 'triple', 'strong', 'em', 'url'];

/**
 * allowLinks=false는 링크 글자 안을 읽을 때다. 거기서 다시 링크(맨 주소 포함)를 만들면 a 안에 a가 들어가고,
 * `[https://a.kr](https://b.kr)`처럼 보이는 주소와 실제로 가는 주소가 다른 위장 링크가 된다.
 */
export function parseInline(text: string, allowLinks = true): MdInline[] {
    if (!text) return [];
    if (!MAYBE_INLINE_RE.test(text)) return [{ type: 'text', text }];
    const out: MdInline[] = [];
    const sc = new InlineScanner(text);
    const n = sc.n;
    // 종류별로 찾아 둔 다음 자리. undefined = 아직 안 찾음, null = 더 없음
    const cache = new Map<Kind, InlineMatch | null>();
    const find = (kind: Kind, pos: number): InlineMatch | null => {
        switch (kind) {
            case 'code': return sc.code(pos);
            case 'link': return allowLinks ? sc.link(pos) : null;
            case 'triple': return sc.triple(pos, allowLinks, false);
            case 'strong': return sc.strong(pos, allowLinks);
            case 'em': return sc.em(pos, allowLinks, false);
            case 'url': return allowLinks ? sc.url(pos) : null;
        }
    };

    let pos = 0;
    while (pos < n) {
        let best: InlineMatch | null = null;
        for (const kind of KINDS) {
            let m = cache.get(kind);
            if (m === undefined || (m !== null && m.index < pos)) {
                m = find(kind, pos);
                cache.set(kind, m);
            }
            // 기울임·굵은 기울임은 "바로 앞이 별표가 아님"이 조건인데, 남은 글의 맨 앞은 앞 글자와 상관없이
            // 시작할 수 있다(예: **굵게** 바로 뒤의 *기울임*). 그 경우만 따로 본다.
            if ((kind === 'em' || kind === 'triple') && pos > 0 && text[pos - 1] === '*' && text[pos] === '*') {
                const here = kind === 'em' ? sc.em(pos, allowLinks, true) : sc.triple(pos, allowLinks, true);
                if (here) m = here;
            }
            if (m && (!best || m.index < best.index)) best = m;
        }
        if (!best) {
            out.push({ type: 'text', text: text.slice(pos) });
            break;
        }
        if (best.index > pos) out.push({ type: 'text', text: text.slice(pos, best.index) });
        out.push(best.node);
        pos = best.index + best.length;
    }
    return out;
}

// ── 블록 ──

export function parseMarkdown(source: string): MdBlock[] {
    const lines = (source ?? '').replace(/\r\n?/g, '\n').split('\n');
    const blocks: MdBlock[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i++; continue; }

        if (HR_RE.test(line)) { blocks.push({ type: 'hr' }); i++; continue; }

        const h = HEADING_RE.exec(line);
        if (h) {
            blocks.push({ type: 'heading', level: h[1].length as 1 | 2 | 3, children: parseInline(h[2].trim()) });
            i++;
            continue;
        }

        if (QUOTE_RE.test(line)) {
            const quoted: MdInline[][] = [];
            while (i < lines.length && QUOTE_RE.test(lines[i])) {
                quoted.push(parseInline(QUOTE_RE.exec(lines[i])![1]));
                i++;
            }
            blocks.push({ type: 'quote', lines: quoted });
            continue;
        }

        const bullet = BULLET_RE.exec(line);
        const ordered = ORDERED_RE.exec(line);
        if (bullet || ordered) {
            const isOrdered = !bullet;
            const re = isOrdered ? ORDERED_RE : BULLET_RE;
            const items: MdInline[][] = [];
            const start = isOrdered ? Number(ordered![1]) : 1;
            while (i < lines.length && re.test(lines[i]) && !HR_RE.test(lines[i])) {
                const m = re.exec(lines[i])!;
                items.push(parseInline((isOrdered ? m[2] : m[1]).trim()));
                i++;
            }
            blocks.push({ type: 'list', ordered: isOrdered, start, items });
            continue;
        }

        // 문단 — 빈 줄이나 다른 블록이 나올 때까지. 한 줄 바꿈도 줄바꿈으로 살린다
        // (지금까지 답변이 줄바꿈 그대로 보였으므로, 마크다운 표준처럼 붙여 쓰면 기존 답변이 뭉개진다).
        const para: MdInline[][] = [];
        while (i < lines.length && lines[i].trim()
            && !HR_RE.test(lines[i]) && !HEADING_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])
            && !BULLET_RE.test(lines[i]) && !ORDERED_RE.test(lines[i])) {
            para.push(parseInline(lines[i]));
            i++;
        }
        blocks.push({ type: 'paragraph', lines: para });
    }
    return blocks;
}

// ── 글자만 (푸시 미리보기·목록 요약) ──

function inlineText(nodes: MdInline[]): string {
    return nodes.map(n => {
        switch (n.type) {
            case 'text': return n.text;
            case 'code': return n.text;
            case 'link': return inlineText(n.children);
            default: return inlineText(n.children);
        }
    }).join('');
}

/** 기호를 걷어낸 글자 — 줄 구분은 유지한다(목록은 '• ', 번호 목록은 '1. ') */
export function markdownToPlainText(source: string): string {
    return parseMarkdown(source).map(b => {
        switch (b.type) {
            case 'paragraph': return b.lines.map(inlineText).join('\n');
            case 'heading': return inlineText(b.children);
            case 'quote': return b.lines.map(inlineText).join('\n');
            case 'list': return b.items.map((it, k) => `${b.ordered ? `${b.start + k}.` : '•'} ${inlineText(it)}`).join('\n');
            case 'hr': return '';
        }
    }).filter(Boolean).join('\n');
}

// ── 이메일 HTML ──

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inlineHtml(nodes: MdInline[]): string {
    return nodes.map(n => {
        switch (n.type) {
            case 'text': return escapeHtml(n.text);
            case 'strong': return `<strong>${inlineHtml(n.children)}</strong>`;
            case 'em': return `<em>${inlineHtml(n.children)}</em>`;
            case 'code': return `<code style="background:#F1F5F9;border-radius:4px;padding:1px 4px;font-family:Consolas,monospace;font-size:0.9em;">${escapeHtml(n.text)}</code>`;
            case 'link': return `<a href="${escapeHtml(n.href)}" style="color:#2563EB;text-decoration:underline;" target="_blank" rel="noopener noreferrer">${inlineHtml(n.children)}</a>`;
        }
    }).join('');
}

/**
 * 이메일 본문용 HTML. 메일 프로그램은 &lt;style&gt;을 자주 버리므로 스타일은 전부 인라인으로 단다.
 * 바깥 글자색·크기는 감싸는 쪽이 정한다. 글자는 전부 이스케이프된다.
 */
export function renderMarkdownEmailHtml(source: string): string {
    const P = 'margin:0 0 10px;';
    return parseMarkdown(source).map(b => {
        switch (b.type) {
            case 'paragraph': return `<p style="${P}">${b.lines.map(inlineHtml).join('<br>')}</p>`;
            case 'heading': {
                const size = b.level === 1 ? 18 : b.level === 2 ? 16 : 15;
                return `<p style="margin:12px 0 6px;font-size:${size}px;font-weight:bold;">${inlineHtml(b.children)}</p>`;
            }
            case 'quote': return `<blockquote style="margin:0 0 10px;padding:4px 12px;border-left:3px solid #CBD5E1;color:#475569;">${b.lines.map(inlineHtml).join('<br>')}</blockquote>`;
            case 'list': {
                const tag = b.ordered ? 'ol' : 'ul';
                const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
                return `<${tag}${start} style="margin:0 0 10px;padding-left:22px;">${b.items.map(it => `<li style="margin:2px 0;">${inlineHtml(it)}</li>`).join('')}</${tag}>`;
            }
            case 'hr': return '<hr style="border:none;border-top:1px solid #E2E8F0;margin:12px 0;">';
        }
    }).join('');
}
