import * as logger from "firebase-functions/logger";
import { defineString } from "firebase-functions/params";

const discordWebhookUrl = defineString("DISCORD_WEBHOOK_URL", { default: "" });

export interface DiscordAlertOptions {
    title: string;
    description: string;
    color?: number; // 디스코드 색상 코드 (기본: 빨간색)
    fields?: { name: string; value: string; inline?: boolean }[];
}

/**
 * 사람이 적은 값을 Discord 서식 없이 글자 그대로 보이게 한다.
 *
 * 신청서 기관명·신청자 이름·의견 내용은 누구나 적을 수 있다. 그대로 넣으면 `[구글 재로그인](https://…)`
 * 같은 위장 링크나 굵게·가리기(||) 서식이 운영자 알림 카드에 그려졌다(2026-12-13 보안 점검 17번).
 * 마크다운 기호 앞에 역슬래시를 붙이면 Discord는 기호를 글자로 보여 준다.
 */
export function escapeDiscordMarkdown(value: string): string {
    return String(value ?? "").replace(/[\\*_~`|>[\]()#<@-]/g, (ch) => `\\${ch}`);
}

/**
 * Discord Webhook으로 알림 메시지(Embed 형태)를 전송합니다.
 * 환경 변수 DISCORD_WEBHOOK_URL이 설정되어 있어야 동작합니다.
 * @param options 알림 제목, 내용, 색상 및 필드
 */
export async function sendDiscordAlert({
    title,
    description,
    color = 16711680, // Error Red (16진수 FF0000)
    fields = [],
}: DiscordAlertOptions): Promise<void> {
    const url = discordWebhookUrl.value();
    if (!url) {
        logger.warn("⚠️ [Discord Alert] DISCORD_WEBHOOK_URL 환경 변수가 누락되어 알림을 발송하지 않습니다. 메시지 요약:", title);
        return;
    }

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                embeds: [
                    {
                        title,
                        description: description.substring(0, 4000), // Discord 본문 길이 제한 방어
                        color,
                        timestamp: new Date().toISOString(),
                        fields,
                    },
                ],
            }),
        });

        if (!response.ok) {
            logger.warn(`[Discord Webhook] Failed with status: ${response.status}`);
        }
    } catch (e) {
        logger.error("[Discord Webhook] Request error", e);
    }
}
