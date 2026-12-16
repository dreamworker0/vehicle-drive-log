/**
 * bootFailure — 앱 시작(엔트리 청크 로드)이 실패했을 때 원인을 가린다
 *
 * ## 왜 필요한가
 * 시작 실패는 대부분 **배포** 때문이다. 브라우저에 남은 옛 시작 화면이 배포로 지워진 파일을
 * 부르면 앱이 아예 그려지지 않는다. 그런데 회선이 끊겨도 같은 오류 원문("Failed to fetch
 * dynamically imported module")이 와서, 화면이 "앱을 불러오지 못했습니다"라는 오류처럼
 * 보였다 — 업데이트를 했을 뿐인데 고장 난 것처럼 읽혔다(2026-12-16 운영자 지적).
 *
 * 오류 원문으로는 못 가르므로 **서버의 최신 index.html을 직접 받아** 그 안의 시작 파일이
 * 지금 돌고 있는 것과 다른지 본다. 다르면 새 버전이 나온 것이다.
 *
 * 받을 때 주소에 쿼리를 붙인다 — 서비스 워커의 프리캐시가 `/index.html`을 옛것으로 내주지
 * 않게 하려는 것이다(프리캐시는 쿼리가 다른 주소를 같은 항목으로 보지 않는다).
 */

export type BootFailureCause = 'new-version' | 'offline' | 'unknown';

/** 최신 index.html을 기다리는 최대 시간 — 그동안은 "로딩 중" 화면이 남는다 */
const CHECK_TIMEOUT_MS = 3000;

/** Vite가 index.html에 넣는 시작 모듈 태그 (`<script type="module" crossorigin src="/assets/index-….js">`) */
const ENTRY_SCRIPT = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/;

/**
 * @param currentEntryUrl 지금 실행 중인 시작 모듈의 주소 (`import.meta.url`)
 */
export async function detectBootFailureCause(
    currentEntryUrl: string,
    timeoutMs = CHECK_TIMEOUT_MS,
): Promise<BootFailureCause> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let html: string;
    try {
        const res = await fetch(`/index.html?boot-check=${Date.now()}`, {
            cache: 'no-store',
            signal: controller.signal,
        });
        if (!res.ok) return 'unknown';
        html = await res.text();
    } catch {
        // 받지 못했다 — 회선 문제다(시간 초과 포함)
        return 'offline';
    } finally {
        clearTimeout(timer);
    }

    const match = html.match(ENTRY_SCRIPT);
    if (!match) return 'unknown';
    try {
        const latest = new URL(match[1], location.origin).pathname;
        const current = new URL(currentEntryUrl, location.origin).pathname;
        return latest !== current ? 'new-version' : 'unknown';
    } catch {
        return 'unknown';
    }
}

/** 원인별 화면 문구 — 새 버전은 오류가 아니라 업데이트 안내로 보이게 한다 */
const COPY: Record<BootFailureCause, { title: string; body: string; button: string }> = {
    'new-version': {
        title: '새 버전이 나왔어요',
        body: '앱이 업데이트되었습니다.<br />업데이트를 누르면 새 버전으로 열려요.',
        button: '업데이트',
    },
    offline: {
        title: '인터넷에 연결되어 있지 않아요',
        body: '연결을 확인한 뒤<br />아래 버튼을 눌러 다시 열어 주세요.',
        button: '다시 시도',
    },
    unknown: {
        title: '앱을 불러오지 못했습니다',
        body: '앱이 새 버전으로 바뀌었거나 연결이 잠시 끊겼을 수 있습니다.<br />아래 버튼을 누르면 다시 불러옵니다.',
        button: '다시 시도',
    },
};

/**
 * 시작 실패 화면 마크업. React가 뜨지 않은 시점이라 로딩 화면과 같은 방식으로 직접 그린다.
 * 문구는 모두 위 상수에서만 오므로(사용자 입력 없음) innerHTML로 넣어도 안전하다.
 */
export function bootFailureMarkup(cause: BootFailureCause): string {
    const { title, body, button } = COPY[cause];
    return `
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#4f46e5 0%,#3730a3 100%);padding:24px">
    <div style="text-align:center;font-family:system-ui,sans-serif;max-width:320px">
      <p style="color:#fff;font-size:16px;font-weight:600;margin:0 0 8px">${title}</p>
      <p style="color:rgba(255,255,255,.75);font-size:14px;line-height:1.6;margin:0 0 20px">${body}</p>
      <button id="boot-retry" style="min-height:48px;padding:0 24px;border:0;border-radius:12px;background:#fff;color:#3730a3;font-size:14px;font-weight:600;cursor:pointer">${button}</button>
    </div>
  </div>
`;
}
