/**
 * onFeedbackReplyRequested — 운영자가 승인한 의견 답변을 발송
 *
 * `scripts/send-feedback-reply.ts`가 Admin SDK로 `feedbackReplyRequests/{feedbackId}`를 만들면
 * 깨어난다. 화면용 sendFeedbackReply는 App Check와 시스템관리자 로그인이 필요해 스크립트가
 * 부를 수 없고, 메일 비밀값을 운영자 PC에 두지 않으려고 발송은 서버에서 한다.
 *
 * 이 컬렉션은 Rules가 클라이언트에 전부 닫는다 — 열리면 누구나 운영자 이름으로 답장을 보낼 수 있다.
 */
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { deliverFeedbackReply, type FeedbackReplyResult } from "../../services/feedback/deliverFeedbackReply";
import { GMAIL_APP_PASSWORD } from "../../core/params";
import * as logger from "firebase-functions/logger";

const db = getFirestore();

export const onFeedbackReplyRequested = onDocumentCreated(
    {
        document: "feedbackReplyRequests/{feedbackId}",
        region: "asia-northeast3",
        timeoutSeconds: 60,
        secrets: [GMAIL_APP_PASSWORD],
    },
    async (event) => {
        const { feedbackId } = event.params;
        const requestRef = db.collection("feedbackReplyRequests").doc(feedbackId);

        // 같은 이벤트가 두 번 올 수 있다 — 먼저 집은 쪽만 보낸다
        const replyText = await db.runTransaction(async (tx) => {
            const snap = await tx.get(requestRef);
            if (snap.data()?.status !== "pending") return null;
            tx.update(requestRef, { status: "sending" });
            return String(snap.data()?.replyText ?? "").trim();
        });
        if (replyText === null) return;

        // 답변 원문은 의견 문서에 남으므로 요청 문서에서는 결과만 남기고 지운다
        const finish = (result: Record<string, unknown>) => requestRef.update({
            ...result,
            replyText: FieldValue.delete(),
            finishedAt: FieldValue.serverTimestamp(),
        });

        let result: FeedbackReplyResult;
        try {
            if (!replyText) throw new Error("답변 내용이 비어 있습니다.");
            result = await deliverFeedbackReply(feedbackId, replyText);
        } catch (err: unknown) {
            const message = (err as Error).message;
            logger.error(`[onFeedbackReplyRequested] 답변 발송 실패: ${feedbackId}`, message);
            await finish({ status: "failed", error: message });
            return;
        }
        // try 밖에 둔다 — 결과 기록만 실패했는데 '발송 실패'로 뒤바뀌면 안 된다
        await finish({ status: "sent", ...result });
    }
);
