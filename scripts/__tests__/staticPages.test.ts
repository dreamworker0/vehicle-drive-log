// @vitest-environment node
/**
 * 공개 페이지 정적 HTML·llms.txt — JS를 실행하지 않는 봇이 읽는 내용
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { buildLlmsTxt, buildStaticHtml, getStaticPages, STATIC_RELEASE_NOTE_DAYS } from '../lib/staticPages';
import { FAQ_ITEMS } from '../../shared/faqData';
import type { ReleaseNote } from '../../src/lib/releaseNotes';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf-8');
const shell = read('index.html');
const notes: ReleaseNote[] = Array.from({ length: STATIC_RELEASE_NOTE_DAYS + 1 }, (_, i) => ({
    date: `2026-01-${String(30 - i).padStart(2, '0')}`,
    items: [{ type: 'new', text: `소식${i}번` }],
}));
const pages = getStaticPages(notes);
const parse = (p: string) => new JSDOM(buildStaticHtml(shell, pages.find((x) => x.path === p)!)).window.document;

describe('공개 페이지 정적 HTML', () => {
    it.each(pages.filter((p) => p.path !== '/').map((p) => p.path))('%s — 자기 제목·설명·canonical을 하나씩 갖는다', (p) => {
        const doc = parse(p);
        expect(doc.title).toMatch(/ - 차량 운행일지$/);
        expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(1);
        expect(doc.querySelectorAll('meta[property="og:title"]')).toHaveLength(1);
        const canonical = doc.querySelectorAll('link[rel="canonical"]');
        expect(canonical).toHaveLength(1);
        expect(canonical[0].getAttribute('href')).toBe(`https://drivelog.socialprism.co.kr${p}`);
        expect(doc.querySelector('#root .static-page h1')?.textContent).toBeTruthy();
    });

    it('홈은 셸이기도 하므로 canonical과 제목을 바꾸지 않고 본문만 넣는다', () => {
        const doc = parse('/');
        expect(doc.querySelector('link[rel="canonical"]')).toBeNull();
        expect(doc.title).toBe('차량 운행일지');
        expect(doc.querySelector('.static-page')?.textContent).toContain('완전 무료');
        const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!);
        expect(ld).toMatchObject({ '@type': 'WebApplication', isAccessibleForFree: true });
    });

    it('FAQ는 모든 질문과 답을 담는다', () => {
        const text = parse('/faq').querySelector('.static-page')!.textContent!;
        for (const item of FAQ_ITEMS) expect(text).toContain(item.question);
        // 굵은 글씨 표시(**)는 strong으로 그려지고 별표가 글자로 남지 않는다
        expect(text).not.toContain('**');
        expect(parse('/faq').querySelectorAll('.static-page strong').length).toBeGreaterThan(0);
    });

    it('업데이트 소식은 최근 날짜만 담는다', () => {
        const text = parse('/release-notes').querySelector('.static-page')!.textContent!;
        expect(text).toContain('소식0번');
        expect(text).not.toContain(`소식${STATIC_RELEASE_NOTE_DAYS}번`);
    });

    it('본문에 눌리지 않는 버튼이나 실행 스크립트를 남기지 않는다', () => {
        for (const p of pages) {
            expect(parse(p.path).querySelectorAll('.static-page button, .static-page script:not([type="application/ld+json"])')).toHaveLength(0);
        }
    });

    it('본문이 이미 들어 있는 HTML에는 다시 넣지 않는다', () => {
        const home = pages.find((p) => p.path === '/')!;
        expect(() => buildStaticHtml(buildStaticHtml(shell, home), home)).toThrow();
    });

    it('Hosting 재작성이 전체 재작성보다 먼저 각 파일을 가리킨다', () => {
        const rewrites: { source?: string; destination?: string }[] = JSON.parse(read('firebase.json')).hosting.rewrites;
        const fallback = rewrites.findIndex((r) => r.source === '**');
        for (const p of pages.filter((x) => x.path !== '/')) {
            const at = rewrites.findIndex((r) => r.source === p.path);
            expect(rewrites[at]?.destination).toBe(`/${p.file}`);
            expect(at).toBeLessThan(fallback);
        }
    });

    it('기본은 숨기고 JS가 꺼진 브라우저에만 보인다', () => {
        expect(read('src/index.css')).toMatch(/\.static-page\s*\{\s*display: none/);
        for (const p of pages) {
            expect(buildStaticHtml(shell, p)).toMatch(/<noscript><style>\.static-page \{ display: block !important \}<\/style><\/noscript>/);
        }
    });
});

describe('llms.txt', () => {
    it('무료·이용 대상을 밝히고 공개 페이지를 모두 안내한다', () => {
        const txt = buildLlmsTxt();
        expect(txt).toMatch(/^# 차량 운행일지\n/);
        expect(txt).toContain('이용 대상이 아닙니다');
        for (const p of pages) expect(txt).toContain(`(https://drivelog.socialprism.co.kr${p.path})`);
        expect(txt).not.toContain('undefined');
    });
});
