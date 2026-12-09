/**
 * syncDriveLogKm.test.ts — 운행일지 km 연쇄 재정합 트리거 단위 테스트
 *
 * 소급(중간) 삽입 시 "숫자가 어긋나지 않도록" 뒤 기록들의 startKm/endKm을 diff만큼
 * 연쇄 이동시키는 핵심 로직(syncNextLogStartKm)과, onDriveLogCreated의 currentKm 분기
 * (소급이면 누적 km를 증분하지 않음)를 검증한다.
 *
 * Firestore는 인메모리 페이크로 대체한다. 페이크 db는 import 시점에 1회 캡처되므로
 * (const db = getFirestore()) 단일 인스턴스를 두고 __setDocs로 매 테스트 상태를 리셋한다.
 */

// ── 인메모리 페이크 Firestore ──
jest.mock('firebase-admin/firestore', () => {
    const store: {
        docs: Array<{ id: string; _col: string; _data: Record<string, unknown> }>;
        updates: Array<{ col: string; id: string; patch: Record<string, unknown> }>;
        commits: number;
        beforeCommit: ((commitNo: number) => void) | null;
    } = {
        docs: [],
        updates: [],
        commits: 0,
        beforeCommit: null,
    };

    const applyFilter = (v: unknown, op: string, val: unknown): boolean => {
        switch (op) {
            case '==': return v === val;
            case '>': return (v as number) > (val as number);
            case '<': return (v as number) < (val as number);
            case '>=': return (v as number) >= (val as number);
            case '<=': return (v as number) <= (val as number);
            default: return true;
        }
    };

    // FieldValue.increment·delete는 실제 Firestore처럼 반영한다 (기록되는 patch는 원본 그대로 남긴다)
    const applyPatch = (target: Record<string, unknown>, patch: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(patch)) {
            const inc = (v as { __increment?: number })?.__increment;
            if ((v as { __delete?: boolean })?.__delete) { delete target[k]; continue; }
            target[k] = typeof inc === 'number' ? ((target[k] as number) ?? 0) + inc : v;
        }
    };

    const collection = (name: string) => {
        const filters: Array<[string, string, unknown]> = [];
        let order: [string, string] | null = null;
        let lim: number | null = null;
        const builder: Record<string, unknown> = {
            where(f: string, op: string, val: unknown) { filters.push([f, op, val]); return builder; },
            orderBy(f: string, dir: string) { order = [f, dir]; return builder; },
            limit(n: number) { lim = n; return builder; },
            doc(id: string) {
                return {
                    get: async () => {
                        const d = store.docs.find(x => x.id === id && x._col === name);
                        return { exists: !!d, data: () => d?._data };
                    },
                    update: async (patch: Record<string, unknown>) => {
                        const d = store.docs.find(x => x.id === id && x._col === name);
                        if (d) { applyPatch(d._data, patch); store.updates.push({ col: name, id, patch }); }
                    },
                };
            },
            get: async () => {
                let res = store.docs.filter(d => d._col === name && filters.every(([f, op, val]) => applyFilter(d._data[f], op, val)));
                if (order) {
                    const [f, dir] = order;
                    res = [...res].sort((a, b) => {
                        const av = a._data[f] as number; const bv = b._data[f] as number;
                        const c = av < bv ? -1 : av > bv ? 1 : 0;
                        return c * (dir === 'desc' ? -1 : 1);
                    });
                }
                if (lim != null) res = res.slice(0, lim);
                return {
                    empty: res.length === 0,
                    docs: res.map(d => ({
                        id: d.id,
                        data: () => d._data,
                        ref: {
                            __exists: () => store.docs.includes(d),
                            update: async (patch: Record<string, unknown>) => {
                                applyPatch(d._data, patch);
                                store.updates.push({ col: name, id: d.id, patch });
                            },
                        },
                    })),
                };
            },
        };
        return builder;
    };

    const db = {
        collection,
        // 배치: commit 시점에 각 ref.update를 순서대로 적용한다 (커밋 횟수도 기록).
        // 실제 Firestore처럼 원자적이다 — 대상 중 하나라도 지워졌으면 아무것도 쓰지 않고 NOT_FOUND를 던진다.
        batch: () => {
            type BatchRef = { __exists?: () => boolean; update: (p: Record<string, unknown>) => Promise<void> };
            const ops: Array<{ ref: BatchRef; patch: Record<string, unknown> }> = [];
            return {
                update(ref: BatchRef, patch: Record<string, unknown>) {
                    ops.push({ ref, patch });
                },
                commit: async () => {
                    store.commits++;
                    store.beforeCommit?.(store.commits);
                    if (ops.some(op => op.ref.__exists?.() === false)) {
                        throw Object.assign(new Error('5 NOT_FOUND: No document to update'), { code: 5 });
                    }
                    for (const op of ops) await op.ref.update(op.patch);
                },
            };
        },
        __setDocs: (docs: Array<{ id: string; col?: string; data: Record<string, unknown> }>) => {
            store.docs = docs.map(d => ({ id: d.id, _col: d.col || 'driveLogs', _data: { ...d.data } }));
            store.updates = [];
            store.commits = 0;
            store.beforeCommit = null;
        },
        /** 매 배치 커밋 직전에 실행할 동작 — 조회와 커밋 사이에 끼어드는 동시 삭제 등을 흉내 낸다 */
        __setBeforeCommit: (fn: ((commitNo: number) => void) | null) => { store.beforeCommit = fn; },
        __remove: (col: string, id: string) => {
            store.docs = store.docs.filter(x => !(x.id === id && x._col === col));
        },
        __updates: () => store.updates,
        __commits: () => store.commits,
        __get: (col: string, id: string) => store.docs.find(x => x.id === id && x._col === col)?._data,
    };

    return {
        getFirestore: () => db,
        FieldValue: {
            serverTimestamp: () => 'SERVER_TS',
            increment: (n: number) => ({ __increment: n }),
            delete: () => ({ __delete: true }),
        },
    };
});

// 트리거 래퍼는 핸들러를 그대로 반환
jest.mock('firebase-functions/v2/firestore', () => ({
    onDocumentCreated: (_o: unknown, h: Function) => h,
    onDocumentUpdated: (_o: unknown, h: Function) => h,
    onDocumentDeleted: (_o: unknown, h: Function) => h,
}));

// 부수 서비스는 no-op 모킹 (테스트 대상 밖)
jest.mock('../services/statistics/updateAggregatedStats', () => ({
    handleStatsOnCreate: jest.fn(async () => undefined),
    handleStatsOnUpdate: jest.fn(async () => undefined),
    handleStatsOnDelete: jest.fn(async () => undefined),
}));
jest.mock('../core/sentry', () => ({ captureError: jest.fn() }));
// 해지 기관 가드는 orgRetirement.test.ts가 따로 검증한다 — 여기서는 정상 기관으로 고정한다.
const mockIsOrgRetired = jest.fn(async (_orgId: unknown) => false);
jest.mock('../utils/orgRetirement', () => ({ isOrgRetired: (orgId: unknown) => mockIsOrgRetired(orgId) }));
jest.mock('../utils/helpers', () => ({ recordHeartbeat: jest.fn(async () => undefined), log: jest.fn() }));

import { getFirestore } from 'firebase-admin/firestore';
import {
    syncNextLogStartKm,
    syncStoredDistance,
    onDriveLogCreated,
    onDriveLogUpdated,
    onDriveLogDeleted,
    KM_SYNC_REV_FIELD,
    KM_SYNC_CONTINUE_FIELD,
} from '../handlers/triggers/syncDriveLogKm';
import { handleStatsOnUpdate, handleStatsOnDelete } from '../services/statistics/updateAggregatedStats';
import { captureError } from '../core/sentry';

 
const db = getFirestore() as any;

const ORG = 'org1';
const VEH = 'v1';
const d = (day: number) => new Date(2026, 6, day); // 2026-07-DD

