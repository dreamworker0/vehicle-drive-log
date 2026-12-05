---
description: 차량운행일지 GitHub Actions 기반 CI/CD 파이프라인 규칙 및 배포 시나리오별 지침
---

# 🚀 CI/CD 파이프라인 규칙

이 문서는 차량운행일지 프로젝트의 GitHub Actions 워크플로우를 다룰 때 에이전트와 개발자가 준수해야 할 규칙이다.

---

## 1. 워크플로우 구성

`.github/workflows/` 디렉터리에 다음 3가지 핵심 워크플로우가 존재한다.

1. **`ci.yml` (CI/CD 검증)**
   - **트리거**: PR 생성·갱신, `master` 브랜치 푸시. **단 문서 전용 master 푸시는 제외**(§1.2)
   - **목적**: 빌드 및 테스트 통과 여부 검증 (Lint, Type Check, Build, Test)
2. **`deploy.yml` (프로덕션 배포)**
   - **트리거**: **`ci.yml` 완료(`workflow_run`)** — master 푸시가 직접 부르지 않는다. CI가 돌지 않으면 배포도 돌지 않는다(§1.2)
   - **목적**: Firebase Hosting, Functions, Firestore Rules 배포
3. **`preview.yml` (미리보기 배포)**
   - **트리거**: PR 생성
   - **목적**: PR에서 변경된 내용을 임시 Firebase Hosting URL로 배포하여 시각적 검증

### 1.1 `gemini-review.yml` (PR 자동 코드 리뷰) — 게이트가 아니다

`scripts/gemini-pr-review.ts`가 PR diff를 Gemini(`gemini-3.1-flash-lite`)에 보내 리뷰 코멘트를
남긴다. 범용 리뷰봇과 다른 점은 **CLAUDE.md와 `.agent/rules/`를 변경 경로에 맞춰 골라
프롬프트에 싣는다**는 것이다(규칙 파일이 단일 원본이므로 규칙을 고치면 리뷰 기준도 따라온다).

- **머지를 막지 않는다.** 실패해도 항상 exit 0이고 필수 체크로 걸지 않는다. 기계 판정을
  게이트로 쓰면 실패가 일상이 되어 진짜 실패를 못 알아본다. 판정의 축은 CI(lint·타입·테스트·
  Rules·E2E·번들 예산·CodeQL)에 그대로 둔다.
- **막지 않되 조용히 넘기지도 않는다.** 실패는 `::warning` 주석으로 실행 요약에 남긴다.
  모델 ID 오타나 API 형식 변경처럼 **항상** 실패하는 고장은 exit 0만 하면 "리뷰가 원래 안
  붙는 것"과 구별되지 않아 몇 달을 모르고 지나간다(Phase 114의 fail-open과 같은 함정).
