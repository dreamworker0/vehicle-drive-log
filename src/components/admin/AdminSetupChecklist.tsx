/**
 * AdminSetupChecklist — 기관 관리자 시작 안내
 * 차량 등록 → 직원 초대 → 첫 운행을 체크 목록으로 보여 준다. 표시 조건은 lib/setupChecklist.
 */
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../hooks/useToast';
import type { SetupProgress } from '../../lib/setupChecklist';

interface Props {
    /** null이면 진행 상태를 읽지 못한 것 — 완료 표시 없이 할 일만 보여 준다 */
    progress: SetupProgress | null;
    inviteCode: string;
    onDismiss: () => void;
}

export default function AdminSetupChecklist({ progress, inviteCode, onDismiss }: Props) {
    const navigate = useNavigate();
    const { showToast } = useToast();

    const copyInviteLink = async () => {
        try {
            await navigator.clipboard.writeText(`https://drivelog.socialprism.co.kr?code=${inviteCode}`);
            showToast('초대 링크를 복사했습니다. 카카오톡 등으로 직원에게 보내 주세요.', 'success');
        } catch {
            showToast('링크를 복사하지 못했습니다. [직원 관리]에서 복사해 주세요.', 'error');
        }
    };

    const steps = [
        {
            key: 'vehicle',
            done: progress?.hasVehicle ?? false,
            title: '차량 등록',
            desc: '차량번호, 모델명, 연료 정보만 입력하면 됩니다.',
            actions: [{ label: '차량 등록하러 가기', onClick: () => navigate('/admin/vehicles') }],
        },
        {
            key: 'staff',
            done: progress?.hasStaff ?? false,
            title: '직원 초대',
            desc: '초대 링크를 보내면 직원이 바로 합류합니다. 직원이 가입하면 완료로 바뀝니다.',
            actions: [
                ...(inviteCode ? [{ label: '초대 링크 복사', onClick: copyInviteLink }] : []),
                { label: '직원 관리 열기', onClick: () => navigate('/admin/employees') },
            ],
        },
        {
            key: 'drive',
            done: progress?.hasDriveLog ?? false,
            title: '첫 운행 기록',
            desc: '직원 화면에서 [바로 운행]을 누르고, 다녀온 뒤 운행일지를 저장하면 됩니다.',
            actions: [{ label: '직원 화면으로 가기', onClick: () => navigate('/employee/today') }],
        },
    ];
    const doneCount = steps.filter(s => s.done).length;
    // 지금 할 단계 하나만 강조한다
    const currentKey = steps.find(s => !s.done)?.key;

    return (
        <section aria-labelledby="setup-checklist-title" className="glass-card border-2 border-primary-200 dark:border-primary-800 p-5 mb-6 animate-fade-in">
            <div className="flex items-center justify-between gap-3 mb-2">
                <h2 id="setup-checklist-title" className="text-lg font-bold text-surface-900 dark:text-surface-100">
                    🏁 시작 안내
                    {progress && (
                        <span className="ml-2 text-sm font-medium text-surface-500 dark:text-surface-400">{doneCount}/{steps.length} 완료</span>
                    )}
                </h2>
                <button type="button" onClick={onDismiss} aria-label="시작 안내 닫기" className="btn-ghost btn-sm min-h-[48px] flex-shrink-0">
                    닫기
                </button>
            </div>
            <ol className="space-y-2">
                {steps.map((step, i) => (
                    <li
                        key={step.key}
                        className={`flex gap-3 rounded-xl p-3 ${step.key === currentKey ? 'bg-primary-50 dark:bg-primary-900/30' : 'bg-surface-50 dark:bg-surface-800'}`}
                    >
                        <span
                            aria-hidden="true"
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0 ${step.done ? 'bg-primary-600 text-white' : 'bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300'}`}
                        >
                            {step.done ? '✓' : i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="font-semibold text-surface-900 dark:text-surface-100">
                                {step.title}
                                {step.done && <span className="ml-2 text-xs font-medium text-primary-700 dark:text-primary-300">완료</span>}
                            </p>
                            {!step.done && (
                                <>
                                    <p className="text-sm text-surface-600 dark:text-surface-400 mt-0.5">{step.desc}</p>
                                    <div className="flex flex-wrap gap-2 mt-2">
                                        {step.actions.map((action, j) => (
                                            <button
                                                key={action.label}
                                                type="button"
                                                onClick={action.onClick}
                                                className={`${step.key === currentKey && j === 0 ? 'btn-primary' : 'btn-secondary'} btn-sm min-h-[48px]`}
                                            >
                                                {action.label}
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                    </li>
                ))}
            </ol>
        </section>
    );
}
