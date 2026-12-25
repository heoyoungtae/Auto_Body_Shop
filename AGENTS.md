<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 새 기능을 넣을 때 함께 넣을 것 (CI 실패의 대부분이 이것, 2026-12-11)

PR 을 올리기 전에 아래를 점검하고, `npm run typecheck && npx vitest run tests/unit` (약 1분)로 먼저 확인한다.

- [ ] **업무일지 문구**: `writeAudit` 로 새 대상(`entityType`)·기록 종류(`action`)를 남기면 `src/modules/journal/labels.ts` 의 `ENTITY`·`ACTION_LABEL`(또는 `VERB`·`SKIP_ACTIONS`)에 넣는다. 검사: `tests/unit/journal.test.ts`
- [ ] **화면 도움말**: 새 화면(page)·제목 있는 패널·입력 칸·정책값마다 도움말을 넣는다(화면 도움말 키, 패널 `help`, `FIELD_HELP`, 용어는 용어집). 검사: `tests/unit/help.test.ts`
- [ ] **기록 보관함 목록**: 조회줄 목록(`src/modules/listq/registry.ts` 의 `LISTS`)을 새로 만들면 `src/modules/listq/archive.ts` 의 `ARCHIVE` 에도 넣는다. 검사: `tests/unit/archive-lists.test.ts`
- [ ] **실시간 반영**: 새 업무 표를 만들면 화면 실시간 반영 알림 트리거를 붙인다(`CREATE TRIGGER <표>_live AFTER INSERT OR UPDATE OR DELETE ON <표> FOR EACH ROW EXECUTE FUNCTION live_notify_any()`, 마이그레이션 0127). 앱이 저절로 계속 쓰는 시스템 표(기록·상태 저장)는 붙이지 않는다. 화면을 열기만 해도(GET) 업무 표에 쓰는 화면은 만들지 않는다(열린 화면들이 서로 계속 새로 읽음).
- [ ] **법령 근거 글**: 앱 글에 '○○법 제N조' 근거를 넣거나 고치면 `LAW_REFS_WRITE=1 npx vitest run tests/unit/law-refs.test.ts` 로 `src/modules/law/refs.json` 을 다시 만든다(설정 › 법령 근거가 이 목록으로 조문을 받는다). 검사: `tests/unit/law-refs.test.ts`
- [ ] **약속 점검**: 대표가 새 원칙(늘 지켜져야 할 규칙)을 정하면, 그 원칙에 닿는 화면·계산 자리를 찾아 PR 글에 적고, 운영 자료로 대조할 수 있으면 `src/modules/platform/promise-check.ts` 의 `PROMISES` 에 약속을 한 줄 더한다(매일 정한 시각에 진행 중·최근에 끝난 차를 대조, 새 어긋남은 개발자 Q&A 로 자동). 검사: `tests/integration/promise-check.test.ts`
- [ ] 메뉴·주소를 더했으면 메뉴 찾기·주소 도움말 시험(`tests/unit/menu*.test.ts`, `route-help.test.ts`)도 통과하는지 본다.

CI 는 `빠른 검사`(타입+단위 시험, 1~2분) · `통합 시험 1~4/4`(DB 시험을 4대에 나눔) · `빌드` 를 동시에 돌리고, 마지막 `check` 가 셋을 묶는다.
통합 시험 하나만 돌릴 때: `npx vitest run tests/integration/<파일>.test.ts`

## 차형(차 그림) 만들기

새 차형을 그리거나 고칠 때는 `scripts/car-art/STANDARD.md`(차형 그리기 기준)를 먼저 읽고 시안 전 확인 목록을 모두 본다. 대표가 새로 정하거나 지적한 것은 그날 그 문서의 '바뀐 기록'에 더한다.
