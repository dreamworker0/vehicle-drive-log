/**
 * apiHealthCheck — 외부 API 헬스 체크 (슈퍼관리자 전용)
 *
 * 5개 외부 API에 가벼운 핑을 병렬로 보내 상태를 확인한다.
 * 대시보드에서 신호등(🟢/🟡/🔴)으로 시각화하기 위한 데이터를 반환한다.
 */
import { onCall } from "firebase-functions/v2/https";
import { defineString } from "firebase-functions/params";
import { ANTHROPIC_API_KEY, GEMINI_API_KEY } from "../../core/params";
import { pingClaude } from "../../core/claude";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";
import { log, requireSuperAdmin } from "../../utils/helpers";
import { toKSTDate } from "../../utils/kstDate";
import { MAX_FAIL_COUNT } from "../../services/calendar/calendarFailTracking";
import { API_KEYS_COLLECTION } from "../../services/externalApi/apiKeys";
import { evaluateTmapUsage, getTmapUsage } from "../../services/tmap/usageCounter";

const TMAP_API_KEY = defineString("TMAP_API_KEY");
const HOLIDAY_API_KEY = defineString("HOLIDAY_API_KEY");
// Gemini 키는 Secret Manager(core/params) — 이 함수도 secrets에 선언해야 값이 주입된다
const geminiApiKey = GEMINI_API_KEY;

/** 단일 API 핑 결과 */
interface ApiHealthResult {
    name: string;
    displayName: string;
    status: "ok" | "degraded" | "error";
    latencyMs: number;
    error?: string;
    checkedAt: string;
}

/** 지연 기준 (ms) */
const DEGRADED_THRESHOLD_MS = 3000;
const PING_TIMEOUT_MS = 5000;

/**
 * 캘린더 동기화를 error로 올리는 실패 비율 임계.
 * 그 아래는 degraded로 드러낸다 — 몇 개 기관의 설정 문제로 시스템 전체를 빨갛게 만들면
 * 경보가 무뎌지고, 그 카운터는 수동 리셋 전까지 내려가지 않아 영원히 빨간 채로 남는다.
 */
const CALENDAR_FAIL_ERROR_RATIO = 0.3;

/** 기관 문서를 한 번에 받아오는 묶음 크기 (getAll은 스스로 분할하지 않는다) */
const ORG_BATCH_SIZE = 300;

/**
 * AbortSignal.timeout으로 끊긴 실패인지 판별한다.
 * Node의 fetch는 이 경우 DOMException(name: "TimeoutError")으로 거부하는데,
 * 런타임에 따라 다른 에러의 cause에 실려 오기도 해서 두 자리를 모두 본다.
 */
function isTimeoutError(err: unknown): boolean {
    const e = err as { name?: string; cause?: { name?: string } } | null;
    return e?.name === "TimeoutError" || e?.cause?.name === "TimeoutError";
}

/**
 * 핑 실패를 error로 볼지 degraded로 볼지 정한다.
 *
 * 기본은 error다. `degradeOnTimeout`은 **응답이 늦은 것이 사용자에게 장애가 아닌 경로**에만 쓴다 —
 * 지금은 공공데이터포털 하나다(사유는 pingHoliday 주석). 응답이 왔는데 상태 코드가 틀린 경우는
 * 키·엔드포인트 문제라 조치가 필요하므로 여기서도 error로 남는다.
 */
export function resolveFailureStatus(err: unknown, degradeOnTimeout: boolean): "error" | "degraded" {
    return degradeOnTimeout && isTimeoutError(err) ? "degraded" : "error";
}

/**
 * 응답 시간과 성공 여부로 status 판정
 */
function judgeStatus(ok: boolean, latencyMs: number): "ok" | "degraded" | "error" {
    if (!ok) return "error";
    if (latencyMs >= DEGRADED_THRESHOLD_MS) return "degraded";
    return "ok";
}

/**
 * 단일 API 핑 실행 래퍼
 */
