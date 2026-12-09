/**
 * WaypointSection — 운행 목적 필수(기관 설정)일 때 예약에서 넘어온 일지의 목적 칸
 *
 * 예약에서 온 일지는 목적·행선지 칸을 숨긴다(예약 값이 채운다). 그런데 기관이 목적을 필수로
 * 정했고 예약에 목적이 없으면, 저장은 막히는데 입력할 자리가 없어진다 — 그때만 목적 칸을 보인다.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import WaypointSection from '../../components/employee/driveLogFormLayout/WaypointSection';
import type { DriveLogForm, LocationState } from '../../hooks/driveLogForm/types';

vi.mock('../../components/common/PurposeChips', () => ({ default: () => null }));

const baseForm = { purpose: '', destination: '서울역' } as unknown as DriveLogForm;

function setup(opts: { reservation?: Partial<LocationState> | null; purposeRequired?: boolean; form?: Partial<DriveLogForm> }) {
    const setForm = vi.fn();
    const props = {
        reservationData: (opts.reservation === undefined ? null : opts.reservation) as LocationState | null,
        isEditMode: false,
        form: { ...baseForm, ...opts.form } as DriveLogForm,
        setForm,
        favorites: [],
        showFavSave: false,
        setShowFavSave: vi.fn(),
        favName: '',
        setFavName: vi.fn(),
        handleFavoriteSelect: vi.fn(),
        handleSaveFavorite: vi.fn(),
        purposeRequired: opts.purposeRequired,
    };
    const utils = render(<WaypointSection {...props} />);
    return { ...utils, setForm, props };
}

describe('WaypointSection — 운행 목적 필수', () => {
    it('예약에서 온 일지는 평소처럼 아무것도 그리지 않는다', () => {
        const { container } = setup({ reservation: { vehicleId: 'v1', purpose: '' } });
        expect(container).toBeEmptyDOMElement();
    });

    it('목적 필수 기관인데 예약에 목적이 없으면 목적 칸만 보인다', () => {
        const { setForm } = setup({ reservation: { vehicleId: 'v1', purpose: '' }, purposeRequired: true });
        const input = screen.getByLabelText(/운행 목적/);
        expect(input).toBeRequired();
        expect(screen.queryByText('행선지')).not.toBeInTheDocument();
        fireEvent.change(input, { target: { value: '은행 방문' } });
        expect(setForm).toHaveBeenCalledWith(expect.objectContaining({ purpose: '은행 방문' }));
    });

    it('입력하는 동안에도 칸이 사라지지 않는다 — 판정은 예약의 원래 값으로 한다', () => {
        setup({ reservation: { vehicleId: 'v1', purpose: '' }, purposeRequired: true, form: { purpose: '은' } });
        expect(screen.getByLabelText(/운행 목적/)).toHaveValue('은');
    });

    it('예약에 목적이 있으면 필수 기관이어도 칸을 숨긴다', () => {
        const { container } = setup({ reservation: { vehicleId: 'v1', purpose: '도시락 배달' }, purposeRequired: true, form: { purpose: '도시락 배달' } });
        expect(container).toBeEmptyDOMElement();
    });

    it('직접 쓰는 일지에서는 목적 칸에 필수 표시(*)가 붙는다', () => {
        setup({ purposeRequired: true });
        expect(screen.getByLabelText(/운행 목적/)).toBeRequired();
        expect(screen.getByText('*')).toBeInTheDocument();
    });
});
