/**
 * 운행일지 내보내기(Excel/PDF) 공용 필드 해석 헬퍼.
 *
 * 운행일지 문서는 구·신 필드명이 혼재한다(예: startKm/departureKm, endKm/arrivalKm,
 * startTime/departureTime). Excel·PDF 내보내기가 동일한 별칭 해석을 각자 중복 구현하고
 * 있어, 같은 거리 계산식이 네 곳에 흩어져 있었다. 단일 원본으로 모아 정렬·표시·합계가
 * 항상 동일한 규칙을 따르도록 한다.
 */
import { toLocalDateStr, toDateOrNull } from './dateUtils';
import type { FirestoreTimestamp } from '../types/common';

/** Excel/PDF 내보내기에서 공통으로 읽는 운행일지 필드의 최소 형태 */
export interface ExportableDriveLog {
    date?: string;
    timestamp?: FirestoreTimestamp;
    startTime?: string;
    endTime?: string;
    /** 출발일. 이틀 이상 걸린 운행에서만 있다(도착일은 timestamp가 담는다). */
    startDate?: string;
    departureTime?: string;
    arrivalTime?: string;
    departureKm?: number;
    arrivalKm?: number;
    startKm?: number;
    endKm?: number;
}

/** 출발 Km (departureKm 우선, 없으면 startKm). 0은 보존하고 둘 다 없으면 undefined. */
export function resolveStartKm(log: ExportableDriveLog): number | undefined {
    return log.departureKm ?? log.startKm;
}

/** 도착 Km (arrivalKm 우선, 없으면 endKm). 0은 보존하고 둘 다 없으면 undefined. */
export function resolveEndKm(log: ExportableDriveLog): number | undefined {
    return log.arrivalKm ?? log.endKm;
}

/** 주행거리. 도착-출발이 양수일 때만 그 값을, 그 외에는 0을 반환한다. */
export function resolveDistance(log: ExportableDriveLog): number {
    const dist = (log.arrivalKm || log.endKm || 0) - (log.departureKm || log.startKm || 0);
    return dist > 0 ? dist : 0;
}

/**
 * 표의 주행거리 칸에 적을 값. 도착 km가 적혀 있고 도착이 출발 이상이면 그 거리(**0 포함**),
 * 아니면 `null`(칸을 비운다).
 *
 * 가까운 곳을 다녀오면 계기판이 그대로라 거리가 0인 운행이 실제로 있다. 예전에는 0을
 * 빈칸으로 찍어 "안 적은 기록"과 구별되지 않았다(2026-12-04 궁동종합사회복지관 의견).
 * 도착 km가 없는 기록(운행 중·미입력)과 도착이 출발보다 작은 오입력은 지금처럼 비운다.
 * 거리 계산은 `resolveDistance`와 같은 식이라 값이 있으면 두 함수가 같은 숫자를 낸다.
 */
export function resolveDistanceCell(log: ExportableDriveLog): number | null {
    const end = log.arrivalKm || log.endKm || 0;
    if (end <= 0) return null;
    const dist = end - (log.departureKm || log.startKm || 0);
    return dist >= 0 ? dist : null;
}

/** 날짜 문자열 (date 우선, 없으면 timestamp를 로컬 날짜로 변환). 둘 다 없으면 fallback. */
export function resolveDateStr(log: ExportableDriveLog, fallback = ''): string {
    const ts = toDateOrNull(log.timestamp);
    return log.date || (ts ? toLocalDateStr(ts) : fallback);
}

/**
 * 출발 시각 (startTime 우선, 없으면 departureTime).
 *
 * 이틀 이상 걸린 운행이면 **날짜를 앞에 붙인다**(`9/1 17:00`). 날짜 칸에는 도착일이
 * 찍히므로, 그것만 보면 17:00 출발 → 10:00 도착이라는 불가능한 기록으로 읽힌다.
 */
export function resolveStartTime(log: ExportableDriveLog): string {
    return `${formatStartDatePrefix(log)}${resolveStartTimeRaw(log)}`;
}

/**
 * 출발 시각만 — 날짜 접두어 **없이**.
 *
 * 정렬·비교에는 이쪽을 써야 한다. `resolveStartTime`이 붙이는 `9/1 `은 문자열 비교에서
 * 여느 `HH:MM`보다 뒤로 밀려(`'9' > '1'`), 정렬 키로 쓰면 다일 운행이 그 날짜의 맨 아래로
 * 내려간다 — 실제로는 가장 먼저 출발한 운행인데도.
 */
export function resolveStartTimeRaw(log: ExportableDriveLog): string {
    return log.startTime || log.departureTime || '';
}

/**
 * 이틀 이상 걸린 운행의 출발 날짜 접두어(`9/1 `). 당일 운행이면 빈 문자열.
 *
 * 표시하는 쪽이 여럿이라(목록 행·PDF·엑셀) 판정과 형식을 한 군데로 모은다.
 */
export function formatStartDatePrefix(log: ExportableDriveLog): string {
    if (!log.startDate || !resolveStartTimeRaw(log)) return '';
    const [, m, d] = log.startDate.split('-');
    // 숫자가 아니면 접두어를 만들지 않는다 — 'NaN/NaN'을 서식에 찍는 것보다 아무것도 안 붙이는
    // 편이 낫다(오프라인 큐가 값을 망가뜨린 적이 있어 방어한다).
    if (!m || !d || !/^\d+$/.test(m) || !/^\d+$/.test(d)) return '';
    return `${Number(m)}/${Number(d)} `;
}

/** 도착 시각 (endTime 우선, 없으면 arrivalTime). */
export function resolveEndTime(log: ExportableDriveLog): string {
    return log.endTime || log.arrivalTime || '';
}

