// 25. 관제 기록 분석(대표 2026-12-05 "진행하라"): 테크베이 관제에서 읽어 쌓은 작업·이동 기록(rsc_log)과,
// 관제 값으로 바꾸기 전 우리 앱 배정(work_step.app_record)으로 작업별·작업자별·방별 시간, 대기(병목), 리드타임, 우리 배정 vs 관제 실제를 본다.
// 기준: 관제 작업 '완료' 기록 시각이 기간 안인 작업. 출고 때 관제가 저절로 완료한 것(작업자 없음)은 시간·작업자 셈에서 뺀다.
// 관제 값으로 시간을 재지 않고 우리 앱 28. 작업시간 분석을 따른다(대표 2026-12-18·19): 작업자·작업 시간·대기는 짝인 우리 공정 칸 값
// (작업 시간 = 근태 기준, 대기 = 작업 보드·28과 같은 셈 cellWait, 시작~끝 그대로). 짝 칸이 없으면 모름.
import { leadBins, loadReportBasis } from "./report-basis";
import { noEval } from "@/modules/repair/parts-task";
import { type Car, cellWait } from "@/modules/repair/board-jam";
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { appUser, rscLog, workOrder, workStep, repairOrder } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import { processLabel } from "@/modules/repair/work-rules";
import { type Builder, type RChart, type Row, avg, both, m, pct, round1, sum, tsRange } from "./kit";

type Log = typeof rscLog.$inferSelect;
const H = 3600_000;

/** 관제 작업 하나(시작·완료 이음). 시작이 없으면 시간은 모른다 */
type Task = { id: number; vehicle: number; plate: string; roId: string | null; part: number | null; task: string; start: Date | null; end: Date; worker: string | null; room: string | null; auto: boolean; /** 우리 칸에서 관제만(실제 작업 아님): 작업자 작업·시간에서 뺀다 */ rscOnly?: boolean; /** 짝인 우리 공정 칸의 근태 기준 작업 시간(분, 28 작업시간 분석과 같음) */ min?: number; /** 짝인 우리 공정 칸의 대기(분, 28과 같은 셈) */ wait?: number };

function tasksOf(logs: Log[]): Task[] {
  const by = new Map<number, Log[]>();
  for (const l of logs) if (l.kind === "task" && l.rscTaskId != null) by.set(l.rscTaskId, [...(by.get(l.rscTaskId) ?? []), l]);
  const out: Task[] = [];
  for (const [id, ls] of by) {
    const done = ls.filter((x) => x.event === "completed").sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    if (!done) continue;
    const st = ls.filter((x) => x.event === "started").sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    out.push({ id, vehicle: done.rscVehicleId, plate: done.plate, roId: done.repairOrderId, part: done.partId, task: done.task ?? "작업", start: st?.at ?? null, end: done.at, worker: done.auto ? null : (done.worker ?? st?.worker ?? null), room: done.toLoc ?? st?.toLoc ?? null, auto: done.auto });
  }
  return out;
}

/** 작업 시간(시간)·대기(시간): 둘 다 짝인 우리 공정 칸 값(28과 같음). 짝 칸이 없으면 넣지 않음(모름) */
function measure(all: Task[]) {
  const work = new Map<number, number>();
  const wait = new Map<number, number>();
  for (const t of all) {
    // 작업 시간 = 짝인 우리 칸 근태 기준 시간(대표 2026-12-18 "모든 공정 데이터 분석은 28 기준"), 짝 칸 없으면 모름
    if (t.min != null && !t.auto && !t.rscOnly) work.set(t.id, t.min / 60);
    if (t.wait != null && !t.rscOnly) wait.set(t.id, t.wait / 60);
  }
  return { work, wait };
}

/**
 * 관제 작업마다 짝인 우리 공정 칸(관제 작업 번호)으로: 관제만이면 표시, 작업자·시간은 우리 칸 값(근태 기준, 28과 같은 거르기)
 */
