import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const navigate = vi.fn();
let sponsorView = false;
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ user: { uid: 'u1' }, userData: { role: 'employee', name: '직원' }, orgFeatures: { sponsorView } }),
}));
vi.mock('../../lib/auth', () => ({ logout: vi.fn() }));
vi.mock('../../lib/firestore', () => ({ clearUserOrganization: vi.fn(), getVehicles: vi.fn() }));
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('../../hooks/useFontSize', () => ({ useFontSize: () => ({ fontSize: 'normal', setSize: vi.fn() }) }));
vi.mock('../../hooks/useNotification', () => ({ default: () => ({ permission: 'granted', requestPermission: vi.fn() }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('../../hooks/useReleaseNotesStatus', () => ({ default: () => ({ hasNew: false, markSeen: vi.fn() }) }));
vi.mock('../../components/common/FeedbackForm', () => ({ default: () => null }));
vi.mock('../../components/common/UserManual', () => ({ default: () => null }));
vi.mock('../../components/common/AskAIModal', () => ({ default: () => null }));
vi.mock('../../components/common/ReleaseNotesModal', () => ({ default: () => null }));
vi.mock('../../components/common/InstallAppButton', () => ({ default: () => null }));
vi.mock('../../components/employee/MyNameEditor', () => ({ default: () => null }));

import MorePage from '../../components/employee/MorePage';

beforeEach(() => { navigate.mockClear(); sponsorView = false; });

describe('더보기의 지원 기관 메뉴', () => {
    it('지원 단체로 지정된 기관의 직원에게 보이고, 누르면 목록으로 간다', () => {
        sponsorView = true;
        render(<MorePage />);
        fireEvent.click(screen.getByRole('button', { name: '지원 기관' }));
        expect(navigate).toHaveBeenCalledWith('/employee/sponsored-orgs');
    });

    it('보통 기관의 직원에게는 보이지 않는다', () => {
        render(<MorePage />);
        expect(screen.queryByRole('button', { name: '지원 기관' })).toBeNull();
    });
});