interface SeedLog { id: string; timestamp: Date; startKm: number; endKm: number; }
function seedLogs(logs: SeedLog[], extra: Array<{ id: string; col: string; data: Record<string, unknown> }> = []) {
    db.__setDocs([
        ...logs.map(l => ({
            id: l.id,
            col: 'driveLogs',
            data: { organizationId: ORG, vehicleId: VEH, timestamp: l.timestamp, startKm: l.startKm, endKm: l.endKm },
        })),
        ...extra,
    ]);
}

describe('syncNextLogStartKm — km 연쇄 재정합', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('빈틈을 정확히 메우면(다음 startKm과 일치) 뒤 기록을 전혀 건드리지 않는다', async () => {
        // A(60000→60123) [삽입 R 60123→60200] B(60200→60250)
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 60200, endKm: 60250 }]);
        await syncNextLogStartKm(ORG, VEH, d(10), 60200);

        expect(db.__updates()).toHaveLength(0);
        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 60200, endKm: 60250 });
    });

    it('빈틈이 없으면 뒤 기록 전체를 diff만큼 이동시키되 각 기록의 거리(distance)는 보존한다', async () => {
        // 연속 체인 B(150→200) C(200→260)에 거리 30짜리 R을 끼움 → 뒤 기록 +30 이동
        seedLogs([
            { id: 'B', timestamp: d(15), startKm: 150, endKm: 200 },
            { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
        ]);
        await syncNextLogStartKm(ORG, VEH, d(10), 180); // 삽입 R의 endKm=180

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 180, endKm: 230 }); // 거리 50 유지
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 230, endKm: 290 }); // 거리 60 유지
        expect(db.__updates()).toHaveLength(2);
    });

    it('사진으로 확인한 도착 km는 밀지 않고 출발만 맞춘 뒤 거리를 다시 센다', async () => {
        // B는 도착 계기판을 사진으로 찍은 기록이다. 앞에 거리 30짜리를 끼워 넣어도
        // B의 도착(200)은 그대로 두고 출발만 180으로 옮겨 거리가 50 → 20이 된다.
        db.__setDocs([
            { id: 'B', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, distance: 50, endKmSource: 'ocr' } },
            { id: 'C', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 200, endKm: 260, distance: 60 } },
        ]);

        const chain = await syncNextLogStartKm(ORG, VEH, d(10), 180);

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 180, endKm: 200, distance: 20 });
        // 정정 폭이 B에서 흡수되므로 그 뒤 기록은 손대지 않는다
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 200, endKm: 260, distance: 60 });
        expect(db.__updates()).toHaveLength(1);
        expect(chain.stoppedConsistent).toBe(true);
        expect(chain.lastEndKmDelta).toBe(0);
        // 거리가 바뀌었으므로 집계도 함께 고친다 (연쇄 쓰기는 update 트리거가 조기 반환한다)
        expect(handleStatsOnUpdate).toHaveBeenCalledWith(
            ORG,
            expect.objectContaining({ startKm: 150, endKm: 200 }),
            expect.objectContaining({ startKm: 180, endKm: 200, distance: 20 }),
        );
    });

    it('앞 기록의 정정값이 사진으로 확인한 도착 km를 넘어서면 고정을 포기하고 민다', async () => {
        // 거리가 음수가 되는 상황 — 둘 중 하나가 틀린 것이고, 음수 거리는 통계까지 망가뜨린다
        db.__setDocs([
            { id: 'B', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, distance: 50, endKmSource: 'ocr' } },
        ]);

        await syncNextLogStartKm(ORG, VEH, d(10), 260);

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 260, endKm: 310 }); // 거리 50 유지
    });

    it('사진 표시가 없는 기록은 예전처럼 도착 km까지 함께 민다', async () => {
        db.__setDocs([
            { id: 'B', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, distance: 50, inputMethod: 'ocr' } },
        ]);

        await syncNextLogStartKm(ORG, VEH, d(10), 180);

        // inputMethod는 "무엇으로 썼나"라는 통계용 표시일 뿐 도착 km의 근거가 아니다
        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 180, endKm: 230 });
    });

    it('연쇄 도중 startKm이 이미 맞으면 그 지점에서 즉시 멈춘다', async () => {
        seedLogs([
            { id: 'B', timestamp: d(15), startKm: 150, endKm: 200 },
            { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
        ]);
        await syncNextLogStartKm(ORG, VEH, d(10), 150); // 첫 대상 B의 startKm(150)과 즉시 일치

        expect(db.__updates()).toHaveLength(0);
        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 150, endKm: 200 });
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 200, endKm: 260 });
    });

    it('20건을 넘겨도 한 호출에서 끝까지 전파한다 (예전 MAX_CHAIN=20 절단 없음)', async () => {
        // 22개를 모두 어긋나게 두면 22개 전부가 한 호출에서 재정합돼야 한다.
        // 예전 구현은 20개에서 멈추고 나머지를 "트리거 재발동"에 떠넘겼다(파도 증폭의 원인).
        const logs: SeedLog[] = Array.from({ length: 22 }, (_, i) => ({
            id: `L${i + 1}`, timestamp: d(i + 1), startKm: 0, endKm: 10,
        }));
        seedLogs(logs);
        const r = await syncNextLogStartKm(ORG, VEH, new Date(2026, 5, 30), 5);

        expect(r).toMatchObject({ processed: 22, reachedEnd: true, truncated: false });
        // 각 기록의 거리 10을 보존하며 누적: L_n = startKm 5+10(n-1) → endKm +10
        expect(db.__get('driveLogs', 'L21')).toMatchObject({ startKm: 205, endKm: 215 });
        expect(db.__get('driveLogs', 'L22')).toMatchObject({ startKm: 215, endKm: 225 });
        // 문서당 개별 커밋이 아니라 페이지 배치로 묶여야 한다 (22건 → 커밋 1회)
        expect(db.__commits()).toBe(1);
    });

    it('연쇄 쓰기에는 재발동 차단 표시(kmSyncRev)가 함께 올라간다', async () => {
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 150, endKm: 200 }]);
        await syncNextLogStartKm(ORG, VEH, d(10), 180);

        const patch = db.__updates()[0].patch;
        expect(patch).toMatchObject({ startKm: 180, endKm: 230, [KM_SYNC_REV_FIELD]: { __increment: 1 } });
        expect(db.__get('driveLogs', 'B')![KM_SYNC_REV_FIELD]).toBe(1);
    });

    it('상한을 넘으면 마지막 문서에 이어받기 표시를 남기고 중단한다', async () => {
        // 상한(1000)보다 1건 많게 배치 → 1000건 처리 후 이어받기 표시
        const logs: SeedLog[] = Array.from({ length: 1001 }, (_, i) => ({
            id: `L${i + 1}`, timestamp: d(i + 1), startKm: 0, endKm: 10,
        }));
        seedLogs(logs);
        const r = await syncNextLogStartKm(ORG, VEH, new Date(2026, 5, 30), 5);

        expect(r).toMatchObject({ processed: 1000, truncated: true, reachedEnd: false });
        expect(db.__get('driveLogs', 'L1000')).toMatchObject({ [KM_SYNC_CONTINUE_FIELD]: true });
        // 1001번째는 아직 원본 그대로 — 이어받기 트리거가 처리한다
        expect(db.__get('driveLogs', 'L1001')).toMatchObject({ startKm: 0, endKm: 10 });
    });
});

