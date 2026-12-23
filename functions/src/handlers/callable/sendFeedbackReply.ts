/**
 * sendFeedbackReply — 슈퍼관리자가 피드백에 답변을 발송
 *
 * onCall 함수 (슈퍼관리자 전용).
 * 답변을 Firestore에 저장하고, 질문자에게 FCM 푸시 + 앱 내 알림 및 이메일을 발송한다.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { requireSuperAdmin } from "../../utils/helpers";
import { deliverFeedbackReply } from "../../services/feedback/deliverFeedbackReply";
import { GMAIL_APP_PASSWORD } from "../../core/params";

export const sendFeedbackReply = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 30,
        // superAdmin 전용이고 관리자 화면에서만 호출된다 — 그 화면은 InAppBrowserGuard
        // 안쪽이라 App Check가 초기화되지 않는 인앱 브라우저에서는 도달할 수 없다.
        enforceAppCheck: true,
        secrets: [GMAIL_APP_PASSWORD],
    },
    async (request) => {
        // 1. 인증·superAdmin 권한 확인
        requireSuperAdmin(request);

        // 2. 요청 데이터 검증
        const { feedbackId, replyText } = request.data as {
            feedbackId?: string;
            replyText?: string;
        };

        if (!feedbackId || !replyText?.trim()) {
            throw new HttpsError("invalid-argument", "feedbackId와 replyText가 필요합니다.");
        }

        // 3. 저장하고 질문자에게 알린다
        await deliverFeedbackReply(feedbackId, replyText);

        return { success: true };
    }
);