/**
 * 결재용 양식(PDF·엑셀 출력 시트)의 행 순서 — 날짜 오름차순, 같은 날짜 안에서는 출발 시각 오름차순.
 *
 * 날짜 접두어가 붙지 않은 원래 시각으로 견준다 — 접두어가 붙으면 다일 운행이 문자열 비교에서
 * 그 날짜의 맨 뒤로 밀린다.
 */
export function compareByDeparture(a: ExportableDriveLog, b: ExportableDriveLog): number {
    return resolveDateStr(a).localeCompare(resolveDateStr(b))
        || resolveStartTimeRaw(a).localeCompare(resolveStartTimeRaw(b));
}

/** 비고 칸을 만드는 데 필요한 필드 */
export interface HipassNoteFields {
    notes?: string;
    hipassCardNumber?: string;
    hipassBalanceBefore?: number;
    hipassBalanceAfter?: number;
}

/** 결재용 양식의 비고 — 하이패스 포함이면 사용액·잔액을 비고 뒤에 붙인다 */
export function buildExportNote(log: HipassNoteFields, includeHipass = false): string {
    const note = log.notes || '';
    if (!includeHipass || !log.hipassCardNumber) return note;
    // hipassBalanceAfter는 '사용 후 잔액'(직원이 입력), hipassBalanceBefore는 '사용 전 잔액'(카드 잔액).
    // 사용액은 before - after다 — submitDriveLog(usedAmount)·VehicleStatusSection 표시와 같은 규칙.
    // 과거에는 after를 '사용액', before-after를 '남음'으로 인쇄해 두 값이 뒤바뀌어 나갔다.
    const remaining = log.hipassBalanceAfter ?? 0;
    const used = Math.max(0, (log.hipassBalanceBefore ?? 0) - remaining);
    const hipassInfo = `[하이패스] ${used.toLocaleString()}원 사용, ${remaining.toLocaleString()}원 남음`;
    return note ? `${note} / ${hipassInfo}` : hipassInfo;
}

/** 주유 조인에 필요한 운행일지 최소 형태 (조인 결과를 기록할 fuelSummary 포함) */
interface FuelJoinableDriveLog extends ExportableDriveLog {
    vehicleId?: string;
    fuelSummary?: string;
}

/** 조인에 필요한 주유 기록 최소 형태 (getFuelLogs가 반환하는 느슨한 문서를 그대로 수용) */
interface FuelJoinRecord {
    vehicleId?: string;
    date?: string;
    fuelType?: string;
    fuelAmount?: number;
    fuelCost?: number;
    [key: string]: unknown;
}

/** 연료 유형에 따른 단위 (충전은 kWh/kg, 주유는 L). downloadFuelLogsExcel과 동일 규칙. */
function fuelUnit(fuelType?: string): string {
    if (fuelType === 'hydrogen') return 'kg';
    if (fuelType === 'electric') return 'kWh';
    return 'L';
}

/**
 * 주유 기록을 운행일지에 조인해 `fuelSummary`(주유금액(주유량))를 부착한다.
 *
 * - 주유 기록은 별도 컬렉션이라 `차량ID + 날짜`로 매칭되며 1:N이다.
 * - 같은 차량·날짜의 주유금액·주유량을 합산한 뒤, 그날 첫 운행(출발 시각 오름차순) 행에만
 *   부착한다. 나머지 행은 비워 열 합계 시 중복 계산을 막는다.
 * - 내보내기용 로컬 객체를 그대로 변형(mutate)하며, 편의상 같은 배열을 반환한다.
 */
export function attachFuelSummary<T extends FuelJoinableDriveLog>(
    logs: T[],
    fuelLogs: FuelJoinRecord[],
): T[] {
    if (!fuelLogs || fuelLogs.length === 0) return logs;

    // 1) 차량+날짜별 주유 합산
    const fuelByKey = new Map<string, { cost: number; amount: number; fuelType?: string }>();
    for (const f of fuelLogs) {
        if (!f.vehicleId || !f.date) continue;
        const key = `${f.vehicleId}__${f.date}`;
        const acc = fuelByKey.get(key) ?? { cost: 0, amount: 0, fuelType: f.fuelType };
        acc.cost += f.fuelCost || 0;
        acc.amount += f.fuelAmount || 0;
        fuelByKey.set(key, acc);
    }
    if (fuelByKey.size === 0) return logs;

    // 2) 운행일지를 차량+날짜로 그룹핑
    const logsByKey = new Map<string, T[]>();
    for (const log of logs) {
        if (!log.vehicleId) continue;
        const key = `${log.vehicleId}__${resolveDateStr(log)}`;
        if (!fuelByKey.has(key)) continue; // 주유 없는 그룹은 건너뜀
        const arr = logsByKey.get(key);
        if (arr) arr.push(log);
        else logsByKey.set(key, [log]);
    }

    // 3) 각 그룹의 첫 운행(출발 시각 오름차순) 행에만 요약 부착
    for (const [key, groupLogs] of logsByKey) {
        const { cost, amount, fuelType } = fuelByKey.get(key)!;
        // 묶음은 **도착일** 기준이라 시:분만 견주면 어긋난다. 9/1 23:00에 떠나 9/2에 닿은
        // 운행은 9/2 07:00 운행보다 먼저 출발했는데도 뒤로 밀린다. 출발 날짜부터 견준다.
        const departureKey = (log: FuelJoinableDriveLog) =>
            `${log.startDate || resolveDateStr(log)} ${resolveStartTimeRaw(log)}`;
        const first = groupLogs.reduce((a, b) =>
            departureKey(a).localeCompare(departureKey(b)) <= 0 ? a : b,
        );
        first.fuelSummary = `${cost.toLocaleString()}(${amount.toLocaleString()}${fuelUnit(fuelType)})`;
    }

    return logs;
}
