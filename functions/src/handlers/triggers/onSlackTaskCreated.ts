/**
 * onSlackTaskCreated — Slack 어시스턴트 워커
 *
 * slackEvents가 만든 slackTasks/{taskId} 문서를 받아 실제 처리를 수행한다:
 * 신원 매핑 → rate limit → 자연어 처리(조회/예약 제안) 또는 확인 버튼 실행 → Slack 응답.
 *
 * 이 워커는 admin SDK로 Firestore Rules를 우회하므로, 여기서의 org 검증
 * (Slack 사용자 소속 == integrations 연동 기관 == 예약 organizationId)이 유일한 방어선이다.
 */
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { ANTHROPIC_API_KEY, GEMINI_API_KEY, SLACK_TOKEN_ENC_KEY } from "../../core/params";
import { postMessage, respondToUrl, addReaction } from "../../services/slack/slackApi";
import { resolveSlackUser, getSlackIntegration } from "../../services/slack/resolveSlackUser";
import {
    handleAssistantMessage,
    executeReservationProposal,
    executeCancelProposal,
    executeModifyProposal,
    type ReservationProposal,
    type CancelProposal,
    type ModifyProposal,
} from "../../services/assistant/handleAssistantMessage";
import { checkRateLimitByUid } from "../../utils/rateLimit";
import { getRateLimits } from "../../utils/constants";
import { log } from "../../utils/helpers";

const db = getFirestore();

/**
 * Slack mrkdwn 제어 문자(& < >)를 글자로 바꾼다.
 *
 * 답변에는 직원이 적은 목적지·용도·예약자 이름과 AI 답변이 섞여 들어간다. 그대로 mrkdwn으로 보내면
 * 목적지에 `<주소|문구>`를 적어 공식 봇 답변에 위장 링크를 띄우거나 `<!channel>`로 전체 호출을 할 수
 * 있었다(2026-12-13 보안 점검 10번). 답변에는 의도한 링크·멘션이 없으므로 통째로 바꿔도 된다.
 * Slack은 &amp; &lt; &gt;를 원래 글자로 보여 준다. *굵게* 같은 서식은 그대로 남는다.
 */
export function escapeSlackText(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 확인 대기 문서 유효기간 — 초과 시 버튼이 무효 처리된다 (TTL 정책으로 자동 삭제) */
const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

interface SlackTask {
    kind: "message" | "action";
    teamId: string;
    slackUserId: string;
    channel: string;
    text?: string;
    /** 원 메시지 타임스탬프 — 리액션(reactions.add) 대상 지정용 */
    messageTs?: string;
    responseUrl?: string;
    actionId?: string;
    confirmationId?: string;
}

/** 자연어 메시지 처리 — 조회 즉시 응답, 예약은 확인 버튼 전송 */
async function processMessage(botToken: string, task: SlackTask, actor: { uid: string; orgId: string; displayName: string; conversationKey: string }): Promise<void> {
    const result = await handleAssistantMessage(task.text || "", actor);
    const replyText = escapeSlackText(result.replyText);

    // 예약 취소 제안 → 확인 문서 저장 후 취소 확인 버튼 전송
    if (result.cancelProposal) {
        const confirmRef = await db.collection("slackConfirmations").add({
            kind: "cancel",
            cancelProposal: result.cancelProposal,
            teamId: task.teamId,
            slackUserId: task.slackUserId,
            channel: task.channel,
            status: "pending",
            createdAt: FieldValue.serverTimestamp(),
            expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS),
        });

        await postMessage(botToken, task.channel, replyText, [
            { type: "section", text: { type: "mrkdwn", text: replyText } },
            {
                type: "actions",
                elements: [
                    {
                        type: "button",
                        text: { type: "plain_text", text: "🚫 예약 취소" },
                        style: "danger",
                        action_id: "confirm_cancel",
                        value: confirmRef.id,
                    },
                    {
                        type: "button",
                        text: { type: "plain_text", text: "닫기" },
                        action_id: "cancel_reservation",
                        value: confirmRef.id,
                    },
                ],
            },
        ]);
        return;
    }

    // 예약 수정 제안 → 확인 문서 저장 후 수정 확인 버튼 전송
    if (result.modifyProposal) {
        const confirmRef = await db.collection("slackConfirmations").add({
            kind: "modify",
            modifyProposal: result.modifyProposal,
            teamId: task.teamId,
            slackUserId: task.slackUserId,
            channel: task.channel,
            status: "pending",
            createdAt: FieldValue.serverTimestamp(),
            expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS),
        });

        await postMessage(botToken, task.channel, replyText, [
            { type: "section", text: { type: "mrkdwn", text: replyText } },
            {
                type: "actions",
                elements: [
                    {
                        type: "button",
                        text: { type: "plain_text", text: "✏️ 변경 확정" },
                        style: "primary",
                        action_id: "confirm_modify",
                        value: confirmRef.id,
                    },
                    {
                        type: "button",
                        text: { type: "plain_text", text: "닫기" },
                        action_id: "cancel_reservation",
                        value: confirmRef.id,
                    },
                ],
            },
        ]);
        return;
    }

    if (!result.proposal) {
        await postMessage(botToken, task.channel, replyText);
        return;
    }

    // 예약 제안 → 확인 문서 저장 후 버튼 전송 (버튼 value에는 문서 ID만)
    const confirmRef = await db.collection("slackConfirmations").add({
        kind: "create",
        proposal: result.proposal,
        teamId: task.teamId,
        slackUserId: task.slackUserId,
        channel: task.channel,
        status: "pending",
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS),
    });

    await postMessage(botToken, task.channel, replyText, [
        { type: "section", text: { type: "mrkdwn", text: replyText } },
        {
            type: "actions",
            elements: [
                {
                    type: "button",
                    text: { type: "plain_text", text: "✅ 예약 확정" },
                    style: "primary",
                    action_id: "confirm_reservation",
                    value: confirmRef.id,
                },
                {
                    type: "button",
                    text: { type: "plain_text", text: "취소" },
                    action_id: "cancel_reservation",
                    value: confirmRef.id,
                },
            ],
        },
    ]);
}

