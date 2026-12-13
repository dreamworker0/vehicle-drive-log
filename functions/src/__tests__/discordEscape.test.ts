/**
 * discordEscape.test.ts — 운영자 Discord 알림에 사람이 적은 값을 글자 그대로 넣는다(2026-12-13 보안 점검 17번)
 */
jest.mock('firebase-functions/params', () => ({ defineString: () => ({ value: () => '' }) }));

import { escapeDiscordMarkdown } from '../core/discord';

describe('escapeDiscordMarkdown', () => {
    it('위장 링크([글자](주소))의 괄호를 글자로 바꾼다', () => {
        expect(escapeDiscordMarkdown('[구글 재로그인](https://evil.example)'))
            .toBe('\\[구글 재로그인\\]\\(https://evil.example\\)');
    });

    it('굵게·가리기·코드·인용 서식을 글자로 바꾼다', () => {
        expect(escapeDiscordMarkdown('**굵게** ||가림|| `코드` > 인용'))
            .toBe('\\*\\*굵게\\*\\* \\|\\|가림\\|\\| \\`코드\\` \\> 인용');
    });

    it('일반 한글·숫자는 그대로 둔다', () => {
        expect(escapeDiscordMarkdown('행복복지관 123')).toBe('행복복지관 123');
    });

    it('값이 비어 있어도 문자열을 돌려준다', () => {
        expect(escapeDiscordMarkdown(undefined as unknown as string)).toBe('');
    });
});
