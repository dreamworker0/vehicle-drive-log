/**
 * 운행일지 엑셀의 '운행일지_출력' 시트 — PDF 양식(pdf/pdfExport.ts)을 엑셀 셀로 옮긴 결재용 서식.
 *
 * PDF는 양식을 고칠 수 없고 목록 시트는 결재에 쓸 수 없어, 기관이 조금 고쳐 결재받을 수 있는 시트를
 * 따로 만든다. 쪽은 엑셀이 나누므로 쪽별 소계는 없고 맨 끝에 합계만 둔다(머리글 행은 쪽마다 반복).
 *
 * 타입만 가져온다 — hucre 본체는 엑셀을 받을 때 excelExport.ts가 불러온다.
 */
import type { Cell, CellStyle, WriteSheet } from 'hucre/xlsx';
import type { ApprovalEntry } from './pdf/pdfStyles';
import {
    buildExportNote, compareByDeparture, resolveStartKm, resolveEndKm, resolveDistanceCell, resolveDateStr,
    resolveStartTime, resolveEndTime, type ExportableDriveLog, type HipassNoteFields,
} from './driveLogExportFields';

export const PRINT_SHEET_NAME = '운행일지_출력';

export interface PrintSheetLog extends ExportableDriveLog, HipassNoteFields {
    driverName?: string;
    vehicleDisplayName?: string;
    vehicleName?: string;
    startLocation?: string;
    destination?: string;
    purpose?: string;
    passengerCount?: number;
    passengerNames?: string[];
    fuelSummary?: string;
}

export interface PrintSheetOptions {
    orgName?: string;
    period?: string;
    /** 한 차량만 골라 뽑을 때의 차량명 — 제목에 적고 차량 열을 뺀다 (PDF와 같은 규칙) */
    vehicleName?: string;
    approvalLine?: ApprovalEntry[];
    includeHipass?: boolean;
    includePassengers?: boolean;
    includeFuel?: boolean;
}

/** 기록이 적어도 양식처럼 보이도록 채우는 최소 행 수 */
const MIN_ROWS = 20;
/** 표 머리글 두 줄이 놓이는 행(0부터) — 위에는 제목·결재란·여백·기관명 줄이 있다 */
const HEAD_ROW = 4;
const FIRST_DATA_ROW = HEAD_ROW + 2;

const LINE = { style: 'thin', color: { rgb: '333333' } } as const;
const BOX: CellStyle['border'] = { top: LINE, right: LINE, bottom: LINE, left: LINE };
const fill = (rgb: string): CellStyle['fill'] => ({ type: 'pattern', pattern: 'solid', fgColor: { rgb } });
const HEAD_STYLE: CellStyle = {
    font: { size: 10, bold: true }, fill: fill('E8E8E8'), border: BOX,
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
};
const TOTAL_STYLE: CellStyle = { ...HEAD_STYLE, fill: fill('E8F0FE') };

type Value = string | number | null;
type PrintCell = Partial<Cell>;

interface Column {
    /** 머리글. group이 있으면 둘째 줄에 놓이고 첫 줄은 group이 묶는다 */
    head: string;
    group?: string;
    width: number;
    align?: 'left' | 'right';
    value: (log: PrintSheetLog, idx: number) => Value;
}

/** 0부터 세는 열 번호 → 엑셀 열 문자 (열은 최대 17개라 한 글자로 충분하다) */
const colName = (col: number) => String.fromCharCode(65 + col);

/** 글자 폭 — 한글은 두 칸, 그 밖은 한 칸 */
const textWidth = (text: string) => Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);

/** 칸 폭에 맞춰 접힐 줄 수 */
const lineCount = (text: string, width: number) =>
    text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(textWidth(line) / width)), 0);