describe('onDriveLogUpdated — 연쇄 재발동 차단', () => {
    beforeEach(() => {
        // 앞 describe가 남긴 호출 기록을 지운다 — "부수효과가 없다"를 세는 테스트가 있다
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'B') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });

    it('연쇄가 만든 update(kmSyncRev 증가)는 아무 부수효과 없이 즉시 반환한다', async () => {
        seedLogs(
            [
                { id: 'B', timestamp: d(15), startKm: 180, endKm: 230 },
                { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 260 } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, [KM_SYNC_REV_FIELD]: 0 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 180, endKm: 230, [KM_SYNC_REV_FIELD]: 1 },
        ));

        // 뒤 기록(C)도, 차량 누적 km도 건드리지 않는다 — 재발동이 여기서 끊긴다
        expect(db.__updates()).toHaveLength(0);
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 200, endKm: 260 });
        expect(handleStatsOnUpdate).not.toHaveBeenCalled();
    });

    it('이어받기 표시가 있으면 남은 구간을 계속 재정합하고 표시를 지운다', async () => {
        seedLogs([
            { id: 'B', timestamp: d(15), startKm: 180, endKm: 230 },
            { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
        ]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, [KM_SYNC_REV_FIELD]: 0 },
            {
                organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 180, endKm: 230,
                [KM_SYNC_REV_FIELD]: 1, [KM_SYNC_CONTINUE_FIELD]: true,
            },
        ));

        expect(db.__get('driveLogs', 'B')).toMatchObject({ [KM_SYNC_CONTINUE_FIELD]: false });
        // 남은 구간(C)이 B의 endKm(230)에 맞춰 이동 — 거리 60 보존
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 230, endKm: 290 });
    });

    it('이어받기 표시는 재정합을 끝낸 뒤에 지운다 (중간에 죽어도 재개 근거가 남도록)', async () => {
        // 먼저 지우면 도중 실패 시 표시가 사라져 남은 구간이 조용히 방치된다.
        // 이 트리거는 retry: false라 이벤트 재전달도 없으므로 순서 자체가 안전장치다.
        seedLogs([
            { id: 'B', timestamp: d(15), startKm: 180, endKm: 230 },
            { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
        ]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, [KM_SYNC_REV_FIELD]: 0 },
            {
                organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 180, endKm: 230,
                [KM_SYNC_REV_FIELD]: 1, [KM_SYNC_CONTINUE_FIELD]: true,
            },
        ));

        const order = db.__updates().map((u: { id: string; patch: Record<string, unknown> }) => ({
            id: u.id,
            clearsFlag: u.patch[KM_SYNC_CONTINUE_FIELD] === false,
        }));
        // C(남은 구간) 재정합이 먼저, B의 표시 해제가 나중
        expect(order.map(o => `${o.id}${o.clearsFlag ? ':clear' : ''}`)).toEqual(['C', 'B:clear']);
    });

    it('사람이 한 수정(kmSyncRev 동일)은 정상 경로로 처리한다', async () => {
        seedLogs([
            { id: 'B', timestamp: d(15), startKm: 150, endKm: 210 },
            { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
        ]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 210 },
        ));

        // endKm이 200 → 210으로 늘었으므로 다음 기록의 출발만 맞춘다 — 도착 km(그 운전자의 계기판 값)는 그대로
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 210, endKm: 260 });
    });

    describe('사람이 고친 도착 km — 다음 기록은 출발 km만 맞춘다', () => {
        it('바로 다음 기록의 출발만 고치고, 그 뒤 기록과 차량 km는 그대로 둔다', async () => {
            seedLogs(
                [
                    { id: 'B', timestamp: d(15), startKm: 100, endKm: 150 },
                    { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
                    { id: 'D', timestamp: d(25), startKm: 260, endKm: 300 },
                ],
                [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 300 } }],
            );

            await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 200 },
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 150 },
            ));

            expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 150, endKm: 260 });
            expect(db.__get('driveLogs', 'D')).toMatchObject({ startKm: 260, endKm: 300 });
            expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 300 });
            // 이 쓰기는 연쇄 표시를 올리지 않는다 — C의 트리거가 평소처럼 돌아 통계·저장 거리가 따라온다
            const cPatch = db.__updates().find((u: { id: string }) => u.id === 'C');
            expect(cPatch.patch).not.toHaveProperty(KM_SYNC_REV_FIELD);
        });

        it('화면의 인접 조정이 먼저 맞춰 두었으면 아무것도 쓰지 않는다', async () => {
            seedLogs([
                { id: 'B', timestamp: d(15), startKm: 100, endKm: 150 },
                { id: 'C', timestamp: d(20), startKm: 150, endKm: 260 },
            ]);

            await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 200 },
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 150 },
            ));

            expect(db.__updates().filter((u: { col: string }) => u.col === 'driveLogs')).toHaveLength(0);
        });

        it('출발만 고치면 거리가 음수가 될 때는 예전처럼 뒤 기록을 함께 민다', async () => {
            // B 도착을 300으로 고쳤는데 C 도착은 260 — 출발만 300으로 바꾸면 C 거리가 -40이 된다
            seedLogs([
                { id: 'B', timestamp: d(15), startKm: 100, endKm: 300 },
                { id: 'C', timestamp: d(20), startKm: 200, endKm: 260 },
                { id: 'D', timestamp: d(25), startKm: 260, endKm: 300 },
            ]);

            await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 200 },
                { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 100, endKm: 300 },
            ));

            expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 300, endKm: 360 });
            expect(db.__get('driveLogs', 'D')).toMatchObject({ startKm: 360, endKm: 400 });
        });
    });
    it('소급 표시를 지운 수정은 차량 누적 km를 다시 따라가게 한다', async () => {
        // after는 델타가 아니라 문서 전체다. 예전에는 "없으면 예전 값"으로 되돌려, 소급으로
        // 적었던 일지를 오늘 도착으로 고쳐도 옛 true가 되살아나 km 갱신을 계속 건너뛰었다.
        // 화면은 고쳐졌는데 차량 상태만 안 따라오는 상태였다.
        // 트리거가 돌 때 저장소에는 이미 수정된 문서(endKm 1080)가 있다
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1080 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050 } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, isRetroactive: true },
            // isRetroactive 키가 아예 없다 — deleteField()로 지운 뒤의 모양
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1080 },
        ));

        const kmPatches = db.__updates()
            .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch)
            .map((u: { patch: Record<string, unknown> }) => u.patch);
        expect(kmPatches).toEqual([{ currentKm: 1080 }]);
    });

    it('소급으로 표시돼 있어도 뒤에 기록이 없으면 그 도착 km로 맞춘다 — 시간상 최근 기록이다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1080 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050 } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, isRetroactive: true },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1080, isRetroactive: true },
        ));

        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 1080 });
    });

    it('뒤에 기록이 있는 중간 기록 수정은 최근 기록이 그대로면 차량 누적 km를 건드리지 않는다', async () => {
        // B를 고쳤지만 C의 출발이 이미 맞아 연쇄가 바로 멈춘다 → 최근 기록(C)은 그대로
        seedLogs(
            [
                { id: 'B', timestamp: d(15), startKm: 1000, endKm: 1080 },
                { id: 'C', timestamp: d(20), startKm: 1080, endKm: 1100 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1100 } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 1000, endKm: 1080 },
            'B',
        ));

        const kmPatches = db.__updates()
            .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch);
        expect(kmPatches).toHaveLength(0);
    });

});

