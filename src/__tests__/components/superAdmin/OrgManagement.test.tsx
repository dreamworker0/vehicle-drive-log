import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const fsMock = vi.hoisted(() => ({
    getApprovedOrganizations: vi.fn(),
    getDeletedOrganizations: vi.fn(),
    getOrgMemberCounts: vi.fn(),
    attachApplicantContacts: vi.fn(),
    getOrganizationMembers: vi.fn(),
    deleteOrganization: vi.fn(),
    restoreOrganization: vi.fn(),
    permanentDeleteOrganization: vi.fn(),
    updateUser: vi.fn(),
    leaveOrganization: vi.fn(),
    updateOrganization: vi.fn(),
}));
vi.mock('../../../lib/firestore', () => fsMock);
vi.mock('firebase/functions', () => ({ getFunctions: vi.fn(), httpsCallable: vi.fn() }));
vi.mock('../../../lib/orgMemberActivity', () => ({ fetchOrgMemberActivity: vi.fn().mockResolvedValue({}) }));
vi.mock('../../../hooks/useToast', () => { const v = { showToast: vi.fn() }; return { useToast: () => v }; });
vi.mock('../../../hooks/useConfirm', () => { const v = { confirm: vi.fn() }; return { useConfirm: () => v }; });
vi.mock('../../../components/superAdmin/SponsorOrgList', () => ({ default: () => null }));
vi.mock('../../../components/superAdmin/OrgDocumentViewer', () => ({ default: () => null }));

import OrgManagement from '../../../components/superAdmin/OrgManagement';

const org = (id: string, name: string) => ({ id, name, status: 'approved', createdAt: new Date('2026-12-01') });

describe('OrgManagement — 목록을 먼저 보이고 나머지는 나중에 채운다', () => {
    let resolveCounts: (v: Record<string, number>) => void;

    beforeEach(() => {
        vi.clearAllMocks();
        fsMock.getApprovedOrganizations.mockResolvedValue([org('a', '가나복지관'), org('b', '다라센터')]);
        fsMock.getDeletedOrganizations.mockResolvedValue([]);
        fsMock.getOrganizationMembers.mockResolvedValue([]);
        fsMock.getOrgMemberCounts.mockReturnValue(new Promise(r => { resolveCounts = r; }));
        fsMock.attachApplicantContacts.mockImplementation(async (orgs: { id: string }[]) =>
            orgs.map(o => ({ ...o, applicantName: o.id === 'b' ? '홍길동' : '김신청' })));
    });

    it('직원 수를 세는 중에도 목록이 보이고, 다 세면 활성·미활성으로 나뉜다', async () => {
        render(<OrgManagement />);
        expect(await screen.findByText('가나복지관')).toBeInTheDocument();
        expect(screen.getByText('다라센터')).toBeInTheDocument();
        expect(screen.getAllByText('…명')).toHaveLength(2);
        expect(fsMock.attachApplicantContacts).not.toHaveBeenCalled();

        await act(async () => resolveCounts({ a: 3, b: 0 }));

        expect(screen.getByText('3명')).toBeInTheDocument();
        expect(screen.queryByText('다라센터')).not.toBeInTheDocument();
        expect(screen.getByText('활성 기관 (1)')).toBeInTheDocument();
        expect(screen.getByText('미활성 기관 (1)')).toBeInTheDocument();
    });

    it('카드를 펼치면 그 기관의 신청자 연락처만 읽는다', async () => {
        render(<OrgManagement />);
        fireEvent.click(await screen.findByText('가나복지관'));
        expect(await screen.findByText('김신청')).toBeInTheDocument();
        expect(fsMock.attachApplicantContacts).toHaveBeenCalledTimes(1);
        expect(fsMock.attachApplicantContacts.mock.calls[0][0].map((o: { id: string }) => o.id)).toEqual(['a']);
    });

    it('검색하면 연락처를 한 번만 읽어 신청자 이름으로도 찾는다', async () => {
        render(<OrgManagement />);
        await screen.findByText('가나복지관');
        const input = screen.getByPlaceholderText(/신청자 검색/);
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: '홍길' } });
        await waitFor(() => expect(screen.getByText('다라센터')).toBeInTheDocument());
        expect(screen.queryByText('가나복지관')).not.toBeInTheDocument();
        expect(fsMock.attachApplicantContacts).toHaveBeenCalledTimes(1);
    });

    it('직원 수를 세지 못해도 목록은 남는다', async () => {
        fsMock.getOrgMemberCounts.mockRejectedValue(new Error('unavailable'));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        render(<OrgManagement />);
        expect(await screen.findByText('가나복지관')).toBeInTheDocument();
        await waitFor(() => expect(warn).toHaveBeenCalled());
        expect(screen.getByText('다라센터')).toBeInTheDocument();
        warn.mockRestore();
    });
});
