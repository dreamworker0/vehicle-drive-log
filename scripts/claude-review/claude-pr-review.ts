/**
 * Claude 심층 리뷰 — **위험한 경로를 건드린 PR에만** Claude Opus로 한 번 더 리뷰 코멘트를 남긴다.
 *
 * 모든 PR은 Gemini(`scripts/gemini-pr-review.ts`)가 싸게 리뷰한다. 워크플로·런타임·Firestore 규칙·
 * 트리거·멀티테넌트 쿼리처럼 틀리면 배포가 깨지거나 데이터가 새는 경로만 비싼 모델을 붙인다.
 * "어느 경로가 위험한가"는 `.github/workflows/claude-review.yml`의 `paths:`가 단일 원본이다.
 *
 * 프롬프트·규칙 선택·diff 상한은 Gemini 리뷰어의 것을 그대로 쓴다(규칙을 고치면 두 리뷰가 함께 따라온다).
 * 코멘트도 같은 갈아쓰기 함수를 쓰되 마커가 달라 서로의 코멘트를 건드리지 않는다.
 *
 * 실행 환경: Node 24 타입 스트리핑. SDK는 이 폴더의 package.json에만 있다(워크플로가 이 폴더만
 * lockfile 그대로 `npm ci --ignore-scripts`). SDK는 `callClaude` 안에서만 불러온다 — 순수 함수를
 * 루트 단위 테스트가 SDK 설치 없이 import할 수 있게 하기 위해서다.
 *
 * 실패해도 CI를 빨갛게 만들지 않는다(항상 exit 0). 대신 `::warning`으로 실행 요약에 남긴다.
 *
 * 필요 환경변수: ANTHROPIC_API_KEY(없으면 조용히 종료) · GITHUB_TOKEN · GITHUB_REPOSITORY · PR_NUMBER
 */
import { pathToFileURL } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import {
    buildDiffSection,
    buildPrompt,
    collectRules,
    env,
    fetchPrFiles,
    gh,
    isDepsOnly,
    readIfExists,
    touchesCiConfig,
    upsertComment,
} from '../gemini-pr-review.ts';

export const MODEL = 'claude-opus-5-5';
/** Gemini 코멘트(`<!-- gemini-pr-review -->`)와 다른 마커 — 서로 갈아쓰지 않는다. */
export const MARKER = '<!-- claude-pr-review -->';

/** 100만 토큰당 달러(Opus 5.5 입력 $4 · 출력 $20). 코멘트에 회당 비용을 적어 한도 조정의 근거로 쓴다. */
const PRICE_PER_MTOK = { input: 4, output: 20 };

/**
 * Gemini 프롬프트 앞에 붙이는 심층 리뷰 지시.
 * #664에서 Functions를 nodejs24로 올렸다가 Gen1 함수(`onUserDelete`)가 nodejs24를 지원하지 않아
 * 배포가 깨졌다 — diff만 보면 문제가 없어 보이는 **diff 밖의 제약**을 보게 하는 것이 이 리뷰의 몫이다.
 */
export const DEEP_REVIEW_PREAMBLE = [
    '이 PR은 위험 경로(워크플로·런타임·Firestore 규칙·트리거·멀티테넌트 쿼리 등)를 건드려 심층 리뷰 대상이 됐다.',
    '같은 PR을 다른 리뷰어(Gemini)가 따로 리뷰하므로, 겉으로 드러나는 문제보다 **실제로 배포·실행이 깨지거나',
    '데이터·권한이 새는 결함**에 집중하라. diff 밖의 제약(배포 대상 런타임과 플랫폼의 지원 범위, GitHub·Firebase',
    '정책, 다른 파일의 호출부)으로 깨질 수 있는 변경은 확실히 아는 경우에 한해 근거와 함께 지적하라.',
    '',
].join('\n');

/** 응답 usage로 회당 비용(달러)을 어림한다. 캐시는 쓰지 않으므로 입력·출력만 센다. */
export function estimateCostUsd(usage: { input_tokens: number; output_tokens: number }): number {
    return (usage.input_tokens * PRICE_PER_MTOK.input + usage.output_tokens * PRICE_PER_MTOK.output) / 1_000_000;
}

export function formatUsage(usage: { input_tokens: number; output_tokens: number }): string {
    const fmt = (n: number) => n.toLocaleString('en-US');
    return `입력 ${fmt(usage.input_tokens)} · 출력 ${fmt(usage.output_tokens)} 토큰 · 약 $${estimateCostUsd(usage).toFixed(2)}`;
}

/**
 * 응답에서 답 글만 모은다. 거절·빈 답은 실패로 본다.
 * 길이 한도에 걸려도 답 글이 있으면 잘렸다고 밝혀 게시한다 — 이미 과금된 리뷰를 버리지 않는다.
 */
