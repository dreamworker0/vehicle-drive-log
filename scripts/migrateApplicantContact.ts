/**
 * 기관 문서의 신청자 연락처(applicantName·applicantEmail·applicantPhone)를
 * organizations/{orgId}/private/applicant(운영자·서버 전용)로 옮기고 기관 문서에서 지운다.
 *
 * 배경: 기관 문서는 그 기관 직원 누구나 읽으므로 신청 담당자의 휴대폰·이메일이 직원에게 보였다
 * (2026-12-13 보안 점검 11번). 서버와 운영자 화면은 이미 하위 문서를 먼저 읽고, 없으면 기관 문서의
 * 옛 값을 쓰므로 이 스크립트는 코드 배포 **뒤에** 돌린다.
 *
 * 순서: 하위 문서에 먼저 쓰고(merge) → 기관 문서에서 지운다. 중간에 멈춰도 값이 사라지지 않는다.
 * 기관 문서 트리거(notifyNewApplication·autoVerifyDocument)는 상태·서류 경로가 바뀔 때만 일하므로
 * 필드를 지워도 알림이 다시 나가지 않는다.
 *
 * 사용법 (저장소 루트에서):
 *   npx tsx scripts/migrateApplicantContact.ts                 # 미리보기(쓰기 없음)
 *   npx tsx scripts/migrateApplicantContact.ts --apply         # 실행 — 쓰기 전 scripts/.backups/에 원래 값 백업
 *   npx tsx scripts/migrateApplicantContact.ts --verify-only   # 기관 문서에 남은 연락처 칸 수 — 1건 이상이면 종료 코드 1
 *   npx tsx scripts/migrateApplicantContact.ts --undo <백업 파일>  # 기관 문서에 원래 값을 되돌려 넣는다
 *
 * 백업 파일에는 연락처가 들어 있다 — scripts/.backups/는 gitignore 대상이며 이 PC에만 둔다.
 * 멱등: 이미 옮긴 기관은 기관 문서에 칸이 없어 건너뛴다.
 */
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { initAdminApp } from "./lib/adminApp";
import { planApplicantMove, type ApplicantField, type ApplicantValues } from "./lib/applicantContactMigration";

const argValue = (flag: string) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : undefined;
};
const isApply = process.argv.includes("--apply");
const isVerify = process.argv.includes("--verify-only");
const undoFile = argValue("--undo");

const app = initAdminApp();
const db = getFirestore(app);
const backupDir = resolve(dirname(fileURLToPath(import.meta.url)), ".backups");

interface BackupEntry { orgId: string; orgFields: Record<string, unknown> }

const contactRef = (orgId: string) => db.collection("organizations").doc(orgId).collection("private").doc("applicant");
const mask = (v: string | undefined) => (v ? `${v.slice(0, 1)}***` : "-");

async function undo(file: string): Promise<void> {
    const entries = JSON.parse(readFileSync(file, "utf8")) as BackupEntry[];
    let done = 0;
    let failed = 0;
    for (const e of entries) {
        try {
            await db.collection("organizations").doc(e.orgId).update(e.orgFields);
            done++;
        } catch (err) {
            // 백업 뒤 영구 삭제된 기관 등 — 하나 때문에 나머지를 멈추지 않는다
            failed++;
            console.error(`  ❌ ${e.orgId} — ${(err as Error).message}`);
        }
    }
    console.log(`되돌림: 기관 ${done}곳의 기관 문서에 원래 연락처 칸을 다시 넣었습니다(하위 문서는 그대로 둡니다). 실패 ${failed}곳.`);
    if (failed > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
    if (undoFile) return undo(undoFile);

    const mode = isApply ? "실행" : isVerify ? "검증" : "미리보기(쓰기 없음)";
    console.log(`🔄 신청자 연락처 → private/applicant 이전 — ${mode}\n`);

    const orgsSnap = await db.collection("organizations").get();
    console.log(`기관 문서 ${orgsSnap.size}건 확인`);
    if (orgsSnap.size === 0) {
        // 프로젝트를 잘못 잡으면 조용히 0건이 나온다(lib/adminApp 주석) — 성공으로 읽지 않게 멈춘다
        throw new Error("기관 문서가 0건입니다. 대상 프로젝트를 확인하세요.");
    }

    const todo: Array<{ orgId: string; name: string; orgFields: Record<string, unknown>; fieldsOnOrg: ApplicantField[]; contact: ApplicantValues; needsContactWrite: boolean }> = [];
    for (const orgDoc of orgsSnap.docs) {
        const data = orgDoc.data();
        const contactSnap = await contactRef(orgDoc.id).get();
        const plan = planApplicantMove(data, contactSnap.exists ? (contactSnap.data() ?? null) : null);
        if (!plan) continue;
        const orgFields: Record<string, unknown> = {};
        for (const k of plan.fieldsOnOrg) orgFields[k] = data[k];
        todo.push({ orgId: orgDoc.id, name: String(data.name ?? ""), orgFields, ...plan });
    }

    console.log(`옮길 기관: ${todo.length}곳 (하위 문서에 새로 쓸 곳 ${todo.filter((t) => t.needsContactWrite).length}곳)\n`);
    for (const t of todo.slice(0, 20)) {
        console.log(`  · ${t.orgId} ${t.name} — 칸 ${t.fieldsOnOrg.join(",")} / 이름 ${mask(t.contact.applicantName)}`);
    }
    if (todo.length > 20) console.log(`  … 외 ${todo.length - 20}곳`);

    if (isVerify) {
        if (todo.length > 0) {
            console.error(`\n⚠️  기관 문서에 연락처 칸이 남은 기관 ${todo.length}곳`);
            process.exitCode = 1;
        } else {
            console.log("\n✅ 기관 문서에 남은 연락처 칸 없음");
        }
        return;
    }
    if (!isApply) {
        console.log("\n미리보기만 했습니다. 실제로 옮기려면 --apply를 붙이세요.");
        return;
    }
    if (todo.length === 0) {
        console.log("할 일이 없습니다.");
        return;
    }

    mkdirSync(backupDir, { recursive: true });
    const backupFile = resolve(backupDir, `migrateApplicantContact-${Date.now()}.json`);
    const backup: BackupEntry[] = todo.map((t) => ({ orgId: t.orgId, orgFields: t.orgFields }));
    writeFileSync(backupFile, JSON.stringify(backup, null, 2));
    console.log(`\n백업: ${backupFile}`);

    let moved = 0;
    let failed = 0;
    for (const t of todo) {
        try {
            // 1. 하위 문서에 먼저 쓴다(이미 있는 값이 우선 — plan.contact에 반영돼 있다)
            if (Object.keys(t.contact).length > 0) {
                await contactRef(t.orgId).set({ ...t.contact, migratedAt: FieldValue.serverTimestamp() }, { merge: true });
            }
            // 2. 기관 문서에서 지운다
            const del: Record<string, FieldValue> = {};
            for (const k of t.fieldsOnOrg) del[k] = FieldValue.delete();
            await db.collection("organizations").doc(t.orgId).update(del);
            moved++;
        } catch (err) {
            failed++;
            console.error(`  ❌ ${t.orgId} — ${(err as Error).message}`);
        }
    }
    console.log(`\n📊 옮김 ${moved}곳, 실패 ${failed}곳. 잘못됐다면 --undo ${backupFile}`);
    if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
