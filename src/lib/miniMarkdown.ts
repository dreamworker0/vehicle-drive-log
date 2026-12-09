/**
 * 작은 마크다운 해석기 — shared/miniMarkdown.ts에서 re-export
 * 피드백 질문·답변을 운영자 화면·직원 알림(프론트)과 이메일·푸시(서버)가 같은 규칙으로 해석한다.
 */
export { parseMarkdown, parseInline, markdownToPlainText, isSafeHref } from '../../shared/miniMarkdown';
export type { MdBlock, MdInline } from '../../shared/miniMarkdown';
