/**
 * AiSettingsCard — AI 사용 설정 (시스템관리자 › 헬스 체크, 2026-12-01)
 *
 * 기능마다 Google Gemini 또는 Anthropic Claude를 고른다. 기본은 Gemini.
 * Claude를 고른 기능은 Claude가 먼저 답하고, 실패하면(크레딧 소진·장애·시간 초과) 그 자리에서 Gemini로 다시 시도한다.
 * 읽기는 system/aiSettings 직접(시스템관리자 읽기 허용), 저장은 setAiSettings 콜러블(서버가 권한을 다시 확인하고 기록을 남긴다).
 * 고른 상태는 라디오 버튼과 글로 보여 준다 — 색만으로 구분하지 않는다.
 */
import { useEffect, useMemo, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { firebaseFunctions } from '../../lib/firebase';
import { getAiSettings } from '../../lib/firestore';
import { useToast } from '../../hooks/useToast';
import { AI_FEATURES, PROVIDER_LABEL, type AiProvider, type AiProviders } from '../../../shared/aiProviders';

const PROVIDERS: AiProvider[] = ['gemini', 'claude'];

const fmt = (d: Date) => d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function AiSettingsCard() {
    const { showToast } = useToast();
    const [saved, setSaved] = useState<AiProviders | null>(null);
    const [draft, setDraft] = useState<AiProviders | null>(null);
    const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);

    useEffect(() => {
        let alive = true;
        getAiSettings()
            .then(({ providers, updatedAt: at }) => {
                if (!alive) return;
                setSaved(providers);
                setDraft(providers);
                setUpdatedAt(at);
            })
            .catch(() => alive && setLoadError(true));
        return () => {
            alive = false;
        };
    }, []);

    const dirty = useMemo(
        () => !!saved && !!draft && AI_FEATURES.some((f) => saved[f.key] !== draft[f.key]),
        [saved, draft],
    );

    const save = async () => {
        if (!draft) return;
        setBusy(true);
        setDone(false);
        try {
            const fn = httpsCallable<{ providers: AiProviders }, { providers: AiProviders }>(firebaseFunctions, 'setAiSettings');
            const res = await fn({ providers: draft });
            setSaved(res.data.providers);
            setDraft(res.data.providers);
            setUpdatedAt(new Date());
            setDone(true);
        } catch (err) {
            showToast('AI 설정을 저장하지 못했습니다: ' + ((err as Error).message || '알 수 없는 오류'), 'error');
        } finally {
            setBusy(false);
        }
    };

    const status = done
        ? '저장했습니다. 1분 안에 반영됩니다.'
        : dirty
            ? '바꾼 내용이 아직 저장되지 않았습니다.'
            : updatedAt
                ? `${fmt(updatedAt)} 마지막 변경`
                : '아직 바꾼 적 없음 — 기본값(Gemini)';

    return (
        <section
            aria-labelledby="ai-settings-title"
            className="bg-surface-50 dark:bg-surface-900/50 p-6 rounded-2xl border border-surface-100 dark:border-surface-700 shadow-sm"
        >
            <h2 id="ai-settings-title" className="text-lg font-bold text-surface-900 dark:text-surface-100">AI 사용 설정</h2>
            <p className="mt-1 text-sm text-surface-600 dark:text-surface-400">
                기능마다 쓸 AI를 고릅니다(기본은 Gemini). Claude를 고른 기능은 Claude가 먼저 답하고, 실패하면(크레딧 소진·장애·시간 초과)
                그 자리에서 Gemini로 다시 시도합니다. 바꾼 설정은 1분 안에 반영됩니다. 사진 판독은 OCR 시험 화면에서 같은 사진으로 두 AI를 먼저 비교해 보세요.
            </p>
            <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                ⚠️ Claude로 바꾼 기능은 아래 'Anthropic으로 가는 것'이 Anthropic(미국)으로 전달됩니다. Anthropic은 약관·처리방침 2026년 12월 14일 시행분부터 수탁자로 공개되므로, 그날 이전에는 Claude로 바꾸지 마세요(약관 제9조 ④ — 공개 범위 밖 재위탁은 기관의 사전 동의가 필요).
            </p>

            {loadError ? (
                <p className="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">AI 설정을 불러오지 못했습니다. 새로고침해 주세요.</p>
            ) : !draft ? (
                <p className="mt-4 text-sm text-surface-500 dark:text-surface-400" role="status">불러오는 중…</p>
            ) : (
                <>
                    <ul className="mt-4 divide-y divide-surface-200 dark:divide-surface-700">
                        {AI_FEATURES.map((f) => (
                            <li key={f.key} className="py-3">
                                <fieldset>
                                    <legend className="text-sm font-semibold text-surface-800 dark:text-surface-200">{f.label}</legend>
                                    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-surface-500 dark:text-surface-400">
                                        <dt>쓰는 곳</dt>
                                        <dd>{f.where}</dd>
                                        <dt>Anthropic으로 가는 것</dt>
                                        <dd>{f.dataSent}</dd>
                                        <dt>Claude 평가</dt>
                                        <dd>{f.evaluation}</dd>
                                    </dl>
                                    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:gap-6">
                                        {PROVIDERS.map((p) => (
                                            <label key={p} className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
                                                <input
                                                    type="radio"
                                                    name={`ai-${f.key}`}
                                                    value={p}
                                                    checked={draft[f.key] === p}
                                                    disabled={busy}
                                                    onChange={() => {
                                                        setDone(false);
                                                        setDraft({ ...draft, [f.key]: p });
                                                    }}
                                                    className="accent-primary-600"
                                                />
                                                <span className="font-medium">{PROVIDER_LABEL[p]}</span>
                                                <span className="text-xs text-surface-500 dark:text-surface-400">
                                                    {p === 'gemini' ? f.gemini : `${f.claude} → 실패하면 Gemini`}
                                                </span>
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                            </li>
                        ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                        <button type="button" className="btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
                            {busy ? '저장 중…' : '저장'}
                        </button>
                        <span className="text-xs text-surface-500 dark:text-surface-400" role="status">{status}</span>
                    </div>
                </>
            )}
        </section>
    );
}
