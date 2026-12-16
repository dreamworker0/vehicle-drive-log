import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const HINT_KEY = 'vdl:returning-visitor';
const COOKIE = 'vdl_seen';
const LOGOUT_KEY = 'vdl:intentional-logout';
const LOSS_KEY = 'vdl:session-loss';
const LAST_SEEN = 'vdl_last';
const RECOVERY_KEY = 'vdl:auth-recovery-at';

/**
 * 모듈을 새로 들여온다.
 *
 * 두 가지 이유로 필요하다.
 *   ① 의도적 로그아웃 표시는 모듈 변수 + localStorage 두 겹이라, resetModules 없이는 앞
 *      테스트의 표시가 10초 창 안에서 그대로 살아 있다.
 *   ② 부팅 스냅숏이 **모듈 평가 시점에** 찍힌다. 그래서 저장소·쿠키 준비는 반드시 load()
 *      **앞**에서 해야 한다 — 이 순서가 곧 프로덕션의 순서다(부팅 → Firebase 초기화).
 */
async function load() {
    vi.resetModules();
    return import('@/lib/sessionBoot');
}

/** 증거 수집이 비동기라 기록은 마이크로태스크 뒤에 남는다. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const setCookieMark = () => { document.cookie = `${COOKIE}=1; Path=/`; };
const hasCookieMark = () => document.cookie.split('; ').includes(`${COOKIE}=1`);

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.cookie = `${COOKIE}=; Max-Age=0; Path=/`;
    document.cookie = `${LAST_SEEN}=; Max-Age=0; Path=/`;
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('sessionBoot — 재방문 표식', () => {
    it('저장소와 쿠키 두 곳에 함께 남기고 함께 지운다', async () => {
        const { readReturningHint, writeReturningHint } = await load();

        writeReturningHint(true);
        expect(readReturningHint()).toBe(true);
        expect(hasCookieMark()).toBe(true);

        writeReturningHint(false);
        expect(localStorage.getItem(HINT_KEY)).toBeNull();
        expect(hasCookieMark()).toBe(false);
    });

    it('clearSessionMarkers도 두 곳을 함께 지운다 (앱이 이미 보고한 종료의 뒤처리)', async () => {
        const { writeReturningHint, clearSessionMarkers } = await load();

        writeReturningHint(true);
        clearSessionMarkers();

        expect(localStorage.getItem(HINT_KEY)).toBeNull();
        expect(hasCookieMark()).toBe(false);
    });
});

describe('sessionBoot — 의도적 로그아웃 표식', () => {
    it('다른 탭이 볼 수 있도록 스토리지에도 남긴다 (한 탭의 로그아웃이 다른 탭을 끌고 간다)', async () => {
        const { markIntentionalLogout, wasIntentionalLogout } = await load();

        markIntentionalLogout();

        expect(localStorage.getItem(LOGOUT_KEY)).not.toBeNull();
        expect(wasIntentionalLogout()).toBe(true);
    });

    it('창을 벗어난 옛 표시는 무시한다 (나중의 진짜 세션 소멸을 덮지 않게)', async () => {
        localStorage.setItem(LOGOUT_KEY, String(Date.now() - 60_000));
        const { wasIntentionalLogout } = await load();

        expect(wasIntentionalLogout()).toBe(false);
    });
});

describe('sessionBoot — 세션 소실 증거', () => {
    it('로그인한 적 없는 브라우저에서는 아무것도 적지 않는다 (첫 방문은 소실이 아니다)', async () => {
        const { noteUnauthenticatedBoot } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(localStorage.getItem(LOSS_KEY)).toBeNull();
    });

    it('사용자가 스스로 로그아웃한 직후에는 적지 않는다 (정상 경로를 오탐하지 않는다)', async () => {
        localStorage.setItem(HINT_KEY, '1');
        setCookieMark();
        localStorage.setItem(LOGOUT_KEY, String(Date.now()));
        const { noteUnauthenticatedBoot } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(localStorage.getItem(LOSS_KEY)).toBeNull();
    });

    it('로그인한 적 있는데 세션이 없으면 증거를 적는다', async () => {
        localStorage.setItem(HINT_KEY, '1');
        setCookieMark();
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        const evidence = takePendingSessionLoss();
        expect(evidence).not.toBeNull();
        expect(evidence!.returningHint).toBe(true);
        expect(evidence!.cookieMark).toBe(true);
    });

    /**
     * 이 계측을 만든 이유 자체다 — 휴대폰의 저장소 축출은 localStorage와 IndexedDB를 함께
     * 비우므로 재방문 힌트도 사라진다. 쿠키가 없으면 이 부팅은 "처음 온 사람"과 구분되지
     * 않아, 정작 보고 싶은 사건만 관측하지 못한다.
     */
    it('저장소가 통째로 비워져도 쿠키가 남아 있으면 보고한다', async () => {
        setCookieMark(); // localStorage는 비어 있다 — 힌트도 앱 키도 없다
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        const evidence = takePendingSessionLoss();
        expect(evidence).not.toBeNull();
        expect(evidence!.returningHint).toBe(false);
        expect(evidence!.cookieMark).toBe(true);
        // 힌트를 세지 않으므로 0이 "localStorage가 비워졌다"를 뜻할 수 있다
        expect(evidence!.appKeys).toBe(0);
    });

    it('앱 키 개수에 재방문 힌트는 세지 않는다 (0이 의미를 갖게)', async () => {
        localStorage.setItem(HINT_KEY, '1');
        localStorage.setItem('tmap_geo_cache_v1', '[]');
        localStorage.setItem('preferred-nav-app', 'tmap');
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(takePendingSessionLoss()!.appKeys).toBe(2);
    });

    /**
     * 스냅숏을 모듈 평가 시점에 찍는 이유. 프로덕션에서 Firebase Auth는 초기화 중에
     * 1순위가 아닌 저장소의 세션 키를 지운다 — 그 뒤에 읽으면 이 값이 언제나 false로 굳는다.
     */
    it('예전 빌드가 localStorage에 남긴 세션 사본을 부팅 시점 기준으로 본다', async () => {
        localStorage.setItem(HINT_KEY, '1');
        localStorage.setItem('firebase:authUser:key:[DEFAULT]', '{}');
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        // Firebase가 초기화 중에 지우는 것을 흉내낸다 — 스냅숏은 이미 찍혔어야 한다
        localStorage.removeItem('firebase:authUser:key:[DEFAULT]');

        await noteUnauthenticatedBoot();
        await flush();

        expect(takePendingSessionLoss()!.legacyLocalCopy).toBe(true);
    });

    /**
     * sentryScrub은 허용 목록에 없는 **문자열을** 통째로 지운다(자유 입력 유출 차단).
     * 증거에 문자열을 실으면 Sentry에 `[redacted string(n)]`으로만 도착한다.
     */
    it('증거에 문자열을 싣지 않는다 (Sentry 스크러빙에 지워지지 않게)', async () => {
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        const evidence = takePendingSessionLoss()!;
        const stringFields = Object.entries(evidence)
            .filter(([, value]) => typeof value === 'string')
            .map(([key]) => key);
        expect(stringFields).toEqual([]);
    });

    it('보고한 뒤 표식을 내린다 — 같은 건이 부팅마다 반복 보고되지 않게', async () => {
        localStorage.setItem(HINT_KEY, '1');
        setCookieMark();
        const { noteUnauthenticatedBoot } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(localStorage.getItem(HINT_KEY)).toBeNull();
        expect(hasCookieMark()).toBe(false);
    });

    it('꺼낸 증거는 지운다 — 같은 건이 다음 로그인마다 반복 보고되지 않게', async () => {
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(takePendingSessionLoss()).not.toBeNull();
        expect(takePendingSessionLoss()).toBeNull();
        expect(localStorage.getItem(LOSS_KEY)).toBeNull();
    });

    it('깨진 기록은 null로 돌려준다 (부팅을 깨뜨리지 않는다)', async () => {
        const { takePendingSessionLoss } = await load();

        localStorage.setItem(LOSS_KEY, '{not json');

        expect(takePendingSessionLoss()).toBeNull();
    });

    it('저장소가 막혀 있어도 부팅을 막지 않는다', async () => {
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot } = await load();

        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
        await flush();

        setItem.mockRestore();
    });
});


