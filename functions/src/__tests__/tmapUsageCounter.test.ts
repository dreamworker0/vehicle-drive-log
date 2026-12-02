/**
 * tmapUsageCounter.test.ts — TMAP 하루 호출 수 세기·한도 알림(services/tmap/usageCounter)
 *
 * 지키는 것:
 *  - 날짜(KST)별 문서에 API별·출처별로 센다, 90일 TTL
 *  - 경로안내가 70%·90%에 **정확히 닿는 호출 하나**에서만 Discord 알림(같은 선에서 두 번 울리지 않는다)
 *  - 세기 실패는 삼킨다(지도 기능을 멈추지 않는다)
 *  - 헬스 체크 판정: 경로 70% 노랑, 90% 빨강
 */
const docs = new Map<string, Record<string, unknown>>();
const mockSet = jest.fn();
const mockDiscord = jest.fn().mockResolvedValue(undefined);
const mockLog = jest.fn();

jest.mock('../core/firebase', () => ({
    db: {
        collection: () => ({
            doc: (id: string) => ({ id, get: async () => ({ data: () => docs.get(id) }) }),
        }),
        runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
                get: async (ref: { id: string }) => ({ get: (k: string) => docs.get(ref.id)?.[k] }),
                set: (ref: { id: string }, data: Record<string, unknown>) => {
                    mockSet(ref.id, data);
                    // 숫자 칸만 반영한다(bySource의 increment는 Firestore가 처리)
                    const cur = docs.get(ref.id) ?? {};
                    for (const k of ['poi', 'geocode', 'route']) if (typeof data[k] === 'number') cur[k] = data[k];
                    docs.set(ref.id, cur);
                },
            }),
    },
}));
jest.mock('firebase-admin/firestore', () => ({
    FieldValue: { serverTimestamp: () => 'TS', increment: (n: number) => ({ inc: n }) },
    Timestamp: { fromMillis: (ms: number) => ({ ms }) },
}));
jest.mock('../core/discord', () => ({ sendDiscordAlert: (...a: unknown[]) => mockDiscord(...a) }));
jest.mock('../utils/helpers', () => ({ log: (...a: unknown[]) => mockLog(...a) }));

import {
    crossedRouteAlert, evaluateTmapUsage, getTmapUsage, recordTmapCall, recordTmapCallSafe, TMAP_DAILY_LIMITS,
} from '../services/tmap/usageCounter';

// 2026-12-02 09:00 KST
const NOW = new Date('2026-12-02T00:00:00Z');

beforeEach(() => {
    docs.clear();
    jest.clearAllMocks();
});

describe('recordTmapCall', () => {
    it('KST 날짜 문서에 API별 합계와 출처별 건수를 쓰고, 90일 뒤 지워지게 한다', async () => {
        await recordTmapCall('poi', 'autocomplete', NOW);
        await recordTmapCall('poi', 'lookup', NOW);

        const [id, data] = mockSet.mock.calls[1];
        expect(id).toBe('2026-12-02');
        expect(data).toMatchObject({ poi: 2, bySource: { poi_lookup: { inc: 1 } } });
        expect(data.expiresAt.ms - NOW.getTime()).toBe(90 * 24 * 60 * 60 * 1000);
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it('KST 자정을 넘기면 새 날짜 문서에 센다', async () => {
        await recordTmapCall('route', 'app', new Date('2026-12-02T15:00:00Z')); // 12-03 00:00 KST
        expect(mockSet.mock.calls[0][0]).toBe('2026-12-03');
    });

    it('경로안내가 70%(700건)·90%(900건)에 닿는 호출에서만 한 번씩 알린다', async () => {
        docs.set('2026-12-02', { route: 698 });
        await recordTmapCall('route', 'app', NOW); // 699
        expect(mockDiscord).not.toHaveBeenCalled();
        await recordTmapCall('route', 'app', NOW); // 700
        expect(mockDiscord).toHaveBeenCalledTimes(1);
        expect(mockDiscord.mock.calls[0][0].title).toContain('70%');
        await recordTmapCall('route', 'server', NOW); // 701
        expect(mockDiscord).toHaveBeenCalledTimes(1);

        docs.set('2026-12-02', { route: 899 });
        await recordTmapCall('route', 'app', NOW); // 900
        expect(mockDiscord).toHaveBeenCalledTimes(2);
        expect(mockDiscord.mock.calls[1][0].title).toContain('90%');
    });

    it('POI·주소는 아무리 많아도 알리지 않는다(한도가 넉넉하다)', async () => {
        docs.set('2026-12-02', { poi: 699, geocode: 899 });
        await recordTmapCall('poi', 'autocomplete', NOW);
        await recordTmapCall('geocode', 'app', NOW);
        expect(mockDiscord).not.toHaveBeenCalled();
    });

    it('recordTmapCallSafe는 세기 실패를 삼키고 기록만 남긴다', async () => {
        mockSet.mockImplementationOnce(() => {
            throw new Error('firestore down');
        });
        await expect(recordTmapCallSafe('route', 'app')).resolves.toBeUndefined();
        expect(mockLog).toHaveBeenCalledWith('WARNING', 'tmapUsage', expect.any(String), expect.objectContaining({ api: 'route' }));
    });
});

describe('crossedRouteAlert', () => {
    it('정확히 선에 닿을 때만 비율을 돌려준다', () => {
        expect(crossedRouteAlert(699)).toBeNull();
        expect(crossedRouteAlert(700)).toBe(0.7);
        expect(crossedRouteAlert(701)).toBeNull();
        expect(crossedRouteAlert(900)).toBe(0.9);
        expect(crossedRouteAlert(1000)).toBeNull();
    });
});

describe('헬스 체크 판정', () => {
    it('문서가 없으면 모두 0', async () => {
        await expect(getTmapUsage(NOW)).resolves.toEqual({ day: '2026-12-02', poi: 0, geocode: 0, route: 0, bySource: {} });
    });

    it.each([
        [350, 'ok'],
        [699, 'ok'],
        [700, 'degraded'],
        [899, 'degraded'],
        [900, 'error'],
        [1200, 'error'],
    ])('경로 %i건이면 %s', (route, status) => {
        expect(evaluateTmapUsage({ poi: 740, geocode: 18, route }).status).toBe(status);
    });

    it('건수와 한도 대비 비율을 보여 준다', () => {
        expect(evaluateTmapUsage({ poi: 740, geocode: 18, route: 350 }).detail).toBe(
            `경로 350/${TMAP_DAILY_LIMITS.route.toLocaleString()}(35%) · POI 740(4%) · 주소 18`,
        );
    });
});
