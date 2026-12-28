/**
 * 엑셀 파일 만들기·내려받기 공용 도우미.
 *
 * hucre는 여기서만 불러온다 — 파일을 만들 때 동적으로 가져오므로 첫 로드에 들어가지 않는다.
 * (xlsx 무료판은 테두리·결재란·쪽 설정을 저장하지 못해 2026-12-28에 바꿨다)
 */
import type { WriteSheet } from 'hucre/xlsx';

type TableRow = Record<string, string | number>;

/** 머리글 한 줄 + 값으로 된 목록 시트. 머리글은 첫 행의 키 순서를 따르고, 빈 문자열은 빈 칸으로 둔다 */
export function buildTableSheet(name: string, rows: TableRow[], widths: number[]): WriteSheet {
    return {
        name,
        rows: [Object.keys(rows[0] ?? {}), ...rows.map(row => Object.values(row).map(v => (v === '' ? null : v)))],
        columns: widths.map(width => ({ width })),
    };
}

/**
 * 시트들을 엑셀 파일로 만들어 내려받는다.
 * @param filename - 확장자를 뺀 파일명
 * @param activeSheet - 파일을 열 때 먼저 보일 시트 번호 (0부터)
 */
export async function saveXlsxFile(sheets: WriteSheet[], filename: string, activeSheet = 0): Promise<void> {
    const { writeXlsx } = await import('hucre/xlsx');
    const content = await writeXlsx({ sheets, activeSheet, defaultFont: { name: '맑은 고딕', size: 11 } });
    const url = URL.createObjectURL(new Blob([content as Uint8Array<ArrayBuffer>], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // 바로 해제하면 일부 브라우저에서 받기가 끊긴다
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