/** 확인 버튼 클릭 처리 — 원 메시지를 결과 텍스트로 교체 */
async function processAction(task: SlackTask): Promise<void> {
    const respond = (text: string) =>
        task.responseUrl ? respondToUrl(task.responseUrl, { text: escapeSlackText(text), replace_original: true }) : Promise.resolve();

    if (!task.confirmationId) {
        await respond("처리할 수 없는 요청입니다.");
        return;
    }

    const confirmRef = db.collection("slackConfirmations").doc(task.confirmationId);
    const snap = await confirmRef.get();
    const data = snap.exists ? snap.data()! : null;

    // 소유자·팀·상태·만료 검증 — 다른 사용자의 버튼 클릭이나 만료된 제안 차단
    const expiresAt: Date | null = data?.expiresAt?.toDate ? data.expiresAt.toDate() : null;
    const invalid =
        !data ||
        data.status !== "pending" ||
        data.slackUserId !== task.slackUserId ||
        data.teamId !== task.teamId ||
        !expiresAt || expiresAt.getTime() < Date.now();

    if (invalid) {
        if (data && data.slackUserId !== task.slackUserId) {
            await respond("본인이 요청한 예약만 확정/취소할 수 있습니다.");
        } else {
            await respond("만료되었거나 이미 처리된 요청입니다. 예약이 필요하면 다시 말씀해주세요.");
        }
        return;
    }

    if (task.actionId === "cancel_reservation") {
        // 확인 창 닫기(제안 자체를 무르기) — 실제 예약/취소를 실행하지 않는다
        await confirmRef.update({ status: "cancelled", resolvedAt: FieldValue.serverTimestamp() });
        await respond("요청을 취소했습니다.");
        return;
    }

    // 상태를 먼저 선점해 중복 클릭에 의한 이중 실행 방지
    await confirmRef.update({ status: "executing", resolvedAt: FieldValue.serverTimestamp() });

    let resultText: string;
    if (task.actionId === "confirm_cancel") {
        resultText = await executeCancelProposal(data.cancelProposal as CancelProposal, "slack");
    } else if (task.actionId === "confirm_modify") {
        resultText = await executeModifyProposal(data.modifyProposal as ModifyProposal, "slack");
    } else {
        resultText = await executeReservationProposal(data.proposal as ReservationProposal, "slack");
    }

    await confirmRef.update({ status: "executed" });
    await respond(resultText);
}

