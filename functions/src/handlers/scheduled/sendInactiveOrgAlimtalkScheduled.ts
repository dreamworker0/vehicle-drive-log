import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore } from "firebase-admin/firestore";
import { sendReminderAlimtalk } from "../../services/alimtalk/sendAlimtalk";
import { sendDiscordAlert } from "../../core/discord";
import { recordHeartbeat } from "../../utils/helpers";
import { toKSTDate } from "../../utils/kstDate";
import { ALIMTALK_PROXY_TOKEN } from "../../core/params";
import * as logger from "firebase-functions/logger";
import { getApplicantContact } from "../../services/organization/applicantContact";

/**
 * 디스코드 브리핑: 비활성 기관 알림 + 월요일 주간 리포트
 * (기존 discordScheduler.ts 로직 통합)
 */
async function runDiscordBriefing(db: FirebaseFirestore.Firestore) {
    const kstNow = toKSTDate();
    const dayOfWeek = kstNow.getDay();

    // --- 1. 매일: 가입 후 3일 경과 & 미작성 기관 체크 ---
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    const fourDaysAgo = new Date();
    fourDaysAgo.setDate(fourDaysAgo.getDate() - 4);

    const inactiveSnap = await db.collection("organizations")
        .where("status", "==", "approved")
        .where("createdAt", "<=", threeDaysAgo)
        .where("createdAt", ">", fourDaysAgo)
        .get();

    if (!inactiveSnap.empty) {
        let inactiveListText = "";
        let inactiveCount = 0;

        for (const doc of inactiveSnap.docs) {
            const org = doc.data();
            const membersSnap = await db.collection("users")
                .where("organizationId", "==", doc.id)
                .limit(1)
                .get();

            if (membersSnap.empty) {
                inactiveCount++;
                inactiveListText += `• **${org.name || "이름없음"}** (가입일: ${new Date(org.createdAt?.seconds * 1000).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })})\n`;
            }
        }

        if (inactiveCount > 0) {
            await sendDiscordAlert({
                title: `⚠️ 가입 후 3일 경과 비활성 기관 (${inactiveCount}곳)`,
                description: `다음 기관들은 인증 완료 후 3일이 지났으나 직원을 1명도 등록하지 않았습니다.\n온보딩 지원 스탭의 팔로업이 필요합니다.\n\n${inactiveListText}`,
                color: 16753920,
            }).catch(e => logger.error("Discord alert error:", e));
        }
    }

    // --- 2. 주간 브리핑 (월요일에만 실행) ---
    if (dayOfWeek === 1) {
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const newOrgsAgg = await db.collection("organizations")
            .where("createdAt", ">=", sevenDaysAgo)
            .count()
            .get();
        const newOrgsCount = newOrgsAgg.data().count;

        const newFeedbacksAgg = await db.collection("feedbacks")
            .where("createdAt", ">=", sevenDaysAgo)
            .count()
            .get();
        const newFeedbacksCount = newFeedbacksAgg.data().count;

        await sendDiscordAlert({
            title: "📊 차량운행일지 주간 리포트",
            description: "이번주 한 주를 시작하며, 지난 7일간의 서비스 운영 지표를 공유합니다.",
            color: 10181046,
            fields: [
                { name: "✨ 신규 가입 기관", value: `${newOrgsCount} 곳`, inline: true },
                { name: "💬 접수된 고객 의견", value: `${newFeedbacksCount} 건`, inline: true }
            ]
        }).catch(e => logger.error("Discord alert error:", e));
    }

    await recordHeartbeat("discordBriefing");
}

