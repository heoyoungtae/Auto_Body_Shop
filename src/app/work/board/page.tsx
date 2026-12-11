// 작업 보드(대표 2026-12-05): 여러 차의 파츠×작업 칸을 한 화면에. 작업자가 칸을 골라 잡고(시작) 끝낸다.
// 칸 한 번 = 잡기+시작, 한 번 더 = 끝. 테크베이 차는 관제 값 보기만. 모양은 태블릿 형식(대표 2026-12-11, board-grid.tsx)
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { CAR_TASKS, PART_TASKS } from "@/modules/repair/parts-task";
import { chipAction, partsBoard } from "@/modules/repair/parts-board";
import { partsMode } from "@/modules/repair/work";
import { boardJam } from "@/modules/repair/board-jam";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { workMinutes } from "@/modules/repair/work-rules";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadPolicy } from "@/modules/platform/policy";
import { skillOf } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { currentLevels } from "@/modules/staff/service";
import { eq } from "drizzle-orm";
import { appUser } from "@/db/schema";
import { requireUser } from "../../_lib/session";
import {
  buttonClass,
  Card,
  Empty,
  ErrorBox,
  Notice,
  PageTitle,
} from "../../_ui";
import { SubmitButton } from "../../_submit";
import { LiveRefresh } from "../../money/bank/live-refresh";
import { boardAction } from "./actions";
import { BoardFind } from "./board-find";
import { BoardGrid } from "./board-grid";
import { reportSummaries } from "@/modules/repair/work-report";

export default async function PartsBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; error?: string; notice?: string }>;
}) {
  const q = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const now = new Date();
  const [all, on, book, levels, pol, ptCfg, cal] = await Promise.all([
    partsBoard(db, now, user.viewBranchId),
    partsMode(db),
    loadPeopleBasis(db),
    currentLevels(db),
    loadPolicy(db),
    loadPartsTask(db),
    loadShopCalendar(db),
  ]);
  const myLevels = levels.get(user.id) ?? {};
  const activeIds = new Set((await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.active, true))).map((x) => x.id));
  const mineOnly = q.f === "mine";
  // 역량(설정 › 인사 기준 › 역량 직무·단계 '작업 보드 거르기'): 기술자는 그 작업의 직무가 혼자 맡는 단계 이상인 빈 칸만
  const minSolo = pol["competency.min_solo_level"];
  const skillFits = (process: string) => {
    if (book.boardFilter !== "solo" || !user.roles.includes("technician")) return true;
    const sk = skillOf(book, process);
    return !sk || (myLevels[sk] ?? 0) >= minSolo;
  };
  const back = mineOnly ? "/work/board?f=mine" : "/work/board";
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
  // 정체 구간(대표 2026-12-07): 작업(열)마다 원활·주의·정체, 칸마다 기다린 시간(업무 시간만). 기준은 설정 › 작업·검사 기준 › 파츠×작업
  const jamCfg = ptCfg.jam;
  const jam = jamCfg.on
    ? boardJam(cars, tasks, jamCfg, now, (a, b) =>
        workMinutes(a, b, ptCfg.hours, (iso) => isBusinessDay(cal, iso)),
      )
    : null;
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
        help="work.partsBoard"
        std="STD-04"
        sub={
          <>
            칸을 누르면 잡고 시작, 한 번 더 누르면 끝입니다. 차례는 막지
            않습니다. <LiveRefresh seconds={30} />
          </>
        }
        actions={
          <>
            {cars.length > 0 && <BoardFind target="parts-board" suggest={suggest} />}
            <Link
              href={mineOnly ? "/work/board" : "/work/board?f=mine"}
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
        작업 보드
      </PageTitle>
      <div className="mb-3 space-y-2">
        <ErrorBox message={q.error} />
        {q.notice && <Notice>{q.notice}</Notice>}
        {!on && (
          <p className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
            간소화 &apos;파츠×작업 공정&apos;이 꺼져 있어 새 작업 지시서는 예전
            공정 방식으로 만들어집니다. 이 보드에는 파츠×작업 지시서만 나옵니다.
          </p>
        )}
      </div>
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
            reports={await reportSummaries(db, [...new Set(cars.map((c) => c.roId))])}
          />
        ) : (
          <Empty>
            {mineOnly
              ? "내가 잡았거나 잡을 수 있는 칸이 없습니다."
              : "진행 중인 파츠×작업 지시서가 없습니다."}
          </Empty>
        )}
      </Card>
    </>
  );
}