- **봇이 쓴 코멘트만 갈아쓴다.** 갈아쓰기 식별자(마커)는 보이지 않는 HTML 주석이라 누구나
  자기 코멘트에 심을 수 있다. 작성자 확인 없이 마커만 보고 고르면, 공개 저장소에서 PR을 연
  사람이 마커 코멘트를 미리 남겨 리뷰 대상을 자기 코멘트로 돌릴 수 있다(`pull-requests: write`
  토큰은 남의 코멘트도 수정한다). 봇 작성자로 걸러 찾고, 없으면 새로 만든다.
  **마커는 본문 맨 앞에 있을 때만 인정한다**(`findOwnComment`). Gemini와 Claude 리뷰가 같은
  `github-actions[bot]`으로 쓰고 리뷰 본문은 diff를 인용하므로, 리뷰어 코드를 고치는 PR에서는 상대
  마커가 본문 중간에 실린다 — `includes`로 고르면 서로의 리뷰를 덮어쓴다(#670에서 실제로 인용됨).
- **프롬프트가 CI 중복 지적을 금지한다.** 포맷·미사용 변수·타입 오류·테스트 실패·번들 크기는
  이미 게이트가 막으므로 리뷰에 적으면 노이즈다.
- **`GEMINI_API_KEY`가 저장소 시크릿과 Dependabot 시크릿 두 곳에 필요하다.** `pull_request`
  이벤트에서 Dependabot PR은 Dependabot 시크릿만 받는다. 없으면 조용히 건너뛴다(워크플로는 초록).
  Functions가 쓰는 Secret Manager 키와는 별개 키를 쓴다 — 사고 범위를 분리한다.

**이벤트는 `pull_request`다 — `pull_request_target`으로 되돌리지 말 것.** 원래는 Dependabot
PR에도 시크릿을 주려고 `pull_request_target`을 썼지만, GitHub가 **2026-12-02부터 공개 저장소의
`pull_request_target`을 기본 정책으로 막아** 모든 실행이 `startup_failure`로 끝났다. 이 워크플로는
실패해도 초록이라 사흘간 리뷰가 0건인 것을 아무도 몰랐다. 되돌리려면 저장소 Settings → Actions →
Policies에서 허용 정책을 만들어야 하는데, GitHub 권고("꼭 필요할 때만")에 따라 그 대신 Dependabot
시크릿을 등록하는 쪽을 택했다.

- **포크 PR은 잡이 돌지 않는다**(`if: head.repo.full_name == github.repository`). 시크릿이 없어 할
  일도 없다.
- **PR 머지 커밋의 스크립트가 시크릿과 함께 돈다.** 시크릿을 받는 건 쓰기 권한자의 브랜치와
  Dependabot뿐이고, Dependabot은 의존성 파일만 바꾸며 이 스크립트는 의존성이 없다. 그래서 의존성
  설치·빌드·테스트를 이 워크플로에 **추가하지 않는다** — 추가하면 Dependabot PR의 패키지 코드가
  시크릿과 함께 실행된다.
- 덕분에 `gemini-review.yml`·`scripts/gemini-pr-review.ts`를 고치는 PR이 **고친 버전으로** 리뷰된다
  (`pull_request_target` 시절에는 base 버전이 돌아 효과를 머지 뒤 다음 PR에서야 확인했다).
- **액션은 SHA로 고정한다.** 액션 정의도 PR head에서 읽으므로, Dependabot의 액션 갱신 PR에서 새 릴리스가
  시크릿과 함께 먼저 돈다. SHA 고정이면 Dependabot이 SHA째 올려 diff에 드러난다.
- **"초록 = 리뷰가 됐다"가 아니다.** 코멘트가 실제로 달렸는지 가끔 확인한다. Dependabot PR에서
  `pull-requests: write`로 코멘트가 써지는지는 전환 뒤 첫 Dependabot PR에서 확인한다.

스크립트는 **의존성이 없다** — Node 24의 TS 타입 스트리핑과 내장 `fetch`만 쓰므로 워크플로에
`npm ci`가 없다(리뷰 1회당 20초 이상 절약). 그래서 타입 스트리핑이 지원하지 않는 문법
(enum·namespace·파라미터 프로퍼티)은 이 파일에 쓸 수 없다.

### 1.1.1 `claude-review.yml` (위험한 변경 심층 리뷰) — 역시 게이트가 아니다

모든 PR은 위 Gemini 리뷰가 본다. **워크플로·보안 규칙·`firebase.json`·런타임 버전(`.node-version`·
`functions/package.json`)·함수 등록과 트리거·`src/lib/firestore/`·리뷰어 자신**을 건드린 PR에만
`scripts/claude-review/claude-pr-review.ts`가 Claude Opus 5.5로 한 번 더 리뷰한다. 계기는 #664다 —
Functions를 nodejs24로 올렸는데 Gen1 함수가 nodejs24를 지원하지 않아 배포가 깨졌다. diff만 보면 문제가
없어 보이는 **diff 밖의 제약**을 보게 하는 것이 이 리뷰의 몫이다.

- **위험 경로의 단일 원본은 워크플로의 `paths:`다.** 스크립트는 경로를 다시 판정하지 않는다. 경로를
  더하거나 뺄 때 이 목록만 고친다(지난 한 달 기준 PR의 약 45%가 해당).
  그래서 나중 푸시에서 위험 경로 변경을 되돌리면 워크플로가 다시 돌지 않아 **이전 Claude 코멘트가 그대로
  남는다** — 낡은 코멘트일 수 있으니 커밋 시점을 보고 읽는다.
- 프롬프트·규칙 선택·diff 상한·코멘트 갈아쓰기는 Gemini 리뷰어의 함수를 그대로 쓴다. 마커가 달라
  서로의 코멘트를 건드리지 않는다. 실패는 Gemini와 같이 `::warning`으로 남기고 잡은 초록이다.
- **이 워크플로는 SDK를 설치한다** — Anthropic 공식 SDK만 든 `scripts/claude-review/` 폴더 하나를
  lockfile 그대로 `npm ci --ignore-scripts`로. 루트 의존성 설치·빌드·테스트는 넣지 않는다(테스트가 막는다).
  SDK 버전은 package.json에 정확히 고정하고, 갱신은 그 폴더 전용 Dependabot PR로만 들어온다.
- **시크릿 `ANTHROPIC_API_KEY`는 저장소 시크릿에만 둔다.** Dependabot PR·포크 PR·초안 PR은 잡을
  건너뛴다. Functions가 쓰는 Claude 키와 별개 키·별개 워크스페이스이고, Console에서 월 사용 한도를 건다.
- **코멘트 끝에 회당 토큰 수와 어림 비용을 적는다.** 한도를 조정하거나 모델(Sonnet)·effort를 바꿀 때
  이 숫자를 근거로 삼는다. 지금은 effort `medium`(Opus 5.5 기본값)이다.
- 스크립트는 SDK를 `callClaude` 안에서만, 모듈 이름을 변수로 두고 불러온다. 글자 그대로 import하면
  이 폴더를 설치하지 않는 CI 단위 테스트에서 vitest가 경로를 미리 확인하다 실패한다.

---

### 1.2 문서 전용 푸시는 CI도 배포도 돌지 않는다

`ci.yml`의 **master 푸시** 트리거에 경로 제외가 걸려 있다.

```yaml
paths-ignore:
  - 'docs/**'
  - '**.md'
```

1회 풀 사이클이 약 20분(CI ~16분 + Deploy ~4분)이라 문서 전용 푸시가 Actions 분량의 주된
소비처였기 때문이다(구현이력 Phase 91).

**여기서 놓치기 쉬운 것은 배포까지 함께 멈춘다는 점이다.** `deploy.yml`은 푸시가 아니라
`workflow_run`으로 **`ci.yml` 완료를 받아** 돈다. CI 실행이 아예 생성되지 않으면 그것을 받을
배포도 생성되지 않는다.

따라서 문서만 바꾼 PR을 머지하면 **master에 그 커밋의 워크플로 실행이 하나도 생기지 않는다.**
Actions 화면이 비어 있는 것이 정상이고, 배포를 기다리면 오지 않는다 — 2026-08-29에 실제로
그렇게 기다렸다(#240, 구현이력 Phase 177).

- **PR 트리거에는 이 제외가 없다.** 문서 PR에서도 `ci`·`e2e`는 정상적으로 돈다. 건너뛰는 것은
  **머지 후 master 푸시**뿐이다. PR이 초록이었다고 배포가 돈 것은 아니다.
- 코드와 문서가 섞인 푸시는 정상 실행된다.
- `.md` 전용 변경의 `sync:agents --check`는 다음 코드 푸시에서 검증된다.
- 문서 변경을 정말 배포해야 하면(랜딩에 노출되는 정적 파일 등) Deploy를 `workflow_dispatch`로
  수동 실행한다.

---

### 1.3 게이트를 무력화하는 두 함정 — `skipped`와 concurrency

필수 체크는 **`skipped`를 성공으로 취급한다.** 여기서 두 가지가 나온다(구현이력 Phase 136).

**① 잡을 `if`로 건너뛰어도 그 이름의 체크 런은 `skipped`로 생성된다.**
앞선 실행이 실패해 있었다면 **본문 수정만으로 빨간 PR이 초록이 된다.** master는 보호 브랜치이므로 실제 머지 위험이다.

→ 그래서 `edited`를 `ci.yml`에 두지 않고 `ci-retarget.yml`로 분리했다. 거기서 건너뛰는 잡 이름은 `revalidate` 하나뿐이고 **게이트가 한 번도 쓰지 않는 이름이라 덮어쓸 대상이 존재하지 않는다.**

**새 워크플로·잡을 추가할 때 지킬 것:**

- 제목·본문 `edited`로 발화하는 워크플로의 **잡 이름 ∩ 게이트 이름 = ∅** 이어야 한다
- 잡을 조건부로 건너뛰게 만들 때는 **그 이름이 필수 체크 목록에 있는지** 먼저 본다
- 새 잡을 게이트로 쓰려면 **브랜치 보호의 필수 체크 목록에 사람이 직접 추가**해야 한다. 하기 전까지 그 잡은 경고등이지 게이트가 아니다

**② concurrency 그룹이 진짜 실행을 죽인다.**
`cancel-in-progress`가 걸린 그룹을 메타 이벤트(제목·본문 수정)와 코드 푸시가 공유하면, 본문 수정 한 번이 진행 중이던 진짜 CI를 취소하고 잡이 전부 `skipped`인 실행이 그 자리를 차지한다 — **그 커밋에 게이트 결과가 하나도 남지 않는다.** 실제로 발생했다(실행 465 → 466).

→ 그룹 이름에 `meta`/`code` 구분자를 붙여 격리한다. `ci-retarget.yml`이 `ci.yml`과 **다른 그룹**을 쓰는 이유도 같다(2026-08-02 PR #115에서 실제로 진짜 CI가 죽었다).

### 1.4 게이트는 순서 때문에 묶이지 않게 한다

`Security audit`이 `ci` 잡의 마지막 스텝이던 시절, 앞 스텝이 하나라도 깨지면 감사가 **실행되지 않고 `skipped`** 됐다. 체크에는 "설치 실패"로만 뜨고 **감사 미실행 사실은 어디에도 남지 않는다.** 의존성 PR이야말로 감사가 가장 필요한 자리인데 정확히 거기서 빠졌다.

- **위치 때문에 묶인 것과 실제 의존을 구분한다.** E2E·번들 예산은 빌드 산출물이 실제로 필요하므로 의존을 남기고, 그렇지 않은 것은 `needs` 없는 독립 잡으로 뺀다
- 실패 마스킹을 막으려면 선행 산출물이 필요한 스텝만 `steps.<id>.outcome`으로 묶고 나머지는 `!cancelled()`로 각자 결론짓는다. 기본 동작은 한 번에 하나씩만 드러내 **16분 CI를 실패 개수만큼 반복시킨다**
- 번들 예산은 **빌드 직후**에 둔다. E2E 뒤에 두면 플레이크 한 번에 예산 초과가 묻힌다
- 올릴 수 없는 메이저는 Dependabot `ignore`로 막고 PR을 닫는다. 열어 두면 매주 되살아나 CI를 빨간 상태로 점유하는데, **실패가 일상이 되면 진짜 실패를 못 알아본다**

### 1.5 배포 트리거는 **원본 저장소의 push**로만 — `branches` 필터는 경계가 아니다

`workflow_run`의 `branches` 필터는 base가 아니라 **선행 실행의 `head_branch`**에 걸린다. 그리고 `pull_request` 실행의 `head_branch`는 PR 소스 브랜치 이름이다. 이 저장소는 공개라 누구나 포크 PR을 열 수 있고, **포크의 기본 브랜치 이름은 원본과 같은 `master`다** — 그 브랜치에서 PR을 열면 `branches: [master]`를 그대로 통과한다.

통과하면 `deploy.yml`이 그 PR의 커밋을 체크아웃해 `npm ci`·`npm run build`를 돌리는데, 이 잡은 `FIREBASE_SERVICE_ACCOUNT`를 포함한 시크릿을 전부 들고 있다. 즉 **남의 코드가 프로덕션 자격증명으로 실행된다**(2026-09-12 감사 발견 1).

이 경로 앞에는 방벽이 **세 겹** 있었고 **셋 다 우회 가능했다**. 우연한 방벽을 경계로 세지 않기 위해 각각을 적어 둔다:

1. **브랜치 이름 습관** — `fix/…`·`chore/…`로 지어 왔을 뿐, 규칙이 아니다. 포크의 기본 브랜치는 `master`다
2. **최초 기여자 승인**(`fork-pr-contributor-approval: first_time_contributors`) — 한 번 머지된 계정에는 걸리지 않는다
3. **prebuild env 게이트** — `scripts/generate-sw-config.ts`가 Firebase 환경변수 누락 시 `process.exit(1)`을 해서, 포크 PR(시크릿 미지급 → `.env` 빈 값)은 CI가 초록으로 끝나지 못했다

**3번이 뚫리는 이유가 핵심이다.** `pull_request` 이벤트의 워크플로와 스크립트는 **PR의 머지 커밋에서 읽히므로**, 공격자는 자기 포크에서 `ci.yml`과 `scripts/`를 통째로 고쳐 모든 스텝을 통과시킬 수 있다(`name:`까지 맞추면 `workflows:` 필터도 통과한다). 즉 **선행 CI가 무엇을 검사하든 그 검사 자체가 공격자 소유**이므로, "CI가 초록이었다"는 배포 잡의 신뢰 근거가 되지 못한다.

- **시크릿을 쥔 잡의 `if:`에는 항상 두 자물쇠를 건다.** `workflow_run.event == 'push'`(포크 PR발 실행은 `pull_request`라 잘린다) + `workflow_run.head_repository.full_name == github.repository`
- GitHub 기본값 `fork-pr-contributor-approval: first_time_contributors`를 방벽으로 치지 않는다. **한 번 머지된 계정에는 걸리지 않고**, 승인 버튼은 "배포하겠다"가 아니라 "CI 돌려보겠다"는 뜻으로 눌린다
- `pull_request_target`은 쓰지 않는다. 공개 저장소에서 GitHub 기본 정책이 막는다(2026-12-02~). 꼭 필요하면 PR head를 절대 체크아웃·실행하지 않는 조건으로, 저장소 Actions 정책 허용과 함께 쓴다
- 새 워크플로에 시크릿을 붙일 때는 [preview.yml](../../.github/workflows/preview.yml)의 `github.event.pull_request.head.repo.full_name == github.repository`를 본뜬다

## 2. 배포 및 의존성 환경

### 2.1 Node.js 버전 고정
- **로컬·CI는 Node.js 24, Cloud Functions 런타임은 Node.js 22로 고정한다.** 기준은 `.node-version`·`package.json` `engines`·워크플로 `node-version`(24)과 `functions/package.json` `engines`(22)이고, 하네스 Doctor 1번 검사가 어긋남을 잡는다.
- 2026-12-05에 22에서 24로 올렸다(#664). Node 22는 2027-04-30에 지원이 끝나고 Cloud Functions `nodejs22`는 2027-10-31에 폐기된다. **Functions 런타임은 같은 날 배포가 실패해 22로 되돌렸다** — Gen1 함수 `onUserDelete`(auth.user().onDelete — Gen2 대체 트리거 없음)가 nodejs24를 지원하지 않는다. 2027-10-31 전에 Gen1을 없애고 Functions도 24로 올려야 한다. 예전에 보고된 Node 24의 Rollup 빌드 실패는 Node 24.22에서 재현되지 않았다.
- 다음 메이저(26)는 배포에 쓰는 firebase-tools가 `nodejs26` 런타임을 지원한 뒤에 같은 방식으로 올린다.
- 로컬 셸 Node가 24가 아니면 `fnm use 24`를 동반한다.

### 2.2 Cloud Functions 빌드 최적화
Cloud Build에서의 2차 불필요한 빌드를 방지하기 위해 다음 설정을 유지한다.
- `functions/package.json`의 스크립트: `"gcp-build": ""`
- `functions/package.json`의 진입점: `"main": "lib/functions/src/index.js"`
- GitHub Actions 배포 단계에서 `firebase deploy --only functions` 실행 전, 로컬 워크스페이스에서 `cd functions && npm run build`를 선행하여 트랜스파일링된 결과물(`lib/`)을 업로드한다.

### 2.3 `.firebaseignore` 규칙
배포 시 용량 초과나 불필요한 파일 전송을 막기 위해 Cloud Functions 전송 범위는 최적화되어야 한다.
- `node_modules/`, `src/` (TypeScript 원본), 테스트 파일 등은 배포 대상에서 제외된다.

### 2.4 머지는 GitHub 자동 머지로 — 연속 배포는 Deploy 워크플로가 막는다
- 2026-10-29부터 저장소의 **Allow auto-merge**를 켰다. PR을 연 뒤 `gh pr merge <번호> --auto --squash`를 걸어 두면
  필수 검사(`ci`·`e2e`·`functions-tests`·`security-audit`)가 초록이 되는 순간 GitHub가 squash 머지한다.
  에이전트가 CI를 지켜보다가 머지할 필요가 없다. 사용자가 직접 판단하겠다고 한 PR에만 걸지 않는다.
- master 머지(= 푸시)마다 Deploy가 **함수 전체**를 갱신한다. 배포가 연달아 돌면 Cloud Functions API
  한도(`Quota Exceeded`)에 걸려 일부 함수 갱신이 실패하고, **그 Deploy의 Hosting 단계가 실행되지 않는다**
  (2026-10-01 실제 발생 — 사용자가 Discord·화면으로 먼저 발견, Phase 235). 예전에는 사람이 "앞 Deploy 확인 뒤 다음 머지"로
  막았고, 자동 머지는 그 순서를 지켜 주지 않으므로 이제 **Deploy 워크플로가 막는다**:
  - `concurrency: production-deploy`로 한 번에 하나만 돈다(기존).
  - **직전 배포와 간격 두기** — 직전 배포가 5분 안에 끝났으면 남은 시간만큼 기다린 뒤 함수를 배포한다.
  - **한도 초과 재시도** — 함수 배포가 한도 초과로 실패하면 90초 뒤 한 번 더 배포한다(실패한 함수만 다시 올라간다).
- master CI는 concurrency로 앞선 실행을 취소하므로, 짧은 간격으로 두 건이 머지되면 중간 커밋의 Deploy는 skipped/cancelled로
  보이고 뒤 커밋의 배포가 둘을 함께 싣는다. 정상이다.
- 배포 결과는 여전히 확인해 보고한다. 판정: 함수마다 `Successful update/create operation`(일시적 `failed to update function`은
  재시도로 성공하면 정상), Hosting `release complete`.
- 재시도까지 실패했다면 로컬 `firebase deploy`가 아니라 `gh run rerun <run-id> --failed`로 복구한다.
- 문서 전용 PR은 Deploy가 돌지 않는다(§1.2).

---

## 3. Dependabot 및 Secret 관리

Dependabot이 생성한 PR은 저장소의 Repository Secrets에 직접 접근할 권한이 없다.

### 3.1 Firebase Service Account 에러
- Dependabot PR 빌드 시 Firebase 배포 키나 서비스 계정 인증 에러(`firebaseServiceAccount` 접근 불가)가 발생할 수 있다.
- CI 설정에서 `if: ${{ github.actor != 'dependabot[bot]' }}` 조건을 사용하여, Dependabot이 생성한 PR에서는 배포 관련 Secret을 요구하는 Step(예: Preview 배포)을 우회하도록 구성해야 한다.

---

## 4. Sentry 릴리즈 · 소스맵 업로드

배포 워크플로([.github/workflows/deploy.yml](../../.github/workflows/deploy.yml))가 **배포가 성공한 뒤에만** `@sentry/cli`로 릴리즈를 등록한다. `@sentry/vite-plugin`은 쓰지 않는다 — 빌드 실패가 곧 배포 실패가 되는 것을 피하고, 실패한 배포가 릴리즈로 잡히지 않게 하려고 업로드를 배포 이후 단계로 분리했다.

### 4.1 파이프라인

| 단계 | 무엇을 하나 |
|---|---|
| 릴리즈 버전 | 프런트(`VITE_SENTRY_RELEASE`)는 배포 커밋 SHA(`SENTRY_RELEASE_VERSION`). Functions(`functions/.env`의 `SENTRY_RELEASE`)는 **`functions/`·`shared/`를 마지막으로 바꾼 커밋** SHA다. 배포 커밋을 넣으면 env가 배포마다 바뀌어 화면만 고친 배포도 함수 81개를 전부 다시 올리고, 그 갱신이 분당 갱신 한도(429)를 건드렸다(2026-11-21 변경). 이 값을 배포 커밋으로 되돌리지 않는다 |
| 소스맵 생성 | `SENTRY_SOURCEMAPS=1`일 때만 [vite.config.js](../../vite.config.js)이 `sourcemap: 'hidden'`으로 만든다. 평소 빌드에는 소스맵이 없다 |
| 업로드 | `sentry-cli sourcemaps upload --url-prefix '~/assets' dist/assets` — 번들 URL이 `https://<host>/assets/*.js`이므로 접두어를 맞춰야 매칭된다 |
| 커밋 연결 | `releases set-commits --auto`. Sentry의 GitHub 연동이 없으면 이 단계만 경고를 남기고 넘어간다(배포는 실패하지 않는다) |
| 마감 | `releases finalize` + `deploys new -e production` |

소스맵은 `firebase.json`의 `hosting.ignore`가 `**/*.map`을 제외해 **프로덕션에 배포되지 않는다**(원본 코드 비공개 유지).

### 4.2 필요한 저장소 설정

| 이름 | 종류 | 없으면 |
|---|---|---|
| `SENTRY_AUTH_TOKEN` | Secret | 이 스텝만 건너뛴다. 릴리즈 태깅 자체는 이벤트의 `release` 값으로 Sentry가 자동 생성하므로 동작하고, 스택트레이스만 압축된 번들 그대로 남는다 |
| `SENTRY_ORG` | Variable | 기본값 `socialprism` |
| `SENTRY_PROJECT` | Variable | 기본값 `javascript-react` |
| `SENTRY_PROJECT_FUNCTIONS` | Variable (선택) | Functions가 프런트와 같은 Sentry 프로젝트로 보고한다고 가정 |

### 4.3 함정 — 빈 값으로 등록된 시크릿

`gh secret list`와 웹 UI는 **이름만 보여 준다.** 값이 비어 있어도 목록에는 정상으로 보이고, `gh secret set`의 마스킹 프롬프트는 빈 입력을 그대로 저장하면서 `✓ Set`을 찍는다. 그래서 "등록했는데 안 된다"가 성립한다 — 2026-08-30~31에 배포 4건이 이 상태로 지나갔다.

- **등록은 웹 UI에서 한다.** Settings → Secrets and variables → Actions의 입력 칸은 값이 그대로 보이므로 붙여넣기 실패를 눈으로 잡을 수 있다. CLI로 해야 하면 `Read-Host`로 먼저 길이를 확인한 뒤 `--body`로 넘긴다.
- **값은 누구도 다시 읽을 수 없다.** 대신 갱신 시각으로 "새로 썼는지"는 확인된다.

```bash
gh secret list
```

게이트는 `Sentry 릴리즈 게이트 판정` 스텝이 토큰 유무를 보고 output으로 내며, **없으면 `::warning`을 실행 요약에 남긴다.** 잡 레벨 env로 판정하던 시절에는 시크릿 미설정과 빈 값이 똑같이 조용한 `skipped`로 끝나 배포가 초록인 채 소스맵만 계속 빠졌다.

최근 배포에서 이 스텝이 돌았는지 확인한다. `✓`면 성공, `-`면 skipped다.

```bash
gh run list --workflow=deploy.yml --limit 1
```

```bash
gh run view <실행ID> -v
```

> 파이프·`grep`을 쓰지 않는 형태다. 이 저장소의 주 셸인 PowerShell에는 `grep`이 없고(`Select-String`),
> `gh run view`에는 `--workflow` 플래그가 없다(그건 `gh run list`용).

토큰 발급·갱신 절차는 [OPERATIONS.md](../../OPERATIONS.md) §5.1.1 참고.
