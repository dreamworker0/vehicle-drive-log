/**
 * pwaInstall — 브라우저의 '앱 설치' 신호(beforeinstallprompt)를 앱 시작 때 받아 둔다
 *
 * ## 왜 따로 받아 두나
 * 이 신호는 **한 번만, 이르게** 온다. 예전에는 설치 배너(InstallPrompt)가 마운트될 때만 받았고,
 * 배너를 ✕로 닫으면 2주 동안 신호를 받지도 않았다. 그래서 그 사이에는 설치할 길이 없었다 —
 * "앱 추가 버튼이 안 나온다, 상시 있으면 좋겠다"는 의견(2026-12-16, 안드로이드 크롬 관리자).
 * 여기서 받아 두면 배너가 숨어 있어도 '더보기'·사이드바의 [앱 설치] 버튼이 같은 신호를 쓴다.
 *
 * Firebase를 가져오지 않는다 — 비인증 랜딩(main.tsx → lightEntry)에서도 가볍게 돌아야 한다.
 */

type Listener = () => void;

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
let started = false;
const listeners = new Set<Listener>();

function emit(): void {
    for (const l of [...listeners]) l();
}

/** 앱으로(홈 화면 아이콘으로) 실행 중인지 */
export function isRunningAsApp(): boolean {
    if (typeof window === 'undefined') return false;
    return !!(window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone);
}

/** 앱 시작 때 한 번 부른다. 여러 번 불러도 한 번만 건다. */
export function startCapturingInstallPrompt(): void {
    if (started || typeof window === 'undefined') return;
    started = true;
    window.addEventListener('beforeinstallprompt', (e) => {
        // 브라우저 기본 안내 띠를 막고, 우리 버튼에서 띄운다
        e.preventDefault();
        deferred = e;
        emit();
    });
    window.addEventListener('appinstalled', () => {
        deferred = null;
        installed = true;
        emit();
    });
}

/** 지금 바로 설치 창을 띄울 수 있는지 */
export function canPromptInstall(): boolean {
    return deferred !== null;
}

/** 이 화면에서 설치가 끝났는지(appinstalled) */
export function wasInstalledHere(): boolean {
    return installed;
}

/** 상태가 바뀌면 부른다. 반환값은 구독 해제 함수다. */
export function subscribeInstallPrompt(listener: Listener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/**
 * 설치 창을 띄운다. 신호가 없으면 'unavailable'(그때는 손으로 추가하는 방법을 안내한다).
 * 브라우저는 신호 하나로 창을 한 번만 띄워 주므로, 쓰고 나면 버린다.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const e = deferred;
    if (!e) return 'unavailable';
    deferred = null;
    emit();
    try {
        await e.prompt();
        const { outcome } = await e.userChoice;
        return outcome;
    } catch {
        return 'unavailable';
    }
}

export type InstallGuideKind = 'ios-safari' | 'ios-other' | 'samsung' | 'android' | 'desktop';

/** 손으로 추가하는 방법을 고를 브라우저 종류 */
export function installGuideKind(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): InstallGuideKind {
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
    if (isIOS) return /CriOS|FxiOS|OPiOS|EdgiOS|KAKAOTALK|NAVER/.test(ua) ? 'ios-other' : 'ios-safari';
    if (/SamsungBrowser/.test(ua)) return 'samsung';
    if (/Android/.test(ua)) return 'android';
    return 'desktop';
}

/** 테스트 전용 */
export function __resetPwaInstallForTest(): void {
    deferred = null;
    installed = false;
    started = false;
    listeners.clear();
}