describe('저장된 주행거리(distance) 동기화', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const base = { organizationId: ORG, vehicleId: VEH, timestamp: d(15) };
    const ref = () => db.collection('driveLogs').doc('B');
    const distancePatches = () => db.__updates()
        .filter((u: { id: string; patch: Record<string, unknown> }) => u.id === 'B' && 'distance' in u.patch);

    // 사진 고정 재정합이 남긴 거리(80)가 있는 기록의 출발 km를 인접 조정이 1000 → 990으로 바꾼 경우
    it('km가 바뀌고 저장된 거리가 어긋나면 도착−출발로 맞추고 재발동 표시를 올린다', async () => {
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 990, endKm: 1080 }]);

        await syncStoredDistance(ref(),
            { ...base, startKm: 1000, endKm: 1080, distance: 80 },
            { ...base, startKm: 990, endKm: 1080, distance: 80 });

        expect(distancePatches()).toHaveLength(1);
        expect(distancePatches()[0].patch).toMatchObject({ distance: 90 });
        expect(db.__get('driveLogs', 'B')).toMatchObject({ distance: 90, [KM_SYNC_REV_FIELD]: 1 });
    });

    it('저장된 거리가 없는 기록은 건드리지 않는다 (옛 기록 — 값이 없으면 새로 만들지 않는다)', async () => {
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 990, endKm: 1080 }]);
        await syncStoredDistance(ref(),
            { ...base, startKm: 1000, endKm: 1080 },
            { ...base, startKm: 990, endKm: 1080 });
        expect(db.__updates()).toHaveLength(0);
    });

    it('km가 그대로이거나 거리가 이미 맞으면 쓰지 않는다', async () => {
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 1000, endKm: 1080 }]);
        // km 그대로 (목적지만 수정 등)
        await syncStoredDistance(ref(),
            { ...base, startKm: 1000, endKm: 1080, distance: 70 },
            { ...base, startKm: 1000, endKm: 1080, distance: 70, destination: '시청' });
        // 출발·도착이 같은 폭으로 움직여 거리가 그대로 (연쇄가 민 기록과 같은 모양)
        await syncStoredDistance(ref(),
            { ...base, startKm: 1000, endKm: 1080, distance: 80 },
            { ...base, startKm: 1010, endKm: 1090, distance: 80 });
        expect(db.__updates()).toHaveLength(0);
    });

    it('계기판 역전(도착 < 출발)은 0으로 맞춘다 — 집계 규칙(음수는 0)과 같다', async () => {
        seedLogs([{ id: 'B', timestamp: d(15), startKm: 1100, endKm: 1080 }]);
        await syncStoredDistance(ref(),
            { ...base, startKm: 1000, endKm: 1080, distance: 80 },
            { ...base, startKm: 1100, endKm: 1080, distance: 80 });
        expect(distancePatches()[0].patch).toMatchObject({ distance: 0 });
    });

    it('수정 트리거가 사람의 km 수정에서 저장된 거리를 맞춘다', async () => {
        seedLogs(
            [
                { id: 'B', timestamp: d(15), startKm: 990, endKm: 1080 },
                { id: 'C', timestamp: d(20), startKm: 1080, endKm: 1100 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1100 } }],
        );

        await (onDriveLogUpdated as unknown as Function)({
            data: {
                before: { data: () => ({ ...base, startKm: 1000, endKm: 1080, distance: 80 }) },
                after: { data: () => ({ ...base, startKm: 990, endKm: 1080, distance: 80 }), ref: ref() },
            },
            params: { logId: 'B' },
        });

        expect(db.__get('driveLogs', 'B')).toMatchObject({ distance: 90 });
    });
});

describe('onDriveLogCreated — 차량 누적 km 분기', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeEvent = (data: Record<string, unknown>) => ({
        data: { data: () => data },
        params: { logId: 'R' },
    });

    it('소급(isRetroactive) 기록은 최근 기록이 그대로면 차량 currentKm을 건드리지 않는다', async () => {
        seedLogs(
            [
                { id: 'R', timestamp: d(10), startKm: 60123, endKm: 60200 },
                { id: 'B', timestamp: d(15), startKm: 60200, endKm: 60250 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 60250 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 60123, endKm: 60200, distance: 77, isRetroactive: true,
        }));

        // 차량 문서에 대한 업데이트가 없어야 한다
        const vehUpdates = db.__updates().filter((u: { col: string }) => u.col === 'vehicles');
        expect(vehUpdates).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 60250 });
        // 빈틈을 정확히 메웠으므로 뒤 기록(B)도 변동 없음
        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 60200, endKm: 60250 });
    });

    it('최신(비소급) 기록은 차량 currentKm을 그 도착 km로 맞춘다', async () => {
        // 트리거가 돌 때 저장소에는 방금 만든 문서(R)가 이미 있다
        seedLogs(
            [{ id: 'R', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, isRetroactive: false,
        }));

        const vehUpdates = db.__updates().filter((u: { col: string }) => u.col === 'vehicles');
        expect(vehUpdates).toHaveLength(1);
        expect(vehUpdates[0].patch).toEqual({ currentKm: 1050 });
    });

    it('기록하지 않은 운행으로 빈 구간이 있어도 차량 km는 도착 km를 따라간다', async () => {
        // 차량은 1000인데 다음 운행이 1020에서 시작했다 — 예전에는 거리(30)만 더해 1030이 됐고,
        // 빠진 20km가 계기판과의 차이로 영영 남았다(2026-11-03 문의).
        seedLogs(
            [{ id: 'R', timestamp: d(20), startKm: 1020, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1020, endKm: 1050, distance: 30,
        }));

        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 1050 });
    });

    it('등록 때 넣은 km가 틀렸어도 첫 운행의 도착 km로 바로잡힌다', async () => {
        seedLogs(
            [{ id: 'R', timestamp: d(20), startKm: 53580, endKm: 53611 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 0 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 53580, endKm: 53611, distance: 31,
        }));

        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 53611 });
    });

    it('이미 같은 값이면 차량 문서를 쓰지 않는다', async () => {
        seedLogs(
            [{ id: 'R', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(db.__updates().filter((u: { col: string }) => u.col === 'vehicles')).toHaveLength(0);
    });

    // 2026-12-04 궁동종합사회복지관 의견: 누락 운행을 넣으면 뒤 기록 km가 전부 밀려 어디가 틀렸는지
    // 찾을 수 없었다. 뒤 기록의 도착 km는 계기판을 보고 적은 값이라 그대로 두고, 다음 기록 출발만 맞춘다.
    it('누락 운행을 끼워 넣으면 다음 기록의 출발만 맞추고 그 뒤 기록과 차량 km는 그대로 둔다', async () => {
        seedLogs(
            [
                { id: 'A', timestamp: d(5), startKm: 900, endKm: 1000 },
                { id: 'R', timestamp: d(10), startKm: 1000, endKm: 1020 },
                { id: 'B', timestamp: d(15), startKm: 1000, endKm: 1050 },
                { id: 'C', timestamp: d(20), startKm: 1050, endKm: 1100 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1100 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 1000, endKm: 1020, distance: 20, isRetroactive: true,
        }));

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 1020, endKm: 1050 });
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 1050, endKm: 1100 });
        expect(db.__updates().filter((u: { col: string }) => u.col === 'vehicles')).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 1100 });
        // 연쇄 표시를 올리지 않는다 — B의 트리거가 평소 수정처럼 돌아 저장 거리·통계가 따라온다
        const bPatch = db.__updates().find((u: { id: string }) => u.id === 'B');
        expect(bPatch.patch).not.toHaveProperty(KM_SYNC_REV_FIELD);
    });

    it('누락 운행의 도착 km가 다음 기록의 도착 km보다 크면 예전처럼 뒤 기록을 함께 밀고 차량 km도 따라간다', async () => {
        // B(150→200) 앞에 R(120→230)을 끼우면 출발만 230으로 바꿀 때 B 거리가 -30이 된다
        // → 계기판 숫자끼리 모순이라 B를 +80 밀고(230→280), 최근 기록이 바뀌었으니 차량 km도 280.
        seedLogs(
            [
                { id: 'R', timestamp: d(10), startKm: 120, endKm: 230 },
                { id: 'B', timestamp: d(15), startKm: 150, endKm: 200 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 200 } }],
        );
        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 120, endKm: 230, distance: 110, isRetroactive: true,
        }));

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 230, endKm: 280 });
        const vehUpdates = db.__updates().filter((u: { col: string }) => u.col === 'vehicles');
        expect(vehUpdates).toHaveLength(1);
        expect(vehUpdates[0].patch).toEqual({ currentKm: 280 });
    });

    it('소급 삽입이 사진으로 확인한 마지막 기록에 닿으면 차량 누적 km는 그대로 둔다', async () => {
        // B의 도착(200)이 고정되므로 차량의 마지막 계기판 값도 움직이지 않는다.
        db.__setDocs([
            { id: 'R', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(10), startKm: 120, endKm: 180 } },
            { id: 'B', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(15), startKm: 150, endKm: 200, distance: 50, endKmSource: 'ocr' } },
            { id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 200 } },
        ]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 120, endKm: 180, distance: 60, isRetroactive: true,
        }));

        expect(db.__get('driveLogs', 'B')).toMatchObject({ startKm: 180, endKm: 200 });
        // 저장 거리(50 → 20)는 B의 수정 트리거(syncStoredDistance)가 맞춘다 — 그러려면 연쇄 표시를 올리지 않아야 한다
        const bPatch = db.__updates().find((u: { id: string }) => u.id === 'B');
        expect(bPatch.patch).not.toHaveProperty(KM_SYNC_REV_FIELD);
        expect(db.__updates().filter((u: { col: string }) => u.col === 'vehicles')).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 200 });
    });
});

