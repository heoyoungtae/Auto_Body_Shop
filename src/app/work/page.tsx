// 작업 공정(대표 2026-12-11 "메뉴를 통합하여 작업공정으로"): 옛 작업·공정 목록과 작업 보드(2026-12-05)를 한 화면으로.
// 여러 차의 파츠×작업 칸을 한 화면에. 작업자가 칸을 골라 잡고(시작) 끝낸다. 위에 작업 지시 대기·관제 못 읽음 줄, 작업장 태블릿 단추.
// 모양은 태블릿 형식(대표 2026-12-11, board-grid.tsx 현황 줄 + tablet-screen PcBoard 표), 칸 누르기는 작업장 태블릿과 같은 규칙(대표 2026-12-16)
import Link from "@/app/_link";
import { getDb } from "@/db/runtime";
import { CAR_TASKS, PART_TASKS } from "@/modules/repair/parts-task";
import { chipAction, partsBoard, pastBoard } from "@/modules/repair/parts-board";
import { workBoard } from "@/modules/repair/work";
import { rscFollowBanner } from "@/modules/partner/rsc-follow";
import { can } from "@/modules/auth/permissions";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { dayStatus } from "@/modules/staff/punch";
import { loadTablet } from "@/modules/repair/tablet";
import { tabletData } from "./tablet/tablet-data";
import { TabletScreen, type TCell } from "./tablet/tablet-screen";
import { dropStartedExtraAction, rscFollowNowAction } from "./actions";
import { boardJam } from "@/modules/repair/board-jam";
import { todayCars, todayFlow } from "@/modules/repair/board-today";
import { cellChecks, loadPartsTask } from "@/modules/repair/parts-task-store";
import { loadPolicy } from "@/modules/platform/policy";
import { skillOf } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { currentLevels } from "@/modules/staff/service";
import { eq } from "drizzle-orm";
import { appUser } from "@/db/schema";
import { requireUser } from "../_lib/session";
import {
  buttonClass,
  Card,
  Empty,
  ErrorBox,
  Notice,
  PageTitle,
} from "../_ui";
import { SubmitButton } from "../_submit";
import { LiveRefresh } from "../_live";
import { loadAppLook } from "@/modules/platform/app-look";
import { boardAction } from "./board/actions";
import { BoardFind } from "./board/board-find";
import { BoardGrid } from "./board/board-grid";
import { reportSummaries } from "@/modules/repair/work-report";

