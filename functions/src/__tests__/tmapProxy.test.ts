/**
 * tmapProxy.test.ts — T맵 프록시의 외부 API 실패 처리
 *
 * holidayProxy가 2026-09-03에 상대 쪽 네트워크 장애로 Sentry 경보를 울렸을 때, 이 프록시도
 * 똑같이 상한 없는 맨 `fetch`였다. 발생 이력은 없었지만 같은 구조라 같은 방식으로 터진다 —
 * 여섯 개 호출부를 `fetchTmapJson` 하나로 모으고 그 계약을 여기서 고정한다.
 *
 * 고정하는 계약:
 *   1. 외부 API에 닿지 못하면 502 + WARNING (ERROR로 올리지 않는다 = 경보 없음)
 *   2. 실패 로그에 원인(undici cause code / timeout)이 남는다
 *   3. 응답 없는 상대에 묶이지 않도록 fetch에 타임아웃 시그널을 건다
 *   4. GET(geocode·poi)과 POST(route)가 같은 처리를 받는다
 *   5. 정상 응답은 그대로 통과시킨다 (route는 features[0].properties만 남긴다)
 */

const mockOnRequest = jest.fn((_opts: unknown, handler: unknown) => handler);
jest.mock('firebase-functions/v2/https', () => ({
    onRequest: (...args: unknown[]) => mockOnRequest(args[0], args[1]),
}));

jest.mock('firebase-functions/params', () => ({
    defineString: () => ({ value: () => 'TEST_KEY' }),
}));

const mockLog = jest.fn();
jest.mock('../utils/helpers', () => ({
    wrapHttps: (_name: string, handler: unknown) => handler,
    verifyAuthCaller: async () => ({ uid: 'uid_test', orgId: 'org_test', role: 'employee' }),
    log: (...args: unknown[]) => mockLog(...args),
}));

// 분당 한도(공통 관문)와 사람당 하루 경로 한도가 같은 함수를 쓴다 — 키(첫 인자)로 가른다
const mockRateLimit = jest.fn(async (..._a: unknown[]) => false);
jest.mock('../utils/rateLimit', () => ({
    checkRateLimitBySubject: (...a: unknown[]) => mockRateLimit(...a),
}));

jest.mock('../utils/constants', () => ({
    getRateLimits: async () => ({ max: 30, windowSec: 60 }),
}));
// 하루 호출 수 세기(한도 알림) — 세기 자체는 tmapUsageCounter.test가 본다. 여기서는 무엇을 어떤 출처로 세는지만
const mockRecordTmapCall = jest.fn().mockResolvedValue(undefined);
// 오늘 경로안내 사용량 — 앱 몫(APP_ROUTE_DAILY_CAP)에 닿으면 앱 요청을 끊는다
const mockGetTmapUsage = jest.fn(async () => ({ route: 0, poi: 0, geocode: 0 }));
jest.mock('../services/tmap/usageCounter', () => ({
    recordTmapCallSafe: (...a: unknown[]) => mockRecordTmapCall(...a),
    getTmapUsage: () => mockGetTmapUsage(),
    APP_ROUTE_DAILY_CAP: 900,
}));

import { tmapProxy } from '../handlers/https/tmapProxy';

type Res = { status: jest.Mock; json: jest.Mock };

function makeRes(): Res {
    const res: Res = { status: jest.fn(), json: jest.fn() };
    res.status.mockReturnValue(res);
    res.json.mockReturnValue(res);
    return res;
}

const proxy = tmapProxy as unknown as (req: unknown, res: unknown) => Promise<void>;

/** 주소 검색(GET) 요청 */
const geocodeReq = {
    headers: { authorization: 'Bearer token' },
    path: '/',
    query: { action: 'geocode', address: '서울시청' },
};

/** 경로 계산(POST) 요청 */
const routeReq = {
    headers: { authorization: 'Bearer token' },
    path: '/',
    query: { action: 'route' },
    body: { startX: 1, startY: 2, endX: 3, endY: 4 },
};

