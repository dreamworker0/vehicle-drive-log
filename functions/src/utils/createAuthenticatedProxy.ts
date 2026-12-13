/**
 * createAuthenticatedProxy — 인증된 HTTP 프록시 팩토리
 *
 * 모든 외부 API 프록시 함수의 공통 보일러플레이트를 제거한다.
 * 자동 처리: region, CORS, wrapHttps, Firebase Auth 인증, 기관 소속 확인, uid Rate Limit
 * Rate Limit 값은 Remote Config에서 실시간 조회 (fallback: 기본값)
 */
import type { Response } from "express";
import type { Request } from "firebase-functions/v2/https";
import { onRequest } from "firebase-functions/v2/https";
import { wrapHttps, verifyAuthCaller, type AuthCaller } from "../utils/helpers";
import { checkRateLimitBySubject } from "../utils/rateLimit";
import { getRateLimits, type RateLimitKey } from "../utils/constants";

/** 인증 완료 후 실행되는 핸들러 (uid가 보장됨) */
type AuthenticatedHandler = (
    req: Request,
    res: Response,
    uid: string,
    caller: AuthCaller
) => Promise<void>;

const CORS_ORIGINS = [
    "https://vehicle-drive-log.web.app",
    "https://vehicle-drive-log.firebaseapp.com",
    "https://drivelog.socialprism.co.kr",
] as const;

/**
 * 인증된 HTTP 프록시 Cloud Function을 생성한다.
 *
 * @param name - 함수 이름 (Rate Limit 키와 동일해야 함)
 * @param handler - 비즈니스 로직 핸들러 (인증/Rate Limit 통과 후 실행)
 */
export function createAuthenticatedProxy(
    name: RateLimitKey,
    handler: AuthenticatedHandler
) {
    return onRequest(
        {
            region: "asia-northeast3",
            cors: [...CORS_ORIGINS] as (string | RegExp)[],
        },
        wrapHttps(name, async (req: Request, res: Response) => {
            // 1. Firebase Auth 인증 검증
            const caller = await verifyAuthCaller(req);
            if (!caller) {
                res.status(401).json({ error: "인증이 필요합니다." });
                return;
            }
            const { uid } = caller;

            // 1-1. 기관 소속 확인 — 지도·공휴일은 기관 화면(예약·바로 운행·달력)에서만 쓴다.
            // 로그인만 보던 동안은 기관과 상관없는 구글 계정도 TMAP 하루 무료 한도를 소진시킬 수
            // 있었다(2026-12-13 보안 점검 보통 1). 운영자(superAdmin)는 기관 클레임이 없을 수 있어 연다.
            if (!caller.orgId && caller.role !== "superAdmin") {
                res.status(403).json({ error: "기관에 가입한 뒤 사용할 수 있습니다." });
                return;
            }

            // 2. 호출자(uid) 기반 Rate Limit (Remote Config에서 실시간 조회)
            //
            // 예전에는 IP로 키를 잡았는데, `req.ip`는 X-Forwarded-For 맨 앞 값이라
            // 헤더 한 줄로 매번 새 버킷을 만들 수 있었다(2026-08-14 감사 발견 2).
            // 이 팩토리는 **인증을 이미 통과한 뒤**라 uid를 쥐고 있다 — 위조도, 프록시
            // 뒤 사용자들이 한 버킷을 공유하는 문제도 없는 더 정확한 키다.
            const rateLimit = await getRateLimits(name);
            const exceeded = await checkRateLimitBySubject(
                name,
                `uid_${uid}`,
                rateLimit.max,
                rateLimit.windowSec
            );
            if (exceeded) {
                res.status(429).json({
                    error: "요청이 너무 많습니다. 잠시 후 다시 시도해주세요.",
                });
                return;
            }

            // 3. 비즈니스 로직 실행
            await handler(req, res, uid, caller);
        })
    );
}

