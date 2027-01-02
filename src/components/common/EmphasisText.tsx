/**
 * EmphasisText — 본문의 `**강조**`를 굵은 글씨로 보여 준다 (업데이트 소식·자주 하는 질문 공용)
 */
import { splitEmphasis } from '../../lib/releaseNotes';

export default function EmphasisText({ text }: { text: string }) {
    return (
        <>
            {splitEmphasis(text).map((part, i) => (part.strong
                ? <strong key={i} className="font-semibold text-surface-800 dark:text-surface-200">{part.text}</strong>
                : <span key={i}>{part.text}</span>))}
        </>
    );
}