const DAY_MS = 86_400_000;

/** Firebase Auth가 세션을 두는 IndexedDB를 흉내낸다 (@firebase/auth와 같은 이름·키 경로) */
async function seedAuthStore(keys: string[]): Promise<IDBFactory> {
    const factory = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
        const req = factory.open('firebaseLocalStorageDb', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' }); };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('firebaseLocalStorage', 'readwrite');
            for (const key of keys) tx.objectStore('firebaseLocalStorage').put({ fbase_key: key, value: {} });
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    });
    return factory;
}

const AUTH_USER_KEY = 'firebase:authUser:test-key:[DEFAULT]';

describe('sessionBoot — Auth 저장소 직접 확인 (6F)', () => {
    it('저장소에 로그인 정보가 남아 있으면 찾는다', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY, 'firebase:persistence:x']));
        const { probeAuthStore } = await load();

        await expect(probeAuthStore()).resolves.toEqual({ hasUser: true, timedOut: false });
    });

    it('로그인 정보가 없으면 false', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore(['firebase:persistence:x']));
        const { probeAuthStore } = await load();

        await expect(probeAuthStore()).resolves.toEqual({ hasUser: false, timedOut: false });
    });

    it('DB가 없으면 false이고, 확인하느라 DB를 만들지 않는다 (SDK가 빈 DB를 만나지 않게)', async () => {
        const factory = new IDBFactory();
        vi.stubGlobal('indexedDB', factory);
        const { probeAuthStore } = await load();

        await expect(probeAuthStore()).resolves.toEqual({ hasUser: false, timedOut: false });
        const names = (await factory.databases()).map((d) => d.name);
        expect(names).not.toContain('firebaseLocalStorageDb');
    });

    it('응답이 없으면 시간 초과로 끝낸다 (로그인 화면을 붙잡지 않는다)', async () => {
        vi.stubGlobal('indexedDB', { open: () => ({}) });
        const { probeAuthStore } = await load();

        await expect(probeAuthStore(10)).resolves.toEqual({ hasUser: null, timedOut: true });
    });

    it('IndexedDB가 없는 환경이면 null', async () => {
        vi.stubGlobal('indexedDB', undefined);
        const { probeAuthStore } = await load();

        await expect(probeAuthStore()).resolves.toEqual({ hasUser: null, timedOut: false });
    });
});

