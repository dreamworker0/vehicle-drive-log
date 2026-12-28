/**
 * excelExport.js 테스트
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// 실제로 파일을 만들되, 어떤 시트를 넘겼는지 볼 수 있게 감싼다
vi.mock('hucre/xlsx', async (importOriginal) => {
    const actual = await importOriginal<typeof import('hucre/xlsx')>();
    return { ...actual, writeXlsx: vi.fn(actual.writeXlsx) };
});

// 반출 기록 콜러블(fire-and-forget)이 실제 Cloud Functions로 나가지 않도록 막는다
vi.mock('../../lib/audit/recordExport', () => ({ recordExport: vi.fn() }));

import { downloadDriveLogsExcel } from '../../lib/excelExport';
import { writeXlsx, readXlsx } from 'hucre/xlsx';
import { Timestamp } from 'firebase/firestore';

/** 마지막으로 만든 파일의 데이터 시트를 머리글 → 값 객체로 (열 구성을 그대로 볼 수 있다) */
function lastSheetRows(): Record<string, unknown>[] {
    const [head, ...rows] = vi.mocked(writeXlsx).mock.lastCall![0].sheets[0].rows as unknown[][];
    return rows.map(row => Object.fromEntries(head.map((key, i) => [key, row[i]])));
}

/** 브라우저가 내려받은 파일 이름 */
const downloaded: string[] = [];

beforeEach(() => {
    downloaded.length = 0;
    vi.mocked(writeXlsx).mockClear();
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloaded.push(this.download);
    });
});

describe('downloadDriveLogsExcel', () => {
    it('빈 배열이면 onError를 호출하고 false를 반환해야 한다', async () => {
        const onError = vi.fn();
        const result = await downloadDriveLogsExcel([], '테스트', { onError });
        expect(onError).toHaveBeenCalledWith('다운로드할 데이터가 없습니다.');
        expect(result).toBe(false);
    });

    it('null이면 onError를 호출하고 false를 반환해야 한다', async () => {
        const onError = vi.fn();
        const result = await downloadDriveLogsExcel(null as unknown as Parameters<typeof downloadDriveLogsExcel>[0], '테스트', { onError });
        expect(onError).toHaveBeenCalled();
        expect(result).toBe(false);
    });

    it('정상 데이터면 데이터·출력 시트가 든 파일을 내려받고, 열면 출력 시트가 먼저 보인다', async () => {
        const logs = [
            {
                date: '2026-03-05',
                driverName: '홍길동',
                vehicleName: '소나타',
                startTime: '09:00',
                endTime: '10:00',
                destination: '시청',
                purpose: '관공서',
                startKm: 1000,
                endKm: 1050,
                passengerCount: 2,
                notes: '',
            },
        ];

        await downloadDriveLogsExcel(logs, '운행일지_테스트');

        expect(downloaded).toEqual(['운행일지_테스트.xlsx']);
        const content = await vi.mocked(writeXlsx).mock.results[0].value as Uint8Array;
        const workbook = await readXlsx(content);
        expect(workbook.sheets.map(sheet => sheet.name)).toEqual(['운행일지_데이터', '운행일지_출력']);
        expect(workbook.activeSheet).toBe(1);
        expect(workbook.sheets[0].rows[1].slice(0, 5)).toEqual(['2026-03-05', '09:00', '10:00', '홍길동', '소나타']);
    });

    it('기본 파일명은 "운행일지"여야 한다', async () => {
        const logs = [{ date: '2026-03-05', driverName: '테스트' }];
        await downloadDriveLogsExcel(logs);
        expect(downloaded).toEqual(['운행일지.xlsx']);
    });

    // 출발지 열은 옵션이 아니라 데이터가 정한다 — 분관을 등록한 기관의 기록에만 값이 있다.
    it('출발지가 있는 기록이면 출발지 열을 차량과 목적지 사이에 넣는다', async () => {
        await downloadDriveLogsExcel([
            { date: '2026-03-05', vehicleName: '소나타', startLocation: '제2분관', destination: '시청' },
            { date: '2026-03-06', vehicleName: '스타렉스', destination: '주민센터' },
        ]);

        const rows = lastSheetRows();
        expect(Object.keys(rows[0])).toEqual([
            '날짜', '출발시각', '도착시각', '운전자', '차량', '출발지', '목적지', '사용목적',
            '출발Km', '도착Km', '주행거리(km)', '탑승인원', '비고',
        ]);
        expect(rows[0]['출발지']).toBe('제2분관');
        // 값이 없는 행에도 키는 있어야 열이 밀리지 않는다
        expect(rows[1]).toHaveProperty('출발지', null);
    });

    it('0km 운행은 주행거리를 0으로, 도착 km가 없는 기록은 빈칸으로 적는다', async () => {
        await downloadDriveLogsExcel([
            { date: '2026-03-05', startKm: 1000, endKm: 1000 },
            { date: '2026-03-06', startKm: 1000, endKm: 1012 },
            { date: '2026-03-07', startKm: 1012 },
        ]);

        const rows = lastSheetRows();
        expect(rows.map(r => r['주행거리(km)'])).toEqual([0, 12, null]);
    });

    it('분관을 쓰지 않는 기관의 파일에는 출발지 열이 없다', async () => {
        await downloadDriveLogsExcel([
            { date: '2026-03-05', vehicleName: '소나타', destination: '시청' },
        ]);

        const rows = lastSheetRows();
        expect(Object.keys(rows[0])).not.toContain('출발지');
    });

    it('Firestore timestamp 형식 로그도 처리해야 한다', async () => {
        const logs = [
            {
                timestamp: Timestamp.fromDate(new Date('2026-03-05T09:00:00')),
                driverName: '테스트',
                vehicleDisplayName: '스타렉스',
                departureTime: '09:00',
                arrivalTime: '10:00',
                destination: '본사',
                departureKm: 5000,
                arrivalKm: 5080,
                energyCost: 30000,
            },
        ];

        await downloadDriveLogsExcel(logs);
        expect(lastSheetRows()[0]).toMatchObject({ '날짜': '2026-03-05', '차량': '스타렉스', '주행거리(km)': 80 });
    });
});
