/**
 * getSponsoredOrgs — 차량 지원 단체가 자기 단체를 고른 기관과 지원 차량 목록을 본다
 *
 * ## 왜 서버에서 하는가
 * 지원 단체도 앱에서는 하나의 기관이라 Rules상 다른 기관의 문서를 읽을 수 없다. Rules는 칸 단위로
 * 가릴 수 없어, 읽기를 열면 초대 코드·주소까지 함께 새어 나간다. 그래서 Rules는 그대로 닫아 두고
 * 여기서 **기관 이름과 지원 차량의 이름·번호만** 골라 돌려준다. 운행 기록·직원·예약은 다루지 않는다.
 *
 * ## 누가 볼 수 있나
 * 운영자가 지원 단체로 지정한(`organizations.actsAsSponsorId`) 승인된 기관의 관리자와 직원. 지정 칸은
 * Rules가 기관관리자·신청자의 쓰기를 막는다. 어느 단체인지는 요청이 아니라 호출자의 소속에서 정한다.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, type DocumentReference } from "firebase-admin/firestore";
import { wrapCallableHandler } from "../../utils/helpers";

const db = getFirestore();

const VIEWER_ROLES: unknown[] = ["admin", "employee", "superAdmin"];

/** 한 기관이 고른 차량 중 읽을 상한 — 기관관리자가 쓰는 배열이라 길이를 믿지 않는다 */
const MAX_VEHICLES_PER_ORG = 50;
/** getAll 한 번에 읽을 문서 수 */
const READ_BATCH = 300;

export interface SponsoredOrg {
    name: string;
    vehicles: Array<{ name: string; plateNumber: string }>;
}

/** 기관 문서의 vehicleSponsors에서 이 단체의 차량 id를 꺼낸다. 이 단체를 고르지 않았으면 null */
function vehicleIdsFor(raw: unknown, sponsorId: string): string[] | null {
    if (!Array.isArray(raw)) return null;
    const entry = raw.find((s) => s?.id === sponsorId);
    if (!entry) return null;
    const ids: unknown[] = Array.isArray(entry.vehicleIds) ? entry.vehicleIds : [];
    const valid = ids.filter((id): id is string => typeof id === "string" && id !== "" && !id.includes("/"));
    return [...new Set(valid)].slice(0, MAX_VEHICLES_PER_ORG);
}

export const getSponsoredOrgs = onCall(
    { region: "asia-northeast3", enforceAppCheck: true },
    wrapCallableHandler<unknown, { orgs: SponsoredOrg[] }>(
        "getSponsoredOrgs",
        { rateLimitKey: "getSponsoredOrgs" },
        async (request) => {
            const { role, orgId } = request.auth!.token as { role?: unknown; orgId?: unknown };
            const denied = () => new HttpsError("permission-denied", "차량 지원 단체로 지정된 기관만 볼 수 있습니다.");
            if (!VIEWER_ROLES.includes(role) || typeof orgId !== "string" || !orgId) throw denied();

            const mySnap = await db.collection("organizations").doc(orgId).get();
            const my = mySnap.data();
            const sponsorId = my?.actsAsSponsorId;
            if (my?.status !== "approved" || typeof sponsorId !== "string" || !sponsorId) throw denied();

            // 단체를 고른 기관만 읽는다 — 빈 배열보다 큰 배열이라는 조건이라 고르지 않은 기관은 빠진다
            const orgSnap = await db.collection("organizations")
                .where("vehicleSponsors", ">", [])
                .select("name", "status", "vehicleSponsors")
                .get();

            const picked: Array<{ orgId: string; name: string; ids: string[] }> = [];
            for (const doc of orgSnap.docs) {
                const data = doc.data();
                const ids = data.status === "approved" ? vehicleIdsFor(data.vehicleSponsors, sponsorId) : null;
                if (ids) picked.push({ orgId: doc.id, name: String(data.name ?? ""), ids });
            }

            const refs: DocumentReference[] = [...new Set(picked.flatMap((o) => o.ids))]
                .map((id) => db.collection("vehicles").doc(id));
            const vehicles = new Map<string, { organizationId?: string; name: string; plateNumber: string }>();
            for (let i = 0; i < refs.length; i += READ_BATCH) {
                const snaps = await db.getAll(
                    ...refs.slice(i, i + READ_BATCH),
                    { fieldMask: ["organizationId", "displayName", "name", "plateNumber"] },
                );
                for (const snap of snaps) {
                    const v = snap.data();
                    if (!v) continue; // 삭제된 차량
                    vehicles.set(snap.id, {
                        organizationId: v.organizationId,
                        name: String(v.displayName || v.name || ""),
                        plateNumber: String(v.plateNumber ?? ""),
                    });
                }
            }

            const orgs = picked.map((o) => ({
                name: o.name,
                // 기관관리자가 남의 기관 차량 id를 적어 넣어도 그 차량은 내보내지 않는다
                vehicles: o.ids.flatMap((id) => {
                    const v = vehicles.get(id);
                    return v && v.organizationId === o.orgId ? [{ name: v.name, plateNumber: v.plateNumber }] : [];
                }),
            }));
            orgs.sort((a, b) => a.name.localeCompare(b.name, "ko"));
            return { orgs };
        },
    ),
);
