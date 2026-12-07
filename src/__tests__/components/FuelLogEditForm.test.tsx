import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import FuelLogEditForm from '../../components/admin/fuelLog/FuelLogEditForm';
import type { FuelLog } from '../../types/fuelLog';
import type { User } from '../../types/user';
import type { FuelLogEditForm as FormData } from '../../hooks/useFuelLogAdmin';

// jsdom에는 scrollIntoView가 없다(폼이 열릴 때 화면을 옮긴다)
Element.prototype.scrollIntoView = vi.fn();

const RECORD = { id: 'r1', vehicleId: 'v1', vehicleName: '쏘나타', driverUid: 'emp-1', driverName: '김직원', date: '2026-08-01' } as FuelLog;
const MEMBERS = [
    { id: 'emp-2', name: '이직원', status: 'active' },
    { id: 'emp-1', name: '김직원', status: 'active' },
    { id: 'emp-9', name: '최퇴사', status: 'disabled' },
] as User[];
const baseForm = (over: Partial<FormData> = {}): FormData => ({
    vehicleId: 'v1', vehicleName: '쏘나타', driverUid: 'emp-1', driverName: '김직원',
    date: '2026-08-01', meterReading: '51000', fuelAmount: '30', fuelCost: '50000', notes: '', ...over,
});

function setup(form: FormData, members: User[] = MEMBERS) {
    const onDriverSelect = vi.fn();
    render(
        <FuelLogEditForm
            record={RECORD} form={form} setForm={vi.fn()} vehicles={[]} members={members}
            saving={false} onSubmit={vi.fn()} onVehicleSelect={vi.fn()} onDriverSelect={onDriverSelect} onCancel={vi.fn()}
        />,
    );
    return { onDriverSelect, select: screen.getByLabelText(/주유원/) as HTMLSelectElement };
}

describe('FuelLogEditForm 주유원 선택', () => {
    it('활성 직원을 이름순으로 보여 주고, 고르면 onDriverSelect를 부른다', () => {
        const { select, onDriverSelect } = setup(baseForm());
        expect([...select.options].map(o => o.text)).toEqual(['김직원', '이직원']);
        expect(select.value).toBe('emp-1');
        fireEvent.change(select, { target: { value: 'emp-2' } });
        expect(onDriverSelect).toHaveBeenCalledWith('emp-2');
    });

    it('주유원을 바꾸면 누구 기록에서 누구 기록으로 바뀌는지 알려 준다', () => {
        setup(baseForm({ driverUid: 'emp-2', driverName: '이직원' }));
        expect(screen.getByText('김직원님 기록이 이직원님 기록으로 바뀝니다.')).toBeInTheDocument();
    });

    it('원래 주유원이 목록에 없으면(퇴사·비활성) 그 사람을 한 줄로 남긴다 — 빈 값이 되면 다른 칸도 못 고친다', () => {
        const { select } = setup(
            baseForm({ driverUid: 'emp-9', driverName: '최퇴사' }),
            MEMBERS,
        );
        expect(select.value).toBe('emp-9');
        expect([...select.options].map(o => o.text)).toEqual(['최퇴사', '김직원', '이직원']);
    });
});
