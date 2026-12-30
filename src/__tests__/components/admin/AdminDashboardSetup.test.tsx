import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const fsMock = vi.hoisted(() => ({
    getVehicles: vi.fn(),
    getOrganizationMembers: vi.fn(),
    getDriveLogs: vi.fn(),
    getOrganization: vi.fn(),
    getTodayReservations: vi.fn(),
}));
const logsMock = vi.hoisted(() => ({ getDriveLogAggregatedStats: vi.fn(), getDriveLogCount: vi.fn() }));
const { navigate, showToast } = vi.hoisted(() => ({ navigate: vi.fn(), showToast: vi.fn() }));
vi.mock('../../../lib/firestore', () => fsMock);
vi.mock('../../../lib/firestore/driveLogs', () => logsMock);
vi.mock('../../../lib/firebase', () => ({ auth: { currentUser: null } }));
vi.mock('../../../lib/tokenRefresh', () => ({ refreshTokenSilently: vi.fn() }));
vi.mock('../../../hooks/useAuth', () => { const v = { userData: { organizationId: 'org1' } }; return { useAuth: () => v }; });
vi.mock('../../../hooks/useToast', () => { const v = { showToast }; return { useToast: () => v }; });
vi.mock('../../../components/common/ReleaseNotesBanner', () => ({ default: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

import AdminDashboard from '../../../components/admin/AdminDashboard';

const admin = { id: 'a', role: 'admin', status: 'active' };
const staff = { id: 'b', role: 'employee', status: 'active' };
const title = () => screen.queryByRole('heading', { name: /시작 안내/ });

describe('AdminDashboard — 시작 안내', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        fsMock.getVehicles.mockResolvedValue([{ id: 'v' }]);
        fsMock.getOrganizationMembers.mockResolvedValue([admin]);
        fsMock.getDriveLogs.mockResolvedValue({ docs: [] });
        fsMock.getOrganization.mockResolvedValue({ inviteCode: 'ABC123' });
        fsMock.getTodayReservations.mockResolvedValue([]);
        logsMock.getDriveLogAggregatedStats.mockResolvedValue(null);
        logsMock.getDriveLogCount.mockResolvedValue(0);
    });

    it('차량을 등록한 뒤에도, 옛 안내를 닫은 기록이 있어도 남은 단계를 보여 준다', async () => {
        localStorage.setItem('admin-onboarding-dismissed', 'true');
        render(<AdminDashboard />);
        expect(await screen.findByText('1/3 완료')).toBeInTheDocument();
        expect(screen.queryByText('차량 등록하러 가기')).not.toBeInTheDocument();
        expect(await screen.findByText('초대 링크 복사')).toBeInTheDocument();
    });

    it('할 일 단추로 이동해도 닫음으로 저장하지 않는다', async () => {
        fsMock.getVehicles.mockResolvedValue([]);
        const { unmount } = render(<AdminDashboard />);
        fireEvent.click(await screen.findByText('차량 등록하러 가기'));
        expect(navigate).toHaveBeenCalledWith('/admin/vehicles');
        unmount();
        render(<AdminDashboard />);
        expect(await screen.findByText('0/3 완료')).toBeInTheDocument();
    });

    it('[닫기]를 누르면 그 기관에서는 다시 뜨지 않는다', async () => {
        const { unmount } = render(<AdminDashboard />);
        fireEvent.click(await screen.findByRole('button', { name: '시작 안내 닫기' }));
        expect(title()).toBeNull();
        unmount();
        render(<AdminDashboard />);
        await screen.findByText('아직 운행 기록이 없습니다');
        expect(title()).toBeNull();
    });

    it('세 단계를 모두 마친 기관에는 뜨지 않는다', async () => {
        fsMock.getOrganizationMembers.mockResolvedValue([admin, staff]);
        logsMock.getDriveLogAggregatedStats.mockResolvedValue({ count: 12, totalDistance: 100 });
        render(<AdminDashboard />);
        await screen.findByText('아직 운행 기록이 없습니다');
        expect(title()).toBeNull();
    });

    it('비활성 직원은 합류한 직원으로 세지 않는다', async () => {
        fsMock.getOrganizationMembers.mockResolvedValue([admin, { ...staff, status: 'disabled' }]);
        render(<AdminDashboard />);
        expect(await screen.findByText('1/3 완료')).toBeInTheDocument();
    });

    it('클립보드를 못 쓰는 환경에서는 실패를 알린다', async () => {
        vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
        render(<AdminDashboard />);
        fireEvent.click(await screen.findByText('초대 링크 복사'));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('복사하지 못했습니다'), 'error'));
        vi.unstubAllGlobals();
    });
});
