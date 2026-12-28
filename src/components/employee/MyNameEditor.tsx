/**
 * MyNameEditor — 더보기 계정 카드의 이름 표시 + 본인 이름 고치기
 *
 * 사전 등록 없이 가입하면 구글 계정 이름(별명일 수 있다)이 그대로 들어와 운행일지에 찍힌다.
 * 고친 이름은 이후 새로 쓰는 기록부터 쓰인다 — 이미 결재받은 기록의 이름은 바꾸지 않는다.
 */
import { useId, useState } from 'react';
import { updateUser } from '../../lib/firestore';
import useRetry from '../../hooks/useRetry';
import { useToast } from '../../hooks/useToast';

/** 운행일지 운전자 칸에 들어갈 수 있는 길이 */
const NAME_MAX = 30;

interface Props {
    uid?: string;
    name: string;
    email: string;
}

export default function MyNameEditor({ uid, name, email }: Props) {
    const [draft, setDraft] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const { showToast } = useToast();
    const { runWithRetry } = useRetry();
    const inputId = useId();
    const helpId = useId();

    const trimmed = (draft ?? '').trim();

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!uid || !trimmed || saving) return;
        if (trimmed === name) {
            setDraft(null);
            return;
        }
        // 오프라인 쓰기는 연결될 때까지 끝나지 않아 '저장 중'에 멈춘다 — 먼저 알린다
        if (!navigator.onLine) {
            showToast('인터넷에 연결된 뒤 다시 저장해 주세요.', 'warning');
            return;
        }
        setSaving(true);
        await runWithRetry('save-my-name', async () => {
            await updateUser(uid, { name: trimmed });
            setDraft(null);
            showToast('이름을 바꿨어요. 새로 쓰는 기록부터 이 이름으로 남아요.', 'success');
        }, { errorMessage: '이름을 저장하지 못했습니다.' });
        setSaving(false);
    };

    if (draft === null) {
        return (
            <div className="min-w-0 flex-1 flex items-center gap-1">
                <div className="min-w-0">
                    <p className="text-sm font-semibold text-surface-800 dark:text-surface-200 truncate">{name || '사용자'}</p>
                    <p className="text-xs text-surface-500 dark:text-surface-400 truncate">{email}</p>
                </div>
                {uid && (
                    <button
                        type="button"
                        onClick={() => setDraft(name)}
                        aria-label="이름 고치기"
                        title="이름 고치기"
                        className="btn-icon flex-shrink-0 min-h-[48px] min-w-[48px] text-surface-500 dark:text-surface-400 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                        <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" /></svg>
                    </button>
                )}
            </div>
        );
    }

    return (
        <form onSubmit={handleSave} className="order-last basis-full space-y-2">
            <label className="label" htmlFor={inputId}>이름</label>
            <input
                id={inputId}
                type="text"
                value={draft}
                onChange={e => setDraft(e.target.value)}
                maxLength={NAME_MAX}
                autoComplete="name"
                aria-describedby={helpId}
                className="input min-h-[48px]"
            />
            <p id={helpId} className="text-xs text-surface-500 dark:text-surface-400 break-keep">
                운행일지에 찍히는 이름이에요. 실명을 적어 주세요. 이미 쓴 기록과 예약의 이름은 바뀌지 않아요.
            </p>
            <div className="flex gap-2">
                <button type="submit" disabled={!trimmed || saving} className="btn-primary btn-sm min-h-[48px] flex-1">
                    {saving ? '저장 중...' : '저장'}
                </button>
                <button type="button" onClick={() => setDraft(null)} disabled={saving} className="btn-secondary btn-sm min-h-[48px] flex-1">
                    취소
                </button>
            </div>
        </form>
    );
}