export function extractReview(msg: Pick<Anthropic.Message, 'content' | 'stop_reason' | 'stop_details'>): string {
    if (msg.stop_reason === 'refusal') {
        throw new Error(`Claude가 답을 거절함(${msg.stop_details?.category ?? '분류 없음'})`);
    }
    const text = msg.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim();
    if (!text) {
        throw new Error(msg.stop_reason === 'max_tokens' ? 'Claude가 답을 쓰기 전에 길이 한도에 걸림' : 'Claude 응답이 비었습니다.');
    }
    return msg.stop_reason === 'max_tokens' ? `${text}\n\n_(길이 한도에 걸려 이후 내용이 잘렸습니다)_` : text;
}

/**
 * SDK 모듈 이름을 변수로 둔다 — 글자 그대로 `import('@anthropic-ai/sdk')`라고 쓰면 vitest가 테스트 전에
 * 경로를 미리 확인하다가, 이 폴더를 설치하지 않는 CI 단위 테스트에서 파일 전체를 실패시킨다.
 */
const SDK_MODULE = '@anthropic-ai/sdk';

async function callClaude(prompt: string): Promise<Anthropic.Message> {
    const { default: AnthropicClient } = (await import(/* @vite-ignore */ SDK_MODULE)) as typeof import('@anthropic-ai/sdk');
    // 키는 환경변수 ANTHROPIC_API_KEY에서 SDK가 읽는다. 일시 오류(429·5xx·시간 초과)는 한 번만 재시도한다.
    // 최악(5분 × 2회)이 워크플로의 timeout-minutes(15) 안에 들어야 잡이 빨갛게 끊기지 않고 ::warning으로 끝난다.
    const client = new AnthropicClient({ maxRetries: 1, timeout: 5 * 60_000 });
    // 입력이 길 수 있어 스트리밍으로 받는다(긴 요청의 타임아웃 방지). 이벤트는 쓰지 않고 최종 메시지만 쓴다.
    // Opus 5.5는 생각이 항상 켜져 있고 깊이는 effort로만 정한다(temperature는 보내지 않는다).
    // max_tokens는 생각과 답을 합친 상한이다.
    const stream = client.messages.stream({
        model: MODEL,
        max_tokens: 32_000,
        output_config: { effort: 'medium' },
        messages: [{ role: 'user', content: prompt }],
    });
    return stream.finalMessage();
}

async function main(): Promise<void> {
    if (!process.env.ANTHROPIC_API_KEY) {
        console.log('ANTHROPIC_API_KEY가 없어 Claude 리뷰를 건너뜁니다 — 저장소 시크릿에 등록하면 활성화됩니다.');
        return;
    }
    const repo = env('GITHUB_REPOSITORY');
    const pr = env('PR_NUMBER');

    const prRes = await gh(`/repos/${repo}/pulls/${pr}`);
    const prData = (await prRes.json()) as { title: string; body?: string };
    const files = await fetchPrFiles(repo, pr);
    const { text: diff, notes } = buildDiffSection(files);

    if (!diff) {
        console.log('리뷰 대상 diff가 없어 건너뜁니다.');
        return;
    }

    const rules = collectRules(files.map((f) => f.filename));
    console.log(`파일 ${files.length}건 · diff ${diff.length}자 · 규칙 ${rules.length}개`);

    const prompt =
        DEEP_REVIEW_PREAMBLE +
        buildPrompt({
            title: prData.title,
            body: prData.body ?? '',
            files,
            diff,
            claudeMd: readIfExists('CLAUDE.md'),
            rules,
            depsOnly: isDepsOnly(files),
            ciConfig: touchesCiConfig(files),
        });

    const msg = await callClaude(prompt);
    const review = extractReview(msg);
    const usage = formatUsage(msg.usage);
    console.log(`Claude 사용량: ${usage}`);

    const footer = [
        '',
        '<sub>',
        `\`${MODEL}\` 심층 리뷰(위험 경로 변경) · ${usage} · 근거: CLAUDE.md + ${rules.map((r) => r.name).join(', ')}`,
        notes.length ? ` · ${notes.join(' · ')}` : '',
        '</sub>',
        '',
        '<sub>기계 판정이라 틀릴 수 있고, **머지를 막지 않습니다**. 모든 PR의 기본 리뷰는 Gemini가 따로 답니다.</sub>',
    ].join('\n');

    await upsertComment(repo, pr, `${MARKER}\n## 🔎 Claude 심층 리뷰\n\n${review}\n${footer}`, MARKER);
}

// 직접 실행일 때만 돈다 — 순수 함수를 단위 테스트에서 import할 수 있게 분리한다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err: unknown) => {
        // 리뷰 실패로 CI를 빨갛게 만들지 않되, 조용히 넘기지도 않는다(gemini-pr-review.ts와 같은 이유).
        const msg = err instanceof Error ? err.message : String(err);
        console.log(`::warning title=Claude 리뷰 실패::${msg.replace(/\r?\n/g, ' ')}`);
        console.warn(`Claude 리뷰 실패(무시하고 종료): ${msg}`);
    });
}