describe('주유 필요 표시(needsRefuel) 갱신', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeEvent = (data: Record<string, unknown>) => ({
        data: { data: () => data },
        params: { logId: 'R' },
    });
    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'B') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });
    const refuelPatches = () => db.__updates()
        .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'needsRefuel' in u.patch)
        .map((u: { patch: Record<string, unknown> }) => u.patch);

    it('최신 기록에서 표시하면 차량에 주유 필요를 켠다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, needsRefuel: true,
        }));

        expect(refuelPatches()).toEqual([{ needsRefuel: true, needsRefuelAt: 'SERVER_TS' }]);
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });

    it('표시하지 않은 운행은 차량 문서를 건드리지 않는다 — 끄지도 않는다', async () => {
        // 끄는 것은 주유일지·관리자 몫이다. 운행일지는 "부족했다"만 증언할 수 있다.
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000, needsRefuel: true } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(refuelPatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });

    it('소급 입력은 표시를 켜지 않는다 — 그 사이 누가 주유했을 수 있다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(15), startKm: 60200, endKm: 60250 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 60250 } }],
        );

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 60123, endKm: 60200, distance: 77, isRetroactive: true, needsRefuel: true,
        }));

        expect(refuelPatches()).toHaveLength(0);
    });

    it('관리자가 해제한 뒤 도착한 과거 운행은 표시를 되살리지 않는다', async () => {
        // 15:00에 해제 → 09:00 운행이 16:00에 뒤늦게 저장. 뒤에 다른 기록이 없어
        // 소급으로 판정되지 않으므로, 신선도 가드가 없으면 관리자 조치가 되돌려진다.
        seedLogs(
            [],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000, needsRefuel: false, needsRefuelAt: d(21) } }],
        );

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, needsRefuel: true,
        }));

        expect(refuelPatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: false });
    });

    it('다른 기관의 차량은 건드리지 않는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: 'other-org', currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, needsRefuel: true,
        }));

        expect(refuelPatches()).toHaveLength(0);
    });

    it('이미 켜져 있으면 다시 쓰지 않는다 — needsRefuelAt이 "바뀐 시각"을 지켜야 한다', async () => {
        // 표시된 운행마다 덮어쓰면 화면의 "언제부터 필요했는지"가 계속 새 값으로 밀린다.
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000, needsRefuel: true, needsRefuelAt: d(19) } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, needsRefuel: true,
        }));

        expect(refuelPatches()).toHaveLength(0);
    });

    it('수정으로 새로 표시되면 반영한다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050 } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, needsRefuel: true },
        ));

        expect(refuelPatches()).toEqual([{ needsRefuel: true, needsRefuelAt: 'SERVER_TS' }]);
    });

    it('주유 표시 갱신이 터져도 차량 누적 km 갱신은 그대로 진행된다', async () => {
        // 위치 갱신과 같은 이유다 — 두 트리거는 retry: false라 표시용 실패가 바깥으로
        // 올라가면 회계가 통째로 유실된다. 표시는 다음 운행이 다시 맞춰 주지만
        // currentKm은 스스로 복구되지 않는다.
        const explodingTimestamp = { toDate: () => { throw new Error('UNAVAILABLE'); } };
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1060 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuelAt: explodingTimestamp } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1060, needsRefuel: true },
        ));

        expect(refuelPatches()).toHaveLength(0);
        const kmPatches = db.__updates()
            .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch)
            .map((u: { patch: Record<string, unknown> }) => u.patch);
        expect(kmPatches).toEqual([{ currentKm: 1060 }]);
    });
});

describe('주유 필요 표시 — 일지 삭제 시 정리', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const created = new Date(2026, 6, 20, 11, 38, 39);
    const after = (ms: number) => new Date(created.getTime() + ms);
    const del = (data: Record<string, unknown>) => (onDriveLogDeleted as unknown as Function)({
        data: { data: () => ({ organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1050, endKm: 1050, distance: 0, createdAt: created, ...data }) },
        params: { logId: 'R' },
    });

    it('그 일지가 켠 표시는 일지를 지우면 함께 꺼진다 (2026-12-09 기관 문의)', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuel: true, needsRefuelAt: after(400) } }]);
        await del({ needsRefuel: true });
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: false, needsRefuelAt: 'SERVER_TS' });
    });

    it('표시하지 않은 일지를 지우면 켜져 있던 표시를 건드리지 않는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuel: true, needsRefuelAt: after(400) } }]);
        await del({});
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });

    it('일지 전부터 켜져 있던 표시는 끄지 않는다 — 그 일지가 켠 것이 아니다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuel: true, needsRefuelAt: d(19) } }]);
        await del({ needsRefuel: true });
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true, needsRefuelAt: d(19) });
    });

    it('한참 뒤에 다시 켜진 표시는 끄지 않는다 — 다른 일지나 관리자가 켠 것이다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuel: true, needsRefuelAt: after(6 * 60 * 1000) } }]);
        await del({ needsRefuel: true });
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });

    it('생성 시각이 없는 옛 일지는 판정할 수 없어 그대로 둔다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, needsRefuel: true, needsRefuelAt: after(400) } }]);
        await del({ needsRefuel: true, createdAt: undefined });
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });

    it('다른 기관 차량의 표시는 끄지 않는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: 'OTHER', currentKm: 1050, needsRefuel: true, needsRefuelAt: after(400) } }]);
        await del({ needsRefuel: true });
        expect(db.__get('vehicles', VEH)).toMatchObject({ needsRefuel: true });
    });
});

