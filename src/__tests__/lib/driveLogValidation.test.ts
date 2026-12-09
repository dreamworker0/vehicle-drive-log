/**
 * driveLogValidation 단위 테스트
 * 실제 유틸리티 모듈(hooks/utils/driveLogValidation)에서 import하여 검증
 */
import { describe, it, expect } from 'vitest';
import { validateDriveLogForm, buildDriveTimestamp, buildLogData } from '../../hooks/utils/driveLogValidation';

describe('운행일지 폼 유효성 검증', () => {
    const validForm = {
        vehicleId: 'v1',
        destination: '서울역',
        startKm: '1000',
        endKm: '1050',
    };

    it('정상 입력은 valid: true를 반환한다', () => {
        const result = validateDriveLogForm(validForm);
        expect(result.valid).toBe(true);
        expect(result.message).toBeNull();
    });

    it('차량 미선택 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, vehicleId: '' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('차량을 선택해주세요.');
    });

    it('목적지 빈값 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, destination: '  ' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('목적지를 입력해주세요.');
    });

    it('운행 목적은 기관이 필수로 정했을 때만 막는다', () => {
        expect(validateDriveLogForm({ ...validForm, purpose: ' ' }).valid).toBe(true);
        const result = validateDriveLogForm({ ...validForm, purpose: ' ' }, { purposeRequired: true });
        expect(result.valid).toBe(false);
        expect(result.message).toMatch(/운행 목적을 입력해주세요/);
        expect(validateDriveLogForm({ ...validForm, purpose: '은행 방문' }, { purposeRequired: true }).valid).toBe(true);
    });

    it('Km 빈값 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: '' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('출발 km와 도착 km를 입력해주세요.');
    });

    it('Km 숫자가 아닌 값 입력 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: 'abc' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('km 값이 올바르지 않습니다.');
    });

    it('Km 음수값 입력 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: '-100', endKm: '100' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('km 값은 0 이상이어야 합니다.');
    });

    it('도착Km가 출발Km보다 작으면 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: '1050', endKm: '1000' });
        expect(result.valid).toBe(false);
        expect(result.message).toBe('도착 km는 출발 km보다 크거나 같아야 합니다.');
    });

    it('도착Km가 출발Km와 같으면 통과한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: '1050', endKm: '1050' });
        expect(result.valid).toBe(true);
    });

    it('한 번에 10,000km 이상 운행 시 에러를 반환한다', () => {
        const result = validateDriveLogForm({ ...validForm, startKm: '1000', endKm: '12000' });
        expect(result.valid).toBe(false);
        expect(result.message).toContain('10,000km');
    });

    describe('전기차 배터리 검증', () => {
        it('배터리가 0~100% 범위이면 통과한다', () => {
            const result = validateDriveLogForm(
                { ...validForm, batteryStart: '80', batteryEnd: '50' },
                { isElectric: true }
            );
            expect(result.valid).toBe(true);
        });

        it('배터리가 100% 초과하면 에러를 반환한다', () => {
            const result = validateDriveLogForm(
                { ...validForm, batteryStart: '120' },
                { isElectric: true }
            );
            expect(result.valid).toBe(false);
            expect(result.message).toBe('배터리 값은 0~100% 사이여야 합니다.');
        });

        it('배터리가 음수이면 에러를 반환한다', () => {
            const result = validateDriveLogForm(
                { ...validForm, batteryEnd: '-5' },
                { isElectric: true }
            );
            expect(result.valid).toBe(false);
            expect(result.message).toBe('배터리 값은 0~100% 사이여야 합니다.');
        });
    });

    describe('하이패스 사용후 금액 검증', () => {
        // 이 값은 저장 시 increment(-(사용전 - 사용후))로 카드 잔액에 반영되므로,
        // 음수를 통과시키면 운행일지뿐 아니라 카드 잔액까지 어긋난다.
        it('0 이상이면 통과한다', () => {
            const result = validateDriveLogForm({ ...validForm, hipassBalanceAfter: '0' });
            expect(result.valid).toBe(true);
        });

        it('음수이면 에러를 반환한다', () => {
            const result = validateDriveLogForm({ ...validForm, hipassBalanceAfter: '-5000' });
            expect(result.valid).toBe(false);
            expect(result.message).toBe('하이패스 사용후 금액은 0 이상이어야 합니다.');
        });

        it('숫자가 아니면 에러를 반환한다', () => {
            const result = validateDriveLogForm({ ...validForm, hipassBalanceAfter: 'abc' });
            expect(result.valid).toBe(false);
            expect(result.message).toBe('하이패스 사용후 금액이 올바르지 않습니다.');
        });

        it('미입력(빈 문자열)이면 검사하지 않는다', () => {
            const result = validateDriveLogForm({ ...validForm, hipassBalanceAfter: '' });
            expect(result.valid).toBe(true);
        });
    });
});

