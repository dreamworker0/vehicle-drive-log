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
});

describe('toggleLinePrefix', () => {
    it('커서가 있는 줄 앞에 목록 기호를 붙이고 커서를 줄 끝에 둔다', () => {
        const r = toggleLinePrefix('첫째\n둘째', 4, 4, 'bullet');
        expect(r.text).toBe('첫째\n- 둘째');
        expect(r.selectionStart).toBe(r.text.length);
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
