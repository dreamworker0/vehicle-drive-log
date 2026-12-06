/**
 * 사용자·기관 문서 구독이 `permission-denied`로 막혔을 때의 안내·보고.
 */
import {
    getAppCheckBlock,
    getRecentlyResolvedAppCheckBlock,
    onAppCheckRecovered,
    type AppCheckBlock,
} from '../firebase';
import { captureError, captureWarning } from '../sentry';
import { reloadPage } from '../browserNav';
import { notifyUser } from '../notify';
import { useToastStore } from '../../store/useToastStore';

/** App Check 차단으로 인한 접근 실패는 세션당 1회만 보고한다 — 원인이 하나라 반복 보고는 노이즈다. */
let appCheckDenialReported = false;

/** 복구 대기를 이미 걸었는지 — 같은 세션에서 거부가 여러 번 나도 다시 불러오기는 한 번이다. */
let recoveryArmed = false;

/**
 * 사용자 문서 구독까지 막혔는지. 이때 useAuth가 사용자 데이터를 비우므로 앱은 초대 코드 화면으로
 * 밀려나 아무것도 할 수 없다 — 다시 불러와도 잃을 것이 없다. 기관 문서만 막힌 경우는 화면이
 * 살아 있어 작성 중인 입력이 있을 수 있으므로 묻지 않고 다시 불러오지 않는다.
 */
let userScopeDenied = false;

/** 이번 막힘의 복구를 이미 처리했는지. */
let recoveryHandled = false;

/**
 * 자동으로 다시 불러온 시각(sessionStorage). 다시 불러온 뒤 곧바로 또 막혔다가 풀리면
 * 같은 일을 되풀이하지 않고 사용자에게 맡긴다 — 연결이 오락가락하는 망에서 화면이
 * 계속 새로 고쳐지는 것을 막는다.
 */
const AUTO_RELOAD_AT_KEY = 'appCheckAutoReloadAt';
const AUTO_RELOAD_COOLDOWN_MS = 2 * 60_000;
/** 복구 안내 토스트를 읽을 틈을 두고 다시 불러온다. */
const AUTO_RELOAD_DELAY_MS = 1500;
/**
 * 막힘이 풀린 직후에 도착한 거부도 App Check 탓으로 본다. 재시도 간격(최대 4초)과 응답 지연을
 * 덮을 만큼만 잡는다 — 길게 잡으면 풀린 뒤 생긴 진짜 권한 문제까지 App Check로 오인한다.
 */
const RECENT_RESOLVE_WINDOW_MS = 60_000;

/**
 * 하루 동안 풀리지 않는 잠금인지. SDK는 토큰 교환이 **403·404**로 거부됐을 때만 24시간 동안
 * 재시도하지 않는다(`setBackoff`). 5xx 같은 일시 오류의 `initial-throttle`은 몇 초 단위로
 * 다시 시도하고, `recaptcha-error`(reCAPTCHA가 Google에 닿지 못함)는 연결이 살아나면 풀린다.
 * HTTP 상태를 모르면(이전 판의 기록 등) 코드로 보수적으로 판단한다.
 */
function isLongLockout(block: AppCheckBlock): boolean {
    if (block.httpStatus !== undefined) return block.httpStatus === 403 || block.httpStatus === 404;
    return block.code.includes('throttle');
}

function recentlyAutoReloaded(): boolean {
    try {
        const at = Number(sessionStorage.getItem(AUTO_RELOAD_AT_KEY) || 0);
        return Date.now() - at < AUTO_RELOAD_COOLDOWN_MS;
    } catch {
        return false;
    }
}

function markAutoReload(): void {
    try {
        sessionStorage.setItem(AUTO_RELOAD_AT_KEY, String(Date.now()));
    } catch {
        // sessionStorage를 못 쓰면 되풀이 방지만 빠진다 — 복구 자체는 진행한다.
    }
}

/** 다시 불러오기를 사용자에게 맡긴다 — 단추가 필요해 notifyUser 대신 스토어를 직접 쓴다. */
function offerManualReload(): void {
    useToastStore.getState().showToast('보안 인증이 다시 연결되었습니다. 화면이 비어 있으면 새로고침해 주세요.', 'info', {
        duration: 15000, actionLabel: '새로고침', onAction: reloadPage,
    });
}

/**
 * 막혔던 보안 인증이 풀렸을 때의 처리.
 *
 * **왜 다시 불러오나.** 차단 동안 사용자·기관 구독과 대시보드 조회가 재시도를 다 써서 포기했고,
 * 사용자 데이터가 비어 초대 코드 화면으로 밀려나 있다. 구독마다 되살리는 것보다 페이지를
 * 새로 여는 편이 빠짐이 없다. 토큰은 IndexedDB에 남으므로 다시 연 페이지는 바로 통과한다.
 */
