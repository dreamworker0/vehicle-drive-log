import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Organization } from '../../types/organization';

const getVehicles = vi.fn();
const updateOrganization = vi.fn();
const showToast = vi.fn();
vi.mock('../../lib/firestore', () => ({
    getVehicles: (...a: unknown[]) => getVehicles(...a),
    updateOrganization: (...a: unknown[]) => updateOrganization(...a),
}));
vi.mock('../../lib/sentry', () => ({ captureError: vi.fn() }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast }) }));

import VehicleSponsorSection from '../../components/admin/settings/VehicleSponsorSection';
import SponsorOrgList from '../../components/superAdmin/SponsorOrgList';

const org = (extra: Partial<Organization> = {}) =>
    ({ id: 'org1', name: '가나복지관', applicantUid: 'u', status: 'approved', ...extra }) as Organization;
const VEHICLES = [
    { id: 'v1', name: '현대', displayName: '스타리아', plateNumber: '12가1234' },
    { id: 'v2', name: '레이', plateNumber: '34나5678' },
    { id: 'v3', name: '옛차', plateNumber: '56다9999', retired: { isRetired: true } },
];

beforeEach(() => {
    vi.clearAllMocks();
    getVehicles.mockResolvedValue(VEHICLES);
    updateOrganization.mockResolvedValue(undefined);
});

describe('VehicleSponsorSection', () => {
    it('단체를 고르지 않은 기관은 차량을 읽지 않고 저장 버튼도 없다', () => {
        render(<VehicleSponsorSection orgId="org1" org={org()} />);
        expect(getVehicles).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: '지원 단체 저장' })).toBeNull();
    });

    it('단체와 차량을 골라 저장하고, 폐차한 차량은 고를 수 없다', async () => {
        render(<VehicleSponsorSection orgId="org1" org={org()} />);
        fireEvent.change(screen.getByLabelText('지원 단체'), { target: { value: 'babo' } });
        fireEvent.click(await screen.findByLabelText('스타리아 12가1234'));
        expect(screen.queryByLabelText(/옛차/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '지원 단체 저장' }));
        await waitFor(() => expect(updateOrganization).toHaveBeenCalledWith('org1', {
            vehicleSponsors: [{ id: 'babo', vehicleIds: ['v1'] }],
        }));
        await waitFor(() => expect(screen.queryByRole('button', { name: '지원 단체 저장' })).toBeNull());
    });

    it('등록한 차량이 없어도 단체만 저장할 수 있다', async () => {
        getVehicles.mockResolvedValue([]);
        render(<VehicleSponsorSection orgId="org1" org={org()} />);
        fireEvent.change(screen.getByLabelText('지원 단체'), { target: { value: 'babo' } });
        await screen.findByText(/아직 등록한 차량이 없습니다/);
        fireEvent.click(screen.getByRole('button', { name: '지원 단체 저장' }));
        await waitFor(() => expect(updateOrganization).toHaveBeenCalledWith('org1', {
            vehicleSponsors: [{ id: 'babo', vehicleIds: [] }],
        }));
    });

    it('[선택 안 함]으로 되돌리면 비워 저장하고, 삭제된 차량은 저장할 때 걷어 낸다', async () => {
        const saved = org({ vehicleSponsors: [{ id: 'babo', vehicleIds: ['v1', 'gone'] }] });
        const { unmount } = render(<VehicleSponsorSection orgId="org1" org={saved} />);
        fireEvent.click(await screen.findByLabelText('레이 34나5678'));
        fireEvent.click(screen.getByRole('button', { name: '지원 단체 저장' }));
        await waitFor(() => expect(updateOrganization).toHaveBeenCalledWith('org1', {
            vehicleSponsors: [{ id: 'babo', vehicleIds: ['v1', 'v2'] }],
        }));
        unmount();

        render(<VehicleSponsorSection orgId="org1" org={saved} />);
        fireEvent.change(screen.getByLabelText('지원 단체'), { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: '지원 단체 저장' }));
        await waitFor(() => expect(updateOrganization).toHaveBeenLastCalledWith('org1', { vehicleSponsors: [] }));
    });

    it('차량을 못 불러오면 저장을 막아 고른 차량이 지워지지 않게 한다', async () => {
        getVehicles.mockRejectedValueOnce(new Error('offline'));
        render(<VehicleSponsorSection orgId="org1" org={org()} />);
        fireEvent.change(screen.getByLabelText('지원 단체'), { target: { value: 'babo' } });
        const retry = await screen.findByRole('button', { name: '다시 시도' });
        expect(screen.getByRole('button', { name: '지원 단체 저장' })).toBeDisabled();
        fireEvent.click(retry);
        expect(await screen.findByLabelText('스타리아 12가1234')).toBeInTheDocument();
    });

    it('저장에 실패하면 알리고 저장 버튼을 남긴다', async () => {
        updateOrganization.mockRejectedValueOnce(new Error('denied'));
        render(<VehicleSponsorSection orgId="org1" org={org()} />);
        fireEvent.change(screen.getByLabelText('지원 단체'), { target: { value: 'babo' } });
        await screen.findByLabelText('스타리아 12가1234');
        fireEvent.click(screen.getByRole('button', { name: '지원 단체 저장' }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error'));
        expect(screen.getByRole('button', { name: '지원 단체 저장' })).toBeEnabled();
    });
});

describe('SponsorOrgList', () => {
    it('단체를 고른 기관만 차량 이름과 함께 보여 준다', async () => {
        render(<SponsorOrgList organizations={[
            org({ vehicleSponsors: [{ id: 'babo', vehicleIds: ['v1'] }] }),
            org({ id: 'org2', name: '다라센터', vehicleSponsors: [{ id: 'babo', vehicleIds: [] }] }),
            org({ id: 'org3', name: '마바의집' }),
        ]} />);
        expect(screen.getByText('바보의나눔 (2곳)')).toBeInTheDocument();
        expect(await screen.findByText('스타리아 12가1234')).toBeInTheDocument();
        expect(screen.getByText('차량을 아직 고르지 않음')).toBeInTheDocument();
        expect(screen.queryByText('마바의집')).toBeNull();
        expect(getVehicles).toHaveBeenCalledTimes(1);
    });
});
