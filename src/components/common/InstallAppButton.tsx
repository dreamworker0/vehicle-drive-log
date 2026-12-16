/**
 * InstallAppButton — 언제든 누를 수 있는 [앱 설치] 버튼 ('더보기'·관리자 사이드바)
 *
 * 화면 아래 설치 배너(InstallPrompt)는 브라우저가 설치 신호를 줄 때만 뜨고, 닫으면 2주 동안
 * 숨는다. 브라우저도 한 번 거절하면 한동안 신호를 주지 않는다. 그래서 "앱 추가 버튼이 안
 * 나온다, 상시 있으면 좋겠다"는 의견이 왔다(2026-12-16). 이 버튼은
 *  - 설치 신호가 있으면 바로 설치 창을 띄우고,
 *  - 없으면 지금 브라우저에 맞는 '홈 화면에 추가' 방법을 안내한다.
 * 이미 앱(홈 화면 아이콘)으로 실행 중이면 보이지 않는다.
 */
import { useEffect, useState } from 'react';
import ConfirmModal from './ConfirmModal';
import {
    canPromptInstall,
    installGuideKind,
    isRunningAsApp,
    promptInstall,
    subscribeInstallPrompt,
    wasInstalledHere,
    type InstallGuideKind,
} from '../../lib/pwaInstall';

const GUIDE: Record<InstallGuideKind, string> = {
    android:
        '크롬 오른쪽 위의 ⋮(점 세 개) 메뉴를 누른 뒤 \'홈 화면에 추가\' 또는 \'앱 설치\'를 누르세요.\n\n'
        + '메뉴에 보이지 않으면 이미 설치되어 있을 수 있습니다. 휴대폰 홈 화면이나 앱 목록에서 \'차량 운행일지\'를 찾아보세요.',
    samsung:
        '삼성 인터넷 아래쪽의 ≡(메뉴)를 누른 뒤 \'현재 페이지 추가\'에서 \'홈 화면\'을 누르세요.\n\n'
        + '이미 추가했다면 휴대폰 홈 화면에서 \'차량 운행일지\'를 찾아보세요.',
    'ios-safari':
        'Safari 아래쪽의 공유 버튼(네모에 위쪽 화살표)을 누른 뒤 \'홈 화면에 추가\'를 누르세요.',
    'ios-other':
        '아이폰에서는 Safari에서만 홈 화면에 추가할 수 있습니다.\n\n'
        + '이 주소를 Safari로 연 뒤, 아래쪽 공유 버튼(네모에 위쪽 화살표)에서 \'홈 화면에 추가\'를 누르세요.',
    desktop:
        '주소창 오른쪽의 설치 아이콘(모니터에 아래 화살표)을 누르거나, 브라우저 메뉴에서 \'앱 설치\'(또는 \'이 사이트를 앱으로 설치\')를 누르세요.\n\n'
        + '메뉴에 보이지 않으면 이미 설치되어 있을 수 있습니다.',
};

const InstallIcon = ({ className }: { className: string }) => (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 1.5H8.25A2.25 2.25 0 0 0 6 3.75v16.5a2.25 2.25 0 0 0 2.25 2.25h7.5A2.25 2.25 0 0 0 18 20.25V3.75a2.25 2.25 0 0 0-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3M12 8.25v7.5m0 0 3-3m-3 3-3-3" />
    </svg>
);

interface InstallAppButtonProps {
    /** more: 직원 '더보기' 목록 줄 · sidebar: 관리자 사이드바 아래쪽 */
    variant: 'more' | 'sidebar';
}

export default function InstallAppButton({ variant }: InstallAppButtonProps) {
    const [hidden, setHidden] = useState(() => isRunningAsApp() || wasInstalledHere());
    const [guide, setGuide] = useState<string | null>(null);

    useEffect(() => subscribeInstallPrompt(() => {
        if (wasInstalledHere()) setHidden(true);
    }), []);

    if (hidden) return null;

    const handleClick = async () => {
        if (canPromptInstall()) {
            const outcome = await promptInstall();
            if (outcome === 'accepted') setHidden(true);
            if (outcome !== 'unavailable') return;
        }
        setGuide(GUIDE[installGuideKind()]);
    };

    const button = variant === 'more' ? (
        <button onClick={handleClick} className="w-full flex items-center gap-3 p-4 hover:bg-primary-50 dark:hover:bg-primary-900/30 transition-colors text-left">
            <InstallIcon className="w-5 h-5 text-primary-400 dark:text-primary-500" />
            <span className="text-sm text-primary-600 dark:text-primary-400">앱 설치 (홈 화면에 추가)</span>
        </button>
    ) : (
        <button onClick={handleClick} className="sidebar-link w-full min-h-[48px]">
            <InstallIcon className="w-5 h-5" />
            <span>앱 설치</span>
        </button>
    );

    return (
        <>
            {button}
            <ConfirmModal
                open={guide !== null}
                title="홈 화면에 추가하는 방법"
                message={guide ?? ''}
                confirmText="알겠어요"
                cancelText=""
                onConfirm={() => setGuide(null)}
                onCancel={() => setGuide(null)}
            />
        </>
    );
}