describe('sessionBoot — 못 읽은 세션 자동 복구 (6F)', () => {
    it('세션이 저장소에 남아 있으면 다시 불러오라고 하고, 표식은 남긴다', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        setCookieMark();
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(true);

        // 다시 불러온 부팅도 "세션이 있었어야 하는 기기"로 판정돼야 한다
        expect(localStorage.getItem(HINT_KEY)).toBe('1');
        expect(hasCookieMark()).toBe(true);
        expect(sessionStorage.getItem(RECOVERY_KEY)).not.toBeNull();
        const evidence = takePendingSessionLoss()!;
        expect(evidence.recoveryReload).toBe(true);
        expect(evidence.authStoreHasUser).toBe(true);
    });

    it('방금 복구를 시도했으면 되풀이하지 않고 실패로 기록한다 (무한 새로고침 방지)', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        sessionStorage.setItem(RECOVERY_KEY, String(Date.now() - 2_000));
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
        await flush();

        expect(localStorage.getItem(HINT_KEY)).toBeNull();
        const evidence = takePendingSessionLoss()!;
        expect(evidence.recoveryReload).toBe(false);
        expect(evidence.afterRecoveryReload).toBe(true);
    });

    it('오래전 복구 표시는 무시한다', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        sessionStorage.setItem(RECOVERY_KEY, String(Date.now() - 10 * 60_000));
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(true);
    });

    it('세션이 정말 없으면 다시 불러오지 않는다 (지워졌거나 서버가 끊은 세션)', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([]));
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
        await flush();

        const evidence = takePendingSessionLoss()!;
        expect(evidence.authStoreHasUser).toBe(false);
        expect(evidence.recoveryReload).toBe(false);
    });

    it('처음 온 사람은 저장소를 확인하지도 않는다 (로그인 화면을 늦추지 않게)', async () => {
        const open = vi.fn();
        vi.stubGlobal('indexedDB', { open });
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
        expect(open).not.toHaveBeenCalled();
    });

    it('익명 세션으로 부팅했으면 다시 불러오지 않는다 (SDK가 저장소를 읽은 것이다)', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot({ anonymousSession: true })).resolves.toBe(false);
    });

    it('스스로 로그아웃한 직후에는 다시 불러오지 않는다', async () => {
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        localStorage.setItem(LOGOUT_KEY, String(Date.now()));
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
    });
});

