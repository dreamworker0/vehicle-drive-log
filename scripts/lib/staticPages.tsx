/** @jsxRuntime automatic */
/** @jsxImportSource react */
/**
 * staticPages — 공개 페이지를 JS 없이도 읽히는 HTML로 만든다
 *
 * 앱은 브라우저에서 화면을 그리므로 서버가 주는 HTML의 본문이 비어 있었다. JS를 실행하지 않는
 * AI 봇·링크 미리보기에는 어느 주소든 빈 페이지에 홈 제목만 보였다(2026-12-29 점검).
 *
 * 문구를 따로 적지 않고 **실제 화면 컴포넌트를 그대로** 렌더링한다. 약관·처리방침처럼 화면
 * 코드에 글이 있는 페이지도 고치는 즉시 함께 바뀐다.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import LandingPage from '../../src/components/auth/LandingPage';
import TermsPage from '../../src/components/auth/TermsPage';
import PrivacyPage from '../../src/components/auth/PrivacyPage';
import FAQPage from '../../src/components/auth/FAQPage';
import ReleaseNotesPage from '../../src/components/auth/ReleaseNotesPage';
import { ApplyNotice, ApplySeo, ApplyTitle } from '../../src/components/auth/OrgApplicationIntro';
import { APPROVAL_TIME, ELIGIBLE_EXCLUDED, FEATURES, LANDING_DESCRIPTION } from '../../src/lib/landingContent';
import type { ReleaseNote } from '../../src/lib/releaseNotes';

const DOMAIN = 'https://drivelog.socialprism.co.kr';

/** 업데이트 소식은 최근 날짜만 담는다 — 전체는 180KB가 넘어 첫 방문이 느려진다 */
export const STATIC_RELEASE_NOTE_DAYS = 10;

/** 봇이 다른 공개 페이지로 이어 갈 수 있게 붙이는 링크 — 화면의 [서비스 도입 신청]은 버튼이라 주소가 없다 */
const PUBLIC_LINKS = [
    { path: '/', label: '차량 운행일지 소개' },
    { path: '/apply', label: '기관 사용 신청' },
    { path: '/faq', label: '자주 하는 질문' },
    { path: '/release-notes', label: '업데이트 소식' },
    { path: '/terms', label: '이용약관' },
    { path: '/privacy', label: '개인정보 처리방침' },
];

export interface StaticPage {
    /** 주소 (예: /faq) */
    path: string;
    /** dist에 쓸 파일 이름 */
    file: string;
    element: ReactElement;
}

export function getStaticPages(releaseNotes: ReleaseNote[]): StaticPage[] {
    return [
        { path: '/', file: 'index.html', element: <LandingPage /> },
        { path: '/apply', file: 'apply.html', element: <main><ApplySeo /><ApplyTitle /><ApplyNotice /></main> },
        { path: '/terms', file: 'terms.html', element: <TermsPage /> },
        { path: '/privacy', file: 'privacy.html', element: <PrivacyPage /> },
        { path: '/faq', file: 'faq.html', element: <FAQPage /> },
        {
            path: '/release-notes',
            file: 'release-notes.html',
            element: <ReleaseNotesPage initialNotes={releaseNotes.slice(0, STATIC_RELEASE_NOTE_DAYS)} />,
        },
    ];
}

