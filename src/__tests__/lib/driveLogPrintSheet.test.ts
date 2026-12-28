/**
 * 엑셀 '운행일지_출력' 시트 — 결재용 양식이라 PDF와 같은 규칙(제목·열·정렬·합계)을 고정한다.
 */
import { describe, it, expect } from 'vitest';
import type { Cell } from 'hucre/xlsx';
import { buildDriveLogPrintSheet, type PrintSheetLog, type PrintSheetOptions } from '../../lib/driveLogPrintSheet';

const HEAD_ROW = 4;
const FIRST_ROW = 6;

const log = (overrides: PrintSheetLog = {}): PrintSheetLog => ({
    date: '2026-07-01', startTime: '09:00', endTime: '10:00', driverName: '홍길동', vehicleName: '12가3456',
    destination: '시청', purpose: '출장', startKm: 1000, endKm: 1050, passengerCount: 2, ...overrides,
});

function build(logs: PrintSheetLog[], options: PrintSheetOptions = {}) {
    const sheet = buildDriveLogPrintSheet(logs, options);
    const rows = sheet.rows as (Partial<Cell> | null)[][];
    const heads = rows[HEAD_ROW].map((cell, col) => (rows[HEAD_ROW + 1][col]?.value ?? cell?.value) as string | null);
    const col = (head: string) => heads.indexOf(head);
    const totalRow = rows.findIndex(row => row[0]?.value === '합 계');
    return { sheet, rows, heads, col, totalRow };
}

describe('buildDriveLogPrintSheet', () => {
    it('차량을 고르지 않으면 차량 열이 있고, 고르면 제목에 적고 열을 뺀다', () => {
        const all = build([log()]);
        expect(all.rows[0][0]?.value).toBe('차량운행일지');
        expect(all.rows[FIRST_ROW][all.col('차량')]?.value).toBe('12가3456');

        const one = build([log()], { vehicleName: '스타리아4347' });
        expect(one.rows[0][0]?.value).toBe('차량운행일지 (스타리아4347)');
        expect(one.col('차량')).toBe(-1);
    });

    it.each<PrintSheetOptions>([
        {},
        { vehicleName: '스타리아4347' },
        { includeFuel: true, includePassengers: true },
        { vehicleName: '스타리아4347', approvalLine: ['담당', '팀장', '국장', '부관장', '관장'].map(title => ({ title })) },
    ])('모든 행의 칸 수가 열 폭 정의와 같다 (%o)', (options) => {
        const { sheet, rows } = build([log({ startLocation: '본관' }), log()], options);
        expect(new Set(rows.map(row => row.length))).toEqual(new Set([sheet.columns!.length]));
    });

    it('날짜·출발 시각 순으로 적고 번호를 매긴다', () => {
        const { rows } = build([
            log({ date: '2026-07-02' }), log({ startTime: '15:00' }), log({ startTime: '08:00' }),
        ]);
        expect([0, 1, 2].map(i => rows[FIRST_ROW + i].slice(0, 3).map(c => c?.value))).toEqual([
            [1, '2026-07-01', '08:00'], [2, '2026-07-01', '15:00'], [3, '2026-07-02', '09:00'],
        ]);
    });

    it('주행거리와 합계는 수식이고, 계산된 값도 함께 담는다', () => {
        const { rows, col, totalRow } = build([log(), log({ startKm: 1050, endKm: 1062 })]);
        const km = col('주행');
        // 열 순서: … 사용목적(H) 출발km(I) 도착km(J) 주행(K) — 차량 열이 있고 출발지는 없을 때
        expect(rows[FIRST_ROW][km]).toMatchObject({ formula: 'J7-I7', formulaResult: 50 });
        expect(rows[totalRow][km]).toMatchObject({ formula: 'IF(COUNT(K7:K26)=0,"",SUM(K7:K26))', formulaResult: 62 });
    });

    it('도착 km가 없는 기록은 주행거리와 합계를 비우고, 0km 운행은 0으로 적는다', () => {
        const open = build([log({ endKm: undefined })]);
        expect(open.rows[FIRST_ROW][open.col('주행')]).toMatchObject({ value: null });
        expect(open.rows[FIRST_ROW][open.col('주행')]?.formula).toBeUndefined();
        expect(open.rows[open.totalRow][open.col('주행')]?.formulaResult).toBe('');

        const zero = build([log({ endKm: 1000 })]);
        expect(zero.rows[FIRST_ROW][zero.col('주행')]?.value).toBe(0);
        expect(zero.rows[zero.totalRow][zero.col('주행')]?.formulaResult).toBe(0);
    });

    it('결재란을 오른쪽 끝에 두고 전결 칸에만 사선과 전결을 찍는다', () => {
        const { rows } = build([log()], { approvalLine: [{ title: '담당' }, { title: '팀장', delegated: true }] });
        expect(rows[0].slice(-3).map(c => c?.value)).toEqual(['결\n재', '담당', '팀장']);
        expect(rows[1].slice(-2).map(c => c?.value)).toEqual([null, '전결']);
        expect(rows[1].slice(-2).map(c => !!c?.style?.border?.diagonal)).toEqual([false, true]);
    });

    it('결재란을 숨긴 기관은 결재 칸이 없다', () => {
        const { rows } = build([log()], { approvalLine: [] });
        expect(rows[0].some(c => String(c?.value ?? '').includes('결'))).toBe(false);
    });

    it('주유·동행자·하이패스는 켰을 때만 넣는다', () => {
        const rich = log({ fuelSummary: '50,000(30L)', passengerNames: ['김직원', '이직원'], notes: '메모', hipassCardNumber: '1', hipassBalanceBefore: 10000, hipassBalanceAfter: 7000 });
        const off = build([rich]);
        expect(off.col('동행자')).toBe(-1);
        expect(off.rows[FIRST_ROW][off.col('비고')]?.value).toBe('메모');

        const on = build([rich], { includeFuel: true, includePassengers: true, includeHipass: true });
        expect(on.rows[FIRST_ROW][on.col('주유금액\n(주유량)')]?.value).toBe('50,000(30L)');
        expect(on.rows[FIRST_ROW][on.col('동행자')]?.value).toBe('김직원, 이직원');
        expect(on.rows[FIRST_ROW][on.col('비고')]?.value).toBe('메모 / [하이패스] 3,000원 사용, 7,000원 남음');
    });

    it('A4 가로 한 쪽 폭에 맞추고 머리글을 쪽마다 반복한다', () => {
        const { sheet } = build([log()], { vehicleName: 'A&B' });
        expect(sheet.pageSetup).toMatchObject({ orientation: 'landscape', paperSize: 'a4', fitToWidth: 1, fitToHeight: 0, printTitlesRow: '$5:$6' });
        // '&'는 머리말 서식 문자라 두 번 써야 글자로 찍힌다
        expect(sheet.headerFooter?.oddHeader).toBe('&L차량운행일지 (A&&B)');
    });

    it('긴 글은 접힐 줄 수만큼 행을 높인다', () => {
        const { sheet } = build([log(), log({ date: '2026-07-02', destination: '서울특별시 '.repeat(10) })]);
        expect(sheet.rowDefs!.get(FIRST_ROW + 1)!.height!).toBeGreaterThan(sheet.rowDefs!.get(FIRST_ROW)!.height!);
    });
});
