/**
 * editKmRange — 운행일지 수정 모드 km 범위 검증
 */
import { describe, it, expect } from 'vitest';
import { validateEditKmRange, validateNewLogNextKm } from '../../hooks/driveLogForm/editKmRange';
import type { DriveLogForm } from '../../hooks/driveLogForm/types';
import type { DriveLog } from '../../types/driveLog';

const form = (startKm: string, endKm: string) =>
    ({ startKm, endKm } as unknown as DriveLogForm);
const log = (startKm: number, endKm: number) =>
    ({ id: 'x', startKm, endKm } as unknown as DriveLog);

describe('validateEditKmRange', () => {
    it('인접 기록이 없으면 항상 통과(null)', () => {
        expect(validateEditKmRange(form('100', '200'), null, null)).toBeNull();
    });

    it('출발 km가 직전 기록 출발 이상이면 통과', () => {
        expect(validateEditKmRange(form('150', '200'), log(100, 150), null)).toBeNull();
    });

    it('출발 km가 직전 기록 출발보다 작으면 위반 메시지', () => {
        const msg = validateEditKmRange(form('90', '200'), log(100, 150), null);
        expect(msg).toContain('출발 km는 직전 기록의 출발');
    });

    it('도착 km가 직후 기록 도착 이하이면 통과', () => {
        expect(validateEditKmRange(form('100', '250'), null, log(250, 300))).toBeNull();
    });

    it('도착 km가 직후 기록 도착보다 크면 위반 메시지', () => {
        const msg = validateEditKmRange(form('100', '350'), null, log(250, 300));
        expect(msg).toContain('도착 km는 직후 기록의 도착');
    });

    it('경계값(같은 값)은 통과', () => {
        expect(validateEditKmRange(form('100', '300'), log(100, 150), log(250, 300))).toBeNull();
    });
});

describe('validateNewLogNextKm (새 기록·누락 운행)', () => {
    it('다음 기록이 없으면 통과', () => {
        expect(validateNewLogNextKm(form('100', '999'), null)).toBeNull();
    });

    it('도착 km가 다음 기록 도착 이하이면 통과(같은 값 포함)', () => {
        expect(validateNewLogNextKm(form('100', '250'), log(200, 300))).toBeNull();
        expect(validateNewLogNextKm(form('100', '300'), log(200, 300))).toBeNull();
    });

    it('도착 km가 다음 기록 도착보다 크면 저장을 막는 메시지에 다음 기록을 함께 보인다', () => {
        const next = {
            id: 'n', startKm: 51200, endKm: 51250, startTime: '14:00', driverName: '김운전',
            timestamp: new Date(2026, 11, 10, 15, 0),
        } as unknown as DriveLog;
        const msg = validateNewLogNextKm(form('51100', '51300'), next);
        expect(msg).toContain('저장할 수 없습니다');
        expect(msg).toContain('51,250');
        expect(msg).toContain('14:00');
        expect(msg).toContain('김운전');
        expect(msg).toContain('12월 10일');
    });

    it('다음 기록의 도착 km가 비어 있으면(0) 비교하지 않는다', () => {
        expect(validateNewLogNextKm(form('100', '500'), log(200, 0))).toBeNull();
    });
});
