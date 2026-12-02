/**
 * BroadcastNoticePage — 전체 기관 일괄 공지 (슈퍼관리자 전용)
 *
 * 기관 관리자의 공지(AdminNotice)는 자기 기관에만 간다. 약관 개정 시행처럼
 * 서비스 전역에 알려야 하는 건은 이 화면이 담당한다.
 *
 * ## 되돌릴 수 없다는 전제로 만든 흐름
 * 한 번 보내면 수백~수천 명의 알림함에 남고 푸시가 울린다. 그래서 발송 버튼을
 * 바로 두지 않고 **[대상 확인] → 인원 표시 → [발송]** 2단계로 강제한다.
 * 본문을 고치면 확인 결과를 지워 다시 확인하게 한다 — 확인한 문안과 보내는 문안이
 * 달라지는 것이 이 화면에서 가장 위험한 실수다.
 */
import { useState, useMemo, useEffect, useCallback } from 'react';
import { httpsCallable } from 'firebase/functions';
import { firebaseFunctions } from '../../lib/firebase';
import { useToast } from '../../hooks/useToast';
import { useConfirm } from '../../hooks/useConfirm';
import { captureError } from '../../lib/sentry';
import { TERMS_VERSION, formatLegalVersion } from '../../lib/constants';
import { getRecentBroadcasts } from '../../lib/firestore';
import type { Broadcast } from '../../types/broadcast';
import { formatTimestampFull } from '../../lib/dateUtils';

const MAX_TITLE = 100;
const MAX_MESSAGE = 1000;

