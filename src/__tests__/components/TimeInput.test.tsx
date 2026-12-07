import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import TimeInput from '../../components/common/TimeInput';
import { formatTimeDigits, parseTimeDigits } from '../../lib/timeDigits';

describe('timeDigits', () => {
    it('끝 두 자리 앞에 쌍점을 넣는다 — 숫자 외 글자는 버리고 4자리까지만', () => {
        expect(formatTimeDigits('9')).toBe('9');
        expect(formatTimeDigits('14')).toBe('14');
        expect(formatTimeDigits('930')).toBe('9:30');
        expect(formatTimeDigits('1430')).toBe('14:30');
        expect(formatTimeDigits('14:30')).toBe('14:30');
        expect(formatTimeDigits('143059')).toBe('14:30');
    });

    it('"HH:mm"으로 해석하고, 한두 자리는 정각으로 본다', () => {
        expect(parseTimeDigits('1430')).toBe('14:30');
        expect(parseTimeDigits('9:30')).toBe('09:30');
        expect(parseTimeDigits('9')).toBe('09:00');
        expect(parseTimeDigits('0')).toBe('00:00');
        expect(parseTimeDigits('23:59')).toBe('23:59');
    });

    it('없는 시각과 빈 칸은 null', () => {
        expect(parseTimeDigits('')).toBeNull();
        expect(parseTimeDigits('24')).toBeNull();
        expect(parseTimeDigits('2500')).toBeNull();
        expect(parseTimeDigits('9:75')).toBeNull();
    });
});

describe('TimeInput', () => {
    it('24시간제를 끄면 지금처럼 브라우저 기본 시각 입력을 그린다', () => {
        const onChange = vi.fn();
        const { container } = render(<TimeInput use24h={false} ariaLabel="출발 시각" value="14:30" onChange={onChange} />);
        const input = container.querySelector('input[type="time"]') as HTMLInputElement;
        expect(input.value).toBe('14:30');
        fireEvent.change(input, { target: { value: '09:05' } });
        expect(onChange).toHaveBeenCalledWith('09:05');
    });

    it('24시간제를 켜면 숫자 키패드가 뜨는 칸 하나로 그린다', () => {
        const { container } = render(<TimeInput use24h ariaLabel="출발 시각" value="14:30" onChange={vi.fn()} />);
        expect(container.querySelector('input[type="time"]')).not.toBeInTheDocument();
        const input = screen.getByRole('textbox', { name: '출발 시각' }) as HTMLInputElement;
        expect(input).toHaveAttribute('inputmode', 'numeric');
        expect(input.value).toBe('14:30');
    });

    it('숫자만 치면 쌍점을 넣어 보여 주고 "HH:mm"으로 알린다', () => {
        const onChange = vi.fn();
        render(<TimeInput use24h ariaLabel="출발 시각" value="" onChange={onChange} />);
        const input = screen.getByRole('textbox', { name: '출발 시각' }) as HTMLInputElement;

        fireEvent.change(input, { target: { value: '1430' } });
        expect(input.value).toBe('14:30');
        expect(onChange).toHaveBeenLastCalledWith('14:30');

        fireEvent.change(input, { target: { value: '930' } });
        expect(input.value).toBe('9:30');
        expect(onChange).toHaveBeenLastCalledWith('09:30');
        // 칸을 벗어나면 두 자리로 맞춘다
        fireEvent.blur(input);
        expect(input.value).toBe('09:30');
    });

    it('치는 도중 알린 값이 되돌아와도 칸을 덮지 않는다 — "1"을 치자마자 01:00이 되면 이어 칠 수 없다', () => {
        const onChange = vi.fn();
        const { rerender } = render(<TimeInput use24h ariaLabel="출발 시각" value="" onChange={onChange} />);
        const input = screen.getByRole('textbox', { name: '출발 시각' }) as HTMLInputElement;
        fireEvent.change(input, { target: { value: '1' } });
        expect(onChange).toHaveBeenLastCalledWith('01:00');
        rerender(<TimeInput use24h ariaLabel="출발 시각" value="01:00" onChange={onChange} />);
        expect(input.value).toBe('1');
        fireEvent.change(input, { target: { value: '14' } });
        expect(input.value).toBe('14');
    });

    it('없는 시각은 빈 값으로 알리고 칸을 빨갛게 표시한다', () => {
        const onChange = vi.fn();
        render(<TimeInput use24h ariaLabel="출발 시각" value="" onChange={onChange} />);
        const input = screen.getByRole('textbox', { name: '출발 시각' });
        fireEvent.change(input, { target: { value: '2500' } });
        expect(onChange).toHaveBeenLastCalledWith('');
        expect(input).toHaveAttribute('aria-invalid', 'true');
        expect(input).toHaveClass('input-error');
    });

    it('바깥이 빈 값을 받지 않고 이전 값을 쥐고 있으면, 칸을 벗어날 때 그 값으로 되돌린다', () => {
        render(<TimeInput use24h ariaLabel="시작 시간" value="10:00" onChange={vi.fn()} />);
        const input = screen.getByRole('textbox', { name: '시작 시간' }) as HTMLInputElement;
        fireEvent.change(input, { target: { value: '99' } });
        fireEvent.blur(input);
        expect(input.value).toBe('10:00');
    });

    it('바깥 값이 바뀌면(시작을 옮겨 종료가 따라 움직이는 등) 칸에 반영한다', () => {
        const { rerender } = render(<TimeInput use24h ariaLabel="종료 시간" value="10:00" onChange={vi.fn()} />);
        rerender(<TimeInput use24h ariaLabel="종료 시간" value="11:45" onChange={vi.fn()} />);
        expect((screen.getByRole('textbox', { name: '종료 시간' }) as HTMLInputElement).value).toBe('11:45');
    });
});