function handleRecovered(resolved: AppCheckBlock): void {
    // 풀린 직후 기관·사용자 거부가 잇달아 도착해도 한 번만 처리한다.
    if (recoveryHandled) return;
    recoveryHandled = true;

    if (!userScopeDenied || recentlyAutoReloaded()) {
        offerManualReload();
        return;
    }

    // 복구가 실제로 일어나는지 확인할 계측 — 이게 없으면 고친 것이 효과가 있는지 알 수 없다.
    captureWarning('[AppCheck] 보안 인증 차단이 풀려 화면을 다시 불러옴', {
        appCheckCode: resolved.code,
        blockedForMs: Date.now() - resolved.at,
    });
    markAutoReload();
    notifyUser('보안 인증이 다시 연결되었습니다. 화면을 다시 불러옵니다.', 'success', AUTO_RELOAD_DELAY_MS + 1000);
    setTimeout(reloadPage, AUTO_RELOAD_DELAY_MS);
}

/** 막힘이 풀리는 순간을 한 번 기다린다. */
function armAutoRecovery(): void {
    if (recoveryArmed) return;
    recoveryArmed = true;
    recoveryHandled = false; // 새로 막혔으니 이번 막힘이 풀릴 때 다시 처리한다
    const unsubscribe = onAppCheckRecovered((resolved) => {
        unsubscribe();
        recoveryArmed = false;
        handleRecovered(resolved);
    });
}

/** App Check 탓인 접근 실패를 세션당 한 번 남긴다. */
function reportDenial(block: AppCheckBlock, scope: 'org' | 'user', alreadyResolved: boolean): void {
    if (appCheckDenialReported) return;
    appCheckDenialReported = true;
    // App Check 경고 자체는 노이즈라서 sentry.ts·firebase.ts에서 걸러진다. 그래서 **실제로
    // 피해가 난 순간**만 남긴다 — 이게 없으면 몇 명이 겪는지 알 수 없다(지금까지는 downstream
    // 401 한 건으로 추정해 왔다).
    captureError(new Error('[AppCheck] 보안 인증 차단으로 데이터 접근 실패'), {
        appCheckCode: block.code,
        appCheckHttpStatus: block.httpStatus ?? null,
        blockedForMs: Date.now() - block.at,
        alreadyResolved,
        scope,
    });
}

/**
 * `permission-denied`를 알릴 때 App Check 차단 여부로 문구를 가른다.
 *
 * 두 경우는 **사용자가 할 수 있는 조치가 완전히 다르다.** 권한 문제는 관리자 문의가 답이다.
 * App Check 차단은 다시 둘로 갈린다 — 24시간 잠금(403)은 **새로고침으로 풀리지 않고**
 * (2026-09-01 사례), 연결 문제(`recaptcha-error`)는 연결이 살아나면 저절로 풀린다
 * (2026-12-07, 월요일 아침마다 같은 PC에서 반복). 어느 쪽이든 풀리는 순간 화면을 복구한다.
 */
export function notifyAccessDenied(scope: 'org' | 'user', fallbackMessage: string, level: 'warning' | 'error'): void {
    if (scope === 'user') userScopeDenied = true;

    const block = getAppCheckBlock();
    if (!block) {
        // 토큰 없이 나간 재시도가 거부된 사이에 막힘이 이미 풀렸다 — 기다릴 복구가 없으니 바로 처리한다.
        const resolved = getRecentlyResolvedAppCheckBlock(RECENT_RESOLVE_WINDOW_MS);
        if (resolved) {
            reportDenial(resolved, scope, true);
            handleRecovered(resolved);
            return;
        }
        notifyUser(fallbackMessage, level, 3000);
        return;
    }

    armAutoRecovery();
    notifyUser(
        isLongLockout(block)
            ? '보안 인증(App Check)이 차단되어 데이터를 불러올 수 없습니다. 새로고침으로는 해결되지 않으니 잠시 후 다시 시도하거나 다른 브라우저를 이용해 주세요.'
            : '보안 인증(reCAPTCHA)에 연결하지 못해 데이터를 불러올 수 없습니다. 인터넷 연결을 확인해 주세요. 연결이 돌아오면 바로 알려 드립니다.',
        'error',
        10000,
    );
    reportDenial(block, scope, false);
}

/** 테스트 전용 — 모듈 상태(보고·복구 대기)를 처음으로 되돌린다. */
export function __resetAccessDeniedForTest(): void {
    appCheckDenialReported = false;
    recoveryArmed = false;
    userScopeDenied = false;
    recoveryHandled = false;
}