function findLog(severity: string) {
    return mockLog.mock.calls.find(c => c[0] === severity);
}

/** undici가 만드는 모양 — message는 "fetch failed", 실제 원인은 cause에 있다 */
function networkError(code: string) {
    const err = new TypeError('fetch failed');
    (err as unknown as { cause: { code: string } }).cause = { code };
    return err;
}

describe('tmapProxy — 외부 API 실패 처리', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    it('연결 실패는 502로 돌려주고 ERROR가 아닌 WARNING으로 남긴다', async () => {
        global.fetch = jest.fn().mockRejectedValue(networkError('ENOTFOUND')) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(geocodeReq, res);

        expect(res.status).toHaveBeenCalledWith(502);
        // 경보가 울리면 안 된다 — log("ERROR")가 곧 captureError다
        expect(findLog('ERROR')).toBeUndefined();
        expect(findLog('WARNING')?.[3]).toMatchObject({ reason: 'ENOTFOUND' });
    });

    it('타임아웃은 원인을 timeout으로 적는다', async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        global.fetch = jest.fn().mockRejectedValue(err) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(geocodeReq, res);

        expect(res.status).toHaveBeenCalledWith(502);
        expect(findLog('WARNING')?.[3]).toMatchObject({ reason: 'timeout' });
    });

    it('경로 계산(POST)도 같은 처리를 받는다', async () => {
        global.fetch = jest.fn().mockRejectedValue(networkError('ECONNRESET')) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(routeReq, res);

        expect(res.status).toHaveBeenCalledWith(502);
        expect(findLog('ERROR')).toBeUndefined();
        expect(findLog('WARNING')?.[3]).toMatchObject({ reason: 'ECONNRESET' });
    });

    it('응답 없는 상대에 묶이지 않도록 타임아웃 시그널을 건다 (POST 본문도 보존)', async () => {
        const fetchMock = jest.fn().mockResolvedValue({
            status: 200,
            text: async () => JSON.stringify({ features: [{ properties: { totalDistance: 100 } }] }),
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        await proxy(routeReq, makeRes());

        const init = fetchMock.mock.calls[0][1] as { signal?: AbortSignal; method?: string; body?: string };
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(init?.method).toBe('POST');
        expect(init?.body).toBe(JSON.stringify(routeReq.body));
    });

    it('정상 응답은 그대로 통과시킨다', async () => {
        const payload = { coordinateInfo: { coordinate: [{ lat: '37.5', lon: '127.0' }] } };
        global.fetch = jest.fn().mockResolvedValue({
            status: 200,
            text: async () => JSON.stringify(payload),
        }) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(geocodeReq, res);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith(payload);
        expect(findLog('WARNING')).toBeUndefined();
    });

    it('경로 계산 응답은 features[0].properties만 남긴다', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            status: 200,
            text: async () => JSON.stringify({
                features: [
                    { properties: { totalDistance: 100 }, geometry: { coordinates: [[1, 2]] } },
                    { properties: { x: 1 } },
                ],
            }),
        }) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(routeReq, res);

        expect(res.json).toHaveBeenCalledWith({ features: [{ properties: { totalDistance: 100 } }] });
    });

    // 회귀 방지(2026-10-14): 장소 검색의 "결과 없음"(204)이 502 + WARNING으로 바뀌어 실패의 92%를 차지했다.
    it('204(검색 결과 없음)는 빈 결과로 성공 응답하고 경고를 남기지 않는다', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            status: 204,
            text: async () => '',
        }) as unknown as typeof fetch;
        const res = makeRes();

        await proxy({ ...geocodeReq, query: { action: 'poi', keyword: '없는장소이름' } }, res);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({});
        expect(findLog('WARNING')).toBeUndefined();
    });

    it('200인데 본문이 비면 여전히 502로 본다 (204와 달리 계약 위반)', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            status: 200,
            text: async () => '',
        }) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(geocodeReq, res);

        expect(res.status).toHaveBeenCalledWith(502);
        expect(findLog('WARNING')).toBeDefined();
    });

    it('오류 상태 응답은 상태 코드를 그대로 전달하고 WARNING으로 남긴다', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            status: 429,
            text: async () => 'quota exceeded',
        }) as unknown as typeof fetch;
        const res = makeRes();

        await proxy(geocodeReq, res);

        expect(res.status).toHaveBeenCalledWith(429);
        expect(findLog('WARNING')).toBeDefined();
    });
});

