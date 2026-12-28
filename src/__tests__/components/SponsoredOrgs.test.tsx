import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchSponsoredOrgs = vi.fn();
vi.mock('../../lib/sponsoredOrgs', () => ({ fetchSponsoredOrgs: () => fetchSponsoredOrgs() }));
const captureError = vi.fn();
vi.mock('../../lib/sentry', () => ({ captureError: (...args: unknown[]) => captureError(...args) }));

import SponsoredOrgs from '../../components/admin/SponsoredOrgs';
import OrgEditForm from '../../components/superAdmin/orgCard/OrgEditForm';
import { resolveOrgFeatures, ALL_FEATURES_ON } from '../../lib/orgFeatures';

beforeEach(() => vi.clearAllMocks());

describe('SponsoredOrgs — 지원 단체의 지원 기관 화면', () => {
    it('기관과 차량을 보여 주고 차량을 고르지 않은 기관도 표시한다', async () => {
        fetchSponsoredOrgs.mockResolvedValue([
            { name: '가복지관', vehicles: [{ name: '스타리아', plateNumber: '12가1234' }] },
            { name: '나복지관', vehicles: [] },
        ]);
        render(<SponsoredOrgs />);
        expect(await screen.findByText('기관 2곳 · 차량 1대')).toBeInTheDocument();
        expect(screen.getByText('스타리아 12가1234')).toBeInTheDocument();
        expect(screen.getByText('표시할 지원 차량 없음')).toBeInTheDocument();
    });

    it('실패하면 다시 시도할 수 있고, 빈 목록과 구분한다', async () => {
        fetchSponsoredOrgs.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce([]);
        render(<SponsoredOrgs />);
        fireEvent.click(await screen.findByRole('button', { name: '다시 시도' }));
        expect(await screen.findByText(/아직 우리 단체를 고른 기관이 없습니다/)).toBeInTheDocument();
    });
});

describe('자격이 없을 때', () => {
    it('자격 안내를 보이고 오류로 보고하지 않는다', async () => {
        fetchSponsoredOrgs.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/permission-denied' }));
        render(<SponsoredOrgs />);
        expect(await screen.findByText(/지정된 기관의 관리자만/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
        expect(captureError).not.toHaveBeenCalled();
    });
});

describe('지원 단체 지정', () => {
    it('지정된 기관만 메뉴 자격이 켜지고, 전 기능 켜짐 기본값에서도 꺼져 있다', () => {
        expect(resolveOrgFeatures({ actsAsSponsorId: 'babo' }).sponsorView).toBe(true);
        expect(resolveOrgFeatures({ actsAsSponsorId: '' }).sponsorView).toBe(false);
        expect(resolveOrgFeatures({}).sponsorView).toBe(false);
        expect(ALL_FEATURES_ON.sponsorView).toBe(false);
    });

    it('운영자가 기관 편집에서 단체를 골라 저장한다', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        render(<OrgEditForm orgId="o1" initialName="재단" initialAddress="서울" initialSponsorId="" onSave={onSave} onCancel={() => {}} />);
        fireEvent.change(screen.getByLabelText('차량 지원 단체 지정'), { target: { value: 'babo' } });
        fireEvent.click(screen.getByRole('button', { name: '저장' }));
        expect(onSave).toHaveBeenCalledWith('o1', { name: '재단', address: '서울', actsAsSponsorId: 'babo' });
        await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeEnabled());
    });
});
