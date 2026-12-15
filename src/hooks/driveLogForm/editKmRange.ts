/**
 * driveLogForm/editKmRange.ts
 * 운행일지 수정 모드에서 출발/도착 km가 직전·직후 기록의 범위 안에 있는지 검증한다.
 * (useDriveLogSubmit.handleSubmit에서 추출한 순수 함수)
 */
import type { DriveLogForm } from './types';
import type { DriveLog } from '../../types/driveLog';
import { toDateOrNull } from '../../lib/dateUtils';

/**
 * 수정 모드 km 범위 검증.
 * @returns 위반 메시지(사용자 안내용) 또는 위반이 없으면 null
 */
export function validateEditKmRange(
    form: DriveLogForm,
    lastDriveLog: DriveLog | null,
    nextDriveLog: DriveLog | null,
): string | null {
    const startKm = Number(form.startKm || 0);
    const endKm = Number(form.endKm || 0);

    if (lastDriveLog && startKm < (lastDriveLog.startKm || 0)) {
        return `출발 km는 직전 기록의 출발(${lastDriveLog.startKm?.toLocaleString()} km) 이상이어야 합니다.`;
    }
    if (nextDriveLog && endKm > (nextDriveLog.endKm || 0)) {
        return `도착 km는 직후 기록의 도착(${nextDriveLog.endKm?.toLocaleString()} km) 이하여야 합니다.`;
    }
    return null;
}

/**
 * 새 기록(누락 운행 소급 입력 포함)의 도착 km가 **바로 다음 기록의 도착 km보다 큰지** 검증한다.
 *
 * 계기판 숫자는 뒤로 갈 수 없으므로 이 경우는 둘 중 하나가 오타다. 예전에는 경고만 띄우고 저장했고,
 * 서버(`alignNextLogStartKm` → `push`)가 뒤 기록 전부와 차량 km를 같은 폭으로 밀었다. 그러면 다른
 * 운전자들이 바르게 적은 숫자까지 바뀌어 어디가 틀렸는지 찾기 어려웠다(2026-12-15 기관 의견).
 * 수정 모드는 `validateEditKmRange`가 이미 같은 경계로 막는다 — 새 기록도 막아 둘을 맞춘다.
 *
 * 다음 기록의 도착 km가 0 이하(아직 도착을 적지 않은 기록 등)면 비교할 수 없어 통과시킨다.
 * @returns 위반 메시지(사용자 안내용) 또는 위반이 없으면 null
 */
export function validateNewLogNextKm(
    form: DriveLogForm,
    nextDriveLog: DriveLog | null,
): string | null {
    const endKm = Number(form.endKm || 0);
    const nextEndKm = Number(nextDriveLog?.endKm || 0);
    if (!nextDriveLog || nextEndKm <= 0 || endKm <= nextEndKm) return null;

    // timestamp는 도착 시각이다 — 날짜는 그걸로, 시각은 사람이 읽기 쉬운 출발 시각으로 보인다.
    const arrived = toDateOrNull(nextDriveLog.timestamp);
    const dateText = arrived ? arrived.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short' }) : '';
    const when = [dateText, nextDriveLog.startTime].filter(Boolean).join(' ');
    const who = nextDriveLog.driverName ? ` · 운전 ${nextDriveLog.driverName}` : '';
    const range = `${Number(nextDriveLog.startKm || 0).toLocaleString()} → ${nextEndKm.toLocaleString()} km`;
    return [
        `입력한 도착 km(${endKm.toLocaleString()})가 바로 다음 운행 기록의 도착 km(${nextEndKm.toLocaleString()})보다 커서 저장할 수 없습니다.`,
        `다음 기록: ${when ? `${when} ` : ''}${range}${who}`,
        '계기판 숫자는 뒤로 갈 수 없으니 둘 중 하나가 잘못 적혔습니다.\n· 내가 적은 숫자가 틀렸다면 고쳐서 다시 저장해 주세요.\n· 다음 기록이 틀렸다면 기관 관리자가 그 기록을 먼저 고친 뒤 다시 입력해 주세요.',
    ].join('\n\n');
}