export const onSlackTaskCreated = onDocumentCreated(
    {
        document: "slackTasks/{taskId}",
        region: "asia-northeast3",
        // 어시스턴트가 parseIntent·answerDataQuestion에서 Gemini를 부른다
        secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY, SLACK_TOKEN_ENC_KEY],
        timeoutSeconds: 60,
        memory: "512MiB",
    },
    async (event) => {
        const snap = event.data;
        if (!snap) return;
        const task = snap.data() as SlackTask;

        // 봇 토큰은 기관별 — 연동 문서에서 복호화한 뒤에야 확보된다.
        // action 실패는 responseUrl로 응답 가능하지만, message 실패는 토큰이 있어야 DM할 수 있다.
        let botToken: string | undefined;
        const fail = async (userMessage: string) => {
            if (task.kind === "action" && task.responseUrl) {
                await respondToUrl(task.responseUrl, { text: userMessage, replace_original: false });
            } else if (task.channel && botToken) {
                await postMessage(botToken, task.channel, userMessage);
            }
        };

        try {
            // 1) 워크스페이스 ↔ 기관 매핑 + 기관별 봇 토큰 확보
            const integration = await getSlackIntegration(task.teamId);
            if (!integration) {
                // message 종류는 보낼 토큰이 없어 조용히 종료(미설치 워크스페이스는 애초에 이벤트도 안 옴),
                // action 종류는 responseUrl로 안내 가능
                await fail("이 Slack 워크스페이스는 차량 운행일지와 연동되어 있지 않습니다.");
                await snap.ref.update({ status: "rejected", reason: "no-integration" });
                return;
            }
            botToken = integration.botToken;

            // 접수 즉시 이모지 리액션으로 "처리 중" 피드백 (토큰 확보 후, 비필수 — 실패해도 처리 계속)
            if (task.kind === "message" && task.channel && task.messageTs) {
                await addReaction(botToken, task.channel, task.messageTs, "eyes").catch(() => undefined);
            }

            // 2) rate limit — Gemini 비용 경로이므로 fail-closed
            //    사용자 단위(teamId_slackUserId)는 신원 확인 전에 — 확인 자체(Slack API 호출)도 연타를 막는다.
            const userLimit = await getRateLimits("slackAssistant");
            await checkRateLimitByUid("slackAssistant", `${task.teamId}_${task.slackUserId}`, userLimit.max, userLimit.windowSec, "closed");

            // 3) 신원 매핑 (Slack user → 앱 계정, 소속 검증 포함)
            const resolved = await resolveSlackUser(botToken, task.teamId, task.slackUserId, integration.organizationId);
            if (!resolved.ok) {
                await fail(resolved.message);
                await snap.ref.update({ status: "rejected", reason: "identity" });
                return;
            }

            //    기관 일일 누적은 **신원 확인 뒤에** 깎는다. 앞에 두면 앱 계정이 없는 워크스페이스 멤버의
            //    거절될 요청도 기관 몫을 소진시켜 진짜 직원이 그날 못 쓰게 된다(2026-12-13 보안 점검 14번).
            const orgLimit = await getRateLimits("slackAssistantDailyOrg");
            await checkRateLimitByUid("slackAssistantDailyOrg", integration.organizationId, orgLimit.max, orgLimit.windowSec, "closed");

            // 4) 본 처리
            if (task.kind === "action") {
                await processAction(task);
            } else {
                await processMessage(botToken, task, {
                    uid: resolved.uid,
                    orgId: resolved.orgId,
                    displayName: resolved.displayName,
                    conversationKey: `slack_${task.teamId}_${task.slackUserId}`,
                });
            }
            await snap.ref.update({ status: "done" });
        } catch (err) {
            const error = err as Error;
            if (err instanceof HttpsError && err.code === "resource-exhausted") {
                // rate limit 초과 — 사용자 안내만 하고 에러로 기록하지 않음
                await fail(error.message);
                await snap.ref.update({ status: "rate-limited" });
                return;
            }
            log("ERROR", "onSlackTaskCreated", error.message, { stack: error.stack, taskId: event.params.taskId });
            await fail("처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.");
            await snap.ref.update({ status: "failed", error: error.message }).catch(() => undefined);
        }
    }
);
