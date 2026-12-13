/**
 * 알림 대상의 기관 소속 확인 — 예약 트리거·예약 알림 스케줄러가 같이 쓴다.
 */
import { getFirestore } from "firebase-admin/firestore";

/**
 * 알림 대상 uid가 예약의 기관 소속인지 검증한다.
 * 예약 생성 규칙은 reservedByUid만 본인으로 고정하고 userId는 제약하지 않으므로,
 * 트리거가 userId를 신뢰하면 타 기관 임의 사용자에게 알림·푸시를 주입할 수 있다(2026-07-04 감사 N2).
 * 기관 관리자는 예약 명의(reservedByUid)를 바꿀 수 있고, 캘린더 역동기화는 일정 작성자 이메일로
 * 명의를 잇는다 — 그래서 스케줄러 알림도 같은 확인을 거친다(2026-12-13 보안 점검 8번).
 * 대상 문서의 organizationId가 예약 org와 일치할 때만 알림을 보낸다.
 */
export async function isNotifiableOrgMember(uid: string | undefined | null, orgId: string | undefined | null): Promise<boolean> {
    if (!uid || !orgId) return false;
    const snap = await getFirestore().collection("users").doc(uid).get();
    return snap.exists && snap.data()?.organizationId === orgId;
}

/**
 * 한 번의 실행 안에서 같은 (uid, 기관) 쌍을 다시 읽지 않는 확인기.
 * 스케줄러는 한 사람의 예약 여러 건에 알림을 보내므로 users 문서 읽기를 묶는다.
 */
export function createOrgMemberChecker(): (uid: string | undefined | null, orgId: string | undefined | null) => Promise<boolean> {
    const memo = new Map<string, Promise<boolean>>();
    return (uid, orgId) => {
        if (!uid || !orgId) return Promise.resolve(false);
        const key = `${uid}\u0000${orgId}`;
        let hit = memo.get(key);
        if (!hit) {
            hit = isNotifiableOrgMember(uid, orgId);
            memo.set(key, hit);
        }
        return hit;
    };
}
