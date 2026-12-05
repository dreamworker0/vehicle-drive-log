// Claude 심층 리뷰(claude-review/claude-pr-review.ts)의 순수 함수와 워크플로 안전 조건.
// SDK는 callClaude 안에서만 불러오므로 이 테스트는 scripts/claude-review의 설치 없이 돈다.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
    MARKER,
    MODEL,
    DEEP_REVIEW_PREAMBLE,
    estimateCostUsd,
    formatUsage,
    extractReview,
} from '../claude-review/claude-pr-review';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('estimateCostUsd · formatUsage', () => {
    it('Opus 5.5 단가(입력 $4 · 출력 $20 / 100만 토큰)로 어림한다', () => {
        expect(estimateCostUsd({ input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4);
        expect(estimateCostUsd({ input_tokens: 0, output_tokens: 1_000_000 })).toBeCloseTo(20);
        expect(estimateCostUsd({ input_tokens: 30_000, output_tokens: 5_000 })).toBeCloseTo(0.22);
    });

    it('코멘트에 토큰 수와 달러를 함께 적는다 — 한도 조정의 근거', () => {
        expect(formatUsage({ input_tokens: 30_000, output_tokens: 5_000 })).toBe(
            '입력 30,000 · 출력 5,000 토큰 · 약 $0.22',
        );
    });
});

describe('extractReview', () => {
    const text = (t: string) => ({ type: 'text', text: t, citations: null }) as never;

    it('텍스트 블록만 이어 붙인다(생각 블록은 뺀다)', () => {
        const msg = {
            content: [{ type: 'thinking', thinking: '', signature: 's' } as never, text('지적 '), text('없음')],
            stop_reason: 'end_turn',
            stop_details: null,
        } as never;
        expect(extractReview(msg)).toBe('지적 없음');
    });

    it('길이 한도에 걸려도 답 글이 있으면 잘렸다고 밝혀 살린다 — 과금된 리뷰를 버리지 않는다', () => {
        const out = extractReview({ content: [text('잘린 답')], stop_reason: 'max_tokens', stop_details: null } as never);
        expect(out).toMatch(/^잘린 답/);
        expect(out).toMatch(/잘렸습니다/);
    });

    it('거절·빈 답은 실패로 본다 — 빈 코멘트를 남기지 않는다', () => {
        expect(() =>
            extractReview({ content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } } as never),
        ).toThrow(/거절/);
        expect(() => extractReview({ content: [], stop_reason: 'max_tokens', stop_details: null } as never)).toThrow(
            /길이 한도/,
        );
        expect(() =>
            extractReview({ content: [text('  ')], stop_reason: 'end_turn', stop_details: null } as never),
        ).toThrow(/비었/);
    });
});

describe('리뷰어 식별', () => {
    it('Gemini와 다른 마커를 써서 서로의 코멘트를 갈아쓰지 않는다', () => {
        expect(MARKER).not.toBe('<!-- gemini-pr-review -->');
        expect(MARKER).toMatch(/^<!-- .+ -->$/);
    });

    it('Opus 모델을 쓰고, diff 밖의 제약을 보라고 지시한다(#664 재발 방지)', () => {
        expect(MODEL).toMatch(/^claude-opus-/);
        expect(DEEP_REVIEW_PREAMBLE).toMatch(/diff 밖의 제약/);
    });
});

describe('claude-review.yml', () => {
    const yml = readFileSync(resolve(root, '.github', 'workflows', 'claude-review.yml'), 'utf-8');
    // 주석은 이유 설명에 명령·이벤트 이름을 쓰므로 실제 설정 줄만 본다.
    const config = yml
        .split(/\r?\n/)
        .filter((line) => !line.trimStart().startsWith('#'))
        .join('\n');

    it('pull_request 이벤트를 쓰고 pull_request_target은 쓰지 않는다', () => {
        expect(config).toMatch(/^\s{2}pull_request:\s*$/m);
        expect(config).not.toContain('pull_request_target');
    });

    it('포크·Dependabot·초안 PR에서는 잡을 건너뛴다', () => {
        expect(config).toContain('github.event.pull_request.head.repo.full_name == github.repository');
        expect(config).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
        expect(config).toContain('!github.event.pull_request.draft');
    });

    it('설치는 scripts/claude-review 폴더의 npm ci --ignore-scripts 한 번뿐이다', () => {
        // 루트 의존성 설치나 빌드·테스트가 끼면 PR의 패키지 코드가 Claude 키와 함께 돈다.
        const installs = config.match(/\b(npm\s+(ci|i|install|run|exec)|npx|yarn|pnpm|bun)\b|node\s+--run/g) ?? [];
        expect(installs).toEqual(['npm ci']);
        expect(config).toMatch(/working-directory:\s*scripts\/claude-review\s*\n\s*run:\s*npm ci --ignore-scripts\b/);
    });

    it('액션을 SHA로 고정한다', () => {
        const uses = [...config.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
        expect(uses.length).toBeGreaterThan(0);
        for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    });

    it('위험 경로에 런타임·규칙·트리거·멀티테넌트 쿼리를 포함한다', () => {
        for (const p of [
            "'.github/workflows/**'",
            "'firestore.rules'",
            "'functions/package.json'",
            "'functions/src/index.ts'",
            "'functions/src/handlers/triggers/**'",
            "'src/lib/firestore/**'",
        ]) {
            expect(config).toContain(p);
        }
    });

    it('SDK 하나만, 버전을 정확히 고정한다 — Claude 키와 함께 도는 패키지가 package.json에 그대로 드러나게', () => {
        const pkg = JSON.parse(readFileSync(resolve(root, 'scripts', 'claude-review', 'package.json'), 'utf-8')) as {
            dependencies: Record<string, string>;
        };
        expect(Object.keys(pkg.dependencies)).toEqual(['@anthropic-ai/sdk']);
        expect(pkg.dependencies['@anthropic-ai/sdk']).toMatch(/^\d+\.\d+\.\d+$/);
    });
});