function buildColumns(logs: PrintSheetLog[], { vehicleName, includeHipass, includePassengers, includeFuel }: PrintSheetOptions): Column[] {
    const hasStartLocation = logs.some(log => (log.startLocation || '').trim() !== '');
    return [
        { head: 'No.', width: 5, value: (_, idx) => idx + 1 },
        { head: '날짜', width: 12, value: log => resolveDateStr(log, '-') },
        // 이틀 이상 걸린 운행은 '9/1 17:00'처럼 날짜가 앞에 붙는다
        { head: '출발', group: '시각', width: 9, value: log => resolveStartTime(log) },
        { head: '도착', group: '시각', width: 9, value: log => resolveEndTime(log) },
        { head: '운전자', width: 10, value: log => log.driverName || '' },
        ...(vehicleName ? [] : [{ head: '차량', width: 15, value: (log: PrintSheetLog) => log.vehicleDisplayName || log.vehicleName || '' }]),
        ...(hasStartLocation ? [{ head: '출발지', width: 16, align: 'left' as const, value: (log: PrintSheetLog) => log.startLocation || '' }] : []),
        { head: '목적지', width: 26, align: 'left', value: log => log.destination || '' },
        { head: '사용목적', width: 24, align: 'left', value: log => log.purpose || '' },
        { head: '출발', group: '주행거리 (km)', width: 10, align: 'right', value: log => resolveStartKm(log) ?? null },
        { head: '도착', group: '주행거리 (km)', width: 10, align: 'right', value: log => resolveEndKm(log) ?? null },
        { head: '주행', group: '주행거리 (km)', width: 10, align: 'right', value: log => resolveDistanceCell(log) },
        { head: '탑승\n인원', width: 10, value: log => log.passengerCount || null },
        ...(includeFuel ? [{ head: '주유금액\n(주유량)', width: 14, value: (log: PrintSheetLog) => log.fuelSummary || '' }] : []),
        ...(includePassengers ? [{ head: '동행자', width: 14, align: 'left' as const, value: (log: PrintSheetLog) => (log.passengerNames || []).join(', ') }] : []),
        { head: '비고', width: 20, align: 'left', value: log => buildExportNote(log, includeHipass) },
    ];
}