/** 서버의 NOTICE_ID_PATTERN(`[A-Za-z0-9_-]{8,64}`)을 만족하는 난수 */
function newNoticeId(): string {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 약관 개정 시행 공지 기본 문안 — 시행일은 상수에서 파생시켜 본문과 어긋나지 않게 한다. */
// 본문의 [주요 변경]은 개정 회차마다 내용이 다르다 — 시행일 상수를 올릴 때 이 문안도 함께 고친다.
// (현재: 2026-12-14 처리방침 수탁자에 Anthropic 추가 + 시행 전 Claude 시험 운영 고지. 알림 목록은 줄바꿈을 그대로 보여 준다)
const EFFECTIVE_DATE = formatLegalVersion(TERMS_VERSION);
const EFFECTIVE_MONTH_DAY = EFFECTIVE_DATE.replace(/^\d+년 /, '');
const TEMPLATE_TITLE = `개인정보 처리방침 개정 안내 (${EFFECTIVE_MONTH_DAY} 시행)`;
const TEMPLATE_MESSAGE = [
    `개인정보 처리방침이 ${EFFECTIVE_DATE}부터 개정 시행됩니다. AI가 처리하는 기능에 Google Gemini와 함께 Anthropic의 Claude를 쓸 수 있도록, 개인정보 처리를 맡기는 업체에 Anthropic, PBC(미국)를 추가했어요.`,
    '',
    '[주요 변경]',
    '· 위탁·국외 이전 업체에 Anthropic, PBC(Claude API) 추가',
    '· 해당 기능: 계기판 사진 판독, 기관 증빙서류 판별, AI에게 물어보기, 메신저 도우미(Slack)',
    '· 보내는 정보와 쓰는 목적은 지금과 같아요. 기능마다 어느 AI를 쓸지는 운영자가 정해요.',
    '',
    '[미리 알려 드리지 못한 점]',
    '12월 2일 낮 12시 26분부터 12월 3일 오전 8시 7분까지, 처리방침에 올리기 전에 위 기능을 Claude로 시험 운영했어요. 이 기간에 찍은 계기판 사진 일부가 Claude로 판독됐고, 증빙서류 판별과 메신저 도우미도 Claude로 처리됐을 수 있어요. 차량운행일지 서버는 계기판 사진을 판독 직후 폐기하고 저장하지 않아요. 지금은 모두 Gemini로 되돌렸고, 시행일 이후에만 Claude를 다시 써요. 먼저 알려 드리고 동의를 받았어야 했는데 순서가 바뀌었어요. 죄송합니다.',
    '',
    '[확인 부탁드려요]',
    `· 기관 관리자: ${EFFECTIVE_MONTH_DAY} 이후 앱에 접속하면 동의 창이 한 번 떠요. 위탁 계약의 당사자가 기관이라 관리자님의 동의가 필요해요.`,
    '· 직원: 화면 아래 안내 배너에서 [확인했습니다]를 눌러 주세요. 그동안에도 업무는 그대로 하실 수 있어요.',
    '',
    "전문은 앱 하단 '이용약관·개인정보 처리방침'에서 보실 수 있어요.",
].join('\n');

interface PreviewResult {
    recipientCount: number;
    pushableCount: number;
}

export default function BroadcastNoticePage() {
    const { showToast } = useToast();
    const { confirm } = useConfirm();

    const [title, setTitle] = useState(TEMPLATE_TITLE);
    const [message, setMessage] = useState(TEMPLATE_MESSAGE);
    const [preview, setPreview] = useState<PreviewResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [history, setHistory] = useState<Broadcast[] | null>(null);

    /** 발송 이력을 다시 읽는다. 실패해도 발송 화면은 계속 쓸 수 있어야 한다. */
    const loadHistory = useCallback(async () => {
        try {
            setHistory(await getRecentBroadcasts());
        } catch (err) {
            captureError(err, { context: 'BroadcastNoticePage.history' });
            setHistory([]);
        }
    }, []);

    useEffect(() => { void loadHistory(); }, [loadHistory]);

    const trimmedTitle = title.trim();
    const trimmedMessage = message.trim();
    const valid = useMemo(
        () =>
            trimmedTitle.length > 0 && trimmedTitle.length <= MAX_TITLE &&
            trimmedMessage.length > 0 && trimmedMessage.length <= MAX_MESSAGE,
        [trimmedTitle, trimmedMessage]
    );

    /** 문안이 바뀌면 확인 결과를 버린다 — 확인한 문안과 보내는 문안이 같아야 한다. */
    const editTitle = (v: string) => { setTitle(v); setPreview(null); };
    const editMessage = (v: string) => { setMessage(v); setPreview(null); };

    const callBroadcast = (payload: Record<string, unknown>) =>
        httpsCallable(firebaseFunctions, 'sendBroadcastNotice')(payload);

    const handlePreview = async () => {
        setBusy(true);
        try {
            const res = await callBroadcast({
                title: trimmedTitle,
                message: trimmedMessage,
                noticeId: newNoticeId(),
                dryRun: true,
            });
            setPreview(res.data as PreviewResult);
        } catch (err) {
            captureError(err, { context: 'BroadcastNoticePage.preview' });
            showToast('대상 확인에 실패했습니다.', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleSend = async () => {
        if (!preview) return;

        const ok = await confirm({
            title: '전체 공지를 발송할까요?',
            message:
                `${preview.recipientCount}명에게 앱 내 알림이 남고, 그중 ${preview.pushableCount}명에게 푸시가 발송됩니다. ` +
                '발송 후에는 취소할 수 없습니다.',
            confirmText: '발송',
            confirmColor: 'warning',
        });
        if (!ok) return;

        setBusy(true);
        try {
            const res = await callBroadcast({
                title: trimmedTitle,
                message: trimmedMessage,
                // 발송마다 새 식별자 — 같은 문안을 의도적으로 재발송하는 경우를 막지 않는다.
                noticeId: newNoticeId(),
            });
            const { recipientCount, pushSent, pushFailed } = res.data as {
                recipientCount: number; pushSent: number; pushFailed: number;
            };
            showToast(
                `${recipientCount}명에게 발송했습니다. (푸시 성공 ${pushSent}` +
                (pushFailed > 0 ? ` · 실패 ${pushFailed}` : '') + ')',
                'success'
            );
            setPreview(null);
            void loadHistory();
        } catch (err) {
            captureError(err, { context: 'BroadcastNoticePage.send' });
            showToast('공지 발송에 실패했습니다.', 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="max-w-2xl space-y-6">
            <div>
                <h1 className="text-xl font-bold text-surface-900 dark:text-surface-100 mb-1">전체 공지</h1>
                <p className="text-sm text-surface-500 dark:text-surface-400">
                    승인된 전체 기관의 관리자·직원에게 앱 내 알림과 푸시를 보냅니다.
                    비활성 계정과 기관 미소속 계정은 제외됩니다.
                </p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-900/20">
                <p className="text-xs text-amber-800 dark:text-amber-300">
                    ⚠️ 발송한 공지는 <strong>취소할 수 없습니다.</strong> [대상 확인]으로 인원을 먼저 확인한 뒤 발송하세요.
                    내용을 수정하면 확인 결과가 초기화됩니다.
                </p>
            </div>

            <div className="space-y-4">
                <div>
                    <label htmlFor="notice-title" className="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-1.5">
                        제목
                    </label>
                    <input
                        id="notice-title"
                        type="text"
                        value={title}
                        maxLength={MAX_TITLE}
                        onChange={(e) => editTitle(e.target.value)}
                        className="input w-full min-h-[48px]"
                        placeholder="공지 제목"
                    />
                    <p className="mt-1 text-xs text-surface-500 dark:text-surface-400 text-right">
                        {trimmedTitle.length} / {MAX_TITLE}
                    </p>
                </div>

                <div>
                    <label htmlFor="notice-message" className="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-1.5">
                        내용
                    </label>
                    <textarea
                        id="notice-message"
                        value={message}
                        maxLength={MAX_MESSAGE}
                        rows={7}
                        onChange={(e) => editMessage(e.target.value)}
                        className="input w-full resize-y"
                        placeholder="공지 내용"
                    />
                    <p className="mt-1 text-xs text-surface-500 dark:text-surface-400 text-right">
                        {trimmedMessage.length} / {MAX_MESSAGE}
                    </p>
                </div>
            </div>

            {preview && (
                <div
                    role="status"
                    className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 dark:border-primary-800 dark:bg-primary-900/20"
                >
                    <p className="text-sm text-primary-800 dark:text-primary-300">
                        수신 대상 <strong>{preview.recipientCount}명</strong>
                        <span className="text-xs"> · 푸시 가능 {preview.pushableCount}명</span>
                    </p>
                    <p className="mt-1 text-xs text-primary-700 dark:text-primary-400">
                        푸시 알림을 허용하지 않은 분에게도 앱 내 알림은 남습니다.
                    </p>
                </div>
            )}

            <div className="flex flex-wrap gap-2">
                <button
                    type="button"
                    onClick={handlePreview}
                    disabled={busy || !valid}
                    className="btn-secondary min-h-[48px]"
                >
                    {busy && !preview ? '확인 중...' : '대상 확인'}
                </button>
                <button
                    type="button"
                    onClick={handleSend}
                    disabled={busy || !valid || !preview}
                    className="btn-primary min-h-[48px]"
                >
                    {busy && preview ? '발송 중...' : '발송'}
                </button>
            </div>

            {!preview && (
                <p className="text-xs text-surface-500 dark:text-surface-400">
                    발송하려면 먼저 [대상 확인]을 눌러 인원을 확인하세요.
                </p>
            )}

            <section className="border-t border-surface-100 dark:border-surface-700 pt-6">
                <h2 className="text-base font-semibold text-surface-800 dark:text-surface-200 mb-3">
                    최근 발송 이력
                </h2>

                {history === null && (
                    <p className="text-sm text-surface-500 dark:text-surface-400">불러오는 중...</p>
                )}

                {history?.length === 0 && (
                    <p className="text-sm text-surface-500 dark:text-surface-400">아직 발송한 공지가 없습니다.</p>
                )}

                {history && history.length > 0 && (
                    <ul className="space-y-2">
                        {history.map((b) => (
                            <li
                                key={b.id}
                                className="rounded-xl border border-surface-100 bg-surface-50 px-4 py-3 dark:border-surface-700 dark:bg-surface-800"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <p className="text-sm font-medium text-surface-800 dark:text-surface-200 break-all">
                                        {b.title}
                                    </p>
                                    <span className="shrink-0 text-xs text-surface-500 dark:text-surface-400">
                                        {formatTimestampFull(b.sentAt as never) ?? '-'}
                                    </span>
                                </div>
                                <p className="mt-1 text-xs text-surface-500 dark:text-surface-400 line-clamp-2 break-all">
                                    {b.message}
                                </p>
                                <p className="mt-2 text-xs text-surface-500 dark:text-surface-400">
                                    수신 {b.recipientCount}명
                                    {b.status === 'sent'
                                        ? <> · 푸시 성공 {b.pushSent ?? 0}
                                            {(b.pushFailed ?? 0) > 0 && <> · 실패 {b.pushFailed}</>}
                                        </>
                                        : (
                                            // 함수가 푸시 도중 죽으면 이 상태로 남는다.
                                            // "알림은 나갔고 푸시 결과만 모른다"는 뜻이라 재발송 판단의 근거가 된다.
                                            <span className="text-amber-600 dark:text-amber-400"> · 푸시 결과 미확인</span>
                                        )}
                                </p>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
}