describe('tmapProxy — 하루 호출 수 세기', () => {
    beforeEach(() => {
        mockRecordTmapCall.mockClear();
        global.fetch = jest.fn().mockResolvedValue({ status: 200, text: async () => '{}' }) as unknown as typeof fetch;
    });

    it('주소 변환·경로 계산을 API별로 센다(앱 출처)', async () => {
        await proxy(geocodeReq, makeRes());
        await proxy(routeReq, makeRes());
        expect(mockRecordTmapCall.mock.calls).toEqual([['geocode', 'app'], ['route', 'app']]);
    });

    it('POI는 요청 개수로 자동완성(10건)과 좌표 확인(1건)을 나눠 센다', async () => {
        const poiReq = (count?: string) => ({ ...geocodeReq, query: { action: 'poi', keyword: '서울시청', ...(count ? { count } : {}) } });
        await proxy(poiReq('10'), makeRes());
        await proxy(poiReq(), makeRes());
        expect(mockRecordTmapCall.mock.calls).toEqual([['poi', 'autocomplete'], ['poi', 'lookup']]);
    });

    it('잘못된 요청(TMAP을 부르지 않음)은 세지 않는다', async () => {
        await proxy({ ...geocodeReq, query: { action: 'geocode', address: '' } }, makeRes());
        expect(mockRecordTmapCall).not.toHaveBeenCalled();
    });
});

// 2026-12-13 보안 점검 보통 1 — 경로안내 무료 한도(하루 1,000건)를 한 계정이 다 쓰지 못하게
describe('tmapProxy — 경로 계산 하루 한도', () => {
    beforeEach(() => {
        mockRecordTmapCall.mockClear();
        mockRateLimit.mockReset().mockImplementation(async () => false);
        mockGetTmapUsage.mockReset().mockImplementation(async () => ({ route: 0, poi: 0, geocode: 0 }));
        global.fetch = jest.fn().mockResolvedValue({ status: 200, text: async () => '{}' }) as unknown as typeof fetch;
    });

    it('오늘 앱 몫을 다 쓰면 429로 끊고 TMAP을 부르지 않는다', async () => {
        mockGetTmapUsage.mockImplementation(async () => ({ route: 900, poi: 0, geocode: 0 }));
        const res = makeRes();
        await proxy(routeReq, res);
        expect(res.status).toHaveBeenCalledWith(429);
        expect(global.fetch).not.toHaveBeenCalled();
        expect(mockRecordTmapCall).not.toHaveBeenCalled();
    });

    it('한 사람이 하루 한도를 넘기면 429 — 키는 uid다', async () => {
        mockRateLimit.mockImplementation(async (...a: unknown[]) => a[0] === 'tmapRouteDailyUser');
        const res = makeRes();
        await proxy(routeReq, res);
        expect(res.status).toHaveBeenCalledWith(429);
        expect(mockRateLimit).toHaveBeenCalledWith('tmapRouteDailyUser', 'uid_uid_test', 30, 60);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('사용량을 읽지 못해도 경로 계산은 막지 않는다', async () => {
        mockGetTmapUsage.mockImplementation(async () => { throw new Error('firestore down'); });
        await proxy(routeReq, makeRes());
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('주소 검색에는 하루 경로 한도를 걸지 않는다', async () => {
        await proxy(geocodeReq, makeRes());
        expect(mockGetTmapUsage).not.toHaveBeenCalled();
        expect(mockRateLimit.mock.calls.some((c) => c[0] === 'tmapRouteDailyUser')).toBe(false);
    });
});
