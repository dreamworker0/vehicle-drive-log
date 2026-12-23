#!/usr/bin/env node
/**
 * send-feedback-reply.ts — 운영자가 승인한 의견 답변을 발송
 *
 * 사용법:
 *   npx tsx scripts/send-feedback-reply.ts --id=<의견 ID> --file=scratch/답변_○○.md          # 미리보기
 *   npx tsx scripts/send-feedback-reply.ts --id=<의견 ID> --file=scratch/답변_○○.md --send   # 실제 발송
 *
 * ⚠️ **--send는 운영자가 그 답장의 발송을 직접 승인했을 때만 쓴다.** 앱 알림·푸시·이메일이 바로
 *    나가고 되돌릴 수 없으며, 같은 의견에는 한 번만 보낼 수 있다.
 *
 * 발송은 Cloud Function(onFeedbackReplyRequested)이 한다. 여기서는 요청 문서만 만들고 결과를 기다린다.
 * 의견 ID는 `npx tsx scripts/check-feedbacks.ts --open`으로 확인한다.
 */
import { readFileSync } from 'fs';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { initAdminApp } from './lib/adminApp';

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const WAIT_SECONDS = 90;

async function main(): Promise<void> {
    const feedbackId = arg('id');
    const file = arg('file');
    if (!feedbackId || !file) throw new Error('--id=<의견 ID>와 --file=<답변 md 파일>이 필요합니다.');

    const replyText = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!replyText) throw new Error('답변 파일이 비어 있습니다.');

    initAdminApp();
    const db = getFirestore();
    const feedback = (await db.collection('feedbacks').doc(feedbackId).get()).data();
    if (!feedback) throw new Error('해당 의견을 찾을 수 없습니다.');
    if (feedback.status === 'resolved') throw new Error('이미 처리된 의견입니다. 다시 보낼 수 없습니다.');

    console.log(`받는 사람: ${feedback.userName || feedback.authorName || '이름 없음'}`);
    console.log(`의견: ${String(feedback.message || feedback.content || '').slice(0, 100)}`);
    console.log(`${'─'.repeat(50)}\n${replyText}\n${'─'.repeat(50)}`);

    if (!process.argv.includes('--send')) {
        console.log('미리보기입니다. 보내지 않았습니다.');
        return;
    }

    const requestRef = db.collection('feedbackReplyRequests').doc(feedbackId);
    // 실패로 끝난 요청만 다시 만든다. 그 밖의 상태는 이미 나갔을 수 있어 다시 보내지 않는다
    const previous = (await requestRef.get()).data()?.status;
    if (previous === 'failed') await requestRef.delete();
    else if (previous) throw new Error(`이 의견의 발송 요청이 이미 있습니다(상태: ${previous}). 의견 상태와 함수 로그를 먼저 확인하세요.`);
    await requestRef.create({ replyText, status: 'pending', requestedAt: FieldValue.serverTimestamp() });

    for (let i = 0; i < WAIT_SECONDS / 2; i++) {
        await new Promise(r => setTimeout(r, 2000));
        const result = (await requestRef.get()).data();
        if (result?.status === 'sent') {
            const email = { sent: '발송', skipped: '보내지 않음(주소 또는 설정 없음)', failed: '실패' }[result.email as string];
            console.log(`✅ 답변을 보냈습니다. 앱 알림: ${result.appNotified ? '남김' : '대상 아님'} · 이메일: ${email}`);
            if (result.email === 'failed') process.exitCode = 1;
            return;
        }
        if (result?.status === 'failed') throw new Error(`발송 실패: ${result.error}`);
    }
    throw new Error('결과를 확인하지 못했습니다. 다시 보내지 말고 의견 상태와 함수 로그를 먼저 확인하세요.');
}

main().catch(err => {
    console.error('❌', (err as Error).message);
    process.exit(1);
});
