/**
 * driveLogExportFields 테스트 — Excel/PDF 내보내기 공용 필드 해석 헬퍼
 */
import { describe, it, expect } from 'vitest';
import {
    resolveStartKm, resolveEndKm, resolveDistance, resolveDistanceCell, resolveDateStr, resolveStartTime, resolveStartTimeRaw, formatStartDatePrefix, resolveEndTime,
    attachFuelSummary,
} from '../../lib/driveLogExportFields';
import { toLocalDateStr } from '../../lib/dateUtils';
import { Timestamp } from 'firebase/firestore';

describe('resolveStartKm / resolveEndKm', () => {
    it('신 필드(departureKm/arrivalKm)를 우선한다', () => {
        expect(resolveStartKm({ departureKm: 100, startKm: 999 })).toBe(100);
        expect(resolveEndKm({ arrivalKm: 200, endKm: 999 })).toBe(200);
    });

    it('신 필드가 없으면 구 필드(startKm/endKm)로 폴백한다', () => {
        expect(resolveStartKm({ startKm: 50 })).toBe(50);
        expect(resolveEndKm({ endKm: 80 })).toBe(80);
    });

    it('0은 유효값으로 보존한다 (?? 사용)', () => {
        expect(resolveStartKm({ departureKm: 0, startKm: 5 })).toBe(0);
        expect(resolveEndKm({ arrivalKm: 0, endKm: 5 })).toBe(0);
    });

    it('둘 다 없으면 undefined', () => {
        expect(resolveStartKm({})).toBeUndefined();
        expect(resolveEndKm({})).toBeUndefined();
    });
});

describe('resolveDistance', () => {
    it('도착-출발 양수를 반환한다', () => {
        expect(resolveDistance({ departureKm: 1000, arrivalKm: 1050 })).toBe(50);
        expect(resolveDistance({ startKm: 1000, endKm: 1080 })).toBe(80);
    });

    it('음수/0이면 0을 반환한다 (오입력 방어)', () => {
        expect(resolveDistance({ departureKm: 1050, arrivalKm: 1000 })).toBe(0);
        expect(resolveDistance({ startKm: 100, endKm: 100 })).toBe(0);
    });

    it('필드가 비면 0', () => {
        expect(resolveDistance({})).toBe(0);
    });
});

describe('resolveDistanceCell', () => {
    it('도착-출발을 반환하고 0km 운행은 0을 반환한다', () => {
        expect(resolveDistanceCell({ startKm: 1000, endKm: 1080 })).toBe(80);
        expect(resolveDistanceCell({ departureKm: 500, arrivalKm: 500 })).toBe(0);
        expect(resolveDistanceCell({ startKm: 100, endKm: 100 })).toBe(0);
    });

    it('도착 km가 없으면 null (칸을 비운다)', () => {
        expect(resolveDistanceCell({ startKm: 100 })).toBeNull();
        expect(resolveDistanceCell({ startKm: 100, endKm: 0 })).toBeNull();
        expect(resolveDistanceCell({})).toBeNull();
    });

    it('도착이 출발보다 작으면 null (음수를 적지 않는다)', () => {
        expect(resolveDistanceCell({ startKm: 1050, endKm: 1000 })).toBeNull();
    });
});

describe('resolveDateStr', () => {
    it('date 문자열을 우선한다', () => {
        expect(resolveDateStr({ date: '2026-03-05' })).toBe('2026-03-05');
    });

    it('date가 없으면 timestamp를 로컬 날짜로 변환한다 (Firestore Timestamp)', () => {
        const d = new Date('2026-03-05T09:00:00');
        expect(resolveDateStr({ timestamp: Timestamp.fromDate(d) })).toBe(toLocalDateStr(d));
    });

    // 오프라인 큐가 심은 기록은 Timestamp가 아니라 Date로 저장된다
    it('timestamp가 Date여도 로컬 날짜로 변환한다', () => {
        const d = new Date('2026-03-05T09:00:00');
        expect(resolveDateStr({ timestamp: d })).toBe(toLocalDateStr(d));
    });

    it('둘 다 없으면 fallback을 반환한다', () => {
        expect(resolveDateStr({})).toBe('');
        expect(resolveDateStr({}, '-')).toBe('-');
    });
});