async function withCells(db: Parameters<Builder>[0]["db"], all: Task[]) {
  const ids = all.map((t) => t.id);
  if (!ids.length) return;
  const cells = await db
    .select({ id: workStep.id, wo: workStep.workOrderId, task: workStep.rscTaskId, stat: workStep.stat, rscAuto: workStep.rscAuto, estimated: workStep.estimated, process: workStep.process, started: workStep.startedAt, ended: workStep.endedAt, min: workStep.actualMinutes, who: appUser.name })
    .from(workStep)
    .leftJoin(appUser, eq(appUser.id, workStep.assignee))
    .where(inArray(workStep.rscTaskId, ids));
  // 대기 = 28과 같은 셈(cellWait): 그 칸 지시서의 칸 모두로 앞 칸이 끝난 때를 본다
  const woIds = [...new Set(cells.map((x) => x.wo))];
  const sib = woIds.length
    ? await db.select({ id: workStep.id, wo: workStep.workOrderId, part: workStep.part, process: workStep.process, startedAt: workStep.startedAt, endedAt: workStep.endedAt, woAt: workOrder.createdAt }).from(workStep).innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId)).where(inArray(workStep.workOrderId, woIds))
    : [];
  const cars = new Map<string, Car>();
  for (const x of sib) {
    const car = cars.get(x.wo) ?? { createdAt: x.woAt, cells: [] };
    car.cells.push(x);
    cars.set(x.wo, car);
  }
  const now = new Date();
  const by = new Map<number, typeof cells>();
  for (const x of cells) if (x.task != null) by.set(x.task, [...(by.get(x.task) ?? []), x]);
  for (const t of all) {
    const xs = by.get(t.id);
    if (!xs?.length) continue;
    if (xs.every((x) => x.stat === "rsc_only")) t.rscOnly = true;
    const ok = xs.filter((x) => x.ended && x.process !== "parts" && !noEval(x) && !x.estimated && (x.min ?? 0) > 0);
    const ws = xs
      .filter((x) => x.started && x.process !== "parts" && x.stat !== "rsc_only")
      .map((x) => { const car = cars.get(x.wo); const me = car?.cells.find((y) => y.id === x.id); return car && me ? cellWait(car, me, now) : null; })
      .filter((w): w is number => w != null);
    if (ws.length) t.wait = Math.min(...ws);
    if (ok.length) {
      t.min = ok.reduce((a, x) => a + x.min!, 0);
      t.worker = ok.find((x) => x.who)?.who ?? t.worker;
    }
  }
}