/** '운행일지_출력' 시트를 만든다 */
export function buildDriveLogPrintSheet(logs: PrintSheetLog[], options: PrintSheetOptions = {}): WriteSheet {
    const { orgName = '', period = '', vehicleName = '', approvalLine = [] } = options;
    const sorted = [...logs].sort(compareByDeparture);
    const columns = buildColumns(logs, options);
    const title = vehicleName ? `차량운행일지 (${vehicleName})` : '차량운행일지';

    // 비고는 엑셀 열 두 개를 합쳐 쓴다 — 결재 칸이 다른 열과 비슷한 폭으로 나뉘게 하기 위해서다
    const noteCol = columns.length - 1;
    const lastCol = noteCol + 1;
    const kmCol = columns.findIndex(c => c.head === '주행');

    const cells = new Map<string, PrintCell>();
    const merges: string[] = [];
    const rowDefs = new Map<number, { height: number }>();
    const put = (row: number, col: number, cell: PrintCell) => cells.set(`${row},${col}`, cell);
    /** 합친 칸 — 테두리가 끊기지 않도록 덮이는 칸에도 같은 서식을 넣는다 */
    const putMerged = (r1: number, c1: number, r2: number, c2: number, cell: PrintCell) => {
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) put(r, c, { value: null, style: cell.style });
        put(r1, c1, cell);
        if (r1 !== r2 || c1 !== c2) merges.push(`${colName(c1)}${r1 + 1}:${colName(c2)}${r2 + 1}`);
    };

    // ── 제목·결재란 ──
    const approvalStart = lastCol - approvalLine.length;
    const titleEnd = approvalLine.length > 0 ? approvalStart - 1 : lastCol;
    putMerged(0, 0, 1, titleEnd, {
        value: title,
        style: { font: { size: 20, bold: true }, alignment: { horizontal: 'left', vertical: 'center', wrapText: true } },
    });
    if (approvalLine.length > 0) {
        putMerged(0, approvalStart, 1, approvalStart, { value: '결\n재', style: HEAD_STYLE });
        approvalLine.forEach((entry, i) => {
            const col = approvalStart + 1 + i;
            put(0, col, { value: entry.title || '', style: { ...HEAD_STYLE, font: { size: 9, bold: true }, fill: fill('F5F5F5') } });
            put(1, col, {
                value: entry.delegated ? '전결' : null,
                style: {
                    font: { size: 9 },
                    border: entry.delegated ? { ...BOX, diagonal: LINE, diagonalUp: true } : BOX,
                    // 사선(왼쪽 아래 → 오른쪽 위)에 글자가 겹치지 않도록 오른쪽 아래에 적는다
                    alignment: { horizontal: 'right', vertical: 'bottom' },
                },
            });
        });
    }
    rowDefs.set(0, { height: 20 });
    rowDefs.set(1, { height: 44 });
    rowDefs.set(2, { height: 6 });

    // ── 기관명·기간 ──
    const infoStyle = (horizontal: 'left' | 'right'): CellStyle => ({ font: { size: 10 }, alignment: { horizontal, vertical: 'center' } });
    putMerged(3, 0, 3, kmCol - 3, { value: `기관명  ${orgName}`, style: infoStyle('left') });
    putMerged(3, kmCol - 2, 3, lastCol, { value: `기간  ${period}`, style: infoStyle('right') });
    rowDefs.set(3, { height: 20 });

    // ── 표 머리글 ──
    columns.forEach((column, col) => {
        if (!column.group) {
            putMerged(HEAD_ROW, col, HEAD_ROW + 1, col === noteCol ? lastCol : col, { value: column.head, style: HEAD_STYLE });
            return;
        }
        put(HEAD_ROW + 1, col, { value: column.head, style: HEAD_STYLE });
        if (columns[col - 1]?.group === column.group) return;
        const span = columns.filter(c => c.group === column.group).length;
        putMerged(HEAD_ROW, col, HEAD_ROW, col + span - 1, { value: column.group, style: HEAD_STYLE });
    });
    rowDefs.set(HEAD_ROW, { height: 18 });
    rowDefs.set(HEAD_ROW + 1, { height: 18 });

    // ── 기록 ──
    const rowCount = Math.max(sorted.length, MIN_ROWS);
    for (let idx = 0; idx < rowCount; idx++) {
        const row = FIRST_DATA_ROW + idx;
        const log = sorted[idx];
        let lines = 1;
        columns.forEach((column, col) => {
            const value = log ? column.value(log, idx) : null;
            const cell: PrintCell = {
                value,
                style: {
                    font: { size: 10 }, border: BOX,
                    alignment: { horizontal: column.align ?? 'center', vertical: 'center', wrapText: true },
                    ...(column.group === '주행거리 (km)' ? { numFmt: '#,##0' } : {}),
                },
            };
            // 주행거리는 수식으로 — 출발·도착 km를 고치면 따라 바뀐다. 화면 규칙과 뺄셈이 같을 때만 쓴다
            if (log && col === kmCol && value !== null && value === (resolveEndKm(log) ?? NaN) - (resolveStartKm(log) ?? NaN)) {
                cell.formula = `${colName(col - 1)}${row + 1}-${colName(col - 2)}${row + 1}`;
                cell.formulaResult = value;
            }
            putMerged(row, col, row, col === noteCol ? lastCol : col, cell);
            if (typeof value === 'string') lines = Math.max(lines, lineCount(value, column.width));
        });
        rowDefs.set(row, { height: Math.max(20, lines * 15 + 6) });
    }

    // ── 합계 ──
    const totalRow = FIRST_DATA_ROW + rowCount;
    const distances = sorted.map(resolveDistanceCell).filter((d): d is number => d !== null);
    const range = `${colName(kmCol)}${FIRST_DATA_ROW + 1}:${colName(kmCol)}${totalRow}`;
    const total = distances.length > 0 ? distances.reduce((sum, d) => sum + d, 0) : '';
    putMerged(totalRow, 0, totalRow, kmCol - 1, { value: '합 계', style: TOTAL_STYLE });
    put(totalRow, kmCol, {
        value: total, formula: `IF(COUNT(${range})=0,"",SUM(${range}))`, formulaResult: total,
        style: { ...TOTAL_STYLE, numFmt: '#,##0', alignment: { horizontal: 'right', vertical: 'center' } },
    });
    for (let col = kmCol + 1; col < noteCol; col++) put(totalRow, col, { value: null, style: TOTAL_STYLE });
    putMerged(totalRow, noteCol, totalRow, lastCol, { value: null, style: TOTAL_STYLE });
    rowDefs.set(totalRow, { height: 22 });

    // Map으로만 넘기면 행 수를 알 수 없으므로 격자로 펼친다
    const rows = Array.from({ length: totalRow + 1 }, (_, r) =>
        Array.from({ length: lastCol + 1 }, (_, c) => cells.get(`${r},${c}`) ?? null));

    return {
        name: PRINT_SHEET_NAME,
        rows,
        merges,
        rowDefs,
        columns: [
            ...columns.slice(0, noteCol).map(c => ({ width: c.width })),
            { width: columns[noteCol].width / 2 }, { width: columns[noteCol].width / 2 },
        ],
        view: { showGridLines: false },
        pageSetup: {
            paperSize: 'a4', orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
            margins: { top: 0.5, bottom: 0.5, left: 0.4, right: 0.4, header: 0.25, footer: 0.25 },
            printTitlesRow: `$${HEAD_ROW + 1}:$${HEAD_ROW + 2}`,
        },
        // 둘째 장부터는 제목이 없으므로 머리말에 적는다. '&'는 머리말 서식 문자라 두 번 써야 글자로 찍힌다
        headerFooter: {
            differentFirst: true,
            oddHeader: `&L${title.replace(/&/g, '&&')}`,
            oddFooter: '&C&P / &N',
            firstFooter: '&C&P / &N',
        },
    };
}
