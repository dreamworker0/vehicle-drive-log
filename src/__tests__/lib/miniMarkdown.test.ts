import { describe, it, expect } from 'vitest';
import { parseMarkdown, parseInline, markdownToPlainText } from '@/lib/miniMarkdown';
import { renderMarkdownEmailHtml } from '../../../shared/miniMarkdown';

/**
 * 피드백 질문·답변용 작은 마크다운 해석기(shared/miniMarkdown.ts).
 * 운영자 화면·직원 알림·이메일·푸시가 모두 이 해석을 쓰므로 규칙을 여기서 고정한다.
 */
describe('parseInline', () => {
    it('굵게·기울임·코드·링크를 읽는다', () => {
        expect(parseInline('**굵게** *기울임* `코드` [안내](https://a.kr)')).toEqual([
            { type: 'strong', children: [{ type: 'text', text: '굵게' }] },
            { type: 'text', text: ' ' },
            { type: 'em', children: [{ type: 'text', text: '기울임' }] },
            { type: 'text', text: ' ' },
            { type: 'code', text: '코드' },
            { type: 'text', text: ' ' },
            { type: 'link', href: 'https://a.kr', children: [{ type: 'text', text: '안내' }] },
        ]);
    });

    it('맨 주소를 링크로 만들고 끝의 문장부호는 뺀다', () => {
        expect(parseInline('주소는 https://a.kr/x. 입니다')).toEqual([
            { type: 'text', text: '주소는 ' },
            { type: 'link', href: 'https://a.kr/x', children: [{ type: 'text', text: 'https://a.kr/x' }] },
            { type: 'text', text: '. 입니다' },
        ]);
    });

    it('javascript: 주소는 링크로 만들지 않는다', () => {
        const nodes = parseInline('[누르기](javascript:alert(1))');
        expect(nodes.some(n => n.type === 'link')).toBe(false);
        expect(nodes.map(n => (n.type === 'text' ? n.text : '')).join('')).toContain('javascript:alert');
    });

    it('짝이 없는 별표·공백 붙은 별표는 글자 그대로', () => {
        expect(parseInline('2 * 3 = 6, **미완')).toEqual([{ type: 'text', text: '2 * 3 = 6, **미완' }]);
    });

    it('굵게 안의 링크도 읽는다', () => {
        expect(parseInline('**https://a.kr 참고**')).toEqual([
            {
                type: 'strong',
                children: [
                    { type: 'link', href: 'https://a.kr', children: [{ type: 'text', text: 'https://a.kr' }] },
                    { type: 'text', text: ' 참고' },
                ],
            },
        ]);
    });

    // 링크 글자 안에서 다시 링크를 만들면 a 안에 a가 들어가고, 보이는 주소와 실제로 가는 주소가 다른
    // 위장 링크가 된다.
    it('링크 글자가 주소여도 그 안에 링크를 또 만들지 않는다', () => {
        expect(parseInline('[https://a.kr](https://b.kr)')).toEqual([
            { type: 'link', href: 'https://b.kr', children: [{ type: 'text', text: 'https://a.kr' }] },
        ]);
    });

    // 서식 단추로 굵게 + 기울임을 함께 걸면 ***글자***가 된다. 예전에는 '*글자'가 굵게, 끝 별표가 글자로 남았다.
    it('***굵은 기울임***을 굵게 안의 기울임으로 읽는다', () => {
        expect(parseInline('***둘다*** 끝')).toEqual([
            { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', text: '둘다' }] }] },
            { type: 'text', text: ' 끝' },
        ]);
        expect(markdownToPlainText('***둘다***')).toBe('둘다');
    });

    // 정규식을 매번 남은 글 처음부터 돌리던 때는 닫히지 않은 기호가 많은 긴 줄에서 시간이 길이의 제곱으로 늘었다
    // (한 줄 2만 자에 1초 넘게). 건의·답변은 길이 제한이 없고 운영자 브라우저·알림에서 해석된다.
    it('기호가 잔뜩 섞인 긴 글(한 줄 6만 자)도 금방 읽는다', () => {
        const N = 60000;
        const inputs = ['**a** '.repeat(N / 6), '**a '.repeat(N / 4), '`a '.repeat(N / 3), '[a '.repeat(N / 3), 'x *a '.repeat(N / 5)];
        const t = performance.now();
        for (const s of inputs) parseMarkdown(s);
        // 예전 방식이면 십수 초 — 느린 CI 기계에서도 넉넉한 상한
        expect(performance.now() - t).toBeLessThan(3000);
    });
});

describe('parseMarkdown', () => {
    it('문단 안의 줄바꿈을 살린다 — 지금까지 답변이 줄바꿈 그대로 보였다', () => {
        expect(parseMarkdown(['첫 줄', '둘째 줄', '', '새 문단'].join('\n'))).toEqual([
            { type: 'paragraph', lines: [[{ type: 'text', text: '첫 줄' }], [{ type: 'text', text: '둘째 줄' }]] },
            { type: 'paragraph', lines: [[{ type: 'text', text: '새 문단' }]] },
        ]);
    });

    it('제목·목록·번호 목록·인용·구분선을 읽는다', () => {
        const blocks = parseMarkdown(['# 안내', '- 하나', '* 둘', '', '3. 셋', '4) 넷', '> 인용', '---'].join('\n'));
        expect(blocks.map(b => b.type)).toEqual(['heading', 'list', 'list', 'quote', 'hr']);
        expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ text: '하나' }], [{ text: '둘' }]] });
        expect(blocks[2]).toMatchObject({ ordered: true, start: 3 });
    });

    it('줄 앞 굵게(**)는 목록이 아니다', () => {
        expect(parseMarkdown('**중요** 내용')[0].type).toBe('paragraph');
    });

    it('윈도우 줄바꿈(CRLF)도 같은 결과', () => {
        expect(parseMarkdown('가\r\n나')).toEqual(parseMarkdown('가\n나'));
    });

    it('빈 글은 빈 목록', () => {
        expect(parseMarkdown('')).toEqual([]);
    });
});

describe('markdownToPlainText', () => {
    it('기호를 걷고 목록은 •·번호로 남긴다', () => {
        expect(markdownToPlainText(['# 제목', '**굵게** [안내](https://a.kr)', '- 하나', '1. 첫째'].join('\n')))
            .toBe(['제목', '굵게 안내', '• 하나', '1. 첫째'].join('\n'));
    });
});

describe('renderMarkdownEmailHtml', () => {
    it('서식을 HTML로, 글자는 이스케이프해서 넣는다', () => {
        const html = renderMarkdownEmailHtml(['**<b>굵게</b>**', '- <script>x</script>'].join('\n'));
        expect(html).toContain('<strong>&lt;b&gt;굵게&lt;/b&gt;</strong>');
        expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
        expect(html).not.toContain('<script>');
        expect(html).toContain('<ul');
    });

    it('링크 주소의 따옴표도 이스케이프한다', () => {
        expect(renderMarkdownEmailHtml('[a](https://a.kr/?q="x")')).toContain('href="https://a.kr/?q=&quot;x&quot;"');
    });
});