describe('sessionBoot — 증거 수집이 멈춰도 부팅은 멈추지 않는다', () => {
    const hang = () => new Promise<never>(() => { /* 응답 없음 */ });

    it('세션이 없을 때 로그인 화면은 증거 수집을 기다리지 않는다', async () => {
        vi.stubGlobal('navigator', { ...navigator, storage: { persisted: hang, estimate: hang } });
        vi.stubGlobal('indexedDB', await seedAuthStore([]));
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(false);
    });

    it('자동 복구도 잠깐만 기다리고 다시 불러온다', async () => {
        vi.stubGlobal('navigator', { ...navigator, storage: { persisted: hang, estimate: hang } });
        vi.stubGlobal('indexedDB', await seedAuthStore([AUTH_USER_KEY]));
        localStorage.setItem(HINT_KEY, '1');
        const { noteUnauthenticatedBoot } = await load();

        await expect(noteUnauthenticatedBoot()).resolves.toBe(true);
    });
});

describe('sessionBoot — 마지막 사용일 (6F)', () => {
    it('로그인 부팅마다 쿠키에 오늘 날짜를 남기고, 표식과 함께 지운다', async () => {
        const { writeReturningHint } = await load();

        writeReturningHint(true);
        expect(document.cookie).toContain(`${LAST_SEEN}=${Math.floor(Date.now() / DAY_MS)}`);

        writeReturningHint(false);
        expect(document.cookie).not.toContain(`${LAST_SEEN}=`);
    });

    it('세션 없이 부팅하면 마지막 사용일로부터 지난 일수를 증거에 싣는다', async () => {
        setCookieMark();
        document.cookie = `${LAST_SEEN}=${Math.floor(Date.now() / DAY_MS) - 3}; Path=/`;
        const { noteUnauthenticatedBoot, takePendingSessionLoss } = await load();

        await noteUnauthenticatedBoot();
        await flush();

        expect(takePendingSessionLoss()!.daysSinceLastSeen).toBe(3);
    });
});

describe('sessionBoot — 저장소 보존 요청', () => {
    it('보존 상태가 아니면 요청한다', async () => {
        const persist = vi.fn().mockResolvedValue(true);
        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 Chrome/159.0', storage: { persisted: vi.fn().mockResolvedValue(false), persist } });
        const { requestPersistentStorage } = await load();

        await requestPersistentStorage();
        expect(persist).toHaveBeenCalledTimes(1);
    });

    it('이미 보존 상태면 다시 요청하지 않는다', async () => {
        const persist = vi.fn();
        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 Chrome/159.0', storage: { persisted: vi.fn().mockResolvedValue(true), persist } });
        const { requestPersistentStorage } = await load();

        await requestPersistentStorage();
        expect(persist).not.toHaveBeenCalled();
    });

    it('파이어폭스는 권한 창을 띄우므로 요청하지 않는다', async () => {
        const persist = vi.fn();
        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 Firefox/140.0', storage: { persisted: vi.fn().mockResolvedValue(false), persist } });
        const { requestPersistentStorage } = await load();

        await requestPersistentStorage();
        expect(persist).not.toHaveBeenCalled();
    });

    it('거부·미지원이어도 던지지 않는다', async () => {
        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 Chrome/159.0', storage: { persisted: vi.fn().mockRejectedValue(new Error('x')), persist: vi.fn() } });
        const { requestPersistentStorage } = await load();

        await expect(requestPersistentStorage()).resolves.toBeUndefined();
    });
});
