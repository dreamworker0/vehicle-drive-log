/**
 * OrgApplicationIntro — 기관 사용 신청 화면의 안내 부분
 *
 * 신청 폼은 로그인·Firestore가 있어야 그려지므로, 그것 없이 그릴 수 있는 안내만 떼어 두었다.
 * 신청 화면과 빌드 때 만드는 정적 HTML(scripts/lib/staticPages.tsx)이 함께 쓴다.
 */
import SEOHead from '../common/SEOHead';

export function ApplySeo() {
    return (
        <SEOHead
            title="기관 사용 신청"
            description="사회복지기관·비영리단체라면 무료로 차량 운행일지 서비스를 신청하세요."
            path="/apply"
        />
    );
}

export function ApplyTitle() {
    return (
        <div className="text-center mb-8">
            <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 mb-1">기관 사용 신청</h1>
            <p className="text-sm text-surface-500 dark:text-surface-400">차량 운행일지 서비스를 시작하세요</p>
        </div>
    );
}

export function ApplyNotice() {
    return (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:border-amber-700/40 dark:text-amber-200">
            <p className="font-semibold mb-1">📌 신청 전 확인해주세요</p>
            <ul className="list-disc list-inside space-y-0.5">
                <li>본 서비스는 <strong>사회복지기관, 비영리단체</strong>를 대상으로 <strong>무료</strong>로 제공됩니다.</li>
                <li>영리 기업 및 종교단체, 학교, 병원은 신청이 <strong>반려</strong>될 수 있습니다.</li>
                <li>업로드한 서류가 비영리 증빙으로 확인되지 않으면 <strong>접수되지 않습니다.</strong> 신청 버튼을 누르면 AI가 서류를 먼저 확인합니다.</li>
            </ul>
        </div>
    );
}