export default async function PartsBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; past?: string; out?: string; error?: string; notice?: string }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const now = new Date();
  const [all, { needOrder }, book, levels, pol, ptCfg, flow, look] = await Promise.all([
    partsBoard(db, now, user.viewBranchId),
    workBoard(db, now, user.viewBranchId),
    loadPeopleBasis(db),
    currentLevels(db),
    loadPolicy(db),
    loadPartsTask(db),
    todayFlow(db, now, user.viewBranchId),
    loadAppLook(db),
  ]);
  const myLevels = levels.get(user.id) ?? {};
  // 지난 차량 공정 찾기(대표 2026-12-13 "작업 공정 메뉴에서만"): 끝난 작업 지시서에서 찾아 보기만
  const pastQ = (q.past ?? "").trim().slice(0, 60);
  // 출고일 거르기(대표 2026-12-20): 날짜만 넣어도 그날 출고한 차를 모두 보여 준다
  const pastOut = /^\d{4}-\d{2}-\d{2}$/.test(q.out ?? "") ? q.out! : "";
  const past = pastQ || pastOut ? await pastBoard(db, pastQ, now, user.viewBranchId, { out: pastOut || undefined }) : null;
  const pastTasks = past ? [...PART_TASKS, ...CAR_TASKS].filter((t) => past.cars.some((c) => c.cells.some((x) => x.process === t))) : [];
  // 관제를 두 번 넘게 못 읽으면 알림 줄(옛 작업·공정 화면에서 옮김). 공장장은 여기서 '관제에서 지금 읽기'
  const rscDown = await rscFollowBanner(db);
  const boss = can(user, "work.assign");
  // 칸 스스로 점검(대표 2026-12-14): 관리자에게만 '확인 필요' 줄. 띠를 켤지·무엇을 볼지는 설정 › 파츠×작업 '공정 칸 확인'
  const checks = boss && ptCfg.cellCheck.band ? await cellChecks(db, now, ptCfg.cellCheck) : [];
  const activeIds = new Set((await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.active, true))).map((x) => x.id));
  const mineOnly = q.f === "mine";
  // 역량(설정 › 인사 기준 › 역량 직무·단계 '작업 보드 거르기'): 기술자는 그 작업의 직무가 혼자 맡는 단계 이상인 빈 칸만
  const minSolo = pol["competency.min_solo_level"];
  const skillFits = (process: string) => {
    if (book.boardFilter !== "solo" || !user.roles.includes("technician")) return true;
    const sk = skillOf(book, process);
    return !sk || (myLevels[sk] ?? 0) >= minSolo;
  };
  const back = mineOnly ? "/work?f=mine" : "/work";
  // 막히는 곳(대표 2026-12-06): 그 작업을 혼자 맡을 수 있는 사람이 없으면 머리 칸에 알림
  const nobody = (t: string) => {
    const sk = skillOf(book, t);
    return !!sk && ![...levels.entries()].some(([uid, l]) => activeIds.has(uid) && (l[sk] ?? 0) >= minSolo);
  };
  // 내 칸·잡을 수 있는 칸이 있는 차만
  const cars = mineOnly
    ? all.filter((c) =>
        c.cells.some((x) =>
          x.assignee === user.id
            ? !x.endedAt
            : chipAction(user, x, c.rsc) !== "none" && skillFits(x.process),
        ),
      )
    : all;
  const tasks = [...PART_TASKS, ...CAR_TASKS].filter((t) =>
    cars.some((c) => c.cells.some((x) => x.process === t)),
  );
  // 정체 구간(대표 2026-12-07): 작업(열)마다 원활·주의·정체, 칸마다 기다린 시간(시작~지금 그대로, 대표 2026-12-19). 기준은 설정 › 작업·검사 기준 › 파츠×작업
  const jamCfg = ptCfg.jam;
  const jam = jamCfg.on
    ? boardJam(cars, tasks, jamCfg, now)
    : null;
  // 칸 누르기는 작업장 태블릿과 같은 규칙(대표 2026-12-16 "규칙은 태블릿과 동일하게"): 누르는 사람 = 로그인한 본인.
  // 시작 자리 고르기·앞 공정 확인·이어서 작업/대신 끝냄·길게 눌러 되돌리기·관제 보내기·역량 잠금·출근해야 누름 모두 태블릿 그대로
  const tab = await (async () => {
    const cfg = await loadTablet(db);
    const st = await dayStatus(db, user.id, seoulDate(now), now);
    const b = await tabletData(db, user.viewBranchId, cfg, () => user.id, st.open, { carTasks: "row" });
    const order = new Map(cars.map((c, i) => [c.id, i]));
    const keep = b.tasks.map((t, i) => [t, i] as const).filter(([t]) => (tasks as string[]).includes(t.key));
    const tcars = b.cars
      .filter((c) => order.has(c.id))
      .sort((x, y) => order.get(x.id)! - order.get(y.id)!)
      .map((c) => ({ ...c, rows: c.rows.map((r) => ({ ...r, cells: keep.map(([, i]) => r.cells[i]) })).filter((r) => r.cells.some(Boolean)) }));
    const workers = b.workers.some((x) => x.id === user.id) ? b.workers : [...b.workers, { id: user.id, name: user.name, skills: [], inToday: st.open }];
    const flat = tcars.flatMap((c) => c.rows.flatMap((r) => r.cells.filter((x): x is TCell => !!x)));
    const counts = {
      now: flat.filter((x) => x.state === "now").length,
      wait: flat.filter((x) => x.state === "wait").length,
      done: flat.filter((x) => x.state === "done").length,
      mineNow: flat.filter((x) => x.state === "now" && x.mine).length,
      mineWait: flat.filter((x) => x.state === "wait" && x.tap === "start").length,
      mineDone: flat.filter((x) => x.state === "done" && x.mine).length,
    };
    return { data: { ...b, cars: tcars, tasks: keep.map(([t]) => t), workers, worker: user.id }, counts };
  })();
  // 찾기 칸 고르기 목록: 작업자 이름(관제 작업자는 맞춘 직원 이름)·차량번호·파츠
  const suggest = [
    ...new Set([
      ...cars.flatMap((c) => c.cells.filter((x) => !(x.endedAt && x.rscAuto)).map((x) => x.assigneeName ?? "")),
      ...cars.map((c) => c.plateNo),
      ...cars.flatMap((c) => c.cells.map((x) => x.part ?? "")),
    ]),
  ].filter(Boolean);
  const startedMine = all.some(
    (c) =>
      !c.rsc &&
      c.cells.some((x) => x.assignee === user.id && x.startedAt && !x.endedAt),
  );
  return (
    <>
      <PageTitle
        help="work"
        std="STD-04"
        sub={
          <>
            칸 누르기는 작업장 태블릿과 같습니다. <LiveRefresh on={look.live.on} backupSec={look.live.backupSec} />
          </>
        }
        actions={
          <>
            {/* 지난 차량 찾기: 위 찾기 칸은 지금 보드만 거르고, 이 칸은 끝난 차를 서버에서 찾는다 */}
            <form action="/work" className="inline-flex items-center gap-1.5" title="합격한 차(출고 대기·출고)의 공정을 찾아 봅니다(보기만). 차량번호·차종·전화번호(전체 또는 끝 4자리), 작업자·파츠도 됩니다. 띄어 쓰면 낱말마다 모두 맞는 차. 출고일을 고르면 그날 출고한 차만(날짜만 골라도 찾음)">
              {mineOnly && <input type="hidden" name="f" value="mine" />}
              {/* 이름표 '공정 이력'(대표 2026-12-13 "지난 차량이라 하지 말고 공정 이력") + 칸 + 돋보기 단추(대표 2026-12-13) */}
              <label htmlFor="past-find" className="text-sm font-semibold text-[var(--muted)]">공정 이력</label>
              <span className="inline-flex h-9 items-center rounded-md border border-[var(--line)] bg-[var(--surface)]">
                <input
                  id="past-find"
                  type="search"
                  name="past"
                  defaultValue={pastQ}
                  placeholder="차량번호·차종·전화번호"
                  aria-label="공정 이력 찾기: 차량번호·차종·전화번호"
                  className="h-full w-44 rounded-l-md bg-transparent px-2 text-sm outline-none"
                />
                <input
                  type="date"
                  name="out"
                  defaultValue={pastOut}
                  aria-label="공정 이력 출고일"
                  title="출고일: 그날 출고한 차만"
                  className="h-full border-l border-[var(--line)] bg-transparent px-2 text-sm outline-none"
                />
                <button type="submit" className="grid h-full w-9 place-items-center rounded-r-md border-l border-[var(--line)] text-[var(--muted)] hover:text-[var(--accent)]" aria-label="공정 이력 찾기">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path d="M15.5 15.5 21 21" />
                  </svg>
                </button>
              </span>
            </form>
            <Link href="/work/tablet" className={buttonClass("secondary")} title="작업장에 둔 공용 태블릿 화면(작업자 얼굴·PIN으로 본인 확인)">
              작업장 태블릿
            </Link>
            <Link
              href={mineOnly ? "/work" : "/work?f=mine"}
              className={buttonClass(mineOnly ? "primary" : "secondary")}
              aria-pressed={mineOnly}
            >
              내 칸·빈 칸만
            </Link>
            {startedMine && (
              <form action={boardAction}>
                <input type="hidden" name="intent" value="finishMine" />
                <input type="hidden" name="back" value={back} />
                <SubmitButton>내 칸 모두 끝</SubmitButton>
              </form>
            )}
          </>
        }
      >
        작업 공정
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
        {rscDown && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <b>관제 못 읽음</b>(마지막 성공 {rscDown.lastOk ? seoulDateTime(rscDown.lastOk) : "없음"}) — 테크베이 차 칸은 공장장이 직접 끝낼 수 있습니다.{" "}
              {rscDown.fallbackHours}시간 넘게 못 읽으면 테크베이 차도 우리 앱 방식으로 돌아갑니다.
            </span>
            {boss && (
              <form action={rscFollowNowAction}>
                <input type="hidden" name="back" value={back} />
                <SubmitButton variant="secondary">관제에서 지금 읽기</SubmitButton>
              </form>
            )}
          </div>
        )}
        {checks.length > 0 && (
          <div className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
            <p className="flex flex-wrap items-center gap-x-3">
              <b>공정 칸 확인 필요 {checks.length}대</b>
              <span className="text-[var(--muted)]">견적·설정 기준과 칸이 어긋남</span>
              {/* 다시 맞추기로 정리될 것이 있을 때만(대표 2026-12-16): 시작한 칸은 아래 차 줄에서 정리 */}
              {can(user, "settings.edit") && checks.some((c) => c.fixable) && (
                <Link href="/settings/work-basis?tab=parts#rsc-match" className="ml-auto text-[var(--accent)] hover:underline">
                  다시 맞추기
                </Link>
              )}
            </p>
            <ul className="mt-1 space-y-1">
              {checks.map((c) => (
                <li key={c.woId}>
                  <Link href={`/work/${c.woId}`} className="font-semibold text-[var(--accent)] hover:underline">
                    {c.plate ?? c.docNo}
                  </Link>{" "}
                  {c.issues.join(" · ")}
                  {c.started.map((x) => (
                    <span key={x.id} className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
                      <span className="text-[var(--muted)]">{x.label}:</span>
                      {/* 견적이 바뀌어 빠진 칸에만(대표 2026-12-19: 견적 그대로인데 설정 기준이 바뀐 칸은 견적에 넣을 것이 없음) */}
                      {x.why === "estimate" && (
                        <Link href={`/repairs/${c.roId}#estimates`} className={buttonClass("secondary", true)} title="실제로 했으면 변경 견적에 그 작업 줄을 넣습니다. 줄이 들어가면 경고가 없어집니다">
                          실제로 함 · 견적에 넣기
                        </Link>
                      )}
                      <form action={dropStartedExtraAction}>
                        <input type="hidden" name="woId" value={c.woId} />
                        <input type="hidden" name="cellId" value={x.id} />
                        <input type="hidden" name="back" value={back} />
                        <SubmitButton
                          variant="secondary"
                          small
                          confirm={`${c.plate ?? c.docNo} ${x.label} 칸을 지울까요? 실제로 하지 않은 작업일 때만 지웁니다. 시작·끝 기록은 변경 이력에 남고, 칸은 되살릴 수 없습니다.`}
                        >
                          안 함 · 칸 지우기
                        </SubmitButton>
                      </form>
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
        {needOrder.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-[var(--accent)] px-3 py-2 text-sm">
            <b>작업 지시 대기 {needOrder.length}대</b>
            {needOrder.map((n) => (
              <Link key={n.roId} href={`/repairs/${n.roId}#work`} className="text-[var(--accent)] hover:underline">
                {n.plateNo} · {n.customerName}
              </Link>
            ))}
            <span className="ml-auto text-[var(--muted)]">고객 승인 끝 — 누르면 수리 건에서 작업 지시서를 만듭니다</span>
          </p>
        )}
      </div>
      {past && (
        <Card>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <b className="text-[15px]">공정 이력</b>
            <span className="text-sm text-[var(--muted)]">
              {pastQ && <>&lsquo;{pastQ}&rsquo; </>}
              {pastOut && <>출고 {pastOut} </>}
              {past.cars.length}대{past.more ? `(최근 끝난 ${past.cars.length}대만, 더 좁혀 찾으세요)` : ""} · 보기만
            </span>
            <div className="flex-1" />
            <Link href={back} className="text-sm text-[var(--muted)] hover:text-[var(--accent)]" aria-label="공정 이력 닫기">
              ✕ 닫기
            </Link>
          </div>
          {past.cars.length ? (
            <BoardGrid
              past
              cars={past.cars}
              tasks={pastTasks}
              user={user}
              back={back}
              jam={null}
              now={now}
              jamCfg={jamCfg}
              nobody={[]}
              reports={await reportSummaries(db, [...new Set(past.cars.map((c) => c.roId))])}
            />
          ) : (
            <Empty>{pastOut ? "그날 출고한 차 가운데 맞는 차가 없습니다." : "끝난 차 가운데 맞는 차가 없습니다."}</Empty>
          )}
        </Card>
      )}
      <Card>
        {/* 태블릿 형식(대표 2026-12-11): 차마다 파츠 한 줄 × 작업 칸, 오른쪽 결과보고서. 설명 줄 대신 위 현황 줄 */}
        {cars.length ? (
          <BoardGrid
            cars={cars}
            tasks={tasks}
            user={user}
            back={back}
            jam={jam}
            now={now}
            jamCfg={jamCfg}
            nobody={tasks.filter(nobody)}
            boss={boss}
            today={{ in: flow.in, out: flow.out, ready: flow.ready, ...todayCars(all) }}
            find={<BoardFind target="parts-board" suggest={suggest} />}
            reports={new Map()}
            counts={tab.counts}
            body={<TabletScreen help="work" embed pc={{ jamCfg, jamInfo: jam?.byTask ?? {}, nobody: tasks.filter(nobody) }} {...tab.data} notice={null} error={null} />}
          />
        ) : (
          <Empty>
            {mineOnly
              ? "내가 잡았거나 잡을 수 있는 칸이 없습니다."
              : "진행 중인 작업이 없습니다. 고객이 견적을 승인하면 작업 지시서가 만들어지고 여기에 나옵니다."}
          </Empty>
        )}
      </Card>
    </>
  );
}

