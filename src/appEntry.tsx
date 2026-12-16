/**
 * appEntry — 인증된 사용자용 전체 앱 엔트리포인트
 *
 * main.tsx에서 Firebase Auth 상태 확인 후 인증 사용자일 때 동적 import됨.
 * AuthProvider, 전체 라우팅, Sentry 등 포함.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { ToastProviderWrapper } from './hooks/ToastProvider';
import ErrorBoundary from './components/common/ErrorBoundary';
import OfflineBanner from './components/common/OfflineBanner';
import App from './App';
import UpdatePrompt from './components/common/UpdatePrompt';
import InstallPrompt from './components/common/InstallPrompt';
import { takePendingSessionLoss } from './lib/sessionBoot';
import { auth } from './lib/firebaseAuth';

// 본 웹 폰트는 이 엔트리에서만 붙인다 (공개 랜딩은 폴백 서체로 빠르게 — 근거는 webFont.ts)
import { loadWebFont } from './lib/webFont';
loadWebFont();

// Sentry 지연 초기화
import('./lib/sentry').then((m) => {
    m.initSentry();
    // 지난 부팅에서 "세션이 없는 채로" 열렸다면(껐다 켰더니 로그인 화면) 그 증거를 지금 올린다.
    // 그 시점은 경량 진입점이라 Sentry가 없었다 — 미뤄 두는 이유는 sessionBoot.ts에 적어 뒀다.
    const evidence = takePendingSessionLoss();
    if (evidence) {
        // uid는 sentryScrub이 통과시키는 몇 안 되는 문자열이다 — 누가 겪는지가 없으면
        // 같은 기기에서 반복되는 건지 여러 기관에 퍼진 건지 가릴 수 없다.
        // 자동 복구(다시 불러오기)로 로그인 상태가 돌아온 경우는 이름을 나눈다 —
        // "사용자가 다시 로그인해야 했던 건"과 섞이면 복구가 듣는지 셀 수 없다.
        m.captureWarning(evidence.recoveryReload
            ? '[Auth] 부팅 시 세션을 못 읽음 — 다시 불러와 복구'
            : '[Auth] 부팅 시 세션 없음 — 다시 로그인해 복귀', {
            uid: auth.currentUser?.uid ?? null,
            ...evidence,
        });
    }
}).catch(() => { });

// 오프라인·지연 쓰기 장부 확인 (저장은 Firestore SDK가 하고, 앱은 서버 반영만 확인한다)
import { registerLedgerReconcile } from './lib/offline/syncQueue';
registerLedgerReconcile();

// 서버에 반영되지 못한 쓰기를 사용자에게 알린다
import { registerSyncFailureNotice } from './lib/offline/syncFailureNotice';
registerSyncFailureNotice();

export function renderFullApp() {
    const root = document.getElementById('root')!;
    createRoot(root).render(
        <StrictMode>
            <BrowserRouter>
                <ErrorBoundary>
                    <ToastProviderWrapper>
                        <AuthProvider>
                            <OfflineBanner />
                            <App />
                            <UpdatePrompt />
                            <InstallPrompt />
                        </AuthProvider>
                    </ToastProviderWrapper>
                </ErrorBoundary>
            </BrowserRouter>
        </StrictMode>,
    );
}