describe('resolveStartTime / resolveEndTime', () => {
    it('신 필드(startTime/endTime)를 우선한다', () => {
        expect(resolveStartTime({ startTime: '09:00', departureTime: '08:00' })).toBe('09:00');
        expect(resolveEndTime({ endTime: '10:00', arrivalTime: '11:00' })).toBe('10:00');
    });

    it('신 필드가 없으면 구 필드(departureTime/arrivalTime)로 폴백한다', () => {
        expect(resolveStartTime({ departureTime: '08:30' })).toBe('08:30');
        expect(resolveEndTime({ arrivalTime: '12:00' })).toBe('12:00');
    });

    it('둘 다 없으면 빈 문자열', () => {
        expect(resolveStartTime({})).toBe('');
    });

    it('이틀 이상 걸린 운행은 출발 날짜를 앞에 붙인다', () => {
        // 날짜 칸에는 도착일이 찍히므로, 접두어가 없으면 17:00 출발 → 10:00 도착이라는
        // 불가능한 기록으로 읽힌다.
        expect(resolveStartTime({ startTime: '17:00', startDate: '2026-09-01' })).toBe('9/1 17:00');
    });

    it('정렬용 원시 시각에는 접두어를 붙이지 않는다', () => {
        // 붙이면 '9/1 17:00'이 문자열 비교에서 여느 HH:MM보다 뒤로 밀려, 가장 먼저 출발한
        // 운행이 그 날짜의 맨 아래로 내려간다.
        expect(resolveStartTimeRaw({ startTime: '17:00', startDate: '2026-09-01' })).toBe('17:00');
    });

    it('당일 운행에는 접두어가 없다', () => {
        expect(formatStartDatePrefix({ startTime: '09:00' })).toBe('');
    });

    it('출발일이 YYYY-MM-DD가 아니면 접두어를 만들지 않는다 — NaN/NaN을 찍지 않는다', () => {
        expect(formatStartDatePrefix({ startTime: '09:00', startDate: '2026' })).toBe('');
        expect(formatStartDatePrefix({ startTime: '09:00', startDate: '' })).toBe('');
        // 하이픈은 있는데 숫자가 아닌 경우 — 오프라인 큐가 값을 망가뜨린 전례가 있어 막는다
        expect(formatStartDatePrefix({ startTime: '09:00', startDate: '2026-ab-cd' })).toBe('');
    });

    it('시각이 없으면 접두어만 남기지 않는다', () => {
        expect(resolveStartTime({ startDate: '2026-09-01' })).toBe('');
        expect(resolveEndTime({})).toBe('');
    });
});

type FuelTestLog = {
    vehicleId?: string;
    date?: string;
    timestamp?: Date;
    startTime?: string;
    startDate?: string;
    fuelSummary?: string;
};