async function pingApi(
    name: string,
    displayName: string,
    fn: () => Promise<void>,
    opts: { degradeOnTimeout?: boolean } = {}
): Promise<ApiHealthResult> {
    const start = Date.now();
    try {
        await fn();
        const latencyMs = Date.now() - start;
        return {
            name,
            displayName,
            status: judgeStatus(true, latencyMs),
            latencyMs,
            checkedAt: new Date().toISOString(),
        };
    } catch (err: unknown) {
        const latencyMs = Date.now() - start;
        const errorMsg = (err as Error).message || "Unknown error";
        return {
            name,
            displayName,
            status: resolveFailureStatus(err, opts.degradeOnTimeout === true),
            latencyMs,
            error: errorMsg.substring(0, 200),
            checkedAt: new Date().toISOString(),
        };
    }
}

/** Tmap API 핑 — 가벼운 POI 검색 */
async function pingTmap(): Promise<void> {
    const apiKey = TMAP_API_KEY.value();
    if (!apiKey) throw new Error("TMAP_API_KEY 미설정");

    const url = `https://apis.openapi.sk.com/tmap/pois?version=1&format=json&searchKeyword=${encodeURIComponent("서울시청")}&resCoordType=WGS84GEO&reqCoordType=WGS84GEO&count=1`;
    const response = await fetch(url, {
        headers: { appKey: apiKey },
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
}

/** Gemini API 핑 — models.list() 조회 (토큰 비용 없음) */
async function pingGemini(): Promise<void> {
    const apiKey = geminiApiKey.value();
    if (!apiKey) throw new Error("GEMINI_API_KEY 미설정");

    // REST API로 모델 목록 조회 (SDK의 models.list()보다 가벼움)
    const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=1`,
        { signal: AbortSignal.timeout(PING_TIMEOUT_MS) }
    );

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
}

/**
 * 공공데이터포털 API 핑 — 올해 공휴일 1건만 조회
 *
 * 이 API는 평소에도 느려 5초 핑에 자주 걸린다. 그런데 **사용자 화면은 이 API를 실시간으로
 * 부르지 않는다** — 프런트(src/lib/holidayApi.ts)는 Firestore `system/holidays`를 먼저 읽고,
 * 그 문서는 월배치 syncHolidays가 채운다. 배치의 fetch에는 타임아웃이 없어 느려도 성공한다.
 * 그래서 여기서의 타임아웃은 "느리다"는 정보이지 장애가 아니다 — 상시 빨강으로 두면
 * 진짜 장애를 놓치게 되므로 degraded로 낮춘다(2026-09-03).
 */
async function pingHoliday(): Promise<void> {
    const apiKey = HOLIDAY_API_KEY.value();
    if (!apiKey) throw new Error("HOLIDAY_API_KEY 미설정");

    const year = new Date().getFullYear();
    const url =
        `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo` +
        `?serviceKey=${apiKey}&solYear=${year}&numOfRows=1&_type=json`;

    const response = await fetch(url, {
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    // JSON 파싱 가능 여부도 확인
    const text = await response.text();
    try {
        JSON.parse(text);
    } catch {
        throw new Error("JSON 파싱 실패 (XML 응답 등)");
    }
}

/** 알림톡 프록시(Cafe24) 핑 */
async function pingAlimtalk(): Promise<void> {
    const proxyUrl = process.env.ALIMTALK_PROXY_URL;
    if (!proxyUrl) throw new Error("ALIMTALK_PROXY_URL 미설정");

    const response = await fetch(proxyUrl, {
        method: "HEAD",
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    // 405(Method Not Allowed)도 서버가 살아있다는 의미이므로 OK 처리
    if (!response.ok && response.status !== 405) {
        throw new Error(`HTTP ${response.status}`);
    }
}

const discordWebhookUrl = defineString("DISCORD_WEBHOOK_URL", { default: "" });

/** Discord Webhook 핑 */
async function pingDiscord(): Promise<void> {
    const webhookUrl = discordWebhookUrl.value();
    if (!webhookUrl) throw new Error("DISCORD_WEBHOOK_URL 미설정");

    const response = await fetch(webhookUrl, {
        method: "HEAD",
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    // 405도 OK 처리
    if (!response.ok && response.status !== 405) {
        throw new Error(`HTTP ${response.status}`);
    }
}

/** Firestore 핑 — 간단한 문서 read/write 테스트 */
async function pingFirestore(): Promise<void> {
    const db = getFirestore();
    const ref = db.collection("_health").doc("ping");
    await ref.set({ lastPing: new Date().toISOString() }, { merge: true });
    await ref.get();
}

/**
 * Calendar Sync 상태 체크 — **동기화가 실제로 도는 차량만** 놓고 실패 비율을 본다.
 *
 * 2026-09-03 조사에서 드러난 두 결함을 고친 형태다.
 *
 *  1. **오탐을 실패로 셌다.** 기관이 캘린더 기능을 껐거나 기관 문서가 없는 차량은 애초에
 *     동기화가 돌지 않는데(calendarFeature · calendarSchedule), 여기서는 `googleCalendarId`가
 *     있다는 이유만으로 실패로 셌다. 조사 시점에 그런 차량이 5대였다.
 *  2. **영구히 빨강에 갇혔다.** `permanentlyDisabled > 0`이면 조건 없이 error였다.
 *     719대 중 1대만 걸려도 시스템 전체가 error이고, 그 카운터는 수동 리셋 전에는 절대
 *     내려가지 않으므로 **한 번 빨개지면 영원히 빨갛다.** 경보가 그렇게 무뎌졌다.
 *
 * 그래서 판정을 비율에 비례하게 바꾼다. 한 기관의 공유가 끊긴 것은 그 기관의 설정 문제이지
 * 시스템 장애가 아니다 — 노랑으로 드러내되, 전체의 30%를 넘을 때만 빨강으로 올린다.
 */
interface CalendarSyncStatus {
    /** googleCalendarId가 있는 전체 차량 */
    totalLinked: number;
    /** 그중 동기화가 실제로 도는 차량 (기관 캘린더 기능 ON + 기관 문서 존재) */
    activeLinked: number;
    failedCount: number;
    permanentlyDisabled: number;
    cooldownCount: number;
    /** 동기화가 돌지 않아 집계에서 뺀 실패 차량 수 (예전 판정의 오탐분) */
    excludedCount: number;
}

async function checkCalendarSyncStatus(): Promise<CalendarSyncStatus> {
    const db = getFirestore();

    // googleCalendarId가 있는 차량 조회
    const linkedSnap = await db.collection("vehicles")
        .where("googleCalendarId", "!=", "")
        .get();

    const totalLinked = linkedSnap.size;

    // 기관 문서는 한 번에 읽는다 — 차량마다 읽으면 헬스 체크가 느려진다.
    const orgIds = [...new Set(
        linkedSnap.docs.map((d) => (d.data().organizationId as string) || "").filter(Boolean),
    )];
    const syncEnabled = new Map<string, boolean>();
    // getAll은 자동 분할하지 않고 한 번의 BatchGetDocuments로 나간다 — 기관이 늘어도
    // 요청이 커지지 않게 나눠 보내고, 필요한 필드만 받아 페이로드를 줄인다(sites 배열 등 제외).
    for (let i = 0; i < orgIds.length; i += ORG_BATCH_SIZE) {
        const refs = orgIds.slice(i, i + ORG_BATCH_SIZE).map((id) => db.collection("organizations").doc(id));
        const orgSnaps = await db.getAll(...refs, { fieldMask: ["googleCalendarEnabled"] });
        for (const snap of orgSnaps) {
            // calendarFeature.isGoogleCalendarEnabled와 같은 기준 (명시적 false만 끔)
            syncEnabled.set(snap.id, snap.exists && snap.data()?.googleCalendarEnabled !== false);
        }
    }

    let activeLinked = 0;
    let failedCount = 0;
    let permanentlyDisabled = 0;
    let cooldownCount = 0;
    let excludedCount = 0;

    for (const doc of linkedSnap.docs) {
        const data = doc.data();
        const orgId = (data.organizationId as string) || "";
        const failCount = (data.calendarSyncFailCount as number) || 0;
        const failing = failCount >= 3;
        const calendarId = ((data.googleCalendarId as string) || "").trim().toLowerCase();

        // 동기화 경로가 캘린더 API 앞에서 거르는 것들 — 여기서도 같이 거른다.
        //  · 기관 문서 없음(고아 차량) · 기관이 캘린더 기능을 끔 (calendarFeature)
        //  · `@` 없는 값 (calendarSchedule이 건너뛴다)
        //  · 서비스 계정 주소 오입력 (calendarBinding이 즉시 거절한다 — 실측 8대)
        // 바인딩 소유권까지 보려면 차량마다 문서를 읽어야 해서 여기서는 문자열 검사로 그친다.
        const syncSkipped =
            !orgId ||
            !syncEnabled.get(orgId) ||
            !calendarId.includes("@") ||
            calendarId.endsWith(".gserviceaccount.com");
        if (syncSkipped) {
            if (failing) excludedCount++;
            continue;
        }

        activeLinked++;
        if (failCount >= MAX_FAIL_COUNT) {
            permanentlyDisabled++;
            failedCount++;
        } else if (failing) {
            cooldownCount++;
            failedCount++;
        }
    }

    return { totalLinked, activeLinked, failedCount, permanentlyDisabled, cooldownCount, excludedCount };
}

/**
 * 집계 → 신호등 판정 (순수 함수).
 *
 * 분모는 **동기화가 실제로 도는 차량**이다. 기능을 끈 기관의 차량까지 넣으면 고칠 수 없는
 * 것으로 비율이 희석된다. 판정은 비율에 비례한다 — 한 기관의 공유 단절은 그 기관의 설정
 * 문제이지 시스템 장애가 아니므로 드러내되(노랑), 임계를 넘을 때만 빨강으로 올린다.
 */
export function evaluateCalendarSyncStatus(s: CalendarSyncStatus): {
    status: "ok" | "degraded" | "error";
    statusDetail: string;
} {
    const failRatio = s.activeLinked > 0 ? s.failedCount / s.activeLinked : 0;

    // 연동 차량이 있는데 '도는 차량'이 하나도 없다면 집계가 눈이 먼 것이다(organizationId
    // 유실·기관 조회 실패 등). 초록으로 두면 "영원한 빨강"을 "영원한 초록"으로 바꿀 뿐이다.
    if (s.totalLinked > 0 && s.activeLinked === 0) {
        return {
            status: "degraded",
            statusDetail: `연동 ${s.totalLinked}대 중 동기화 대상이 0대로 집계됨 — 확인 필요`,
        };
    }

    if (s.failedCount === 0) {
        return { status: "ok", statusDetail: `${s.activeLinked}대 연동 중` };
    }

    let statusDetail =
        `${s.failedCount}/${s.activeLinked}대 실패 (${Math.round(failRatio * 100)}%) — ` +
        `영구중단 ${s.permanentlyDisabled} · 쿨다운 ${s.cooldownCount}`;
    if (s.excludedCount > 0) {
        // 예전 판정이 실패로 세던 분량 — 왜 숫자가 줄었는지 화면에서 설명한다.
        // excludedCount는 '제외된 차량 전체'가 아니라 '제외된 것 중 실패 상태'다 — 문구가
        // 총 제외분처럼 읽히면 숫자가 맞지 않는다.
        statusDetail += ` / 실패 ${s.excludedCount}대는 동기화 미작동으로 제외`;
    }

    return {
        status: failRatio > CALENDAR_FAIL_ERROR_RATIO ? "error" : "degraded",
        statusDetail,
    };
}

/**
 * 외부 연동 API(vehicleStatusApi) 점검 주소.
 *
 * Cloud Run 서비스를 바로 부르지 않고 **기관이 쓰는 주소 그대로** Hosting을 거친다 —
 * 이 기능은 Hosting 재작성(`/api/v1/vehicles` → `vehiclestatusapi`)이 따로 있어서, 재작성이
 * 어긋나면 앱 화면은 멀쩡한데 기관 스크립트만 깨진다. 그걸 잡으려는 점검이다.
 */
const VEHICLE_API_PROBE_URL = "https://drivelog.socialprism.co.kr/api/v1/vehicles";

/**
 * 외부 연동 API 점검만 넉넉히 기다린다.
 *
 * 이 서비스는 기관 스크립트가 한 시간에 한 번 부르는 정도라 평소에 꺼져 있고, 깨어나는 데
 * 4~5초가 걸린다(2026-12-16 서버 기록: 첫 요청 4.3~5.3초, 다음 요청 0.1초 미만). 다른 핑과
 * 같은 5초로 끊으면 서비스는 멀쩡한데 "응답 없음"으로 빨강이 떴다. 기관 스크립트도 같은
 * 시간을 기다리므로 그만큼은 정상으로 본다. 늦게 온 정상 응답은 초록으로 두고 사유만 적는다 —
 * 점검할 때마다 노랑이 뜨면 경보가 무뎌진다.
 */
const VEHICLE_API_PROBE_TIMEOUT_MS = 15_000;

/** 외부 연동 API 점검 결과 — 응답을 받았으면 상태 코드, 못 받았으면 실패 사유 */
export type VehicleApiProbe = { httpStatus: number } | { failure: string };

/**
 * 외부 연동 API 점검 → 신호등 판정 (순수 함수).
 *
 * 키 없이 GET을 보내면 핸들러는 **DB를 읽기 전에** 401로 거절한다. 그래서 401이 정상이다 —
 * Hosting 재작성·Cloud Run 서비스·핸들러가 모두 살아 있다는 뜻이다. 그 밖의 응답(404·5xx)이나
 * 응답 없음은 이상이다.
 *
 * 다만 이 기능은 기관이 직접 켜는 선택 기능이라, 키를 가진 기관이 0곳이면 고장 나도 영향받는
 * 곳이 없다. 그때는 노랑으로 낮춘다 — 아무도 안 쓰는 기능 때문에 대시보드가 빨개지면 경보가
 * 무뎌진다(캘린더 판정을 비율로 바꾼 것과 같은 이유). 키 수를 못 셌으면 보수적으로 빨강.
 */
export function evaluateVehicleApiProbe(
    probe: VehicleApiProbe,
    keyCount: number | null,
): { status: "ok" | "degraded" | "error"; detail: string } {
    const keyText = keyCount === null ? "키 보유 기관 수 확인 실패" : `키 보유 기관 ${keyCount}곳`;

    if ("httpStatus" in probe && probe.httpStatus === 401) {
        return { status: "ok", detail: keyText };
    }

    const reason = "httpStatus" in probe
        ? `HTTP ${probe.httpStatus} (기대값 401)`
        : probe.failure;
    return {
        status: keyCount === 0 ? "degraded" : "error",
        detail: `${reason} — ${keyText}`,
    };
}

/** 외부 연동 API에 키 없이 GET을 보낸다 — 401 거절은 DB를 읽지 않으므로 비용이 없다 */
async function probeVehicleApi(): Promise<VehicleApiProbe> {
    try {
        const response = await fetch(VEHICLE_API_PROBE_URL, {
            method: "GET",
            signal: AbortSignal.timeout(VEHICLE_API_PROBE_TIMEOUT_MS),
        });
        return { httpStatus: response.status };
    } catch (err: unknown) {
        return {
            failure: isTimeoutError(err)
                ? `응답 없음 (${VEHICLE_API_PROBE_TIMEOUT_MS / 1000}초 초과)`
                : ((err as Error).message || "요청 실패").substring(0, 200),
        };
    }
}

/** 외부 연동 키를 가진 기관 수 — 기관당 키는 하나라 문서 수가 곧 기관 수다 */
async function countExternalApiKeys(): Promise<number | null> {
    try {
        const snap = await getFirestore().collection(API_KEYS_COLLECTION).count().get();
        return snap.data().count;
    } catch {
        return null;
    }
}

/**
 * TMAP 오늘 사용량 — 하루 한도를 넘으면 TMAP이 자동 차단한다(services/tmap/usageCounter).
 * 핑이 아니라 우리가 센 호출 수를 읽는다(문서 1건). 경로안내 70% 이상 노랑, 90% 이상 빨강.
 */
async function checkTmapUsage(): Promise<ApiHealthResult> {
    const start = Date.now();
    try {
        const usage = await getTmapUsage();
        const { status, detail } = evaluateTmapUsage(usage);
        return {
            name: "tmapUsage",
            displayName: "TMAP 오늘 사용량",
            status,
            latencyMs: Date.now() - start,
            // 정상일 때도 건수를 보여 준다 — 한도까지 얼마나 남았는지가 이 카드의 목적이다
            error: detail,
            checkedAt: new Date().toISOString(),
        };
    } catch (err) {
        return {
            name: "tmapUsage",
            displayName: "TMAP 오늘 사용량",
            status: "degraded",
            latencyMs: Date.now() - start,
            error: `사용량을 읽지 못함: ${(err as Error).message?.substring(0, 150)}`,
            checkedAt: new Date().toISOString(),
        };
    }
}

async function checkVehicleApi(): Promise<ApiHealthResult> {
    const start = Date.now();
    const [probe, keyCount] = await Promise.all([probeVehicleApi(), countExternalApiKeys()]);
    const latencyMs = Date.now() - start;
    const judged = evaluateVehicleApiProbe(probe, keyCount);
    const { status } = judged;
    const detail = status === "ok" && latencyMs >= DEGRADED_THRESHOLD_MS
        ? `${judged.detail} · 쉬던 서버를 깨우느라 느림`
        : judged.detail;
    return {
        name: "vehicleStatusApi",
        displayName: "외부 연동 API",
        status,
        latencyMs,
        // 정상일 때도 키 보유 기관 수를 보여 준다 — 빨강이 떴을 때 얼마나 급한지 판단하는 근거다
        error: detail,
        checkedAt: new Date().toISOString(),
    };
}

/** Firebase Auth 핑 — 사용자 1명 조회 */
async function pingAuth(): Promise<void> {
    const auth = getAuth();
    await auth.listUsers(1);
}

/** Cloud Storage 핑 — 버킷 메타데이터 조회 */
async function pingStorage(): Promise<void> {
    const bucket = getStorage().bucket();
    await bucket.getMetadata();
}

/** 스케줄러 heartbeat 상태 체크 */
interface SchedulerHealthResult {
    name: string;
    displayName: string;
    status: "ok" | "degraded" | "error";
    lastRun: string | null;
    expectedIntervalMs: number;
}

/**
 * 스케줄러 cron 활성 창 (KST 기준).
 * 비용 절감을 위해 평일·업무시간에만 도는 스케줄러는 창 밖(주말/야간)에 실행되지 않으므로,
 * 그 시간대의 "오래된 마지막 실행"을 에러로 오탐하지 않도록 한다.
 */
interface ActiveWindow {
    days: number[];     // KST 요일 (0=일 ~ 6=토)
    startHour: number;  // 포함 (매시 정각 틱 기준)
    endHour: number;    // 포함
}

const SCHEDULER_CONFIG: {
    name: string;
    displayName: string;
    expectedIntervalMs: number;
    activeWindow?: ActiveWindow;
}[] = [
    // 평일 08~18시 매시 정각 (1시간 주기). cron "0 8-18 * * 1-5"
    {
        name: "reservationReminder",
        displayName: "예약 알림",
        expectedIntervalMs: 70 * 60 * 1000,
        activeWindow: { days: [1, 2, 3, 4, 5], startHour: 8, endHour: 18 },
    },
    // 평일 06~22시 매시 0·30분 (30분 주기). cron "0,30 6-22 * * 1-5"
    // 판정 틱은 시(hour) 단위(getLastScheduledTick)라 :00 실행만으로도 정상 처리 → 오탐 없음.
    {
        name: "syncCalendarToApp",
        displayName: "캘린더 싱크",
        expectedIntervalMs: 70 * 60 * 1000,
        activeWindow: { days: [1, 2, 3, 4, 5], startHour: 6, endHour: 22 },
    },
    // 월 1회 통합 월배치 (상시 활성으로 간주). 32일 여유
    {
        name: "syncHolidays",
        displayName: "공휴일 동기화",
        expectedIntervalMs: 32 * 24 * 60 * 60 * 1000,
    },
];

/** 정각 틱 직후 실행 지연을 감안한 유예 시간 */
const SCHEDULER_GRACE_MS = 15 * 60 * 1000;

/**
 * activeWindow를 가진 스케줄러의, now 시점 직전(또는 동일)의 예정 실행 틱(매시 정각)을 구한다.
 * 활성 창 안의 가장 최근 정각 시각(epoch ms)을 반환하며, 최근 8일 내 없으면 null.
 * KST 오프셋은 정시 단위(+9:00)이므로 epoch를 시(hour) 경계로 내림하면 KST 정각과 일치한다.
 */
export function getLastScheduledTick(now: Date, win: ActiveWindow): number | null {
    const HOUR_MS = 60 * 60 * 1000;
    for (let i = 0; i < 8 * 24; i++) {
        const candidate = new Date(now.getTime() - i * HOUR_MS);
        const kst = toKSTDate(candidate);
        const day = kst.getDay();
        const hour = kst.getHours();
        if (win.days.includes(day) && hour >= win.startHour && hour <= win.endHour) {
            return Math.floor(candidate.getTime() / HOUR_MS) * HOUR_MS;
        }
    }
    return null;
}

/**
 * 스케줄러 상태 판정 (순수 함수, 테스트 용이).
 * - activeWindow 있음: 가장 최근 예정 틱에 실행됐는지로 판정. 창 밖(주말/야간)이면 정상.
 * - activeWindow 없음: 단순히 마지막 실행 후 expectedIntervalMs 초과 여부로 판정.
 */
export function evaluateSchedulerStatus(
    lastRunMs: number | null,
    nowMs: number,
    cfg: { expectedIntervalMs: number; activeWindow?: ActiveWindow }
): "ok" | "degraded" | "error" {
    if (lastRunMs === null) return "degraded";

    if (cfg.activeWindow) {
        const tick = getLastScheduledTick(new Date(nowMs), cfg.activeWindow);
        // 최근 8일 내 예정 틱이 없으면(이론상 드묾) 오탐 방지를 위해 정상 처리
        if (tick === null) return "ok";
        // 방금 정각이면 실행이 진행 중일 수 있어 유예
        if (nowMs - tick < SCHEDULER_GRACE_MS) return "ok";
        // 가장 최근 예정 틱 이후에 실행 기록이 있으면 정상, 없으면 (해당 틱을 놓쳤으므로) 에러
        return lastRunMs >= tick ? "ok" : "error";
    }

    return nowMs - lastRunMs > cfg.expectedIntervalMs ? "error" : "ok";
}

async function checkSchedulerHealth(): Promise<SchedulerHealthResult[]> {
    const db = getFirestore();
    const results: SchedulerHealthResult[] = [];

    for (const cfg of SCHEDULER_CONFIG) {
        try {
            const doc = await db.collection("_health").doc(cfg.name).get();
            const data = doc.data();
            const lastRun = data?.lastRun?.toDate?.() || data?.lastRun;
            const lastRunMs = lastRun ? new Date(lastRun).getTime() : null;

            results.push({
                name: cfg.name,
                displayName: cfg.displayName,
                expectedIntervalMs: cfg.expectedIntervalMs,
                status: evaluateSchedulerStatus(lastRunMs, Date.now(), cfg),
                lastRun: lastRunMs !== null ? new Date(lastRunMs).toISOString() : null,
            });
        } catch {
            results.push({
                ...cfg,
                status: "error",
                lastRun: null,
            });
        }
    }

    return results;
}

export const apiHealthCheck = onCall(
    {
        region: "asia-northeast3",
        secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY],
        timeoutSeconds: 60,
        memory: "256MiB",
        enforceAppCheck: true,
        cors: true,
    },
    async (request) => {
        // 인증·슈퍼관리자 권한 확인
        requireSuperAdmin(request);

        log("INFO", "apiHealthCheck", "헬스 체크 시작", { uid: request.auth.uid });

        // 외부 API 병렬 핑
        const externalResults = await Promise.all([
            pingApi("tmap", "T맵", pingTmap),
            pingApi("gemini", "Gemini AI", pingGemini),
            // Claude — AI 설정에서 Claude를 고른 기능이 있을 때 쓰인다(실패하면 Gemini로 넘어가 사용자에겐 안 보인다).
            // 모델 목록 1건 조회라 토큰 비용이 없다. 키 오류·크레딧과 무관한 연결·인증만 본다(2026-12-02)
            pingApi("claude", "Claude AI", () => pingClaude(PING_TIMEOUT_MS)),
            // 타임아웃은 degraded로 낮춘다 — 사용자 화면은 이 API를 실시간으로 부르지 않는다(pingHoliday 주석)
            pingApi("holiday", "공공데이터포털", pingHoliday, { degradeOnTimeout: true }),
            pingApi("alimtalk", "알림톡 (Cafe24)", pingAlimtalk),
            pingApi("discord", "Discord", pingDiscord),
        ]);

        // 내부 서비스 핑 (병렬)
        // 외부 연동 API는 우리가 내주는 서비스라 '외부 API'(우리가 부르는 쪽)가 아니라 여기에 둔다
        const [firestoreResult, authResult, storageResult, vehicleApiResult, tmapUsageResult] = await Promise.all([
            pingApi("firestore", "Firestore DB", pingFirestore),
            pingApi("auth", "Firebase Auth", pingAuth),
            pingApi("storage", "Cloud Storage", pingStorage),
            checkVehicleApi(),
            checkTmapUsage(),
        ]);

        // Calendar Sync 상태 (핑이 아니라 DB 조회)
        let calendarSyncResult: ApiHealthResult;
        try {
            const syncStatus = await checkCalendarSyncStatus();
            const { status, statusDetail } = evaluateCalendarSyncStatus(syncStatus);

            calendarSyncResult = {
                name: "calendarSync",
                displayName: "캘린더 동기화",
                status,
                latencyMs: 0,
                error: status !== "ok" ? statusDetail : undefined,
                checkedAt: new Date().toISOString(),
            };
        } catch (err: unknown) {
            calendarSyncResult = {
                name: "calendarSync",
                displayName: "캘린더 동기화",
                status: "error",
                latencyMs: 0,
                error: (err as Error).message?.substring(0, 200),
                checkedAt: new Date().toISOString(),
            };
        }

        // 스케줄러 heartbeat 상태
        const schedulerResults: ApiHealthResult[] = [];
        try {
            const schedulerStatuses = await checkSchedulerHealth();
            for (const s of schedulerStatuses) {
                const elapsed = s.lastRun
                    ? Math.round((Date.now() - new Date(s.lastRun).getTime()) / 60000)
                    : null;
                schedulerResults.push({
                    name: s.name,
                    displayName: s.displayName,
                    status: s.status,
                    latencyMs: 0,
                    error: s.status !== "ok"
                        ? (elapsed !== null ? `${elapsed}분 전 마지막 실행` : "실행 기록 없음")
                        : undefined,
                    checkedAt: new Date().toISOString(),
                });
            }
        } catch {
            // 스케줄러 체크 실패 시 무시
        }

        const internalResults = [firestoreResult, authResult, storageResult, vehicleApiResult, tmapUsageResult, calendarSyncResult, ...schedulerResults];
        const allResults = [...externalResults, ...internalResults];

        const errorCount = allResults.filter(r => r.status === "error").length;
        const degradedCount = allResults.filter(r => r.status === "degraded").length;

        log("INFO", "apiHealthCheck", "헬스 체크 완료", {
            total: allResults.length,
            ok: allResults.length - errorCount - degradedCount,
            degraded: degradedCount,
            error: errorCount,
        });

        return {
            results: externalResults,
            internalResults,
        };
    }
);
