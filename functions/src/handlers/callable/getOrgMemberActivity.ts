/**
 * getOrgMemberActivity — 기관 멤버별 마지막 접속 시각 조회 (superAdmin 전용 onCall)
 *
 * 기관 관리 화면에서 기관 카드를 펼쳤을 때 "이 기관 사람들이 실제로 들어와 쓰고 있나"를
 * 바로 보기 위한 것이다(2026-12-08, 서천멘탈케어센터 가입 막힘 뒤 확인 요청에서 출발).
 *
 * ## 왜 Firebase Auth 기록인가
 * 접속 시각을 Firestore에 따로 쓰지 않는다. Auth가 이미 계정마다 남기는
 * `lastSignInTime`(로그인)·`lastRefreshTime`(토큰 갱신)을 읽기만 한다 — 새 쓰기 비용이 없다.
 * 앱은 한 번 로그인하면 몇 달씩 로그인 상태로 쓰므로 `lastSignInTime`만 보면 "몇 달 전 접속"으로
 * 잘못 보인다. ID 토큰은 1시간마다 갱신되므로 둘 중 늦은 값이 "마지막으로 앱을 연 시각"에
 * 1시간 단위로 가깝다. (cleanupOrphanAuthAccounts의 lastActiveMs와 같은 기준)
 *
 * ## 공개 범위
 * superAdmin만 본다. 기관 관리자에게 직원별 접속 시각을 보여 주면 감시처럼 느껴질 수 있어
 * 별도 결정 없이는 열지 않는다. 접속 일시 수집은 개인정보 처리방침 제1조에 이미 고지돼 있다.
 * 화면 조회는 반출이 아니므로 감사 로그(writeAuditEntry)는 남기지 않는다 — Phase 132 기준.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { requireSuperAdmin, wrapHandler } from "../../utils/helpers";

/** Auth getUsers 한 번에 넘길 수 있는 식별자 최대 개수 */
const AUTH_LOOKUP_BATCH = 100;

export interface OrgMemberActivityResult {
    /** uid → 마지막 접속 ISO 시각. Auth 계정이 없거나 기록이 없으면 null */
    lastActive: Record<string, string | null>;
}

/** 로그인·토큰 갱신 중 늦은 시각. 둘 다 없으면 null */
export function resolveLastActive(user: Pick<UserRecord, "metadata">): string | null {
    const times = [user.metadata?.lastSignInTime, user.metadata?.lastRefreshTime]
        .map((t) => (t ? Date.parse(t) : NaN))
        .filter((t) => Number.isFinite(t));
    if (times.length === 0) return null;
    return new Date(Math.max(...times)).toISOString();
}

export const getOrgMemberActivity = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
    },
    wrapHandler("getOrgMemberActivity", async (request: CallableRequest<{ orgId?: unknown }>): Promise<OrgMemberActivityResult> => {
        requireSuperAdmin(request);

        const { orgId } = request.data ?? {};
        if (!orgId || typeof orgId !== "string" || orgId.includes("/") || orgId.includes("..")) {
            throw new HttpsError("invalid-argument", "유효한 기관 ID가 필요합니다.");
        }

        // 멤버 목록은 서버가 직접 정한다 — 클라이언트가 보낸 uid 목록을 믿으면
        // 기관과 무관한 계정의 접속 시각까지 조회할 수 있게 된다.
        const snap = await getFirestore()
            .collection("users")
            .where("organizationId", "==", orgId)
            .select()
            .get();
        const uids = snap.docs.map((d) => d.id);

        const lastActive: Record<string, string | null> = {};
        for (const uid of uids) lastActive[uid] = null;

        for (let i = 0; i < uids.length; i += AUTH_LOOKUP_BATCH) {
            const chunk = uids.slice(i, i + AUTH_LOOKUP_BATCH);
            // 없는 계정은 notFound로 돌아오고 예외가 나지 않는다 → null로 남는다.
            const { users } = await getAuth().getUsers(chunk.map((uid) => ({ uid })));
            for (const user of users) lastActive[user.uid] = resolveLastActive(user);
        }

        return { lastActive };
    }),
);
