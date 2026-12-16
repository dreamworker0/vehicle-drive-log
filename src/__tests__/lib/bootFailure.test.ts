import { describe, it, expect, vi, afterEach } from 'vitest';
import { detectBootFailureCause, bootFailureMarkup } from '../../lib/bootFailure';

/** 배포된 index.html과 같은 모양 — 시작 모듈 태그만 의미가 있다 */
const indexHtml = (entry: string) =>
    `<!doctype html><html><head><script src="/theme-init.js"></script>`
    + `<script type="module" crossorigin src="${entry}"></script></head><body><div id="root"></div></body></html>`;

const CURRENT = `${location.origin}/assets/index-OLD111.js`;

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
    const fn = vi.fn(impl);
    vi.stubGlobal('fetch', fn);
    return fn;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('detectBootFailureCause', () => {
    it('서버의 시작 파일이 지금 것과 다르면 새 버전이다', async () => {
        mockFetch(async () => new Response(indexHtml('/assets/index-NEW222.js')));
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('new-version');
    });

    it('시작 파일이 같으면 원인을 가리지 못한다', async () => {
        mockFetch(async () => new Response(indexHtml('/assets/index-OLD111.js')));
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('unknown');
    });

    it('서비스 워커 프리캐시를 피하도록 쿼리를 붙이고 캐시를 쓰지 않는다', async () => {
        const fn = mockFetch(async () => new Response(indexHtml('/assets/index-OLD111.js')));
        await detectBootFailureCause(CURRENT);
        const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/^\/index\.html\?boot-check=\d+$/);
        expect(init.cache).toBe('no-store');
    });

    it('index.html을 받지 못하면 연결 문제다', async () => {
        mockFetch(async () => { throw new TypeError('Failed to fetch'); });
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('offline');
    });

    it('브라우저가 오프라인이라고 알리면 묻지 않고 연결 문제로 본다', async () => {
        const fn = mockFetch(async () => new Response(indexHtml('/assets/index-NEW222.js')));
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValueOnce(false);
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('offline');
        expect(fn).not.toHaveBeenCalled();
    });

    it('서버가 오류로 답하거나 시작 태그가 없으면 가리지 못한다', async () => {
        mockFetch(async () => new Response('busy', { status: 503 }));
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('unknown');
        mockFetch(async () => new Response('<html></html>'));
        await expect(detectBootFailureCause(CURRENT)).resolves.toBe('unknown');
    });

    it('응답이 늦으면 기다리지 않고 연결 문제로 본다', async () => {
        vi.useFakeTimers();
        mockFetch((_url, init) => new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }));
        const result = detectBootFailureCause(CURRENT, 3000);
        await vi.advanceTimersByTimeAsync(3000);
        await expect(result).resolves.toBe('offline');
    });
});

describe('bootFailureMarkup', () => {
    it('새 버전이면 오류가 아니라 업데이트 안내로 보인다', () => {
        const html = bootFailureMarkup('new-version');
        expect(html).toContain('새 버전이 나왔어요');
        expect(html).toContain('>업데이트</button>');
        expect(html).not.toContain('못했습니다');
    });

    it('연결 문제면 연결 확인을 안내한다', () => {
        const html = bootFailureMarkup('offline');
        expect(html).toContain('인터넷에 연결되어 있지 않아요');
        expect(html).toContain('>다시 시도</button>');
    });

    it('가리지 못하면 예전 문구를 그대로 쓴다 (e2e boot-failure가 보는 문구)', () => {
        const html = bootFailureMarkup('unknown');
        expect(html).toContain('앱을 불러오지 못했습니다');
        expect(html).toContain('>다시 시도</button>');
        expect(html).toContain('id="boot-retry"');
    });
});
