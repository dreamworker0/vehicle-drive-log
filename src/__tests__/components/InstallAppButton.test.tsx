import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    canPromptInstall: vi.fn(() => false),
    promptInstall: vi.fn(async () => 'unavailable' as 'accepted' | 'dismissed' | 'unavailable'),
    isRunningAsApp: vi.fn(() => false),
    wasInstalledHere: vi.fn(() => false),
    installGuideKind: vi.fn(() => 'android' as const),
}));

vi.mock('../../lib/pwaInstall', () => ({
    ...mocks,
    subscribeInstallPrompt: () => () => {},
}));

import InstallAppButton from '../../components/common/InstallAppButton';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.canPromptInstall.mockReturnValue(false);
    mocks.promptInstall.mockResolvedValue('unavailable');
    mocks.isRunningAsApp.mockReturnValue(false);
    mocks.wasInstalledHere.mockReturnValue(false);
});

describe('InstallAppButton — 상시 [앱 설치] 버튼', () => {
    it('앱으로 실행 중이면 보이지 않는다', () => {
        mocks.isRunningAsApp.mockReturnValue(true);
        const { container } = render(<InstallAppButton variant="more" />);
        expect(container).toBeEmptyDOMElement();
    });

    it('설치 신호가 있으면 바로 설치 창을 띄우고, 설치하면 사라진다', async () => {
        mocks.canPromptInstall.mockReturnValue(true);
        mocks.promptInstall.mockResolvedValue('accepted');
        render(<InstallAppButton variant="sidebar" />);
        fireEvent.click(screen.getByRole('button', { name: '앱 설치' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: '앱 설치' })).toBeNull());
        expect(mocks.promptInstall).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('설치 창에서 취소하면 안내 창을 띄우지 않는다', async () => {
        mocks.canPromptInstall.mockReturnValue(true);
        mocks.promptInstall.mockResolvedValue('dismissed');
        render(<InstallAppButton variant="sidebar" />);
        fireEvent.click(screen.getByRole('button', { name: '앱 설치' }));
        await waitFor(() => expect(mocks.promptInstall).toHaveBeenCalled());
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('신호가 없으면 이 브라우저에서 홈 화면에 추가하는 방법을 안내한다', async () => {
        render(<InstallAppButton variant="more" />);
        fireEvent.click(screen.getByRole('button', { name: /앱 설치/ }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('홈 화면에 추가하는 방법');
        expect(dialog).toHaveTextContent('⋮(점 세 개)');
        fireEvent.click(screen.getByRole('button', { name: '알겠어요' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
