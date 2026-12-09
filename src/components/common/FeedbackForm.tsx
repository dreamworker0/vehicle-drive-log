/**
 * FeedbackForm — 건의하기 모달 컴포넌트
 * 텍스트 + 이미지(최대 3장) 첨부 가능
 */
import React, { useState, useRef, useEffect, useId } from 'react';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '../../lib/firebase';
import { createFeedback } from '../../lib/firestore/feedbacks';
import { useAuth } from '../../hooks/useAuth';
import imageCompression from 'browser-image-compression';
import type { CreateFeedbackData } from '../../types/feedback';
import AskAIModal from './AskAIModal';
import MarkdownEditor from './MarkdownEditor';

interface FeedbackFormProps {
    onClose: () => void;
}

interface ImageFile {
    file: File;
    preview: string;
}

export default function FeedbackForm({ onClose }: FeedbackFormProps) {
    const { user, userData } = useAuth();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [message, setMessage] = useState('');
    const [images, setImages] = useState<ImageFile[]>([]); // { file, preview }
    const [sending, setSending] = useState(false);
    const [success, setSuccess] = useState(false);
    const [error, setError] = useState('');
    const [showAskAI, setShowAskAI] = useState(false);
    const fieldId = useId();

    // ESC 키로 닫기 — 배경 클릭 닫기와 짝을 이루는 키보드 경로. AI 도우미 창이 위에 떠 있을 때는 그 창이 먼저다.
    useEffect(() => {
        if (showAskAI) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose, showAskAI]);

    const compressImage = async (file: File): Promise<File> => {
        try {
            return await imageCompression(file, {
                maxSizeMB: 1,
                maxWidthOrHeight: 1200,
                useWebWorker: true,
                fileType: 'image/jpeg'
            });
        } catch (e) {
            console.error('피드백 첨부 이미지 압축 실패:', e);
            return file; // 실패 시 원본
        }
    };

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        if (images.length + files.length > 3) {
            setError('이미지는 최대 3장까지 첨부할 수 있습니다.');
            return;
        }

        for (const file of files) {
            if (!['image/jpeg', 'image/png', 'image/jpg'].includes(file.type)) {
                setError('JPG 또는 PNG 이미지만 업로드 가능합니다.');
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                setError('이미지 크기는 5MB 이하여야 합니다.');
                return;
            }
        }

        setError('');
        const newImages = files.map(file => ({
            file,
            preview: URL.createObjectURL(file),
        }));
        setImages(prev => [...prev, ...newImages]);

        // 파일 입력 리셋
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const removeImage = (index: number) => {
        setImages(prev => {
            const removed = prev[index];
            URL.revokeObjectURL(removed.preview);
            return prev.filter((_, i) => i !== index);
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!message.trim()) {
            setError('의견을 입력해주세요.');
            return;
        }

        if (!user) {
            setError('로그인이 필요합니다.');
            return;
        }

        setSending(true);
        setError('');

        try {
            // 이미지 업로드
            const imageUrls: string[] = [];
            for (let i = 0; i < images.length; i++) {
                const compressed = await compressImage(images[i].file);
                const timestamp = Date.now();
                const storageRef = ref(storage, `feedbacks/${user.uid}/${timestamp}_${i}.jpg`);
                await uploadBytes(storageRef, compressed);
                const url = await getDownloadURL(storageRef);
                imageUrls.push(url);
            }

            // 실명과 소셜 프로필명 추출 및 중복 방지 결합
            const realName = userData?.name?.trim() || '';
            const displayName = user.displayName?.trim() || '';

            let finalName = '';
            if (realName && displayName) {
                if (realName === displayName) {
                    finalName = realName;
                } else {
                    finalName = `${realName} (${displayName})`;
                }
            } else {
                finalName = realName || displayName || '';
            }

            // Firestore에 피드백 저장
            const feedbackData: CreateFeedbackData = {
                message: message.trim(),
                imageUrls,
                userEmail: user.email || '',
                userName: finalName,
                organizationId: userData?.organizationId || '',
                authorUid: user.uid,
            };

            await createFeedback(feedbackData);

            setSuccess(true);

            // 2초 후 자동 닫기
            setTimeout(() => {
                onClose?.();
            }, 2000);
        } catch (err) {
            console.error('피드백 전송 실패:', err);
            setError('전송 중 오류가 발생했습니다. 다시 시도해주세요.');
        } finally {
            setSending(false);
        }
    };

    if (success) {
        return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="presentation">
                <div className="bg-white dark:bg-surface-800 rounded-2xl p-8 max-w-sm mx-4 text-center animate-scale-in" role="dialog" aria-modal="true" aria-labelledby="feedback-success-title">
                    <div className="w-16 h-16 mx-auto mb-4 bg-accent-100 dark:bg-accent-900/40 rounded-full flex items-center justify-center">
                        <svg aria-hidden="true" className="w-8 h-8 text-accent-600 dark:text-accent-400" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                        </svg>
                    </div>
                    <h3 id="feedback-success-title" className="text-lg font-bold text-surface-900 dark:text-surface-100 mb-1">건의가 전송되었습니다!</h3>
                    <p className="text-sm text-surface-500 dark:text-surface-400">소중한 의견 감사합니다.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} role="presentation">
            <div
                className="bg-white dark:bg-surface-800 rounded-2xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto animate-scale-in"
                role="dialog"
                aria-modal="true"
                aria-labelledby="feedback-form-title"
            >
                {/* 헤더 */}
                <div className="flex items-center justify-between p-5 border-b border-surface-100 dark:border-surface-700">
                    <h2 id="feedback-form-title" className="text-lg font-bold text-surface-900 dark:text-surface-100">개발자에게 건의하기</h2>
                    <button onClick={onClose} aria-label="닫기" className="btn-icon text-surface-500 hover:text-surface-600 dark:hover:text-surface-300 dark:text-surface-400 min-w-[48px] min-h-[48px] flex items-center justify-center">
                        <svg aria-hidden="true" className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* AI 안내 */}
                <div className="mx-5 mt-4 px-4 py-3 rounded-xl bg-primary-50 dark:bg-primary-900/20 border border-primary-100 dark:border-primary-800">
                    <button
                        type="button"
                        onClick={() => setShowAskAI(true)}
                        className="w-full text-left flex items-center gap-2 text-sm text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 transition-colors min-h-[48px]"
                    >
                        <svg aria-hidden="true" className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
                        </svg>
                        <span><strong className="underline">AI에게 먼저 물어보기</strong></span>
                    </button>
                </div>

                {/* 답변 알림 안내 */}
                <div className="mx-5 mt-2 flex items-center gap-1.5 text-xs text-surface-500 dark:text-surface-400">
                    <span>💬</span>
                    <span>보내신 의견에 대한 답변은 화면 우상단 알림으로 전달됩니다.</span>
                </div>

                {/* 폼 */}
                <form onSubmit={handleSubmit} className="p-5 space-y-4">
                    <div>
                        <label htmlFor={`${fieldId}-message`} className="label">건의 내용 <span className="text-red-500 dark:text-red-400">*</span></label>
                        {/* 서식 단추 줄 + 쓰기/미리보기 — 운영자 답변 칸과 같은 편집기. 운영자 화면이
                            같은 규칙(shared/miniMarkdown)으로 서식을 살려 읽는다. 열리자마자 바로 쓰게 포커스. */}
                        <MarkdownEditor
                            id={`${fieldId}-message`}
                            value={message}
                            onChange={setMessage}
                            placeholder={`개발자 김종원이 직접 답변합니다.\n개선 사항, 요청 기능, 오류 신고를 자세하게 작성해서 보내주세요.`}
                            describedBy={`${fieldId}-message-help`}
                            textareaClassName="min-h-[120px]"
                            maxLength={2000}
                            focusOnMount
                        />
                        <div className="flex justify-between gap-2 text-xs text-surface-500 dark:text-surface-400 mt-1">
                            <span id={`${fieldId}-message-help`}>위 단추로 굵게·목록 같은 서식을 넣을 수 있어요.</span>
                            <span className="shrink-0">{message.length}/2000</span>
                        </div>
                    </div>

                    {/* 이미지 첨부 */}
                    <div>
                        <span id={`${fieldId}-images`} className="label">이미지 첨부 (선택, 최대 3장)</span>
                        <div className="flex gap-3 flex-wrap" role="group" aria-labelledby={`${fieldId}-images`}>
                            {images.map((img, idx) => (
                                <div key={idx} className="relative w-20 h-20 rounded-xl overflow-hidden border border-surface-200 dark:border-surface-600 group">
                                    <img src={img.preview} alt={`첨부 ${idx + 1}`} className="w-full h-full object-cover" />
                                    <button
                                        type="button"
                                        aria-label="이미지 삭제"
                                        onClick={() => removeImage(idx)}
                                        className="absolute -top-2 -right-2 w-10 h-10 bg-transparent text-red-500 dark:text-red-600 rounded-full flex items-center justify-center opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 transition-opacity min-w-[48px] min-h-[48px]"
                                    >
                                        <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                </div>
                            ))}

                            {images.length < 3 && (
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="w-20 h-20 rounded-xl border-2 border-dashed border-surface-200 dark:border-surface-600 hover:border-primary-300 dark:hover:border-primary-700/50 hover:bg-primary-50/30 flex flex-col items-center justify-center transition-all"
                                >
                                    <svg aria-hidden="true" className="w-6 h-6 text-surface-300 dark:text-surface-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                                    </svg>
                                    <span className="text-[10px] text-surface-500 dark:text-surface-400 mt-0.5">추가</span>
                                </button>
                            )}
                        </div>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/jpeg,image/png"
                            multiple
                            onChange={handleImageChange}
                            className="hidden"
                        />
                    </div>

                    {error && (
                        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-4 py-3 text-sm text-red-600 dark:text-red-400 animate-slide-down">
                            {error}
                        </div>
                    )}

                    <div className="flex gap-3 pt-2">
                        <button type="button" onClick={onClose} className="btn-secondary flex-1 min-h-[48px]">
                            취소
                        </button>
                        <button type="submit" disabled={sending} className="btn-primary flex-1 min-h-[48px]">
                            {sending ? (
                                <span className="flex items-center justify-center gap-2">
                                    <span className="w-4 h-4 spinner" />전송 중...
                                </span>
                            ) : '건의 보내기'}
                        </button>
                    </div>
                </form>
            </div>
            <AskAIModal isOpen={showAskAI} onClose={() => setShowAskAI(false)} />
        </div>
    );
}
