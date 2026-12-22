import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getAnalyticsInstance: vi.fn(() => ({})),
    logEvent: vi.fn(),
    promptInstall: vi.fn(async () => 'dismissed' as const),
}));

vi.mock('../../lib/pwaInstall', () => ({
    canPromptInstall: () => true,
    isRunningAsApp: () => false,
    wasInstalledHere: () => false,
    startCapturingInstallPrompt: () => {},
    subscribeInstallPrompt: () => () => {},
    promptInstall: mocks.promptInstall,
}));
vi.mock('../../lib/firebase', () => ({ getAnalyticsInstance: mocks.getAnalyticsInstance }));
vi.mock('firebase/analytics', () => ({ logEvent: mocks.logEvent }));

import InstallPrompt from '../../components/common/InstallPrompt';

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
});

describe('InstallPrompt — 배너 표시 기록', () => {
    it('로그인한 화면에서는 배너가 뜨면 기록한다', async () => {
        render(<InstallPrompt />);
        await waitFor(() => expect(mocks.logEvent).toHaveBeenCalledWith({}, 'pwa_install_prompt_shown'));
    });

    it('비로그인 화면에서는 배너가 떠도 Firebase를 부르지 않고, 닫기를 누르면 그때 기록한다', async () => {
        render(<InstallPrompt logShown={false} />);
        expect(screen.getByText('홈 화면에 추가')).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 50));
        expect(mocks.getAnalyticsInstance).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: /닫기/ }));
        await waitFor(() => expect(mocks.logEvent).toHaveBeenCalledWith({}, 'pwa_install_banner_closed'));
        expect(mocks.logEvent).not.toHaveBeenCalledWith({}, 'pwa_install_prompt_shown');
    });
});
