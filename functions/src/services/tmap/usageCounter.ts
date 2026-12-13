/**
 * usageCounter — TMAP 하루 호출 수 세기 + 한도 알림 (2026-12-02)
 *
 * TMAP은 하루 한도를 넘으면 **그날 자동 차단**된다(무료 요금제: POI·지오코딩 2만, 자동차 경로안내 1천).
 * 차단되면 예약·바로 운행 화면의 소요 시간·거리가 말없이 사라지는데, 우리는 한도에 다가가는 걸 알 방법이 없었다.
 * 2026-11 실측 최대일: POI 740 · 경로 350 · 지오코딩 18 — 병목은 경로안내(35%).
 *
 * - 저장: `tmapUsage/{YYYY-MM-DD(KST)}` — API별 합계와 출처별 합계. 90일 뒤 TTL(expiresAt)로 자동 삭제.
 * - 알림: 경로안내가 한도의 70%·90%에 **처음 닿는 호출**에서 Discord로 한 번씩 알린다.
 * - 세는 것은 TMAP에 보낸 **시도** 건수다(실패 포함). TMAP 콘솔의 '완료건수'보다 조금 많을 수 있다.
 * - 세기가 실패해도 지도 기능은 멈추지 않는다 — 호출부는 recordTmapCall의 예외를 삼킨다(기록만 남긴다).
 *
 * 한도 수치는 TMAP 요금 페이지(https://openapi.sk.com/products/calc?svcSeq=4&menuSeq=5)의 무료 요금제 값이다.
 * 요금제를 바꾸면 TMAP_DAILY_LIMITS를 함께 고친다.
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "../../core/firebase";
import { sendDiscordAlert } from "../../core/discord";
import { getKSTDateString } from "../../utils/kstDate";
import { log } from "../../utils/helpers";

export type TmapApi = "poi" | "geocode" | "route";

/**
 * 호출 출처 — 어디를 줄일지 정하는 근거.
 * - autocomplete: 목적지 입력 중 자동완성(POI 10건 요청)
 * - lookup: 경로 계산 전 목적지 좌표 확인(POI 1건 요청)
 * - app: 앱 화면(예약·바로 운행)의 경로·주소 변환
 * - server: 서버가 직접 부른 것(메신저 도우미·예약 종료 시각 계산 routeEstimate)
 */
export type TmapSource = "autocomplete" | "lookup" | "app" | "server";

export const TMAP_DAILY_LIMITS: Record<TmapApi, number> = { poi: 20_000, geocode: 20_000, route: 1_000 };

/**
 * 앱 화면이 하루에 쓸 수 있는 경로안내 상한 — 넘으면 프록시가 앱 요청을 거절한다.
 *
 * 무료 한도(1,000)를 넘으면 TMAP이 그날 전체를 차단해 서버 출처(메신저 도우미·예약 종료 시각
 * 계산)까지 멈춘다. 앱 몫을 900에서 끊어 서버 몫 100을 남긴다. 11월 실측 최대일은 350건이다
 * (2026-12-13 보안 점검 보통 1 — 기관 가입자가 마음먹고 소진시키는 경우의 마지막 상한).
 */
export const APP_ROUTE_DAILY_CAP = 900;

/** 알림 비율 — 경로안내만 본다(나머지는 한도 대비 1~4%라 알림이 울릴 일이 없다) */
export const ROUTE_ALERT_RATIOS = [0.7, 0.9] as const;

export const TMAP_USAGE_COLLECTION = "tmapUsage";
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export interface TmapUsageDay {
    poi: number;
    geocode: number;
    route: number;
    bySource: Record<string, number>;
}

/** 이번 호출로 n건이 됐을 때 울릴 알림 비율(없으면 null) — 정확히 그 건수에 닿는 호출 하나만 울린다 */
export function crossedRouteAlert(n: number, limit = TMAP_DAILY_LIMITS.route): number | null {
    for (const ratio of ROUTE_ALERT_RATIOS) {
        if (n === Math.ceil(limit * ratio)) return ratio;
    }
    return null;
}