/** 빌드된 셸 HTML에 한 페이지의 본문과(홈이 아니면) 제목·설명을 넣어 돌려준다 */
export function buildStaticHtml(shellHtml: string, page: StaticPage): string {
    const rendered = new JSDOM(renderToStaticMarkup(
        <MemoryRouter initialEntries={[page.path]}>{page.element}</MemoryRouter>,
    )).window.document;
    const shell = new JSDOM(shellHtml);
    const doc = shell.window.document;
    const root = doc.getElementById('root');
    if (!root) throw new Error('셸 HTML에 #root가 없습니다.');
    if (root.childNodes.length > 0) throw new Error('셸 HTML의 #root가 비어 있지 않습니다 — 이미 본문을 넣은 파일입니다.');

    const title = rendered.querySelector('title')?.textContent;
    const seoTags = [...rendered.querySelectorAll('meta, link[rel="canonical"]')];
    if (!title || seoTags.length === 0) throw new Error(`${page.path}: SEOHead가 그려지지 않았습니다.`);

    // index.html은 /login·관리자 화면의 셸이기도 해서 제목·canonical을 홈 것으로 바꾸지 않는다(indexHtmlSeo.test.ts).
    const isShell = page.path === '/';
    if (!isShell) {
        doc.title = title;
        doc.querySelector('title')?.setAttribute('data-static-title', '');
        doc.head.querySelectorAll('[data-static-seo]').forEach((el) => el.remove());
        for (const tag of seoTags) {
            const copy = doc.importNode(tag, true);
            copy.setAttribute('data-static-seo', '');
            doc.head.append(copy);
        }
    }

    // FAQ의 구조화 데이터는 본문과 같은 글이라 크기만 두 배가 된다 — 홈 것만 남긴다.
    const jsonLd = isShell ? rendered.querySelector('script[type="application/ld+json"]') : null;
    rendered.querySelectorAll('title, meta, link, script, svg, iframe, input, [aria-hidden="true"]').forEach((el) => el.remove());
    for (const el of rendered.body.querySelectorAll('*')) {
        for (const { name } of [...el.attributes]) {
            if (!(name === 'href' || name === 'id')) el.removeAttribute(name);
        }
    }
    // JS가 없으면 눌러도 반응이 없으므로 버튼 틀은 벗기고 글자만 남긴다 (FAQ 질문이 버튼 안에 있다)
    rendered.body.querySelectorAll('button').forEach((el) => {
        const text = rendered.createElement('div');
        text.append(...el.childNodes);
        el.replaceWith(text);
    });

    const box = doc.createElement('div');
    box.className = 'static-page';
    box.innerHTML = rendered.body.innerHTML;
    const links = doc.createElement('ul');
    for (const { path, label } of PUBLIC_LINKS) {
        const a = doc.createElement('a');
        a.href = path;
        a.textContent = label;
        const li = doc.createElement('li');
        li.append(a);
        links.append(li);
    }
    box.append(links);
    if (jsonLd) box.append(doc.importNode(jsonLd, true));
    root.append(box);
    return shell.serialize();
}

/** AI가 먼저 읽는 안내문 (https://llmstxt.org 형식) */
export function buildLlmsTxt(): string {
    return `# 차량 운행일지

> ${LANDING_DESCRIPTION} 이용료와 광고가 없습니다.

## 이용 대상

- 고유번호증 또는 사업자등록증을 보유한 사회복지법인, 사회복지시설, 비영리사단법인·재단법인 등 비영리단체
- ${ELIGIBLE_EXCLUDED}.

## 시작하는 방법

1. 기관 담당자가 [기관 사용 신청](${DOMAIN}/apply)에서 고유번호증 또는 사업자등록증을 올려 신청합니다. 사회복지시설신고증은 증빙서류로 인정되지 않습니다.
2. ${APPROVAL_TIME}
3. 승인되면 초대 코드를 받아 구글 계정으로 로그인하고, 차량을 등록한 뒤 직원을 초대합니다.

## 주요 기능

${FEATURES.map((f) => `- ${f.title}: ${f.desc}`).join('\n')}

## 공개 페이지

- [소개](${DOMAIN}/): 기능과 이용 대상
- [기관 사용 신청](${DOMAIN}/apply): 신청 조건과 신청 양식
- [자주 하는 질문](${DOMAIN}/faq): 사용법과 문제 해결. 사용법 질문은 이 페이지를 먼저 참고하세요
- [업데이트 소식](${DOMAIN}/release-notes): 날짜별로 바뀐 기능
- [이용약관](${DOMAIN}/terms)
- [개인정보 처리방침](${DOMAIN}/privacy): 개인정보의 수집·이용·위탁·국외 이전

## 참고할 점

- 운행 기록·예약·차량 정보는 로그인한 소속 기관 사람만 볼 수 있어 공개되어 있지 않습니다.
- 기능이 자주 바뀌므로 최신 내용은 자주 하는 질문과 업데이트 소식에서 확인하세요.
`;
}