describe('attachFuelSummary', () => {
    it('같은 차량+날짜의 주유를 합산해 첫 운행(출발 시각 오름차순) 행에만 부착한다', () => {
        const logs: FuelTestLog[] = [
            { vehicleId: 'v1', date: '2026-03-05', startTime: '13:00' },
            { vehicleId: 'v1', date: '2026-03-05', startTime: '09:00' },
            { vehicleId: 'v1', date: '2026-03-05', startTime: '11:00' },
        ];
        attachFuelSummary(logs, [
            { vehicleId: 'v1', date: '2026-03-05', fuelType: 'gasoline', fuelAmount: 30, fuelCost: 45000 },
            { vehicleId: 'v1', date: '2026-03-05', fuelType: 'gasoline', fuelAmount: 5.5, fuelCost: 5000 },
        ]);
        // 09:00 행에만 합산 부착 (45000+5000=50000, 30+5.5=35.5)
        expect(logs[1].fuelSummary).toBe('50,000(35.5L)');
        expect(logs[0].fuelSummary).toBeUndefined();
        expect(logs[2].fuelSummary).toBeUndefined();
    });

    it('이틀 걸린 운행이 섞여도 실제로 가장 먼저 출발한 행에 부착한다', () => {
        // 표시용 문자열('9/1 07:00')로 견주면 '9'가 커서 그 행이 맨 뒤로 밀리고,
        // 실제로는 나중에 출발한 09:00 행에 주유 요약이 붙는다.
        const logs: FuelTestLog[] = [
            { vehicleId: 'v1', date: '2026-09-02', startTime: '07:00', startDate: '2026-09-01' },
            { vehicleId: 'v1', date: '2026-09-02', startTime: '09:00' },
        ];
        attachFuelSummary(logs, [
            { vehicleId: 'v1', date: '2026-09-02', fuelType: 'gasoline', fuelAmount: 10, fuelCost: 15000 },
        ]);

        expect(logs[0].fuelSummary).toBe('15,000(10L)');
        expect(logs[1].fuelSummary).toBeUndefined();
    });

    it('전날 밤에 떠난 운행이 그날 아침 운행보다 먼저다 — 시:분만 견주면 뒤바뀐다', () => {
        // 묶음은 도착일 기준이라 9/1 23:00 출발 운행과 9/2 07:00 운행이 같은 묶음에 든다.
        // 시각만 견주면 '07:00' < '23:00'이라 늦게 출발한 쪽에 주유 요약이 붙는다.
        const logs: FuelTestLog[] = [
            { vehicleId: 'v1', date: '2026-09-02', startTime: '07:00' },
            { vehicleId: 'v1', date: '2026-09-02', startTime: '23:00', startDate: '2026-09-01' },
        ];
        attachFuelSummary(logs, [
            { vehicleId: 'v1', date: '2026-09-02', fuelType: 'gasoline', fuelAmount: 10, fuelCost: 15000 },
        ]);

        expect(logs[1].fuelSummary).toBe('15,000(10L)');
        expect(logs[0].fuelSummary).toBeUndefined();
    });

    it('연료 유형별 단위를 표기한다 (electric→kWh, hydrogen→kg)', () => {
        const ev: FuelTestLog[] = [{ vehicleId: 'v1', date: '2026-03-05', startTime: '09:00' }];
        attachFuelSummary(ev, [{ vehicleId: 'v1', date: '2026-03-05', fuelType: 'electric', fuelAmount: 40, fuelCost: 12000 }]);
        expect(ev[0].fuelSummary).toBe('12,000(40kWh)');

        const h2: FuelTestLog[] = [{ vehicleId: 'v1', date: '2026-03-05', startTime: '09:00' }];
        attachFuelSummary(h2, [{ vehicleId: 'v1', date: '2026-03-05', fuelType: 'hydrogen', fuelAmount: 4, fuelCost: 33000 }]);
        expect(h2[0].fuelSummary).toBe('33,000(4kg)');
    });

    it('date 대신 timestamp를 쓰는 운행일지도 주유 date와 매칭한다', () => {
        const d = new Date('2026-03-05T09:00:00');
        const logs: FuelTestLog[] = [{ vehicleId: 'v1', timestamp: d, startTime: '09:00' }];
        attachFuelSummary(logs, [{ vehicleId: 'v1', date: toLocalDateStr(d), fuelType: 'gasoline', fuelAmount: 10, fuelCost: 15000 }]);
        expect(logs[0].fuelSummary).toBe('15,000(10L)');
    });

    it('주유 없는 차량+날짜, 다른 차량은 부착하지 않는다', () => {
        const logs: FuelTestLog[] = [
            { vehicleId: 'v1', date: '2026-03-05', startTime: '09:00' },
            { vehicleId: 'v2', date: '2026-03-05', startTime: '09:00' },
        ];
        attachFuelSummary(logs, [{ vehicleId: 'v1', date: '2026-03-06', fuelType: 'gasoline', fuelAmount: 10, fuelCost: 15000 }]);
        expect(logs[0].fuelSummary).toBeUndefined();
        expect(logs[1].fuelSummary).toBeUndefined();
    });

    it('주유 기록이 비면 원본을 그대로 반환한다', () => {
        const logs: FuelTestLog[] = [{ vehicleId: 'v1', date: '2026-03-05', startTime: '09:00' }];
        expect(attachFuelSummary(logs, [])).toBe(logs);
        expect(logs[0].fuelSummary).toBeUndefined();
    });
});
