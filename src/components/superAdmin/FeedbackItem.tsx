import { useState } from 'react';
import { formatTimestampFull } from '../../lib/dateUtils';
import type { Feedback } from '../../types';
import MarkdownText from '../common/MarkdownText';
import { markdownToPlainText } from '../../lib/miniMarkdown';

interface FeedbackItemProps {
    fb: Feedback;
    showAuthorInfo?: boolean;
    // 부모로부터 받아오는 상태
    expandedId: string | null;
    orgNames: Record<string, string>;
    copiedMessage: string | null;
    sendingReply: string | null;
    replyError: string | null;
    // 부모로부터 받아오는 핸들러
    onToggleExpand: (id: string | null) => void;
    onToggleResolve: (fb: Feedback) => void;
    onSetDeleteTarget: (fb: Feedback) => void;
    onSetSelectedImage: (image: { urls: string[]; index: number }) => void;
    onCopyMessage: (e: React.MouseEvent, id: string, message: string) => void;
    onSendReply: (id: string, text: string) => void;
}

export default function FeedbackItem({
    fb,
    showAuthorInfo = false,
    expandedId,
    orgNames,
    copiedMessage,
    sendingReply,
    replyError,
    onToggleExpand,
    onToggleResolve,
    onSetDeleteTarget,
    onSetSelectedImage,
    onCopyMessage,
    onSendReply,
}: FeedbackItemProps) {
    const isExpanded = expandedId === fb.id;
    const isResolved = fb.status === 'read' || fb.status === 'resolved';
    const isUnread = !isResolved;

    // 답변은 직접 쓴다 — AI 초안은 2026-10-16 운영자 요청으로 없앴다(옛 문서의 aiDraft도 쓰지 않는다)
    const [replyText, setReplyText] = useState('');

    return (
        <div
            className={`border-b border-surface-50 dark:border-surface-700/50 last:border-b-0 ${isResolved ? 'border-l-4 border-l-accent-400' : isUnread ? 'border-l-4 border-l-primary-400' : ''}`}
        >
            <div
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggleExpand(isExpanded ? null : fb.id); } }}
                className="p-4 cursor-pointer hover:bg-surface-50/50 dark:hover:bg-surface-700/20 transition-colors"
                onClick={() => onToggleExpand(isExpanded ? null : fb.id)}
            >
                <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                        {showAuthorInfo && (
                            <div className="mb-2 flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-surface-900 dark:text-surface-100 text-sm">
                                    {fb.userName || '이름 없음'}
                                </span>
                                {fb.authorUid === 'public-inquiry' && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface-200 text-surface-600 dark:bg-surface-700 dark:text-surface-300">
                                        비회원 (로그인 전) 문의
                                    </span>
                                )}
                                {(fb.organizationId || fb.organizationName) && (
                                    <span className="text-xs text-surface-500 dark:text-surface-400">
                                        {fb.organizationName || (fb.organizationId && orgNames[fb.organizationId]) || fb.organizationId}
                                    </span>
                                )}
                                {fb.userEmail && (
                                    <span className="text-xs text-surface-500 dark:text-surface-400">
                                        {fb.userEmail}
                                    </span>
                                )}
                            </div>
                        )}
                        {/* 목록 요약은 기호를 걷어낸 글자로 — 두 줄로 잘리는 곳에 **·- 가 그대로 보이지 않게 */}
                        <p className={`text-sm text-surface-600 dark:text-surface-400 ${isExpanded ? '' : 'line-clamp-2'}`}>
                            {markdownToPlainText(fb.message || '')}
                        </p>
                        <div className="flex items-center gap-3 mt-2 text-xs text-surface-500 dark:text-surface-400">
                            <span>{formatTimestampFull(fb.createdAt) || '-'}</span>
                            {fb.imageUrls && fb.imageUrls.length > 0 && (
                                <span className="flex items-center gap-1">
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909M3.75 21h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75a1.5 1.5 0 0 0-1.5 1.5v13.5a1.5 1.5 0 0 0 0 3z" />
                                    </svg>
                                    이미지 {fb.imageUrls?.length ?? 0}장
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {isResolved ? (
                            <span className="px-2.5 py-1 rounded-lg text-xs font-medium bg-accent-50 text-accent-700 dark:bg-accent-900/30 dark:text-accent-300">
                                ✅ 처리완료
                            </span>
                        ) : null}
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                onToggleResolve(fb);
                            }}
                            className={`px-3 py-1.5 min-h-[48px] rounded-lg text-xs font-medium transition-all ${isUnread
                                ? 'bg-primary-50 text-primary-600 hover:bg-primary-100 dark:bg-primary-900/30 dark:text-primary-300 dark:hover:bg-primary-900/50'
                                : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-700 dark:text-surface-300 dark:hover:bg-surface-600'
                                }`}
                            title={isUnread ? '처리완료 상태로 표시' : '미확인으로 변경'}
                        >
                            {isUnread ? '미확인' : '완료 취소'}
                        </button>
                        <button
                            onClick={(e) => onCopyMessage(e, fb.id, fb.message || '')}
                            className="p-2 min-h-[48px] min-w-[48px] flex items-center justify-center rounded-lg text-surface-500 dark:text-surface-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:text-primary-400 dark:hover:bg-primary-900/30 transition-all"
                            title="본문 복사"
                        >
                            {copiedMessage === fb.id ? (
                                <svg className="w-4 h-4 text-accent-500 dark:text-accent-400" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                                </svg>
                            ) : (
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" />
                                </svg>
                            )}
                        </button>
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                onSetDeleteTarget(fb);
                            }}
                            className="p-2 min-h-[48px] min-w-[48px] flex items-center justify-center rounded-lg text-surface-500 dark:text-surface-400 hover:text-red-500 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-900/30 transition-all"
                            title="삭제"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                            </svg>
                        </button>
                        <svg
                            className={`w-4 h-4 text-surface-400 dark:text-surface-500 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                            fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"
                        >
                            <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
                        </svg>
                    </div>
                </div>
            </div>

            {/* 확장된 내용 */}
            {isExpanded && (
                <div className="border-t border-surface-100 dark:border-surface-700 bg-surface-50/50 dark:bg-surface-800/50 p-4 animate-slide-down">
                    <MarkdownText text={fb.message || ''} className="text-sm text-surface-700 dark:text-surface-300 mb-4" />

                    {/* 첨부 이미지 */}
                    {fb.imageUrls && fb.imageUrls.length > 0 && (
                        <div>
                            <p className="text-xs font-medium text-surface-500 dark:text-surface-400 mb-2">첨부 이미지</p>
                            <div className="flex gap-3 flex-wrap">
                                {fb.imageUrls?.map((url: string, idx: number) => (
                                    <button
                                        key={idx}
                                        onClick={() => onSetSelectedImage({ urls: fb.imageUrls ?? [], index: idx })}
                                        className="w-24 h-24 rounded-xl overflow-hidden border border-surface-200 dark:border-surface-600 hover:border-primary-300 dark:hover:border-primary-700/50 hover:shadow-md transition-all"
                                    >
                                        <img
                                            src={url}
                                            alt={`첨부 ${idx + 1}`}
                                            className="w-full h-full object-cover"
                                        />
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* ── 답변 작성·발송 영역 ── */}
                    <div className="mt-4 pt-4 border-t border-surface-200 dark:border-surface-600">
                        {fb.status === 'resolved' ? (
                            /* 답변 완료 — 발송된 답변 표시 */
                            <div>
                                <div className="flex items-center gap-2 mb-2">
                                    <span className="text-sm font-semibold text-accent-600 dark:text-accent-400">✅ 발송된 답변</span>
                                    {fb.repliedBy === 'superAdmin' && (
                                        <span className="text-xs px-1.5 py-0.5 rounded-full btn-soft-blue">
                                            관리자
                                        </span>
                                    )}
                                    {fb.repliedAt && (
                                        <span className="text-xs text-surface-500 dark:text-surface-400">
                                            {formatTimestampFull(fb.repliedAt)}
                                        </span>
                                    )}
                                </div>
                                <MarkdownText
                                    text={fb.reply || ''}
                                    className="text-sm text-surface-700 dark:text-surface-300 bg-accent-50/50 dark:bg-accent-900/10 rounded-xl p-3 border border-accent-200/50 dark:border-accent-800/30"
                                />
                            </div>
                        ) : (
                            /* 미답변 — 답변 작성 + 발송 */
                            <div>
                                <label htmlFor={`reply-${fb.id}`} className="block mb-2 text-sm font-semibold text-surface-700 dark:text-surface-300">
                                    ✍️ 답변 작성
                                </label>
                                {/* 답변 편집 textarea */}
                                <textarea
                                    id={`reply-${fb.id}`}
                                    value={replyText}
                                    onChange={(e) => setReplyText(e.target.value)}
                                    className="w-full min-h-[200px] p-3 rounded-xl border border-surface-200 dark:border-surface-600 bg-white dark:bg-surface-700 text-sm md:text-base text-surface-700 dark:text-surface-300 resize-y focus:ring-2 focus:ring-primary-300 dark:focus:ring-primary-700 focus:border-transparent transition-all"
                                    placeholder="답변을 작성하세요..."
                                    aria-describedby={`reply-help-${fb.id}`}
                                />
                                {/* 답변은 직원 앱 알림·이메일에서 같은 규칙(shared/miniMarkdown)으로 그려진다 */}
                                <p id={`reply-help-${fb.id}`} className="text-xs text-surface-500 dark:text-surface-400 mt-1">
                                    마크다운을 쓸 수 있어요: **굵게**, *기울임*, - 목록, 1. 번호 목록, # 제목, &gt; 인용, [글자](주소)
                                </p>
                                {replyText.trim() && (
                                    <div className="mt-3">
                                        <p className="text-xs font-semibold text-surface-500 dark:text-surface-400 mb-1">미리보기 — 직원에게 이렇게 보여요</p>
                                        <MarkdownText
                                            text={replyText}
                                            className="text-sm text-surface-700 dark:text-surface-300 bg-white dark:bg-surface-700/50 rounded-xl p-3 border border-dashed border-surface-200 dark:border-surface-600"
                                        />
                                    </div>
                                )}

                                {/* 에러 메시지 */}
                                {replyError && sendingReply === fb.id && (
                                    <p className="text-xs text-red-500 dark:text-red-400 mt-1">{replyError}</p>
                                )}

                                {/* 발송 버튼 */}
                                <div className="flex justify-end mt-2">
                                    <button
                                        onClick={() => {
                                            if (replyText.trim()) onSendReply(fb.id, replyText);
                                        }}
                                        disabled={sendingReply === fb.id || !replyText.trim()}
                                        className="px-4 py-2 min-h-[48px] rounded-xl text-sm font-medium text-white bg-primary-500 dark:bg-primary-600 hover:bg-primary-600 dark:hover:bg-primary-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2"
                                    >
                                        {sendingReply === fb.id ? (
                                            <>
                                                <span className="w-4 h-4 spinner" />
                                                발송 중...
                                            </>
                                        ) : (
                                            <>
                                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.126A59.768 59.768 0 0 1 21.485 12 59.77 59.77 0 0 1 3.27 20.876L5.999 12Zm0 0h7.5" />
                                                </svg>
                                                답변 발송
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
