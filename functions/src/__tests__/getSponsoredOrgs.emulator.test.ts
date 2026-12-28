/**
 * getSponsoredOrgs 에뮬레이터 통합 테스트 — 단위 테스트의 mock으로는 알 수 없는 것만 본다:
 * `vehicleSponsors > []` 조건이 실제 Firestore에서 고른 기관만 골라내는가, 칸을 지정한 getAll이 도는가
 */
import { initializeTestApp, clearFirestoreData, getTestFirestore } from "./emulator.setup";

initializeTestApp();
jest.mock("../utils/rateLimit", () => ({ checkRateLimitByUid: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../utils/constants", () => ({ getRateLimits: jest.fn().mockResolvedValue({ max: 60, windowSec: 3600 }) }));
jest.mock("../core/sentry", () => ({ captureError: jest.fn(), flushSentry: jest.fn().mockResolvedValue(undefined) }));
jest.mock("firebase-functions/v2/https", () => ({
    ...jest.requireActual("firebase-functions/v2/https"),
    onCall: (_opts: unknown, handler: unknown) => handler,
}));

import { getSponsoredOrgs } from "../handlers/callable/getSponsoredOrgs";

const db = getTestFirestore();
const call = getSponsoredOrgs as unknown as (req: unknown) => Promise<{ orgs: unknown[] }>;

beforeEach(clearFirestoreData);
afterAll(clearFirestoreData);

it("단체를 고른 기관과 그 기관의 차량만 실제 조회로 골라낸다", async () => {
    const org = (id: string, data: object) => db.collection("organizations").doc(id).set({ status: "approved", ...data });
    await Promise.all([
        org("sponsor", { name: "재단", actsAsSponsorId: "babo" }),
        org("a", { name: "가복지관", vehicleSponsors: [{ id: "babo", vehicleIds: ["v1", "v2"] }] }),
        org("b", { name: "나복지관", vehicleSponsors: [{ id: "babo", vehicleIds: [] }] }),
        org("c", { name: "선택 해제", vehicleSponsors: [] }),
        org("d", { name: "선택한 적 없음" }),
        db.collection("vehicles").doc("v1").set({ organizationId: "a", name: "스타리아", plateNumber: "12가1234" }),
        db.collection("vehicles").doc("v2").set({ organizationId: "b", name: "남의 차", plateNumber: "34나5678" }),
    ]);

    const res = await call({ auth: { uid: "u", token: { role: "admin", orgId: "sponsor" } }, data: null });

    expect(res).toEqual({ orgs: [
        { name: "가복지관", vehicles: [{ name: "스타리아", plateNumber: "12가1234" }] },
        { name: "나복지관", vehicles: [] },
    ] });
});
