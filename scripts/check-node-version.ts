/**
 * Node 버전 가드 — 프로젝트 권장 메이저(24)와 현재 런타임을 비교한다.
 *
 * CI·Cloud Functions 런타임과 같은 메이저로 맞추도록, 빌드/테스트 전에
 * 버전 불일치를 조기에 경고한다. 기본은 경고만 출력하고 종료 코드 0을 유지하여
 * 기존 워크플로(npm run build 등)를 막지 않는다. `--strict` 플래그를 주면
 * 불일치 시 종료 코드 1로 실패시킨다(CI나 의도적 게이트용).
 *
 * 사용법:
 *   tsx scripts/check-node-version.ts            # 경고만
 *   tsx scripts/check-node-version.ts --strict   # 불일치 시 실패
 */
const REQUIRED_MAJOR = 24;

function main() {
    const strict = process.argv.includes('--strict');
    const current = process.versions.node;
    const major = Number(current.split('.')[0]);

    if (major === REQUIRED_MAJOR) {
        return;
    }

    const hint = major > REQUIRED_MAJOR
        ? `Node ${major}는 CI·Functions 런타임(Node ${REQUIRED_MAJOR})에서 검증되지 않았습니다.`
        : `Node ${major}는 권장 버전보다 낮습니다.`;

    const lines = [
        '',
        `⚠️  Node 버전 불일치: 현재 v${current} (${process.platform}, ${process.execPath})`,
        `   권장 v${REQUIRED_MAJOR}.x — 기준: .node-version / package.json engines / CI(setup-node)`,
        `   ${hint}`,
        '   해결:',
        `     - 셸 전환:        fnm use ${REQUIRED_MAJOR}   (또는 nvm use ${REQUIRED_MAJOR})`,
        `     - 1회성 실행(PS): fnm exec --using=${REQUIRED_MAJOR} npm.cmd run <script>`,
        '     - fnm/nvm이 없으면 설치가 필요합니다(자동 설치하지 않음): https://github.com/Schniz/fnm',
        '',
    ];
    console.warn(lines.join('\n'));

    if (strict) {
        process.exit(1);
    }
}

main();
