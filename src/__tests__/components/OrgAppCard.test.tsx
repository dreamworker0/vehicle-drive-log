/**
 * OrgAppCard — 시스템관리자 기관 신청 카드
 *
 * 고정하는 계약:
 *  (1) 자동 승인되지 않은 신청에는 서버가 적은 수동 심사 사유를 보여준다
 *  (2) 거절된 신청에는 수동 심사 사유 대신 거절 사유만 보여준다
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Organization } from '../../types';

// 서류 미리보기는 Storage URL을 발급받으므로 이 테스트에서는 비운다
vi.mock('../../components/superAdmin/OrgDocumentViewer', () => ({ default: () => null }));

import OrgAppCard from '../../components/superAdmin/OrgAppCard';

const REVIEW = '사업자번호 가운데 자리가 80인 사업자등록증입니다.';

const renderCard = (app: Partial<Organization>, tab: 'pending' | 'rejected' = 'pending') => {
    const noop = vi.fn();
    return render(
        <OrgAppCard
            app={{ id: 'org1', name: '행복쉼터', ...app } as Organization}
            tab={tab}
            actionLoading={{}}
            selectedApp={null}
            onApprove={noop}
            onReject={noop}
            onDelete={noop}
            onMoveToPending={noop}
            onAiReanalyze={noop}
            onToggleImage={noop}
        />,
    );
};

describe('OrgAppCard — 수동 심사 사유', () => {
    it('대기 중 신청에 수동 심사 사유를 보여준다', () => {
        renderCard({
            aiVerified: false,
            aiVerifyDetail: { documentType: '사업자등록증(비영리)', uniqueNumber: '123-80-00001', reviewReason: REVIEW },
        });
        expect(screen.getByText('수동 심사 사유:')).toBeInTheDocument();
        expect(screen.getByText(REVIEW, { exact: false })).toBeInTheDocument();
    });

    it('사유가 없으면 표시하지 않는다', () => {
        renderCard({ aiVerified: true, aiVerifyDetail: { documentType: '고유번호증', uniqueNumber: '123-82-00001' } });
        expect(screen.queryByText('수동 심사 사유:')).not.toBeInTheDocument();
    });

    it('거절된 신청에는 거절 사유만 보여준다', () => {
        renderCard({
            aiVerified: false,
            aiVerifyDetail: { rejected: true, reason: '영리 사업자등록증', reviewReason: REVIEW },
        }, 'rejected');
        expect(screen.queryByText('수동 심사 사유:')).not.toBeInTheDocument();
        expect(screen.getByText('거절 사유:')).toBeInTheDocument();
    });
});
