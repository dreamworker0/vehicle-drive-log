import { describe, it, expect } from 'vitest';
import { toggleWrap, toggleLinePrefix, insertLink } from '@/lib/markdownEditing';

/** 서식 단추 — 글과 선택 범위를 받아 바뀐 글과 새 선택 범위를 돌려준다 */
describe('toggleWrap', () => {
    it('선택한 글자를 감싸고 그 글자를 계속 선택해 둔다', () => {
        const r = toggleWrap('반영했습니다', 0, 2, '**', '굵은 글자');
        expect(r.text).toBe('**반영**했습니다');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('반영');
    });

    it('선택이 없으면 자리표시 글자를 넣고 선택한다', () => {
        const r = toggleWrap('가 ', 2, 2, '**', '굵은 글자');
        expect(r.text).toBe('가 **굵은 글자**');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('굵은 글자');
    });

    it('이미 감싼 글자를 다시 누르면 벗긴다 (선택이 기호 안쪽)', () => {
        const r = toggleWrap('**반영**했', 2, 4, '**', 'x');
        expect(r.text).toBe('반영했');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('반영');
    });

    it('기호까지 함께 선택해도 벗긴다', () => {
        expect(toggleWrap('**반영**했', 0, 6, '**', 'x').text).toBe('반영했');
    });

    it('선택 앞뒤 공백은 기호 밖으로 뺀다', () => {
        expect(toggleWrap('가 나다 라', 1, 5, '**', 'x').text).toBe('가 **나다** 라');
    });

    // 별표 하나(기울임)와 둘(굵게)은 같은 글자라, 바깥에 별표가 "붙어 있다"만 보면 굵은 글자에
    // [기울임]을 눌렀을 때 굵게의 별표 하나를 떼어 내 '*굵게*'(기울임)로 바꿔 버린다.
    it('굵은 글자 안쪽을 골라 [기울임]을 누르면 굵게를 깨지 않고 굵은 기울임이 된다', () => {
        const r = toggleWrap('**굵게**', 2, 4, '*', 'x');
        expect(r.text).toBe('***굵게***');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('굵게');
    });

    it('굵은 글자를 기호까지 골라 [기울임]을 눌러도 굵은 기울임이 된다', () => {
        const r = toggleWrap('**굵게**', 0, 6, '*', 'x');
        expect(r.text).toBe('***굵게***');
    });

    it('기울인 글자 안쪽을 골라 [굵게]를 누르면 굵은 기울임이 된다', () => {
        expect(toggleWrap('*기울임*', 1, 4, '**', 'x').text).toBe('***기울임***');
    });

    it('굵은 기울임에서 [기울임]·[굵게]는 자기 몫만 벗긴다', () => {
        expect(toggleWrap('***둘다***', 3, 5, '*', 'x').text).toBe('**둘다**');
        expect(toggleWrap('***둘다***', 3, 5, '**', 'x').text).toBe('*둘다*');
        expect(toggleWrap('***둘다***', 0, 8, '*', 'x').text).toBe('**둘다**');
    });

    it('기울인 글자에 [기울임]을 다시 누르면 지금처럼 벗긴다', () => {
        expect(toggleWrap('*기울임*', 1, 4, '*', 'x').text).toBe('기울임');
    });
});

describe('toggleLinePrefix', () => {
    it('커서가 있는 줄 앞에 목록 기호를 붙이고 커서를 줄 끝에 둔다', () => {
        const r = toggleLinePrefix('첫째\n둘째', 4, 4, 'bullet');
        expect(r.text).toBe('첫째\n- 둘째');
        expect(r.selectionStart).toBe(r.text.length);
    });

    it('빈 칸·빈 줄에서도 기호를 붙인다 — 새 목록을 시작하는 가장 흔한 쓰임새', () => {
        const empty = toggleLinePrefix('', 0, 0, 'bullet');
        expect(empty.text).toBe('- ');
        expect(empty.selectionStart).toBe(2);
        expect(toggleLinePrefix('첫째\n', 3, 3, 'ordered').text).toBe('첫째\n1. ');
        expect(toggleLinePrefix('', 0, 0, 'heading').text).toBe('## ');
        expect(toggleLinePrefix('', 0, 0, 'quote').text).toBe('> ');
    });

    it('맨 앞 빈 줄에 커서가 있으면 그 줄에 붙인다 — 다음 줄로 넘어가지 않는다', () => {
        expect(toggleLinePrefix('\n둘째', 0, 0, 'bullet').text).toBe('- \n둘째');
    });

    it('여러 줄에 번호를 1부터 매긴다 (빈 줄은 건너뛴다)', () => {
        const text = '가\n\n나\n다';
        expect(toggleLinePrefix(text, 0, text.length, 'ordered').text).toBe('1. 가\n\n2. 나\n3. 다');
    });

    it('모든 줄에 이미 있으면 뗀다', () => {
        const text = '- 가\n- 나';
        expect(toggleLinePrefix(text, 0, text.length, 'bullet').text).toBe('가\n나');
    });

    it('다른 줄 기호는 바꿔 단다 (목록 → 번호)', () => {
        const text = '- 가\n- 나';
        expect(toggleLinePrefix(text, 0, text.length, 'ordered').text).toBe('1. 가\n2. 나');
    });

    it('제목·인용', () => {
        expect(toggleLinePrefix('안내', 0, 0, 'heading').text).toBe('## 안내');
        expect(toggleLinePrefix('말씀', 0, 0, 'quote').text).toBe('> 말씀');
    });

    it('여러 줄을 고르면 줄마다 붙이고, 바뀐 줄 전체를 선택해 둔다', () => {
        const text = '머리\n가\n나\n꼬리';
        const r = toggleLinePrefix(text, 3, 6, 'quote');
        expect(r.text).toBe('머리\n> 가\n> 나\n꼬리');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('> 가\n> 나');
        // 다시 누르면 줄마다 뗀다
        expect(toggleLinePrefix(r.text, r.selectionStart, r.selectionEnd, 'quote').text).toBe(text);
    });

    it('다음 줄 맨 앞에서 끝난 선택은 그 줄을 넣지 않는다', () => {
        expect(toggleLinePrefix('가\n나', 0, 2, 'bullet').text).toBe('- 가\n나');
    });
});

describe('insertLink', () => {
    it('글자를 고르면 그 글자로 링크를 만들고 주소 자리를 선택한다', () => {
        const r = insertLink('안내 참고', 0, 2);
        expect(r.text).toBe('[안내](https://) 참고');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('https://');
    });

    it('주소를 고르면 주소로 쓰고 글자 자리를 선택한다', () => {
        const r = insertLink('https://a.kr', 0, 12);
        expect(r.text).toBe('[링크 글자](https://a.kr)');
        expect(r.text.slice(r.selectionStart, r.selectionEnd)).toBe('링크 글자');
    });

    it('선택이 없으면 자리표시로 넣는다', () => {
        expect(insertLink('', 0, 0).text).toBe('[링크 글자](https://)');
    });
});
