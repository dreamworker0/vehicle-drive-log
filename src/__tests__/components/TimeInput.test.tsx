import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import TimeInput from '../../components/common/TimeInput';

describe('TimeInput', () => {
    it('24시간제를 끄면 지금처럼 브라우저 기본 시각 입력을 그린다', () => {
        const onChange = vi.fn();
        const { container } = render(<TimeInput use24h={false} ariaLabel="출발 시각" value="14:30" onChange={onChange} />);
        const input = container.querySelector('input[type="time"]') as HTMLInputElement;
        expect(input).toBeInTheDocument();
        expect(input.value).toBe('14:30');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        fireEvent.change(input, { target: { value: '09:05' } });
        expect(onChange).toHaveBeenCalledWith('09:05');
    });

    it('24시간제를 켜면 시(00~23)·분(00~59) 두 칸으로 값을 보여 준다', () => {
        const { container } = render(<TimeInput use24h ariaLabel="출발 시각" value="14:30" onChange={vi.fn()} />);
        expect(container.querySelector('input[type="time"]')).not.toBeInTheDocument();
        const hour = screen.getByRole('combobox', { name: '출발 시각 시' }) as HTMLSelectElement;
        const minute = screen.getByRole('combobox', { name: '출발 시각 분' }) as HTMLSelectElement;
        expect(hour.value).toBe('14');
        expect(minute.value).toBe('30');
        // 오전/오후 없이 00~23 — 자리 표시(--)를 빼면 24개
        expect([...hour.options].filter(o => o.value).map(o => o.value)).toEqual(
            Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
        );
        expect([...minute.options].filter(o => o.value)).toHaveLength(60);
    });

    it('시·분을 바꾸면 "HH:mm"(24시간) 문자열로 알린다 — 저장 형식은 기존과 같다', () => {
        const onChange = vi.fn();
        render(<TimeInput use24h ariaLabel="도착 시각" value="14:30" onChange={onChange} />);
        fireEvent.change(screen.getByRole('combobox', { name: '도착 시각 시' }), { target: { value: '23' } });
        expect(onChange).toHaveBeenLastCalledWith('23:30');
        fireEvent.change(screen.getByRole('combobox', { name: '도착 시각 분' }), { target: { value: '05' } });
        expect(onChange).toHaveBeenLastCalledWith('23:05');
    });

    it('빈 칸에서 시를 먼저 고르면 분은 00으로 채운다', () => {
        const onChange = vi.fn();
        render(<TimeInput use24h ariaLabel="출발 시각" value="" onChange={onChange} />);
        fireEvent.change(screen.getByRole('combobox', { name: '출발 시각 시' }), { target: { value: '07' } });
        expect(onChange).toHaveBeenLastCalledWith('07:00');
    });

    it('빈 칸에서 분만 고르면 아직 완성된 시각이 아니라 빈 값으로 알린다', () => {
        const onChange = vi.fn();
        render(<TimeInput use24h ariaLabel="출발 시각" value="" onChange={onChange} />);
        fireEvent.change(screen.getByRole('combobox', { name: '출발 시각 분' }), { target: { value: '15' } });
        expect(onChange).toHaveBeenLastCalledWith('');
        // 고른 분은 칸에 남아 있다가 시를 고르면 함께 완성된다
        fireEvent.change(screen.getByRole('combobox', { name: '출발 시각 시' }), { target: { value: '10' } });
        expect(onChange).toHaveBeenLastCalledWith('10:15');
    });

    it('바깥 값이 바뀌면(시작을 옮겨 종료가 따라 움직이는 등) 칸에 반영한다', () => {
        const { rerender } = render(<TimeInput use24h ariaLabel="종료 시간" value="10:00" onChange={vi.fn()} />);
        rerender(<TimeInput use24h ariaLabel="종료 시간" value="11:45" onChange={vi.fn()} />);
        expect((screen.getByRole('combobox', { name: '종료 시간 시' }) as HTMLSelectElement).value).toBe('11');
        expect((screen.getByRole('combobox', { name: '종료 시간 분' }) as HTMLSelectElement).value).toBe('45');
    });

    it('바깥 <label htmlFor>는 24시간제에서 시 칸을 가리킨다', () => {
        render(
            <>
                <label htmlFor="startTime">출발 시각</label>
                <TimeInput use24h id="startTime" ariaLabel="출발 시각" value="08:00" onChange={vi.fn()} />
            </>,
        );
        expect(document.getElementById('startTime')).toBe(screen.getByRole('combobox', { name: '출발 시각 시' }));
    });
});
