/**
 * TimeInput — 시각 입력칸. 기관 설정(설정 › 기능 사용 › 24시간제 시각 입력)에 따라 두 모양으로 그린다.
 *
 * - 끔(기본): 브라우저 기본 `<input type="time">`을 그대로 쓴다. 오전/오후로 보일지 24시간으로 보일지는
 *   기기의 언어·시간 설정이 정한다(한국어 기기는 보통 오전/오후). 이 기능 이전과 똑같은 화면이다.
 * - 켬: 시(00~23)·분(00~59) 두 칸을 앱이 직접 그린다. 기기와 상관없이 모든 직원에게 14:30처럼 보인다.
 *   브라우저 기본 입력은 표시 형식을 앱이 정할 방법이 없어(속성으로 못 바꾼다) 직접 그린다.
 *
 * 값은 두 모양 모두 "HH:mm"(24시간) 문자열이다 — 저장 형식은 그대로라 설정을 바꿔도 기존 기록과 무관하다.
 * 시·분 중 하나만 고른 상태는 칸 안에만 두고 바깥에는 빈 값('')으로 알린다. 시를 먼저 고르면 분은 00으로 채운다.
 */
import { useEffect, useId, useState } from 'react';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

interface TimeInputProps {
    value: string;
    onChange: (value: string) => void;
    /** true면 시·분 두 칸(24시간제), false면 브라우저 기본 시각 입력 */
    use24h: boolean;
    /** 바깥 `<label htmlFor>`가 가리킬 id — 24시간제에서는 '시' 칸에 붙는다 */
    id?: string;
    /** 라벨이 따로 없을 때의 이름(예: "시작 시간") */
    ariaLabel?: string;
    /** 브라우저 기본 입력에만 쓰는 최솟값. 24시간제에서는 저장할 때 검사한다 */
    min?: string;
    /** 바깥 칸(기본 입력 또는 두 칸 묶음)의 클래스 */
    className?: string;
}

function splitTime(value: string): { h: string; m: string } {
    const match = /^(\d{2}):(\d{2})/.exec(value);
    return match ? { h: match[1], m: match[2] } : { h: '', m: '' };
}

export default function TimeInput({ value, onChange, use24h, id, ariaLabel, min, className = '' }: TimeInputProps) {
    const autoId = useId();
    const hourId = id ?? `${autoId}-hour`;
    const [draft, setDraft] = useState(() => splitTime(value));

    // 바깥에서 값이 바뀌면(시작을 옮겨 종료가 따라 움직이는 등) 칸에 반영한다.
    // 빈 값은 고르는 도중(시만 고름)일 수 있어 칸을 비우지 않는다.
    useEffect(() => {
        if (value) setDraft(splitTime(value));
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

    const update = (next: { h: string; m: string }) => {
        // 시를 먼저 고르면 분은 00으로 채운다 — 대부분 정각·반 단위라 한 번 덜 누르게 한다
        const filled = next.h && !next.m ? { ...next, m: '00' } : next;
        setDraft(filled);
        onChange(filled.h && filled.m ? `${filled.h}:${filled.m}` : '');
    };

    // 배경을 투명으로 두면 다크 모드에서 펼친 목록이 흰 바탕에 흰 글씨가 되는 브라우저가 있어 칸과 같은 색을 준다
    const selectClass = 'bg-white dark:bg-surface-800 text-center tabular-nums focus:outline-none cursor-pointer px-1 py-1';

    return (
        <div
            role="group"
            aria-label={ariaLabel}
            className={`flex items-center justify-center gap-1 focus-within:ring-2 focus-within:ring-primary-500/30 focus-within:border-primary-500 ${className}`}
        >
            <select
                id={hourId}
                aria-label={ariaLabel ? `${ariaLabel} 시` : '시'}
                value={draft.h}
                onChange={e => update({ ...draft, h: e.target.value })}
                className={selectClass}
            >
                <option value="" disabled>--</option>
                {HOURS.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <span aria-hidden="true" className="font-semibold">:</span>
            <select
                aria-label={ariaLabel ? `${ariaLabel} 분` : '분'}
                value={draft.m}
                onChange={e => update({ ...draft, m: e.target.value })}
                className={selectClass}
            >
                <option value="" disabled>--</option>
                {MINUTES.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
        </div>
    );
}