describe('차량 현재 위치(currentSiteId) 갱신', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeEvent = (data: Record<string, unknown>) => ({
        data: { data: () => data },
        params: { logId: 'R' },
    });
    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'B') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });
    const vehicleSitePatches = () => db.__updates()
        .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentSiteId' in u.patch)
        .map((u: { patch: Record<string, unknown> }) => u.patch);

    it('최신 기록이면 세운 곳을 차량의 현재 위치로 반영한다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, endSiteId: 'site_a',
        }));

        expect(vehicleSitePatches()).toEqual([{ currentSiteId: 'site_a', currentSiteUpdatedAt: 'SERVER_TS' }]);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentSiteId: 'site_a' });
    });

    it('소급 입력은 현재 위치를 덮어쓰지 않는다 — 어제 기록이 오늘 위치를 밀어내면 차를 못 찾는다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(15), startKm: 60200, endKm: 60250 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 60250, currentSiteId: 'site_b' } }],
        );

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 60123, endKm: 60200, distance: 77, isRetroactive: true, endSiteId: 'site_a',
        }));

        expect(vehicleSitePatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentSiteId: 'site_b' });
    });

    it('차량이 다른 기관 소속이면 갱신하지 않는다 (교차 테넌트 오염 차단)', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: 'other-org', currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, endSiteId: 'site_a',
        }));

        expect(vehicleSitePatches()).toHaveLength(0);
    });

    it('세운 곳이 없으면 아무것도 하지 않는다 — 고정 출발지 차량이 타는 경로다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(vehicleSitePatches()).toHaveLength(0);
    });

    it('관리자가 방금 손으로 고친 위치는 그보다 과거의 운행이 되돌리지 않는다', async () => {
        // 관리자가 15:00에 차를 옮기고 현재 위치를 고쳤는데, 16:00에 누군가 09~10시 운행을
        // 뒤늦게 적는 상황. 그 일지 뒤에는 아무 기록도 없어 소급으로 판정되지 않는다.
        seedLogs([], [{
            id: VEH, col: 'vehicles',
            data: { organizationId: ORG, currentKm: 1000, currentSiteId: 'site_b', currentSiteUpdatedAt: d(21) },
        }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, endSiteId: 'site_a',
        }));

        expect(vehicleSitePatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentSiteId: 'site_b' });
    });

    it('위치 갱신이 터져도 차량 누적 km 갱신은 그대로 진행된다', async () => {
        // 두 트리거는 retry: false라 한 번 던지면 이벤트가 사라진다. 수정 경로에서는 위치 갱신이
        // km 블록보다 **먼저** 도므로, 표시용 실패가 바깥으로 올라가면 회계가 통째로 유실된다.
        // 위치는 다음 운행이 다시 맞춰 주지만 currentKm은 스스로 복구되지 않는다.
        const explodingTimestamp = { toDate: () => { throw new Error('UNAVAILABLE'); } };
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1060 }],
            [{
                id: VEH, col: 'vehicles',
                data: { organizationId: ORG, currentKm: 1050, currentSiteId: 'site_a', currentSiteUpdatedAt: explodingTimestamp },
            }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, endSiteId: 'site_a' },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1060, endSiteId: 'site_b' },
        ));

        // 위치는 못 옮겼지만(예외) 누적 km는 최근 기록의 도착 km로 맞춰졌다
        expect(vehicleSitePatches()).toHaveLength(0);
        const kmPatches = db.__updates()
            .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch)
            .map((u: { patch: Record<string, unknown> }) => u.patch);
        expect(kmPatches).toEqual([{ currentKm: 1060 }]);
    });

    it('수정으로 세운 곳이 바뀌면 현재 위치를 다시 맞춘다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, currentSiteId: 'site_a' } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, endSiteId: 'site_a' },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, endSiteId: 'site_b' },
        ));

        expect(vehicleSitePatches()).toEqual([{ currentSiteId: 'site_b', currentSiteUpdatedAt: 'SERVER_TS' }]);
    });

    it('세운 곳이 그대로인 수정은 확인 시각을 건드리지 않는다 — 매 수정마다 갱신하면 신선도 표기가 거짓말이 된다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1060 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1060, currentSiteId: 'site_a' } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, endSiteId: 'site_a' },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1060, endSiteId: 'site_a' },
        ));

        expect(vehicleSitePatches()).toHaveLength(0);
    });
});

describe('onDriveLogDeleted — 중간 기록 삭제 후 재정합', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('중간 기록을 지우면 뒤 기록을 앞으로 당기고 차량 currentKm도 당겨진 최근 기록의 도착 km로 맞춘다', async () => {
        // A(100→150) [삭제된 R 150→180] C(180→230) → C는 A의 endKm(150)부터 재정합되어 150→200
        seedLogs(
            [
                { id: 'A', timestamp: d(5), startKm: 100, endKm: 150 },
                { id: 'C', timestamp: d(20), startKm: 180, endKm: 230 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 230 } }],
        );

        await (onDriveLogDeleted as unknown as Function)({
            data: {
                data: () => ({
                    organizationId: ORG, vehicleId: VEH, timestamp: d(10),
                    startKm: 150, endKm: 180, distance: 30,
                }),
            },
            params: { logId: 'R' },
        });

        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 150, endKm: 200 }); // 거리 50 보존
        const vehUpdates = db.__updates().filter((u: { col: string }) => u.col === 'vehicles');
        expect(vehUpdates).toHaveLength(1);
        expect(vehUpdates[0].patch).toEqual({ currentKm: 200 });
    });

    it('뒤 기록이 사진으로 확인한 기록이면 아예 건드리지 않는다 — 지워진 운행의 거리가 옮겨 붙지 않게', async () => {
        // A(100→150) [삭제된 R 150→180] C(180→230, 사진). C를 당기면 지워진 R의 거리가
        // C의 운전자·날짜 기록으로 재귀속된다(거리 50 → 80). 빈 구간은 빈 채로 둔다.
        db.__setDocs([
            { id: 'A', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(5), startKm: 100, endKm: 150 } },
            { id: 'C', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 180, endKm: 230, distance: 50, endKmSource: 'ocr' } },
            { id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 230 } },
        ]);

        await (onDriveLogDeleted as unknown as Function)({
            data: {
                data: () => ({
                    organizationId: ORG, vehicleId: VEH, timestamp: d(10),
                    startKm: 150, endKm: 180, distance: 30,
                }),
            },
            params: { logId: 'R' },
        });

        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 180, endKm: 230, distance: 50 });
        // 뒤 기록이 그대로이므로 차량 누적 km도 그대로다(마지막 기록의 도착이 안 움직였다)
        expect(db.__updates().filter((u: { col: string }) => u.col === 'vehicles')).toHaveLength(0);
    });

    it('여러 건을 한꺼번에 지워 재정합 대상이 커밋 전에 사라져도 다시 조회해 끝까지 맞춘다', async () => {
        // A(100→150) [삭제된 R 150→180] C(180→230) D(230→260) E(260→300).
        // R의 트리거가 C·D·E를 조회한 뒤, 커밋 직전에 D도 지워진다(같은 날 기록을 함께 지운 경우).
        // 배치가 NOT_FOUND로 통째로 실패하면 예전에는 Sentry 오류로 끝나고 아무것도 맞추지 않았다.
        seedLogs(
            [
                { id: 'A', timestamp: d(5), startKm: 100, endKm: 150 },
                { id: 'C', timestamp: d(20), startKm: 180, endKm: 230 },
                { id: 'D', timestamp: d(22), startKm: 230, endKm: 260 },
                { id: 'E', timestamp: d(25), startKm: 260, endKm: 300 },
            ],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 300 } }],
        );
        db.__setBeforeCommit((commitNo: number) => {
            if (commitNo === 1) db.__remove('driveLogs', 'D');
        });
        (captureError as jest.Mock).mockClear();

        await (onDriveLogDeleted as unknown as Function)({
            data: {
                data: () => ({
                    organizationId: ORG, vehicleId: VEH, timestamp: d(10),
                    startKm: 150, endKm: 180, distance: 30,
                }),
            },
            params: { logId: 'R' },
        });

        expect(captureError).not.toHaveBeenCalled();
        expect(db.__commits()).toBe(2); // 실패한 1회 + 다시 조회한 1회
        // D가 빠진 상태로 다시 계산한다 — C는 A에, E는 C에 이어진다(각 거리 보존)
        expect(db.__get('driveLogs', 'C')).toMatchObject({ startKm: 150, endKm: 200 });
        expect(db.__get('driveLogs', 'E')).toMatchObject({ startKm: 200, endKm: 240 });
        const vehUpdates = db.__updates().filter((u: { col: string }) => u.col === 'vehicles');
        expect(vehUpdates.at(-1)?.patch).toEqual({ currentKm: 240 });
    });

    it('재정합이 끝내 실패해도 지운 기록은 통계에서 뺀다', async () => {
        // 매 커밋마다 뒤 기록이 하나씩 사라지는 극단적인 경우 — 재시도 상한을 넘으면 오류로 남기되,
        // 이미 지워진 기록이 통계에 영영 남지는 않아야 한다(이 트리거는 재시도하지 않는다).
        seedLogs([
            { id: 'A', timestamp: d(5), startKm: 100, endKm: 150 },
            { id: 'C', timestamp: d(20), startKm: 180, endKm: 230 },
            { id: 'D', timestamp: d(22), startKm: 230, endKm: 260 },
            { id: 'E', timestamp: d(25), startKm: 260, endKm: 300 },
        ]);
        const vanishing = ['C', 'D', 'E'];
        db.__setBeforeCommit((commitNo: number) => {
            db.__remove('driveLogs', vanishing[commitNo - 1]);
        });
        (captureError as jest.Mock).mockClear();
        (handleStatsOnDelete as jest.Mock).mockClear();

        const deleted = {
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 150, endKm: 180, distance: 30,
        };
        await (onDriveLogDeleted as unknown as Function)({ data: { data: () => deleted }, params: { logId: 'R' } });

        expect(db.__commits()).toBe(3); // 처음 1회 + 재시도 2회에서 멈춘다
        expect(captureError).toHaveBeenCalledWith(
            expect.objectContaining({ code: 5 }),
            expect.objectContaining({ context: 'onDriveLogDeleted' }),
        );
        expect(handleStatsOnDelete).toHaveBeenCalledWith(ORG, expect.objectContaining(deleted));
    });
});