/**
 * TMAP 호출 1건을 센다. 경로안내가 알림 선에 닿으면 Discord로 알린다.
 * 트랜잭션으로 읽고 써서 '정확히 그 선에 닿는 호출'이 하나만 생기게 한다(동시 호출에도 알림이 겹치지 않는다).
 */
export async function recordTmapCall(api: TmapApi, source: TmapSource, now: Date = new Date()): Promise<void> {
    const day = getKSTDateString(now);
    const ref = db.collection(TMAP_USAGE_COLLECTION).doc(day);
    const sourceKey = `${api}_${source}`;

    const reached = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const n = ((snap.get(api) as number | undefined) ?? 0) + 1;
        tx.set(
            ref,
            {
                [api]: n,
                bySource: { [sourceKey]: FieldValue.increment(1) },
                updatedAt: FieldValue.serverTimestamp(),
                expiresAt: Timestamp.fromMillis(now.getTime() + RETENTION_MS),
            },
            { merge: true },
        );
        return api === "route" ? n : null;
    });

    const ratio = reached === null ? null : crossedRouteAlert(reached);
    if (ratio !== null) {
        const limit = TMAP_DAILY_LIMITS.route;
        log("WARNING", "tmapUsage", "TMAP 경로안내 하루 한도에 가까움", { day, count: reached, limit });
        await sendDiscordAlert({
            title: `⚠️ TMAP 경로안내 오늘 ${Math.round(ratio * 100)}% 사용`,
            description:
                `오늘(${day}) 자동차 경로안내를 ${reached}건 불렀습니다(무료 한도 하루 ${limit.toLocaleString()}건). ` +
                "한도를 넘으면 오늘 남은 시간 동안 TMAP이 자동 차단해 예약·바로 운행 화면의 소요 시간·거리가 나오지 않습니다. " +
                "헬스 체크의 'TMAP 오늘 사용량'에서 출처별 건수를 확인하세요.",
            color: ratio >= 0.9 ? 16711680 : 16753920,
        });
    }
}

/** 세기를 기다리되 실패는 삼킨다 — 지도 기능을 세기 때문에 멈추지 않는다 */
export async function recordTmapCallSafe(api: TmapApi, source: TmapSource): Promise<void> {
    try {
        await recordTmapCall(api, source);
    } catch (err) {
        log("WARNING", "tmapUsage", "TMAP 호출 수를 세지 못함", { api, source, error: (err as Error).message });
    }
}

/** 오늘 사용량 — 헬스 체크용. 문서가 없으면 0 */
export async function getTmapUsage(now: Date = new Date()): Promise<TmapUsageDay & { day: string }> {
    const day = getKSTDateString(now);
    const snap = await db.collection(TMAP_USAGE_COLLECTION).doc(day).get();
    const d = (snap.data() ?? {}) as Partial<TmapUsageDay>;
    return { day, poi: d.poi ?? 0, geocode: d.geocode ?? 0, route: d.route ?? 0, bySource: d.bySource ?? {} };
}

/** 헬스 체크 판정 — 경로안내 비율로 정한다. 70% 이상 노랑, 90% 이상 빨강 */
export function evaluateTmapUsage(u: Pick<TmapUsageDay, "poi" | "geocode" | "route">): { status: "ok" | "degraded" | "error"; detail: string } {
    const pct = (api: TmapApi) => Math.round((u[api] / TMAP_DAILY_LIMITS[api]) * 100);
    const routeRatio = u.route / TMAP_DAILY_LIMITS.route;
    const status = routeRatio >= ROUTE_ALERT_RATIOS[1] ? "error" : routeRatio >= ROUTE_ALERT_RATIOS[0] ? "degraded" : "ok";
    const detail =
        `경로 ${u.route.toLocaleString()}/${TMAP_DAILY_LIMITS.route.toLocaleString()}(${pct("route")}%) · ` +
        `POI ${u.poi.toLocaleString()}(${pct("poi")}%) · 주소 ${u.geocode.toLocaleString()}`;
    return { status, detail };
}
