/**
 * deliverFeedbackReply — 의견 답변 저장과 질문자 알림(푸시·앱 알림·이메일)
 *
 * 부르는 곳이 둘이다: 의견 관리 화면(sendFeedbackReply)과, 운영자가 승인한 답변을 운영
 * 스크립트로 보내는 경로(onFeedbackReplyRequested). 한 의견에 답변은 한 번만 나간다.
 */
import { HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { sendPushToUser, createInAppNotification } from "../alimtalk/sendNotification";
import { escapeHtml } from "../../utils/helpers";
import { renderMarkdownEmailHtml, markdownToPlainText } from "../../utils/miniMarkdown";
import { createGmailTransporter, isGmailConfigured, systemMailFrom } from "../../core/mailer";
import * as logger from "firebase-functions/logger";

const db = getFirestore();

export interface FeedbackReplyResult {
    /** 앱 알림을 남겼는가 (비회원 문의는 false) */
    appNotified: boolean;
    email: "sent" | "skipped" | "failed";
}

export async function deliverFeedbackReply(feedbackId: string, replyText: string): Promise<FeedbackReplyResult> {
    // 1. 피드백 문서 조회
    const feedbackRef = db.collection("feedbacks").doc(feedbackId);
    // 확인과 저장을 한 트랜잭션으로 묶는다 — 화면과 스크립트가 겹쳐도 한쪽만 보낸다.
    // 알림은 되돌릴 수 없으므로 커밋된 뒤에만 보낸다.
    const feedbackData = await db.runTransaction(async (tx) => {
        const feedbackDoc = await tx.get(feedbackRef);

        if (!feedbackDoc.exists) {
            throw new HttpsError("not-found", "해당 의견을 찾을 수 없습니다.");
        }

        const data = feedbackDoc.data()!;

        // 이미 답변 완료된 의견인지 확인
        if (data.status === "resolved") {
            throw new HttpsError("already-exists", "이미 답변이 발송된 의견입니다.");
        }

        // 2. 답변 저장
        tx.update(feedbackRef, {
            reply: replyText.trim(),
            repliedAt: FieldValue.serverTimestamp(),
            repliedBy: "superAdmin",
            status: "resolved",
        });
        return data;
    });

    // 3. 질문자에게 알림 발송 (앱 내 알림 + FCM)
    const targetUid = feedbackData.authorUid || feedbackData.uid;
    const orgId = feedbackData.organizationId || "";
    const targetEmail = feedbackData.userEmail || feedbackData.authorEmail;

    let appNotified = false;
    if (targetUid && targetUid !== "public-inquiry") {
        // 답변 미리보기 (푸시에 표시할 짧은 텍스트). 답변은 마크다운이라 기호를 걷어 낸다 —
        // 푸시는 서식을 그리지 못해 **·# 가 그대로 보인다. 앱 알림에는 원문을 두고 화면이 그린다.
        const plainReply = markdownToPlainText(replyText.trim());
        const previewText = plainReply.length > 80
            ? plainReply.slice(0, 80) + "..."
            : plainReply;

        // FCM 푸시 알림
        await sendPushToUser(targetUid, {
            title: "의견에 답변이 도착했습니다",
            body: previewText,
        });

        // 앱 내 알림 (전체 내용 저장)
        await createInAppNotification(
            targetUid,
            "feedback_reply",
            "의견에 답변이 도착했습니다",
            replyText.trim(),
            orgId
        );

        appNotified = true;
        logger.info(`[deliverFeedbackReply] 앱 내 알림 발송 완료: ${feedbackId} → ${targetUid}`);
    } else {
        logger.warn(`[deliverFeedbackReply] 앱 내 알림 대상 아님 (UID 없음 또는 비회원): ${feedbackId}`);
    }

    // 4. 이메일 알림 발송 (이메일 정보가 있는 경우)
    let email: FeedbackReplyResult["email"] = "skipped";
    if (targetEmail) {
        try {
            if (!isGmailConfigured()) {
                logger.warn("[deliverFeedbackReply] GMAIL 환경변수 누락으로 이메일 발송 생략");
            } else {
                const transporter = createGmailTransporter();
                const mailOptions = {
                    from: systemMailFrom(),
                    to: targetEmail,
                    subject: `[차량운행일지] 접수하신 문의/의견에 답변이 등록되었습니다.`,
                    html: `
                        <div style="font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                            <div style="background: linear-gradient(135deg, #3B82F6, #2563EB); color: white; padding: 24px; border-radius: 12px 12px 0 0;">
                                <h2 style="margin: 0; font-size: 20px;">💬 문의하신 내용에 답변이 등록되었습니다</h2>
                            </div>
                            <div style="background: #F8FAFC; padding: 24px; border: 1px solid #E2E8F0; border-top: none; border-radius: 0 0 12px 12px;">
                                <p style="color: #1E293B; font-size: 16px;">안녕하세요, <strong>${escapeHtml(feedbackData.userName || '사용자')}</strong>님.</p>
                                <p style="color: #475569;">차량운행일지에 남겨주신 소중한 의견에 대해 관리자의 답변이 등록되었습니다.</p>
                                
                                <div style="background: white; border: 1px solid #E2E8F0; border-radius: 8px; padding: 16px; margin: 16px 0;">
                                    <p style="color: #64748B; font-size: 14px; margin: 0 0 8px; font-weight: bold;">관리자 답변</p>
                                    <div style="color: #1E293B; font-size: 15px; line-height: 1.6;">${renderMarkdownEmailHtml(replyText.trim())}</div>
                                </div>

                                <p style="color: #475569; font-size: 14px;">본 서비스 발전을 위해 남겨주신 의견에 깊이 감사드립니다.</p>
                            </div>
                            <p style="text-align: center; color: #94A3B8; font-size: 12px; margin-top: 16px;">
                                이 메일은 차량운행일지 시스템에서 자동 발송되었습니다.
                            </p>
                        </div>
                    `,
                };
                await transporter.sendMail(mailOptions);
                email = "sent";
                logger.info(`[deliverFeedbackReply] 이메일 발송 완료: ${feedbackId}`);
            }
        } catch (err: unknown) {
            email = "failed";
            logger.error("[deliverFeedbackReply] 이메일 발송 실패:", (err as Error).message);
            // 이메일 전송 실패가 전체 트랜잭션을 중단하지 않도록 에러만 로깅
        }
    }

    return { appNotified, email };
}
