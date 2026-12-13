/**
 * CancelReservationHandler — 미출발 알림의 취소 링크(?cancelReservation=예약ID)
 * 본인 예약일 때만 취소 확인창을 띄운다(2026-12-13 보안 점검 15번).
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CancelReservationHandler from '../../components/common/CancelReservationHandler';

const mocks = vi.hoisted(() => ({
    getReservationByIdAndOrg: vi.fn(),
    cancelReservation: vi.fn(),
}));

vi.mock('../../lib/firestore', () => ({
    getReservationByIdAndOrg: mocks.getReservationByIdAndOrg,
    cancelReservation: mocks.cancelReservation,
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ user: { uid: 'me' }, userData: { organizationId: 'org1' }, loading: false }),
}));

const reservation = (over: Record<string, unknown> = {}) => ({
    id: 'r1', organizationId: 'org1', status: 'reserved', reservedByUid: 'me', reservedByName: '나직원',
    vehicleDisplayName: '카니발', date: '2026-12-13', startTime: '09:00', endTime: '10:00', ...over,
});

const renderAt = () => render(
    <MemoryRouter initialEntries={['/?cancelReservation=r1']}>
        <CancelReservationHandler />
    </MemoryRouter>,
);

describe('CancelReservationHandler', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.cancelReservation.mockResolvedValue(undefined);
    });

    it('본인 예약이면 취소 확인창을 띄우고 취소할 수 있다', async () => {
        mocks.getReservationByIdAndOrg.mockResolvedValue(reservation());
        renderAt();

        fireEvent.click(await screen.findByRole('button', { name: '예약 취소' }));

        await waitFor(() => expect(mocks.cancelReservation).toHaveBeenCalledWith('r1'));
        expect(await screen.findByText('예약이 취소되었습니다')).toBeInTheDocument();
    });

    it('다른 사람의 예약이면 확인창 대신 누구 예약인지 알리고 취소 단추를 보이지 않는다', async () => {
        mocks.getReservationByIdAndOrg.mockResolvedValue(reservation({ reservedByUid: 'colleague', reservedByName: '김동료' }));
        renderAt();

        expect(await screen.findByText('내 예약이 아닙니다')).toBeInTheDocument();
        expect(screen.getByText(/김동료 님의 예약입니다/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '예약 취소' })).not.toBeInTheDocument();
        expect(mocks.cancelReservation).not.toHaveBeenCalled();
    });

    it('운행을 마친 예약은 취소할 수 없다고 알린다', async () => {
        mocks.getReservationByIdAndOrg.mockResolvedValue(reservation({ status: 'completed' }));
        renderAt();

        expect(await screen.findByText('이미 운행이 끝난 예약입니다')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '예약 취소' })).not.toBeInTheDocument();
    });
});
