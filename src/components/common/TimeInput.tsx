/**
 * TimeInput — 시각 입력칸. 기관 설정(설정 › 기능 사용 › 24시간제 시각 입력)에 따라 두 모양으로 그린다.
 *
 * - 끔(기본): 브라우저 기본 `<input type="time">`을 그대로 쓴다. 오전/오후로 보일지 24시간으로 보일지는
 *   기기의 언어·시간 설정이 정한다(한국어 기기는 보통 오전/오후). 이 기능 이전과 똑같은 화면이다.
 * - 켬: 숫자만 치는 칸 하나를 앱이 직접 그린다. 휴대폰은 숫자 키패드가 뜨고, PC는 숫자 키패드로 친다.
 *   "1430" → 14:30, "930" → 09:30, "9" → 09:00. 쌍점은 앱이 넣는다(끝 두 자리가 분).
 *   처음에는 시·분 두 목록(select)으로 만들었는데, 휴대폰에서는 돌림판이 떠 숫자를 칠 수 없어
 *   "숫자 키패드로 입력하게 해 달라"는 요청을 받고 바꿨다(2026-12-07).
 *
 * 값은 두 모양 모두 "HH:mm"(24시간) 문자열이다 — 저장 형식은 그대로라 설정을 바꿔도 기존 기록과 무관하다.
 * 없는 시각(25시, 70분)이나 빈 칸은 바깥에 빈 값('')으로 알리고 칸을 빨갛게 표시한다.
 * 칸을 벗어날 때 완성된 시각이면 "09:30"처럼 두 자리로 맞추고, 아니면 마지막으로 받아들인 값으로 되돌린다.
 */
import { useEffect, useRef, useState } from 'react';
import { formatTimeDigits, parseTimeDigits } from '../../lib/timeDigits';

interface TimeInputProps {
    value: string;
    onChange: (value: string) => void;
    /** true면 숫자만 치는 24시간제 칸, false면 브라우저 기본 시각 입력 */
    use24h: boolean;
    /** 바깥 `<label htmlFor>`가 가리킬 id */
    id?: string;
    /** 라벨이 따로 없을 때의 이름(예: "시작 시간") */
    ariaLabel?: string;
    /** 브라우저 기본 입력에만 쓰는 최솟값. 24시간제에서는 저장할 때 검사한다 */
    min?: string;
    className?: string;
}

export default function TimeInput({ value, onChange, use24h, id, ariaLabel, min, className = '' }: TimeInputProps) {
    const [text, setText] = useState(value);
    // 이 칸이 마지막으로 바깥에 알린 값
    const emittedRef = useRef(value);

    // 바깥에서 값이 바뀌면(시작을 옮겨 종료가 따라 움직이는 등) 칸에 반영한다.
    // 방금 이 칸이 알린 값이면 그대로 둔다 — "1"을 치자마자 "01:00"으로 바뀌면 이어 칠 수 없다.
    useEffect(() => {
        if (value !== emittedRef.current) {
            emittedRef.current = value;
            setText(value);
        }
    }, [value]);

    if (!use24h) {
        return (
            <input
                id={id}
                type="time"
                aria-label={ariaLabel}
                value={value}
                min={min}
                onChange={e => onChange(e.target.value)}
                className={className}
            />
        );
    }

    const invalid = text !== '' && parseTimeDigits(text) === null;

    return (
        <input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label={ariaLabel}
            aria-invalid={invalid || undefined}
            placeholder="예: 1430"
            value={text}
            onFocus={e => e.target.select()}
            onChange={e => {
                const next = formatTimeDigits(e.target.value);
                const parsed = parseTimeDigits(next) ?? '';
                setText(next);
                emittedRef.current = parsed;
                onChange(parsed);
            }}
            onBlur={() => {
                const parsed = parseTimeDigits(text);
                if (parsed) setText(parsed);
                // 바깥이 빈 값을 받지 않고 이전 값을 쥐고 있으면(예약 화면) 그 값으로 되돌린다
                else if (value) {
                    emittedRef.current = value;
                    setText(value);
                }
            }}
            className={`${className} tabular-nums${invalid ? ' input-error' : ''}`}
        />
    );
}
