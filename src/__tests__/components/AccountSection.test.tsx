import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth.value }));
vi.mock('../../hooks/useNotification', () => ({ default: () => ({ permission: 'default', requestPermission: vi.fn() }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../lib/auth', () => ({ logout: vi.fn() }));

import AccountSection from '../../components/admin/settings/AccountSection';

const user = { displayName: '구글별명', email: 'a@example.com' };

describe('AccountSection — 내 계정 이름', () => {
    beforeEach(() => { auth.value = {}; });

    it('구글 계정 이름보다 앱에 저장된 이름을 먼저 보인다', () => {
        auth.value = { user, userData: { name: '홍길동' } };
        render(<AccountSection />);
        expect(screen.getByText('홍길동')).toBeInTheDocument();
        expect(screen.queryByText('구글별명')).toBeNull();
    });

    it('저장된 이름이 없으면 구글 계정 이름을 보인다', () => {
        auth.value = { user, userData: null };
        render(<AccountSection />);
        expect(screen.getByText('구글별명')).toBeInTheDocument();
    });
});
