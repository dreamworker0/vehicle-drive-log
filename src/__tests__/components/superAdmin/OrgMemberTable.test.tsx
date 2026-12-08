/**
 * OrgMemberTable — '마지막 접속' 칸 (불러오는 중·실패·값)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../lib/firebase', () => ({ firebaseFunctions: {} }));

import OrgMemberTable from '../../../components/superAdmin/orgCard/OrgMemberTable';
import type { User } from '../../../types/user';

const members = [
    { id: 'a', name: '김직원', email: 'a@example.com', role: 'employee' },
    { id: 'b', name: '이관리', email: 'b@example.com', role: 'admin' },
] as unknown as User[];

const renderTable = (lastActive?: Record<string, string | null> | 'error') => render(
    <OrgMemberTable
        members={members}
        orgId="org1"
        changingRole={null}
        loadingMembers={false}
        lastActive={lastActive}
        onRoleChange={vi.fn()}
        onRemoveMember={vi.fn()}
    />,
);

describe('OrgMemberTable 마지막 접속', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-08T03:40:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('머리글에 "마지막 접속" 칸이 있다', () => {
        renderTable({});
        expect(screen.getByRole('columnheader', { name: '마지막 접속' })).toBeInTheDocument();
    });

    it('불러오는 동안은 멤버마다 "불러오는 중…"', () => {
        renderTable(undefined);
        expect(screen.getAllByText('불러오는 중…')).toHaveLength(2);
    });

    it('불러오기 실패면 표는 그대로 두고 칸만 "-"', () => {
        renderTable('error');
        expect(screen.getByText('김직원')).toBeInTheDocument();
        expect(screen.getAllByTitle('마지막 접속을 불러오지 못했습니다')).toHaveLength(2);
    });

    it('멤버별 값을 보여 주고, 기록이 없으면 "기록 없음"', () => {
        renderTable({ a: '2026-12-08T01:22:00Z', b: null });
        expect(screen.getByText('오늘 10:22')).toBeInTheDocument();
        expect(screen.getByText('기록 없음')).toBeInTheDocument();
    });
});