export const rscReport: Builder = async (c) => {
  const load = async (p: { from: string; to: string }) => {
    const { start, end } = tsRange(p);
    // 기간 안에 완료된 작업의 차 → 그 차의 기록 전부(시작이 기간 앞일 수 있음)
    const doneIn = await c.db.select({ v: rscLog.rscVehicleId }).from(rscLog).where(and(eq(rscLog.kind, "task"), eq(rscLog.event, "completed"), gte(rscLog.at, start), lte(rscLog.at, end)));
    const vs = [...new Set(doneIn.map((x) => x.v))];
    const logs = vs.length ? await c.db.select().from(rscLog).where(inArray(rscLog.rscVehicleId, vs)) : [];
    const all = tasksOf(logs);
    await withCells(c.db, all);
    const inP = all.filter((t) => t.end >= start && t.end <= end);
    const moves = logs.filter((l) => l.kind === "move" && l.at >= start && l.at <= end);
    return { logs, all, inP, moves, ...measure(all) };
  };
  const [a, b] = await both(c, load);
  const people = (x: typeof a) => x.inP.filter((t) => !t.auto && !t.rscOnly);
  const avgWork = (x: typeof a) => avg(people(x).map((t) => x.work.get(t.id)).filter((v): v is number => v != null));
  const avgWait = (x: typeof a) => avg(x.inP.filter((t) => x.wait.has(t.id)).map((t) => x.wait.get(t.id)!));
  // 리드타임: 이 기간에 관제 작업이 모두 끝난 차의 첫 기록 → 마지막 완료(일)
  const lead = (x: typeof a) => {
    const out: { plate: string; days: number; roId: string | null }[] = [];
    const byV = new Map<number, Task[]>();
    for (const t of x.all) byV.set(t.vehicle, [...(byV.get(t.vehicle) ?? []), t]);
    for (const [v, ts] of byV) {
      const last = Math.max(...ts.map((t) => t.end.getTime()));
      if (!x.inP.some((t) => t.vehicle === v && t.end.getTime() === last)) continue;
      const first = Math.min(...x.logs.filter((l) => l.rscVehicleId === v).map((l) => l.at.getTime()));
      out.push({ plate: ts[0].plate, days: (last - first) / (24 * H), roId: ts[0].roId });
    }
    return out;
  };
  const la = lead(a);
  const lb = lead(b);

  // 작업별(병목: 평균 대기가 가장 긴 작업)
  const taskNames = [...new Set(a.inP.map((t) => t.task))];
  const taskRows = taskNames
    .map((n) => {
      const xs = a.inP.filter((t) => t.task === n && !t.rscOnly);
      const ws = xs.map((t) => a.work.get(t.id)).filter((v): v is number => v != null);
      return { n, cnt: xs.length, auto: xs.filter((t) => t.auto).length, hrs: sum(ws, (v) => v), avgW: avg(ws), avgWait: avg(xs.filter((t) => a.wait.has(t.id)).map((t) => a.wait.get(t.id)!)) };
    })
    .sort((x, y) => (y.avgWait ?? 0) - (x.avgWait ?? 0));
  const worst = taskRows[0]?.avgWait ?? 0;
  const tTask: Row[] = taskRows.map((r, i) => ({ cells: [r.n, r.cnt, r.auto, round1(r.hrs), round1(r.avgW), round1(r.avgWait)], tone: i === 0 && worst > 0 ? "warn" : undefined }));

  // 작업자별
  const workers = new Map<string, Task[]>();
  for (const t of people(a)) workers.set(t.worker ?? "이름 없음", [...(workers.get(t.worker ?? "이름 없음") ?? []), t]);
  const tWorker: Row[] = [...workers.entries()]
    .map(([w, xs]) => {
      const ws = xs.map((t) => a.work.get(t.id)).filter((v): v is number => v != null);
      return { cells: [w, xs.length, new Set(xs.map((t) => t.task)).size, round1(sum(ws, (v) => v)), round1(avg(ws)), [...new Set(xs.map((t) => t.task))].join("·")] };
    })
    .sort((x, y) => (y.cells[1] as number) - (x.cells[1] as number));

  // 방별: 작업 시간 합, 사용률(기간 시간 대비), 들어온 이동
  const periodHours = (tsRange(c.p).end.getTime() - tsRange(c.p).start.getTime()) / H;
  const rooms = new Map<string, { n: number; hrs: number; inMoves: number }>();
  const room = (k: string) => rooms.get(k) ?? (rooms.set(k, { n: 0, hrs: 0, inMoves: 0 }), rooms.get(k)!);
  for (const t of people(a)) {
    const r = room(t.room ?? "위치 모름");
    r.n++;
    r.hrs += a.work.get(t.id) ?? 0;
  }
  for (const mv of a.moves) if (mv.toLoc) room(mv.toLoc).inMoves++;
  const tRoom: Row[] = [...rooms.entries()]
    .map(([k, r]) => ({ cells: [k, r.n, round1(r.hrs), round1(pct(r.hrs, periodHours)), r.inMoves] as (string | number | null)[] }))
    .sort((x, y) => ((y.cells[2] as number) ?? 0) - ((x.cells[2] as number) ?? 0));

  // 리드타임 표
  const tLead: Row[] = la.sort((x, y) => y.days - x.days).map((l) => ({ cells: [l.plate, round1(l.days)], href: l.roId ? `/repairs/${l.roId}` : undefined }));

  // 우리 배정 vs 관제 실제(관제 값으로 바꾼 공정, 끝난 때가 기간 안)
  const { start, end } = tsRange(c.p);
  const cmp = await c.db
    .select({ id: workStep.id, process: workStep.process, assignee: workStep.assignee, act: workStep.actualMinutes, app: workStep.appRecord, docNo: workOrder.docNo, roId: workOrder.repairOrderId, roNo: repairOrder.docNo })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .where(and(isNotNull(workStep.appRecord), gte(workStep.endedAt, start), lte(workStep.endedAt, end)));
  const uids = [...new Set(cmp.flatMap((x) => [x.assignee, x.app?.assignee]).filter((v): v is string => !!v))];
  const names = new Map(uids.length ? (await c.db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, uids))).map((u) => [u.id, u.name]) : []);
  const nm = (id: string | null | undefined) => (id ? (names.get(id) ?? "—") : "미정");
  const sameCnt = cmp.filter((x) => x.app?.assignee && x.app.assignee === x.assignee).length;
  const planned = cmp.filter((x) => x.app?.assignee).length;
  const tCmp: Row[] = cmp.slice(0, 300).map((x) => {
    const same = !!x.app?.assignee && x.app.assignee === x.assignee;
    return { cells: [`${x.roNo} ${processLabel(x.process)}`, nm(x.app?.assignee), nm(x.assignee), x.app?.assignee ? (same ? "같음" : "다름") : "배정 없었음", x.app?.actualMinutes != null ? round1(x.app.actualMinutes / 60) : null, x.act != null ? round1(x.act / 60) : null], href: `/repairs/${x.roId}`, tone: x.app?.assignee && !same ? "warn" : undefined };
  });

  const charts = rscCharts(a, taskRows, workers, rooms, periodHours, la, leadBins((await loadReportBasis(c.db)).leadDays));

  return {
    charts,
    kpis: [
      m("done", "관제 작업 완료", "건", people(a).length, people(b).length, { note: "작업자가 끝낸 것(출고 때 저절로 완료된 것·관제만 칸 빼고)" }),
      m("work", "평균 작업 시간", "시간", round1(avgWork(a)), round1(avgWork(b)), { better: "down", note: "짝인 우리 공정 칸의 근태 기준 시간(28. 작업시간 분석과 같음)" }),
      m("wait", "평균 대기 시간", "시간", round1(avgWait(a)), round1(avgWait(b)), { better: "down", note: "같은 파츠 앞 작업이 끝난 뒤 이 작업을 시작하기까지(짝인 우리 공정 칸, 28과 같은 셈)" }),
      m("lead", "평균 리드타임", "일", round1(avg(la.map((l) => l.days))), round1(avg(lb.map((l) => l.days))), { better: "down", note: "관제 첫 기록 → 마지막 작업 완료, 이 기간에 다 끝난 차" }),
      m("moves", "파츠 이동", "회", a.moves.length, b.moves.length),
      m("match", "우리 배정 = 관제 실제", "%", round1(pct(sameCnt, planned)), null, { note: "우리 앱이 미리 정한 담당과 관제에서 실제 끝낸 사람이 같은 비율" }),
    ],
    tables: [
      { key: "task", title: "관제 작업별(병목 먼저)", help: "rep.t.rscTask", cols: [{ label: "작업" }, { label: "완료", unit: "건", num: true }, { label: "저절로 완료", unit: "건", num: true }, { label: "작업 시간 합", unit: "시간", num: true }, { label: "평균 작업", unit: "시간", num: true }, { label: "평균 대기", unit: "시간", num: true }], rows: tTask, empty: "이 기간 관제 작업 기록이 없습니다. 설정 › 테크베이 › 관제시스템에서 '관제 따라 공정 진행'을 켜면 쌓입니다.", total: false, note: "노란 줄 = 평균 대기가 가장 긴 작업(병목)" },
      { key: "worker", title: "작업자별", help: "rep.t.rscWorker", cols: [{ label: "관제 작업자" }, { label: "완료", unit: "건", num: true }, { label: "작업 종류", unit: "건", num: true }, { label: "작업 시간 합", unit: "시간", num: true }, { label: "평균 작업", unit: "시간", num: true }, { label: "한 작업" }], rows: tWorker, empty: "이 기간 작업자 기록이 없습니다.", total: false },
      { key: "room", title: "방별 사용", help: "rep.t.rscRoom", cols: [{ label: "방(관제 위치)" }, { label: "완료 작업", unit: "건", num: true }, { label: "작업 시간 합", unit: "시간", num: true }, { label: "사용률", unit: "%", num: true }, { label: "들어온 이동", unit: "회", num: true }], rows: tRoom, empty: "이 기간 방 기록이 없습니다.", total: false, note: "사용률 = 작업 시간 합 ÷ 기간 전체 시간(24시간 기준, 한 방에 여러 작업이 겹치면 100%를 넘을 수 있음)" },
      { key: "lead", title: "차별 리드타임", help: "rep.t.rscLead", cols: [{ label: "차량번호" }, { label: "리드타임", unit: "일", num: true }], rows: tLead, empty: "이 기간 관제 작업이 다 끝난 차가 없습니다.", total: false, folded: true },
      { key: "compare", title: "우리 배정 vs 관제 실제", help: "rep.t.rscCompare", cols: [{ label: "수리 건·공정" }, { label: "우리 배정" }, { label: "관제 실제" }, { label: "비교" }, { label: "우리 기록 시간", unit: "시간", num: true }, { label: "관제 시간", unit: "시간", num: true }], rows: tCmp, empty: "관제 값으로 바꾼 공정이 아직 없습니다.", total: false, folded: true, note: "관제 값으로 바꾸기 전 우리 앱 값은 공정마다 백업해 둡니다(설정 › 테크베이 › 관제시스템 '관제 반영 되돌리기')." },
    ],
    trends: [
      {
        key: "done",
        label: "관제 작업 완료",
        unit: "건",
        load: async (db, from, to) => {
          const { start: s, end: e } = tsRange({ from, to });
          const rows = await db.select({ at: rscLog.at }).from(rscLog).where(and(eq(rscLog.kind, "task"), eq(rscLog.event, "completed"), eq(rscLog.auto, false), gte(rscLog.at, s), lte(rscLog.at, e)));
          return rows.map((r) => ({ on: seoulDate(r.at) }));
        },
      },
    ],
    notes: ["관제(테크베이 도색/판금 관제시스템)는 읽기만 합니다. 기록은 관제 따라 공정 진행이 켜진 동안 10분마다 쌓입니다."],
  };
};

