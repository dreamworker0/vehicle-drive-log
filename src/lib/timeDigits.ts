/**
 * timeDigits — 숫자만 치는 24시간제 시각 칸(TimeInput)의 해석 규칙.
 * 쌍점은 앱이 넣는다: 끝 두 자리가 분, 그 앞이 시. 한두 자리만 치면 '시'로 본다.
 * "1430" → 14:30, "930" → 09:30, "9" → 09:00, "2500"·"975" → 없는 시각(null)
 */

/** 숫자만 남긴 입력(최대 4자리)을 화면 표기로 — 끝 두 자리 앞에 쌍점 */
export function formatTimeDigits(raw: string): string {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    return digits.length <= 2 ? digits : `${digits.slice(0, -2)}:${digits.slice(-2)}`;
}

/** 칸의 글자를 "HH:mm"으로. 없는 시각·빈 칸은 null */
export function parseTimeDigits(text: string): string | null {
    const digits = text.replace(/\D/g, '').slice(0, 4);
    if (!digits) return null;
    const hour = Number(digits.length <= 2 ? digits : digits.slice(0, -2));
    const minute = Number(digits.length <= 2 ? '0' : digits.slice(-2));
    if (hour > 23 || minute > 59) return null;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