export const sendInactiveOrgAlimtalkScheduled = onSchedule(
    {
        schedule: "0 14 * * 1-5", // 매주 월~금 오후 2시 실행
        timeZone: "Asia/Seoul",
        retryCount: 0,
        secrets: [ALIMTALK_PROXY_TOKEN],
        // CPU 분수 할당 — firebase-functions v2는 메모리와 무관하게 모든 함수에 1 vCPU를 붙인다
        // (options.d.ts: "Defaults to 1 for functions with <= 2GB RAM"). Cloud Run 요금은 vCPU-초가
        // GiB-초보다 약 10배 비싸므로 여기가 실질 지렛대다. gcf_gen1은 gen1의 분수 CPU로 되돌린다.
        // 이 함수는 외부 API·Firestore 응답을 기다리는 시간이 대부분이라 CPU를 줄여도 소요가 그만큼
        // 늘지 않는다. concurrency는 cpu<1이면 1이어야 하는데, 스케줄 함수는 한 번에 한 번만 도니
        // 손해가 없다. **전역 concurrency(80)를 그대로 두면 배포가 거부되므로 반드시 명시한다.**
        // (2026-08-29 Cloud Run 비용 점검 — 야간 배치 3종은 타임아웃 여유가 없어 제외했다)
        cpu: "gcf_gen1",
        concurrency: 1,
        // CPU를 1/3로 줄이는 만큼 상한에 여유를 둔다. Cloud Run은 실제 실행 시간만 과금하므로
        // 여유 자체에는 비용이 없고, 늘어난 소요가 상한에 닿아 통째로 실패하는 쪽이 훨씬 나쁘다.
        timeoutSeconds: 300,
    },
    async () => {
        const db = getFirestore();
        const nowMs = Date.now();
        const kstOffset = 9 * 60 * 60 * 1000;
        const kstDateObj = new Date(nowMs + kstOffset);

        const y = String(kstDateObj.getUTCFullYear());
        const m = String(kstDateObj.getUTCMonth() + 1).padStart(2, "0");
        const d = String(kstDateObj.getUTCDate()).padStart(2, "0");
        const todayStr = `${y}-${m}-${d}`;
        const dayOfWeek = kstDateObj.getUTCDay();

        // === Part 1: 디스코드 브리핑 (기존 discordScheduler 통합) ===
        try {
            await runDiscordBriefing(db);
        } catch (e: unknown) {
            logger.error("Error in discordBriefing:", (e as Error).message);
        }

        // === Part 2: 미활성 기관 알림톡 발송 ===

        // 1. 공휴일 체크
        const holidayDoc = await db.collection("system").doc("holidays").get();
        const holidaysData = holidayDoc.exists ? holidayDoc.data() : undefined;
        if (holidaysData) {
            if (holidaysData[y] && holidaysData[y][todayStr]) {
                const holidayName = holidaysData[y][todayStr];
                logger.info(`[Scheduled Alimtalk] 오늘(${todayStr})은 공휴일(${holidayName})이므로 발송을 스킵합니다.`);
                return;
            }
        }

        // 2. 이번 주 발송 이력 확인
        const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
        const thisMondayKstTime = kstDateObj.getTime() - diffToMonday * 24 * 60 * 60 * 1000;

        const formatKstToDateStr = (timestamp: number) => {
            const dObj = new Date(timestamp);
            const _y = String(dObj.getUTCFullYear());
            const _m = String(dObj.getUTCMonth() + 1).padStart(2, "0");
            const _d = String(dObj.getUTCDate()).padStart(2, "0");
            return `${_y}-${_m}-${_d}`;
        };
        
        const thisMondayStr = formatKstToDateStr(thisMondayKstTime);

        const logRef = db.collection("system").doc("alimtalkLogs").collection("inactiveOrg").doc(thisMondayStr);
        const logDoc = await logRef.get();
        const prevLog = logDoc.exists ? logDoc.data() : undefined;
        // pendingRetry: 지난 실행에서 일시 실패한 기관이 남았다 — 같은 주 다음 평일에 그 기관에만 다시 보낸다.
        // 예전에는 전부 실패해도(프록시 장애 등) sent만 남아 그 주 리마인드가 통째로 사라졌다.
        if (prevLog?.sent && !prevLog?.pendingRetry) {
            logger.info(`[Scheduled Alimtalk] 이번 주(${thisMondayStr} 주간)는 이미 발송이 완료되었습니다.`);
            return;
        }
        // 이미 받은 기관 — 재시도 때 중복 발송하지 않는다
        const alreadySent = new Set<string>(Array.isArray(prevLog?.sentOrgIds) ? prevLog.sentOrgIds : []);

        // 3. 지난주 월~일 기간 계산
        const lastWeekMondayKstTime = thisMondayKstTime - 7 * 24 * 60 * 60 * 1000;
        const lastWeekSundayKstTime = thisMondayKstTime - 1 * 24 * 60 * 60 * 1000;

        const lastWeekMondayStr = formatKstToDateStr(lastWeekMondayKstTime);
        const lastWeekSundayStr = formatKstToDateStr(lastWeekSundayKstTime);

        const lastMondayStartUtc = new Date(`${lastWeekMondayStr}T00:00:00+09:00`);
        const lastSundayEndUtc = new Date(`${lastWeekSundayStr}T23:59:59.999+09:00`);

        logger.info(`[Scheduled Alimtalk] 대상 가입일: ${lastWeekMondayStr} ~ ${lastWeekSundayStr}`);

        // 4. 발송 대상 추출 및 발송
        const orgsSnap = await db.collection("organizations")
            .where("status", "==", "approved")
            .where("createdAt", ">=", lastMondayStartUtc)
            .where("createdAt", "<=", lastSundayEndUtc)
            .get();

        const results: { orgName: string; phone: string; success: boolean; message?: string }[] = [];
        let sentCount = 0;
        let failCount = 0;
        let noPhoneCount = 0;
        /** 다시 보내 볼 만한 실패(발송 API 실패·예외) — 번호·초대코드 없음은 다시 시도해도 같으므로 세지 않는다 */
        let retryableFailCount = 0;
        const sentOrgIds = [...alreadySent];

        for (const orgDoc of orgsSnap.docs) {
            if (alreadySent.has(orgDoc.id)) continue;
            const org = orgDoc.data();

            const membersSnap = await db.collection("users")
                .where("organizationId", "==", orgDoc.id)
                .limit(1)
                .get();

            if (!membersSnap.empty) continue; 

            // 신청자 연락처는 운영자 전용 하위 문서에 있다(옛 문서는 기관 문서 필드 — 보안 점검 11번)
            const contact = await getApplicantContact(orgDoc.id, org);
            const phone = contact.applicantPhone || org.phone;
            if (!phone) {
                noPhoneCount++;
                results.push({ orgName: org.name, phone: "-", success: false, message: "전화번호 없음" });
                continue;
            }

            const name = contact.applicantName || org.name;
            const inviteCode = org.inviteCode || "";

            if (!inviteCode) {
                failCount++;
                results.push({ orgName: org.name, phone, success: false, message: "초대코드 없음" });
                continue;
            }

            try {
                const result = await sendReminderAlimtalk(phone, name, org.name, inviteCode);
                if (result.success) {
                    sentCount++;
                    sentOrgIds.push(orgDoc.id);
                } else {
                    failCount++;
                    retryableFailCount++;
                }
                results.push({ orgName: org.name, phone, success: result.success, message: result.message });
            } catch (err: unknown) {
                failCount++;
                retryableFailCount++;
                results.push({ orgName: org.name, phone, success: false, message: (err as Error).message });
            }
        }

        logger.info(`[Scheduled Alimtalk] 발송 완료: 성공 ${sentCount}, 실패 ${failCount}, 번호없음 ${noPhoneCount}`);

        // 금요일이 이 주 마지막 실행이다(스케줄 월~금) — 그 뒤로는 재시도를 남기지 않는다
        const pendingRetry = retryableFailCount > 0 && dayOfWeek >= 1 && dayOfWeek < 5;
        // 이번 주 월요일이 공휴일이라 화요일 이후로 밀렸는지 — 예전에는 "화요일 이후 실행"이면 무조건 true였다
        const mondayYear = thisMondayStr.slice(0, 4);
        const holidaySkipped = Boolean(holidaysData?.[mondayYear]?.[thisMondayStr]);

        await logRef.set({
            sent: true,
            pendingRetry,
            sentOrgIds,
            attempts: (Number(prevLog?.attempts) || 0) + 1,
            sentAt: new Date(),
            sentCount,
            failCount,
            noPhoneCount,
            results,
            targetWeek: `${lastWeekMondayStr} ~ ${lastWeekSundayStr}`,
            holidaySkipped,
        });

        // 5. 디스코드 알림 발송
        await sendDiscordAlert({
            title: "📢 미활성 기관 알림톡 발송 완료",
            description: `미신청 기관에 대한 리마인드 알림톡 발송이 완료되었습니다.\n대상 가입일: ${lastWeekMondayStr} ~ ${lastWeekSundayStr}`
                + (pendingRetry ? `\n⚠️ 실패 ${retryableFailCount}건은 다음 평일 같은 시각에 다시 보냅니다(이미 받은 기관 제외).` : ""),
            color: 3066993,
            fields: [
                { name: "발송 성공", value: `${sentCount}건`, inline: true },
                { name: "발송 실패", value: `${failCount}건`, inline: true },
                { name: "전화번호 없음", value: `${noPhoneCount}건`, inline: true }
            ]
        });
    }
);

