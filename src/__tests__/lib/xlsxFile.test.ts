/**
 * xlsxFile — 목록 시트를 실제 엑셀 파일로 만들었다가 다시 읽어 값이 그대로인지 확인한다.
 */
import { describe, it, expect } from 'vitest';
import { readXlsx, writeXlsx } from 'hucre/xlsx';
import { buildTableSheet } from '../../lib/xlsxFile';

async function roundTrip(rows: Record<string, string | number>[]) {
    const content = await writeXlsx({ sheets: [buildTableSheet('기록', rows, [10, 10])] }) as Uint8Array;
    return (await readXlsx(content)).sheets[0];
}

describe('buildTableSheet', () => {
    it('첫 행의 키를 머리글로 쓰고 숫자는 숫자로, 0은 0으로 남긴다', async () => {
        const sheet = await roundTrip([{ 날짜: '2026-07-01', 거리: 12 }, { 날짜: '2026-07-02', 거리: 0 }]);
        expect(sheet.name).toBe('기록');
        expect(sheet.rows).toEqual([['날짜', '거리'], ['2026-07-01', 12], ['2026-07-02', 0]]);
    });

    it('등호로 시작하는 글은 수식이 아니라 글자로 저장한다', async () => {
        const sheet = await roundTrip([{ 비고: '=1+1', 거리: 1 }]);
        expect(sheet.rows[1][0]).toBe('=1+1');
        expect([...(sheet.cells?.values() ?? [])].some(cell => cell.formula)).toBe(false);
    });

    it('꺾쇠·앰퍼샌드·이모지·보이지 않는 제어문자가 섞여도 읽히는 파일을 만든다', async () => {
        const sheet = await roundTrip([{ 비고: '<b>A&B</b> 🚐\u000b끝', 거리: 1 }]);
        expect(String(sheet.rows[1][0])).toContain('<b>A&B</b> 🚐');
    });
});
