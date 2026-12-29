/**
 * prerender-public-pages — 빌드 결과(dist)에 공개 페이지의 본문과 llms.txt를 넣는다
 *
 * `npm run build`의 postbuild에서 크기 검사보다 먼저 실행한다 — 늘어난 HTML도 예산에 잡히게.
 * index.html은 서비스 워커가 프리캐시하지만 다시 해시할 필요는 없다. 본문이 바뀌면 화면 코드가
 * 바뀐 것이라 시작 파일 이름(해시)도 달라지고, 워커를 쓰는 브라우저에서는 이 본문이 숨겨진다.
 */
import * as fs from 'fs';
import * as path from 'path';
import { gzipSync } from 'zlib';
import type { ReleaseNote } from '../src/lib/releaseNotes';
import { buildLlmsTxt, buildStaticHtml, getStaticPages } from './lib/staticPages';

const dist = path.resolve(process.cwd(), 'dist');
const shell = fs.readFileSync(path.join(dist, 'index.html'), 'utf-8');
const notes = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/data/releaseNotes.json'), 'utf-8')) as ReleaseNote[];

for (const page of getStaticPages(notes)) {
    const html = buildStaticHtml(shell, page);
    fs.writeFileSync(path.join(dist, page.file), html, 'utf-8');
    console.log(`[정적 페이지] ${page.path} → ${page.file} (gzip ${(gzipSync(html).length / 1024).toFixed(1)}KB)`);
}
fs.writeFileSync(path.join(dist, 'llms.txt'), buildLlmsTxt(), 'utf-8');
console.log('[정적 페이지] llms.txt 생성');