/** 관제 작업 이름 차례(색이 작업마다 고정되게). 모르는 이름은 뒤에 */
const TASK_ORDER = ["탈거", "부품", "판금", "샌딩", "조색/도장", "장착"];
const WEEK = ["월", "화", "수", "목", "금", "토", "일"];

/** 분석 그림 5가지(대표 2026-12-05): 병목·작업자·방·요일×시간·리드타임 분포 */
function rscCharts(
  a: { inP: Task[]; work: Map<number, number> },
  taskRows: { n: string; avgW: number | null; avgWait: number | null }[],
  workers: Map<string, Task[]>,
  rooms: Map<string, { n: number; hrs: number }>,
  periodHours: number,
  lead: { days: number }[],
  LEAD_BINS: [number, string][],
): RChart[] {
  const kinds = [...new Set(a.inP.map((t) => t.task))].sort((x, y) => (TASK_ORDER.indexOf(x) + 1 || 99) - (TASK_ORDER.indexOf(y) + 1 || 99) || x.localeCompare(y, "ko"));
  const ws = [...workers.entries()].sort((x, y) => y[1].length - x[1].length).slice(0, 15);
  const rs = [...rooms.entries()].sort((x, y) => y[1].hrs - x[1].hrs).slice(0, 15);
  // 요일 × 시간(완료 시각, 서울)
  const grid = WEEK.map(() => Array.from({ length: 24 }, () => 0));
  for (const t of a.inP) {
    if (t.auto || t.rscOnly) continue;
    const d = new Date(t.end.getTime() + 9 * 3600_000);
    grid[(d.getUTCDay() + 6) % 7][d.getUTCHours()]++;
  }
  const used = grid.flatMap((r) => r.map((v, h) => (v ? h : -1))).filter((h) => h >= 0);
  const h0 = Math.min(8, ...used);
  const h1 = Math.max(19, ...used);
  const hours = Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i);
  return [
    {
      key: "bottleneck",
      title: "작업별 작업·대기 시간",
      help: "rep.c.rscBottleneck",
      kind: "hbar",
      unit: "시간",
      cats: taskRows.map((r) => r.n),
      series: [
        { label: "평균 작업", values: taskRows.map((r) => round1(r.avgW)) },
        { label: "평균 대기", values: taskRows.map((r) => round1(r.avgWait)) },
      ],
      empty: "이 기간 관제 작업 기록이 없습니다.",
      note: "위에 있을수록 대기가 긴 작업(병목)",
    },
    {
      key: "workers",
      title: "작업자별 완료(작업 종류별)",
      help: "rep.c.rscWorkers",
      kind: "stack",
      unit: "건",
      cats: ws.map(([w]) => w),
      series: kinds.map((k) => ({ label: k, values: ws.map(([, xs]) => xs.filter((t) => t.task === k).length) })),
      empty: "이 기간 작업자 기록이 없습니다.",
      note: ws.length < workers.size ? `완료가 많은 ${ws.length}명만` : undefined,
    },
    {
      key: "rooms",
      title: "방별 사용률",
      help: "rep.c.rscRooms",
      kind: "hbar",
      unit: "%",
      cats: rs.map(([k]) => k),
      series: [{ label: "사용률", values: rs.map(([, r]) => round1(pct(r.hrs, periodHours))) }],
      empty: "이 기간 방 기록이 없습니다.",
    },
    {
      key: "lead",
      title: "리드타임 분포",
      help: "rep.c.rscLead",
      kind: "bar",
      unit: "대",
      cats: LEAD_BINS.map(([, l]) => l),
      series: [{ label: "차", values: LEAD_BINS.map(([hi], i) => lead.filter((x) => x.days < hi && x.days >= (i ? LEAD_BINS[i - 1][0] : 0)).length) }],
      empty: "이 기간 관제 작업이 다 끝난 차가 없습니다.",
    },
    {
      key: "hours",
      title: "요일 × 시간대 작업 완료",
      help: "rep.c.rscHours",
      kind: "heat",
      unit: "건",
      cats: WEEK,
      series: [],
      cols: hours.map((h) => `${h}시`),
      grid: grid.map((r) => hours.map((h) => r[h])),
      empty: "이 기간 관제 작업 기록이 없습니다.",
      note: "진할수록 그 시간에 끝낸 작업이 많음(관제 '완료' 시각 기준)",
    },
  ];
}
