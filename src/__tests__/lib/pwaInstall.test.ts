import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    __resetPwaInstallForTest,
    canPromptInstall,
    installGuideKind,
    promptInstall,
    startCapturingInstallPrompt,
    subscribeInstallPrompt,
    wasInstalledHere,
} from '../../lib/pwaInstall';

function fireBeforeInstall(outcome: 'accepted' | 'dismissed' = 'accepted') {
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    e.prompt = vi.fn(async () => {});
    e.userChoice = Promise.resolve({ outcome, platform: 'web' });
    window.dispatchEvent(e);
    return e;
}

beforeEach(() => {
    __resetPwaInstallForTest();
});

describe('pwaInstall — 설치 신호를 앱 시작 때 받아 둔다', () => {
    it('신호를 받아 두고 브라우저 기본 안내는 막는다', () => {
        startCapturingInstallPrompt();
        const listener = vi.fn();
        subscribeInstallPrompt(listener);
        const e = fireBeforeInstall();
        expect(e.defaultPrevented).toBe(true);
        expect(canPromptInstall()).toBe(true);
        expect(listener).toHaveBeenCalled();
    });

    it('신호로 설치 창을 띄우고, 한 번 쓰면 버린다', async () => {
        startCapturingInstallPrompt();
        const e = fireBeforeInstall('accepted');
        await expect(promptInstall()).resolves.toBe('accepted');
        expect(e.prompt).toHaveBeenCalledTimes(1);
        expect(canPromptInstall()).toBe(false);
        await expect(promptInstall()).resolves.toBe('unavailable');
    });

    it('거절도 그대로 알린다', async () => {
        startCapturingInstallPrompt();
        fireBeforeInstall('dismissed');
        await expect(promptInstall()).resolves.toBe('dismissed');
    });

    it('신호가 없으면 unavailable — 손으로 추가하는 방법을 안내할 차례다', async () => {
        startCapturingInstallPrompt();
        await expect(promptInstall()).resolves.toBe('unavailable');
    });

    it('설치가 끝나면(appinstalled) 알린다', () => {
        startCapturingInstallPrompt();
        fireBeforeInstall();
        window.dispatchEvent(new Event('appinstalled'));
        expect(wasInstalledHere()).toBe(true);
        expect(canPromptInstall()).toBe(false);
    });
});

describe('installGuideKind — 손으로 추가하는 방법을 고를 브라우저', () => {
    it.each([
        ['Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 'android'],
        ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/130.0 Mobile Safari/537.36', 'samsung'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'ios-safari'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 'ios-other'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.0', 'ios-other'],
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'desktop'],
    ])('%s → %s', (ua, kind) => {
        expect(installGuideKind(ua)).toBe(kind);
    });
});