describe('buildDriveTimestamp', () => {
    it('소급 입력 시 선택 날짜 기준 타임스탬프를 생성한다', () => {
        const ts = buildDriveTimestamp('2026-01-15', '17:30', '09:00');
        expect(ts.getFullYear()).toBe(2026);
        expect(ts.getMonth()).toBe(0); // 0-indexed → 1월
        expect(ts.getDate()).toBe(15);
        expect(ts.getHours()).toBe(17);
        expect(ts.getMinutes()).toBe(30);
    });

    it('오늘 날짜면 입력된 시간 기준 타임스탬프를 생성한다', () => {
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const ts = buildDriveTimestamp(todayStr, '17:30', '09:00');
        // 오늘이라도 endTime(17:30) 기반으로 생성
        expect(ts.getHours()).toBe(17);
        expect(ts.getMinutes()).toBe(30);
        expect(ts.getDate()).toBe(now.getDate());
    });
});

describe('buildLogData', () => {
    const baseForm = {
        vehicleId: 'v1', vehicleName: '체어맨',
        driverUid: '', driverName: '',
        purpose: '출장', destination: '서울역',
        startKm: '1000', endKm: '1050',
        startTime: '09:00', endTime: '17:30',
        batteryStart: '', batteryEnd: '',
        notes: '비고 없음', driveDate: '2026-01-15',
        hipassBalanceAfter: '',
        endDate: '',
        needsRefuel: false,
    };

    it('폼 데이터를 로그 객체로 변환한다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [{ name: '김철수' }],
            externalPassengerNames: '김종원, 이영희, ',
            externalPassengerCount: 2,
            isRetroactive: true,
        };

        const result = buildLogData(baseForm, context);
        expect(result.organizationId).toBe('org1');
        expect(result.vehicleId).toBe('v1');
        expect(result.startKm).toBe(1000);
        expect(result.endKm).toBe(1050);
        expect(result.distance).toBe(50);

        // 기사 1 + 이름이 적힌 3명(직원 1 + 직접 입력 2) + 이름 없이 숫자로만 센 2명
        expect(result.passengerCount).toBe(6);
        expect(result.passengerNames).toEqual(['김철수', '김종원', '이영희']);
        expect(result.isRetroactive).toBe(true);
    });

    it('이름만 적은 동승자도 탑승인원에 센다 — 이용자는 직원 목록에 없어 이름으로만 적힌다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [],
            externalPassengerNames: '김이용, 박이용',
            // '외부 인원' 숫자는 올리지 않았다 — 예전에는 이 경우 운전자 1명으로 저장됐다
            externalPassengerCount: 0,
            isRetroactive: false,
        };

        const result = buildLogData(baseForm, context);
        expect(result.passengerCount).toBe(3);
        expect(result.passengerNames).toEqual(['김이용', '박이용']);
    });

    it('자동완성으로 직접 입력칸에 들어온 조직원 이름은 두 번 세지 않는다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [{ name: '김철수' }],
            externalPassengerNames: '김철수, 박이용',
            externalPassengerCount: 0,
            isRetroactive: false,
        };

        const result = buildLogData(baseForm, context);
        expect(result.passengerNames).toEqual(['김철수', '박이용']);
        expect(result.passengerCount).toBe(3);
    });

    describe('도착 계기판 사진 확인 표시(endKmSource)', () => {
        const ctx = (over: Record<string, unknown> = {}) => ({
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [],
            isRetroactive: false,
            ...over,
        });

        it('사진이 읽어 준 값을 그대로 저장하면 표시를 남긴다', () => {
            const result = buildLogData(baseForm, ctx({ ocrUsed: true, ocrRecognizedKm: 1050 }));
            expect(result.endKmSource).toBe('ocr');
        });

        it('사진 뒤에 손으로 고쳐 쓴 값에는 표시를 남기지 않는다', () => {
            // 사진은 1048로 읽었는데 저장되는 값은 1050 — 사람이 고친 값이다
            const result = buildLogData(baseForm, ctx({ ocrUsed: true, ocrRecognizedKm: 1048 }));
            expect(result.endKmSource).toBeUndefined();
        });

        it('사진을 안 썼으면 표시가 없다', () => {
            const result = buildLogData(baseForm, ctx());
            expect(result.endKmSource).toBeUndefined();
        });

        it('수정 저장에서 도착 km를 건드리지 않았으면 표시를 지킨다', () => {
            const result = buildLogData(baseForm, ctx({
                previousLog: { endKm: 1050, endKmSource: 'ocr' as const },
            }));
            expect(result.endKmSource).toBe('ocr');
        });

        it('수정에서 도착 km를 바꾸면 표시가 사라진다 — 더 이상 사진으로 확인된 값이 아니다', () => {
            const result = buildLogData({ ...baseForm, endKm: '1060' }, ctx({
                previousLog: { endKm: 1050, endKmSource: 'ocr' as const },
            }));
            expect(result.endKmSource).toBeUndefined();
        });
    });

    it('폼에 대표 운전자가 없으면 작성자로 폴백하고, createdByUid는 항상 작성자다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [],
            isRetroactive: false,
        };
        const result = buildLogData(baseForm, context);
        expect(result.driverUid).toBe('u1');
        expect(result.driverName).toBe('홍길동');
        expect(result.createdByUid).toBe('u1');
    });

    it('대표 운전자를 타인으로 지정해도 createdByUid는 작성자로 유지된다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [],
            isRetroactive: false,
        };
        const form = { ...baseForm, driverUid: 'u2', driverName: '김영수' };
        const result = buildLogData(form, context);
        expect(result.driverUid).toBe('u2');
        expect(result.driverName).toBe('김영수');
        expect(result.createdByUid).toBe('u1');
    });

    it('공동 운전자는 조직원 선택분 + 직접 입력분으로 구성되며, 주행거리·탑승인원에 반영되지 않는다', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [{ name: '김철수' }],
            externalPassengerCount: 0,
            coDrivers: [{ id: 'u3', name: '박운전' }],
            externalCoDriverNames: '최교대, ',
            isRetroactive: false,
        };
        const result = buildLogData(baseForm, context);
        expect(result.coDriverNames).toEqual(['박운전', '최교대']);
        expect(result.coDriverUids).toEqual(['u3']);
        // 거리는 그대로, 탑승인원은 운전자(1) + 동승자(1) = 2 (공동운전자 미반영)
        expect(result.distance).toBe(50);
        expect(result.passengerCount).toBe(2);
    });

    it('공동 운전자가 없으면 관련 필드를 저장하지 않는다(undefined)', () => {
        const context = {
            orgId: 'org1',
            user: { uid: 'u1', displayName: '홍길동', email: 'hong@test.com' },
            userData: { name: '홍길동' },
            selectedVehicle: { vehicleType: 'sedan' },
            selectedPassengers: [],
            isRetroactive: false,
        };
        const result = buildLogData(baseForm, context);
        expect(result.coDriverNames).toBeUndefined();
        expect(result.coDriverUids).toBeUndefined();
    });
});