describe('직전 운행 비고(lastDriveNote) 갱신', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeEvent = (data: Record<string, unknown>) => ({
        data: { data: () => data },
        params: { logId: 'R' },
    });
    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'B') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });
    const notePatches = () => db.__updates()
        .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'lastDriveNote' in u.patch)
        .map((u: { patch: Record<string, unknown> }) => u.patch);

    it('최신 기록의 비고를 차량에 싣는다 — 다음 사람이 차를 가지러 가기 전에 읽는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
            notes: '  타워 3층 B-12  ', driverName: '홍길동',
        }));

        expect(notePatches()).toEqual([
            { lastDriveNote: '타워 3층 B-12', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(20) },
        ]);
    });

    it('비고 없는 운행은 차량 문서를 건드리지 않는다', async () => {
        // 대부분의 운행에는 비고가 없다. 여기서 조기 반환하지 않으면 운행마다 쓰기가 하나씩 는다.
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, notes: '   ',
        }));

        expect(notePatches()).toHaveLength(0);
    });

    it('비고를 지운 수정은 차량의 비고도 지운다 — 낡은 주차 위치가 남으면 사람을 엉뚱한 곳으로 보낸다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, lastDriveNote: '타워 3층 B-12', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(20) } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, notes: '타워 3층 B-12' },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, notes: '' },
        ));

        expect(notePatches()).toEqual([
            { lastDriveNote: { __delete: true }, lastDriveNoteBy: { __delete: true }, lastDriveNoteAt: d(20) },
        ]);
        // 시각은 남는다 — 더 오래된 운행이 뒤늦게 저장되며 지워진 비고를 되살리는 것을 막는 근거다.
        const veh = db.__get('vehicles', VEH) as Record<string, unknown>;
        expect(veh.lastDriveNote).toBeUndefined();
        expect(veh.lastDriveNoteAt).toEqual(d(20));
    });

    it('소급 입력은 비고를 싣지 않는다 — 그 뒤로 차가 몇 번 더 움직였을 수 있다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(15), startKm: 60200, endKm: 60250 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 60250 } }],
        );

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(10),
            startKm: 60123, endKm: 60200, distance: 77, isRetroactive: true,
            notes: '타워 3층 B-12', driverName: '홍길동',
        }));

        expect(notePatches()).toHaveLength(0);
    });

    it('더 최신 비고가 이미 있으면 과거 운행이 덮지 않는다', async () => {
        // 뒤에 다른 기록이 없어 소급으로 판정되지 않는 경로 — 신선도 가드만이 막는다.
        seedLogs(
            [],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000, lastDriveNote: '지하 2층', lastDriveNoteAt: d(21) } }],
        );

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, notes: '타워 3층 B-12',
        }));

        expect(notePatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ lastDriveNote: '지하 2층' });
    });

    it('다른 기관의 차량은 건드리지 않는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: 'other-org', currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, notes: '타워 3층 B-12',
        }));

        expect(notePatches()).toHaveLength(0);
    });

    it('아주 긴 비고는 잘라 담는다 — 전문은 운행일지에 그대로 남는다', async () => {
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50, notes: '가'.repeat(400),
        }));

        expect((notePatches()[0].lastDriveNote as string).length).toBe(300);
    });

    it('비고 갱신이 터져도 차량 누적 km 갱신은 그대로 진행된다', async () => {
        // 두 트리거는 retry: false라 표시용 실패가 바깥으로 올라가면 회계가 통째로 유실된다.
        const explodingTimestamp = { toDate: () => { throw new Error('UNAVAILABLE'); } };
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1060 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, lastDriveNoteAt: explodingTimestamp } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1060, notes: '타워 3층 B-12' },
        ));

        expect(notePatches()).toHaveLength(0);
        const kmPatches = db.__updates()
            .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch)
            .map((u: { patch: Record<string, unknown> }) => u.patch);
        expect(kmPatches).toEqual([{ currentKm: 1060 }]);
    });
});

describe('직전 운행 비고 — 시각·수명 가드', () => {
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeEvent = (data: Record<string, unknown>) => ({
        data: { data: () => data },
        params: { logId: 'R' },
    });
    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'B') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });
    const notePatches = () => db.__updates()
        .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'lastDriveNote' in u.patch)
        .map((u: { patch: Record<string, unknown> }) => u.patch);

    it('같은 비고를 매일 적어도 시각은 따라온다 — 안 그러면 2주 뒤 조용히 사라진다', () => {
        // 고정 주차면을 쓰는 기관의 실제 사용 패턴이다. 내용만 보고 건너뛰면 lastDriveNoteAt이
        // 첫날에 멈추고, 화면의 14일 컷은 이 시각만 보므로 매일 적는데도 카드에서 비고가 사라진다.
        seedLogs([], [{
            id: VEH, col: 'vehicles',
            data: { organizationId: ORG, currentKm: 1000, lastDriveNote: '타워 3층 B-12', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(19) },
        }]);

        return (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
            notes: '타워 3층 B-12', driverName: '홍길동',
        })).then(() => {
            expect(notePatches()).toEqual([
                { lastDriveNote: '타워 3층 B-12', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(20) },
            ]);
        });
    });

    it('같은 이벤트가 다시 전달되면(내용·시각 모두 동일) 쓰지 않는다', async () => {
        seedLogs([], [{
            id: VEH, col: 'vehicles',
            data: { organizationId: ORG, currentKm: 1000, lastDriveNote: '타워 3층 B-12', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(20) },
        }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20),
            startKm: 1000, endKm: 1050, distance: 50,
            notes: '타워 3층 B-12', driverName: '홍길동',
        }));

        expect(notePatches()).toHaveLength(0);
    });

    it('비고와 무관한 수정은 차량 문서를 읽지도 쓰지도 않는다', async () => {
        seedLogs(
            [{ id: 'B', timestamp: d(20), startKm: 1000, endKm: 1050 }],
            [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1050, lastDriveNote: '타워 3층 B-12', lastDriveNoteAt: d(20) } }],
        );

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, notes: '타워 3층 B-12', destination: '시청' },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, notes: '타워 3층 B-12', destination: '구청' },
        ));

        expect(notePatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ lastDriveNote: '타워 3층 B-12' });
    });

    it('도착 시각을 미래로 적어도 저장되는 시각은 지금을 넘지 않는다', async () => {
        // ts는 사용자 입력에서 만들어진다. 미래 값을 그대로 저장하면 신선도 가드가 스스로
        // 잠겨, 그날 실제로 적힌 뒤 운행의 비고들이 조용히 무시된다.
        const future = new Date(Date.now() + 60 * 60 * 1000);
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: future,
            startKm: 1000, endKm: 1050, distance: 50, notes: '타워 3층 B-12',
        }));

        const saved = notePatches()[0].lastDriveNoteAt as Date;
        expect(saved.getTime()).toBeLessThanOrEqual(Date.now());
        expect(saved.getTime()).toBeLessThan(future.getTime());
    });

    it('보존 기한 밖 기록은 비고를 되살리지 않는다 — 복원 스크립트가 이 트리거를 깨운다', async () => {
        // scripts/restoreArchivedLogs.ts의 batch.set이 onDriveLogCreated를 깨운다. 거르지 않으면
        // 3년 전에 적은 비고가 살아 있는 차량 문서로 돌아온다(화면에는 14일 컷에 걸려 안 보인다).
        seedLogs([], [{ id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } }]);

        await (onDriveLogCreated as unknown as Function)(makeEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: new Date(2020, 0, 1),
            startKm: 1000, endKm: 1050, distance: 50, notes: '3년 전 주차 위치',
        }));

        expect(notePatches()).toHaveLength(0);
    });

    it('일지를 지우면 그 일지가 남긴 비고 사본도 함께 지운다', async () => {
        // 원본만 지우고 사본이 남으면 지울 수 있는 사람이 아무도 없다(관리자 수정 경로 없음).
        seedLogs([], [{
            id: VEH, col: 'vehicles',
            data: { organizationId: ORG, currentKm: 1050, lastDriveNote: '이용자 성함이 섞인 비고', lastDriveNoteBy: '홍길동', lastDriveNoteAt: d(20) },
        }]);

        await (onDriveLogDeleted as unknown as Function)({
            data: { data: () => ({ organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, distance: 50 }) },
            params: { logId: 'R' },
        });

        expect(db.__get('vehicles', VEH)?.lastDriveNote).toBeUndefined();
    });

    it('다른 일지가 이미 덮어쓴 뒤에는 삭제가 남의 비고를 지우지 않는다', async () => {
        seedLogs([], [{
            id: VEH, col: 'vehicles',
            data: { organizationId: ORG, currentKm: 1050, lastDriveNote: '나중 운행의 비고', lastDriveNoteAt: d(21) },
        }]);

        await (onDriveLogDeleted as unknown as Function)({
            data: { data: () => ({ organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, distance: 50 }) },
            params: { logId: 'R' },
        });

        expect(db.__get('vehicles', VEH)).toMatchObject({ lastDriveNote: '나중 운행의 비고' });
    });
});

