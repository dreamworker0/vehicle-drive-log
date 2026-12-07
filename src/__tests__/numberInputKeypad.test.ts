/**
 * 숫자 입력칸은 휴대폰에서 숫자 키패드가 떠야 한다
 *
 * `type="number"`만으로는 아이폰에서 큰 숫자 키패드가 아니라 기호가 섞인 숫자 줄이 뜬다.
 * `inputMode="numeric"`(정수: km·원·%) 또는 `"decimal"`(소수: 주유량·좌표)을 함께 적어야 한다.
 * 금액·km 칸 22곳에 빠져 있던 것을 "숫자 키패드로 입력하게 해 달라"는 요청으로 채웠다(2026-12-07).
 * 새 숫자 칸이 다시 빠뜨리지 않게 소스를 훑어 막는다.
 */
import { describe, it, expect } from 'vitest';

// node:fs는 프론트엔드 tsconfig에 Node 타입이 없어 쓸 수 없다 — Vite의 glob ?raw로 읽는다.
const sources = import.meta.glob('../components/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** `<input` 부터 그 태그가 닫히는 `>`까지 — 속성 값의 `=>` 화살표는 건너뛴다 */
function inputTags(source: string): string[] {
    const tags: string[] = [];
    let from = 0;
    for (;;) {
        const start = source.indexOf('<input', from);
        if (start < 0) return tags;
        let depth = 0;
        let i = start + 6;
        for (; i < source.length; i++) {
            const c = source[i];
            if (c === '{') depth++;
            else if (c === '}') depth--;
            else if (c === '>' && depth === 0) break;
        }
        tags.push(source.slice(start, i + 1));
        from = i + 1;
    }
}

describe('숫자 입력칸 키패드', () => {
    it('type="number"인 입력칸은 모두 inputMode(numeric·decimal)를 함께 적는다', () => {
        const missing: string[] = [];
        let count = 0;
        for (const [path, source] of Object.entries(sources)) {
            for (const tag of inputTags(source)) {
                if (!/type="number"/.test(tag)) continue;
                count++;
                if (!/inputMode="(numeric|decimal)"/.test(tag)) {
                    const line = source.slice(0, source.indexOf(tag)).split('\n').length;
                    missing.push(`${path.replace('../components/', '')}:${line}`);
                }
            }
        }
        // 훑기가 고장 나 아무것도 못 찾으면 통과해 버리므로 개수도 확인한다
        expect(count).toBeGreaterThanOrEqual(20);
        expect(missing).toEqual([]);
    });
});
