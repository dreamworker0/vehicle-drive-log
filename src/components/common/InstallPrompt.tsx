import { useState, useEffect } from 'react';
import { canPromptInstall, isRunningAsApp, promptInstall, startCapturingInstallPrompt, subscribeInstallPrompt, wasInstalledHere } from '../../lib/pwaInstall';

/**
 * PWA 설치 유도 배너 (안드로이드 Chrome 전용).
 * beforeinstallprompt 이벤트를 캡처하여 커스텀 설치 UI를 표시한다.
 * standalone 모드이거나 이미 설치된 경우 표시하지 않는다.
 *
 * Firebase Analytics 이벤트:
 * - pwa_install_prompt_shown : 설치 프롬프트가 사용자에게 표시됨 (로그인한 화면에서만)
 * - pwa_install_accepted     : 사용자가 설치 버튼을 눌러 설치 완료
 * - pwa_install_dismissed    : 사용자가 설치를 거절(네이티브 프롬프트에서)
 * - pwa_install_banner_closed: 사용자가 배너 닫기(✕) 클릭
 * - pwa_installed             : 브라우저가 앱 설치 완료를 알림
 */
const DISMISS_KEY = 'pwa-install-dismissed-at';
const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000; // 2주(밀리초)

/**
 * Analytics에 이벤트를 안전하게 전송 (인스턴스 미초기화 시 무시).
 *
 * `lib/firebase`를 **정적으로 가져오지 않는다.** 그 모듈은 Firestore·Storage·Functions를
 * 함께 초기화하므로, 정적 간선이 하나만 있어도 비인증 랜딩 화면이 Firestore SDK(전송 164KB)를
 * 끌고 온다 — 설치 배너는 이벤트를 보낼 때 말고는 Firebase가 필요 없다(2026-08-09 측정).
 */
async function logPwaEvent(name: string) {
    try {
        const { getAnalyticsInstance } = await import('../../lib/firebase');
        const analytics = getAnalyticsInstance();
        if (!analytics) return;
        const { logEvent } = await import('firebase/analytics');
        logEvent(analytics, name);
    } catch { /* Analytics 미사용 환경 무시 */ }
}

interface InstallPromptProps {
    /**
     * 배너가 뜬 것만으로 Analytics에 기록할지. 비로그인 경량 화면(LightApp)은 끈다.
     *
     * 설치 신호를 앱 시작 때부터 받게 된 뒤로(#719) 크롬에서는 랜딩이 뜨자마자 배너가 뜬다. 그때
     * 기록하려고 `lib/firebase`를 부르면 첫 방문자가 Firestore와 App Check(reCAPTCHA)까지 받아
     * 요청이 21개에서 42개로 늘었다(2026-12-22 측정). 배너를 **누른** 기록은 어디서나 보낸다.
     */
    logShown?: boolean;
}

export default function InstallPrompt({ logShown = true }: InstallPromptProps) {
    const [show, setShow] = useState(false);

    useEffect(() => {
        if (isRunningAsApp()) return;
        // 신호는 lib/pwaInstall이 앱 시작 때부터 받아 둔다(main.tsx). 여기서도 불러 두는 것은
        // 다른 진입로(테스트 등)에서 이 배너만 쓰일 때를 위한 것이다 — 여러 번 불러도 한 번만 건다.
        startCapturingInstallPrompt();

        const dismissedAt = localStorage.getItem(DISMISS_KEY);
        // 닫은 지 2주가 안 됐으면 배너만 숨긴다. 신호는 계속 받아 두어 '더보기'의 [앱 설치]가 쓴다.
        if (dismissedAt && Date.now() - Number(dismissedAt) < TWO_WEEKS_MS) return;

        let shown = false;
        const sync = () => {
            if (wasInstalledHere()) {
                if (shown) logPwaEvent('pwa_installed');
                shown = false;
                setShow(false);
                return;
            }
            const available = canPromptInstall();
            if (available && !shown && logShown) logPwaEvent('pwa_install_prompt_shown');
            shown = available;
            setShow(available);
        };
        sync();
        return subscribeInstallPrompt(sync);
    }, [logShown]);

    const handleInstall = async () => {
        const outcome = await promptInstall();
        if (outcome === 'accepted') {
            logPwaEvent('pwa_install_accepted');
            setShow(false);
        } else if (outcome === 'dismissed') {
            logPwaEvent('pwa_install_dismissed');
        }
    };

    const handleDismiss = () => {
        logPwaEvent('pwa_install_banner_closed');
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
        setShow(false);
    };

    if (!show) return null;

    return (
        <div
            style={{
                position: 'fixed',
                bottom: '4.5rem',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 9998,
                background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                color: 'white',
                borderRadius: '0.875rem',
                boxShadow: '0 8px 30px rgba(37, 99, 235, 0.35)',
                padding: '0.875rem 1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                maxWidth: '92vw',
                width: 'max-content',
                animation: 'installSlideUp 0.35s ease-out',
            }}
        >
            <span style={{ fontSize: '1.5rem', lineHeight: 1 }}>📲</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.875rem', fontWeight: 600 }}>
                    홈 화면에 추가
                </div>
                <div style={{ fontSize: '0.75rem', opacity: 0.85, marginTop: '0.125rem' }}>
                    앱처럼 빠르게 실행할 수 있습니다
                </div>
            </div>
            <button
                onClick={handleInstall}
                style={{
                    backgroundColor: 'white',
                    color: '#1d4ed8',
                    border: 'none',
                    borderRadius: '0.5rem',
                    padding: '0.4rem 0.875rem',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    minHeight: '48px',
                }}
            >
                설치
            </button>
            <button
                onClick={handleDismiss}
                style={{
                    background: 'none',
                    border: 'none',
                    color: 'rgba(255,255,255,0.7)',
                    cursor: 'pointer',
                    fontSize: '1rem',
                    padding: '0.25rem',
                    lineHeight: 1,
                    flexShrink: 0,
                    minWidth: '48px',
                    minHeight: '48px',
                }}
                aria-label="닫기"
            >
                ✕
            </button>
            <style>{`
                @keyframes installSlideUp {
                    from { opacity: 0; transform: translateX(-50%) translateY(1rem); }
                    to   { opacity: 1; transform: translateX(-50%) translateY(0); }
                }
            `}</style>
        </div>
    );
}