describe('차량 누적 km — 다른 기관 차량 차단 (수정·삭제 경로)', () => {
    // Rules는 운행일지 생성 때 vehicleId의 소속을 보지 않고, 기관관리자는 수정 때 vehicleId를
    // 바꿀 수 있다. 다른 기관 차량의 문서 ID만 알면 자기 기관 일지를 그 ID로 만든 뒤 endKm을
    // 고치거나(직원) 지워서(관리자) 그 차량의 currentKm을 움직일 수 있었다.
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation();
        jest.spyOn(console, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const makeUpdateEvent = (before: Record<string, unknown>, after: Record<string, unknown>, id = 'X') => ({
        data: {
            before: { data: () => before },
            after: { data: () => after, ref: db.collection('driveLogs').doc(id) },
        },
        params: { logId: id },
    });
    const makeDeleteEvent = (data: Record<string, unknown>, id = 'X') => ({
        data: { data: () => data },
        params: { logId: id },
    });
    const vehicleKmPatches = () => db.__updates()
        .filter((u: { col: string; patch: Record<string, unknown> }) => u.col === 'vehicles' && 'currentKm' in u.patch);
    // 트리거가 돌 때 저장소에 남아 있는 운행일지까지 함께 심는다 — 최근 기록 조회가 값을 찾아도
    // 차량 소속 검사에서 막히는지를 봐야 한다
    const seedVehicle = (organizationId: string, currentKm: number, logs: SeedLog[] = []) =>
        seedLogs(logs, [{ id: VEH, col: 'vehicles', data: { organizationId, currentKm } }]);

    it('수정으로 endKm을 바꿔도 다른 기관 차량의 currentKm은 늘리지 않는다', async () => {
        seedVehicle('other-org', 50000, [{ id: 'X', timestamp: d(20), startKm: 1000, endKm: 9000 }]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 9000 },
        ));

        expect(vehicleKmPatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 50000 });
    });

    it('이전 endKm이 없던 수정도 다른 기관 차량의 currentKm을 덮어쓰지 않는다', async () => {
        seedVehicle('other-org', 50000, [{ id: 'X', timestamp: d(20), startKm: 1000, endKm: 1 }]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1 },
        ));

        expect(vehicleKmPatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 50000 });
    });

    it('최신 기록을 지워도 다른 기관 차량의 currentKm은 줄이지 않는다', async () => {
        seedVehicle('other-org', 50000, [{ id: 'A', timestamp: d(5), startKm: 0, endKm: 10 }]);

        await (onDriveLogDeleted as unknown as Function)(makeDeleteEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 0, endKm: 40000, distance: 40000,
        }));

        expect(vehicleKmPatches()).toHaveLength(0);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 50000 });
    });

    it('차량 문서가 없으면 쓰지 않고 건너뛴다', async () => {
        seedLogs([]);

        await (onDriveLogDeleted as unknown as Function)(makeDeleteEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(vehicleKmPatches()).toHaveLength(0);
        expect(handleStatsOnDelete).toHaveBeenCalled();
    });

    // 대조군 — 같은 기관 차량은 예전처럼 갱신된다
    it('같은 기관 차량은 수정한 최근 기록의 도착 km로 currentKm을 맞춘다', async () => {
        seedVehicle(ORG, 1050, [{ id: 'X', timestamp: d(20), startKm: 1000, endKm: 1080 }]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1080 },
        ));

        expect(vehicleKmPatches().map((u: { patch: Record<string, unknown> }) => u.patch)).toEqual([{ currentKm: 1080 }]);
        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 1080 });
    });

    it('같은 기관 차량은 이전 endKm이 없던 수정에서도 도착 km로 맞춘다', async () => {
        seedVehicle(ORG, 900, [{ id: 'X', timestamp: d(20), startKm: 1000, endKm: 1050 }]);

        await (onDriveLogUpdated as unknown as Function)(makeUpdateEvent(
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000 },
            { organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050 },
        ));

        expect(vehicleKmPatches().map((u: { patch: Record<string, unknown> }) => u.patch)).toEqual([{ currentKm: 1050 }]);
    });

    it('같은 기관 차량은 최신 기록 삭제 시 앞 기록의 도착 km로 돌아간다', async () => {
        // 앞 기록(A)은 990에서 끝났고 지운 기록은 1000에서 출발했다 — 빈 구간이 있어도 남은
        // 기록 중 최근 것(A)을 따른다
        seedVehicle(ORG, 1050, [{ id: 'A', timestamp: d(10), startKm: 950, endKm: 990 }]);

        await (onDriveLogDeleted as unknown as Function)(makeDeleteEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(vehicleKmPatches().map((u: { patch: Record<string, unknown> }) => u.patch)).toEqual([{ currentKm: 990 }]);
    });

    it('마지막 남은 기록을 지우면 그 기록의 출발 km로 돌아간다', async () => {
        seedVehicle(ORG, 1050);

        await (onDriveLogDeleted as unknown as Function)(makeDeleteEvent({
            organizationId: ORG, vehicleId: VEH, timestamp: d(20), startKm: 1000, endKm: 1050, distance: 50,
        }));

        expect(vehicleKmPatches().map((u: { patch: Record<string, unknown> }) => u.patch)).toEqual([{ currentKm: 1000 }]);
    });

    it('다른 기관이 같은 차량 ID로 남긴 기록은 최근 기록으로 치지 않는다', async () => {
        // 다른 기관 일지(endKm 9000)가 더 최근이어도 우리 기관 기록만 본다
        db.__setDocs([
            { id: 'A', col: 'driveLogs', data: { organizationId: ORG, vehicleId: VEH, timestamp: d(10), startKm: 1000, endKm: 1050 } },
            { id: 'Z', col: 'driveLogs', data: { organizationId: 'other-org', vehicleId: VEH, timestamp: d(25), startKm: 0, endKm: 9000 } },
            { id: VEH, col: 'vehicles', data: { organizationId: ORG, currentKm: 1000 } },
        ]);

        await (onDriveLogCreated as unknown as Function)({
            data: { data: () => ({ organizationId: ORG, vehicleId: VEH, timestamp: d(10), startKm: 1000, endKm: 1050, distance: 50 }) },
            params: { logId: 'A' },
        });

        expect(db.__get('vehicles', VEH)).toMatchObject({ currentKm: 1050 });
    });
});
