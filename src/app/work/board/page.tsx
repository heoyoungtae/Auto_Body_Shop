// 작업 보드(대표 2026-12-05): 여러 차의 파츠×작업 칸을 한 화면에. 작업자가 칩을 골라 잡고(시작) 끝낸다.
// 칩 한 번 = 잡기+시작, 한 번 더 = 끝. 같은 차·작업에 내 칩이 2개 이상이면 '모두' 한 번에. 테크베이 차는 관제 값 보기만.
import Link from "next/link";
import { Fragment } from "react";
import { getDb } from "@/db/runtime";
import { CAR_TASKS, PART_TASKS, partOrder } from "@/modules/repair/parts-task";
import {
  chipAction,
  partsBoard,
  type BoardCar,
  type BoardCell,
} from "@/modules/repair/parts-board";
import { partsMode } from "@/modules/repair/work";
import { boardJam, cellLevel, JAM_LABEL, waitText, type JamLevel } from "@/modules/repair/board-jam";
import type { JamCfg } from "@/modules/repair/parts-task";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { workMinutes } from "@/modules/repair/work-rules";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { processLabel } from "@/modules/repair/work-rules";
import { loadPolicy } from "@/modules/platform/policy";
import { skillOf } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { currentLevels } from "@/modules/staff/service";
import { eq } from "drizzle-orm";
import { appUser } from "@/db/schema";
import { requireUser } from "../../_lib/session";
import {
  Badge,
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

type User = Awaited<ReturnType<typeof requireUser>>;

// 정체 구간 열 배경(반투명이라 차량별 격줄 색이 비쳐 짝수 줄은 조금 진하게 보임, 대표 2026-12-07 "격줄 색상도 유지")
const JAM_BG: Record<JamLevel, string> = {
  ok: "rgb(22 163 74 / 0.07)",
  warn: "rgb(234 179 8 / 0.16)",
  jam: "rgb(220 38 38 / 0.12)",
};
const JAM_FG: Record<JamLevel, string> = { ok: "var(--ok)", warn: "var(--warn)", jam: "var(--danger)" };

export default async function PartsBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; v?: string; error?: string; notice?: string }>;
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
            칩을 누르면 잡고 시작, 한 번 더 누르면 끝입니다. 차례는 막지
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
        {cars.length && q.v === "grid" ? (
          <BoardGrid cars={cars} tasks={tasks} user={user} back={back} jam={jam} now={now} jamCfg={jamCfg} reports={await reportSummaries(db, [...new Set(cars.map((c) => c.roId))])} />
        ) : cars.length ? (
          <div id="parts-board" className="overflow-x-auto">
            <table className="w-full min-w-[56rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--line-strong)] text-left text-xs text-[var(--muted)]">
                  <th className="sticky left-0 !z-20 w-40 bg-[var(--surface)] py-1.5 pr-2 font-medium">
                    차량 · 출고 약속
                  </th>
                  {tasks.map((t) => (
                    <th
                      key={t}
                      className="whitespace-nowrap border-l border-[var(--line-strong)] px-1.5 py-1.5 font-medium"
                      // 제목 줄은 PC에서 위에 붙어 따라오므로 바탕을 불투명하게 칠하고 정체 색을 얹는다(밑 상자 비침 막기)
                      style={
                        jam
                          ? {
                              backgroundColor: "var(--surface)",
                              backgroundImage: `linear-gradient(${JAM_BG[jam.byTask[t].level]}, ${JAM_BG[jam.byTask[t].level]})`,
                            }
                          : undefined
                      }
                    >
                      {processLabel(t)}
                      {jam && (
                        <span
                          className="block whitespace-nowrap text-[10px] font-semibold"
                          style={{ color: JAM_FG[jam.byTask[t].level] }}
                          title="기다리는 칸 수 · 가장 오래 기다린 시간(업무 시간만). 대기 칸 = 앞 작업이 끝났는데 아직 시작 안 한 칸"
                        >
                          {JAM_LABEL[jam.byTask[t].level]}
                          {jam.byTask[t].cells
                            ? ` · ${jam.byTask[t].cells}칸 · ${waitText(jam.byTask[t].maxMin)}`
                            : ""}
                        </span>
                      )}
                      {nobody(t) && (
                        <Link
                          href="/staff/competency"
                          className="block text-[10px] font-normal text-[var(--danger)] hover:underline"
                          title="역량표에서 이 작업을 혼자 맡을 수 있는 사람이 없습니다. 잡으면 공장장에게 알림이 갑니다"
                        >
                          맡을 사람 없음
                        </Link>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cars.map((c, i) => (
                  <tr
                    key={c.id}
                    id={`car-${c.id}`}
                    data-car={`${c.plateNo} ${c.model ?? ""} ${c.docNo} ${c.roNo} ${c.dueDate ?? ""}`}
                    data-odd={i % 2 ? "1" : "0"}
                    className="group border-b border-[var(--line)] align-top data-[odd='1']:bg-[var(--surface-2)]"
                  >
                    <td
                      className="sticky left-0 z-10 bg-[var(--surface)] py-1 pr-2 group-data-[odd='1']:bg-[var(--surface-2)]"
                    >
                      {/* 차번호 옆 차종, 관제 딱지는 날짜 옆(대표 2026-12-09 "촘촘하게") */}
                      <p className="whitespace-nowrap">
                        <Link
                          href={`/work/${c.id}`}
                          className="font-semibold text-[var(--accent)] hover:underline"
                        >
                          {c.plateNo}
                        </Link>
                        {c.model && <span className="ml-1 text-xs text-[var(--muted)]">{c.model}</span>}
                      </p>
                      <p
                        className={`whitespace-nowrap text-xs ${c.late ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}
                      >
                        {c.dueDate ?? "약속 없음"}
                        {c.late ? " 지남" : ""}
                        {c.rsc && (
                          <span className="ml-1 font-normal">
                            <Badge tone="neutral">관제</Badge>
                          </span>
                        )}
                      </p>
                    </td>
                    {tasks.map((t) => (
                      <td
                        key={t}
                        className="border-l border-[var(--line-strong)] p-1"
                        style={jam ? { background: JAM_BG[jam.byTask[t].level] } : undefined}
                      >
                        <TaskCell car={c} task={t} user={user} back={back} wait={jam?.wait} jamCfg={jamCfg} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p data-find-none hidden className="py-6 text-center text-sm text-[var(--muted)]">
              찾는 말에 맞는 차가 없습니다.
            </p>
          </div>
        ) : (
          <Empty>
            {mineOnly
              ? "내가 잡았거나 잡을 수 있는 칸이 없습니다."
              : "진행 중인 파츠×작업 지시서가 없습니다."}
          </Empty>
        )}
        {q.v !== "grid" && <p className="mt-2 text-xs text-[var(--muted)]">
          회색 = 빈 칸(누르면 내가 잡고 시작) · 테두리 = 잡음 · 파랑 = 작업
          중(누르면 끝) · 초록 = 끝. 관제 차는 관제 값만 보여 줍니다.
          {jam && (
            <>
              {" "}작업 열 배경:{" "}
              {(["ok", "warn", "jam"] as const).map((l) => (
                <span key={l} className="mr-1 rounded px-1.5" style={{ background: JAM_BG[l] }}>
                  {JAM_LABEL[l]}
                </span>
              ))}
              (주의 {waitText(jamCfg.warnMin)}·{jamCfg.warnCells || "-"}칸, 정체 {waitText(jamCfg.jamMin)}·{jamCfg.jamCells || "-"}칸 이상,{" "}
              <Link href="/settings/work-basis?tab=parts" className="text-[var(--accent)] hover:underline">
                기준 고치기
              </Link>
              ). 칸 옆 시간 = 기다린 시간.
            </>
          )}
        </p>}
      </Card>
    </>
  );
}

function TaskCell({
  car,
  task,
  user,
  back,
  wait,
  jamCfg,
}: {
  car: BoardCar;
  task: string;
  user: User;
  back: string;
  /** 칸 id → 기다린 분(정체 구간 끄면 없음) */
  wait?: Map<string, number>;
  jamCfg: JamCfg;
}) {
  const cells = car.cells
    .filter((x) => x.process === task)
    .sort((a, b) => partOrder(a.part) - partOrder(b.part));
  if (!cells.length) return null;
  const acts = cells.map((x) => ({ x, a: chipAction(user, x, car.rsc) }));
  const many = (k: "start" | "finish") =>
    acts.filter((y) => y.a === k).map((y) => y.x.id);
  return (
    // 열 폭은 내용에 맞춤(대표 2026-12-07 "열간격 자동 조절"): 칸이 많아도 한 열이 너무 넓어지지 않게 최대 폭만 둔다
    <div className="flex max-w-[26rem] flex-wrap gap-1">
      {acts.map(({ x, a }) => (
        <Chip key={x.id} car={car} c={x} act={a} back={back} wait={wait?.get(x.id)} jamCfg={jamCfg} />
      ))}
      {(["start", "finish"] as const).map((k) =>
        many(k).length > 1 ? (
          <Fragment key={k}>
            <ChipForm
              car={car}
              process={task}
              ids={many(k)}
              intent={k}
              back={back}
              className="rounded border border-dashed border-[var(--accent)] px-1.5 text-xs text-[var(--accent)]"
            >
              모두 {k === "start" ? "시작" : "끝"}
            </ChipForm>
          </Fragment>
        ) : null,
      )}
    </div>
  );
}

function Chip({
  car,
  c,
  act,
  back,
  wait,
  jamCfg,
}: {
  car: BoardCar;
  c: BoardCell;
  act: "start" | "finish" | "none";
  back: string;
  wait?: number;
  jamCfg: JamCfg;
}) {
  const name = c.part ?? "차 전체";
  const who = c.endedAt && c.rscAuto ? "관제 완료" : (c.assigneeName ?? "");
  const tone = c.endedAt
    ? "border-[var(--ok)] bg-[var(--ok-soft)]"
    : c.startedAt
      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold"
      : c.assignee
        ? "border-[var(--line-strong)]"
        : "border-transparent bg-[var(--bg)]";
  // 찾기 칸이 보는 글(파츠·작업·작업자)과 강조 모양(data-hit 1=맞음, 0=흐리게)
  const find = {
    "data-chip": `${name} ${processLabel(c.process)} ${who}`,
  };
  const hitCls =
    " data-[hit='1']:ring-2 data-[hit='1']:ring-[var(--warn)] data-[hit='0']:opacity-40";
  const body = (
    <>
      {name}
      {c.endedAt ? " ✓" : ""}
      {wait != null && wait >= 30 && (
        <span
          className="ml-1 text-[10px] font-semibold"
          style={{ color: JAM_FG[cellLevel(wait, jamCfg)] }}
          title="앞 작업이 끝난 뒤 기다린 시간(업무 시간만)"
        >
          {waitText(wait)}
        </span>
      )}
      {who && (
        <span className="ml-1 text-[11px] font-normal text-[var(--muted)]">
          {who}
        </span>
      )}
    </>
  );
  if (act === "none")
    return (
      <span
        {...find}
        className={`inline-flex min-h-7 items-center whitespace-nowrap rounded border px-1.5 text-xs ${tone}${hitCls}`}
      >
        {body}
      </span>
    );
  return (
    <ChipForm
      car={car}
      process={c.process}
      ids={[c.id]}
      intent={act}
      back={back}
      className={`rounded border px-1.5 text-xs ${tone} hover:brightness-95${hitCls}`}
      title={act === "start" ? `${name} 잡고 시작` : `${name} 끝`}
      find={find["data-chip"]}
    >
      {body}
      <span className="ml-1 text-[11px]">{act === "start" ? "▶" : "■"}</span>
    </ChipForm>
  );
}

function ChipForm({
  car,
  process,
  ids,
  intent,
  back,
  className,
  title,
  find,
  children,
}: {
  /** 찾기 칸이 보는 글(칩 하나일 때) */
  find?: string;
  car: BoardCar;
  process: string;
  ids: string[];
  intent: "start" | "finish";
  back: string;
  className: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <form action={boardAction} className="inline">
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="woId" value={car.id} />
      <input type="hidden" name="process" value={process} />
      <input type="hidden" name="back" value={back} />
      {ids.map((id) => (
        <input key={id} type="hidden" name="cells" value={id} />
      ))}
      <button
        type="submit"
        title={title}
        data-chip={find}
        className={`inline-flex min-h-7 items-center whitespace-nowrap ${className}`}
      >
        {children}
      </button>
    </form>
  );
}
