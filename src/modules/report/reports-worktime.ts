// 28. 작업시간 분석(대표 2026-12-17): 차량·차형·파츠·공정·작업자와 그 조합으로 작업시간을 묶어
// 평균·중앙값·표준편차·변동계수·P90·튐(사분위)·표준 대비 효율, 견적 공임 대비 시간당 공임을 보고, 분포를 정규분포 곡선과 겹쳐 본다.
// '인력 판단·예측' 보기: 공정별 가동률·대기·밀린 일·연장근무로 추가 인력이 필요한지 판정하고,
// 지난 12주 추세와 입고 예약으로 앞으로 4주 일감을 예측해 인원을 줄이거나 늘렸을 때 가동률·대기를 모의한다.
// 작업시간은 공정 칸 '끝'에 저장한 근무시간 기준 값(작업자 출퇴근 안, 휴게·휴일 뺌)이다. 화면(공정판)에는 차량별·파츠별 합계를 넣지 않는다(대표 결정).
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { appUser, consultation, estimateLine, repairOrder, staffProfile, userRole, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { monthLaborCost } from "@/modules/staff/payroll";
import { noEval } from "@/modules/repair/parts-task";
import { cellWait } from "@/modules/repair/board-jam";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { attendanceMs, breaksOf, exactMinutes, normalDay, processLabel, type WorkerDay } from "@/modules/repair/work-rules";
import { BODY_TYPES, bodyOf } from "@/modules/repair/body-map";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays, seoulDate } from "@/modules/platform/time";
import { deptOf, skillOf } from "@/modules/staff/people-basis";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { currentLevels } from "@/modules/staff/service";
import { workerDays } from "@/modules/staff/punch";
import { dailyHelpRows } from "@/modules/staff/daily";
import { DAILY_HELPS, type DailyHelp, helpOfProcess, splitHelp } from "@/modules/staff/daily-rules";
import { type Builder, type Ctx, type RChart, type RTable, type Row, m, round1, tsRange } from "./kit";
import {
  type Dim,
  DIMS,
  GROUPINGS,
  STAFF_RULE,
  forecastWeeks,
  groupingKey,
  groupingLabel,
  groupingOf,
  histogram,
  needPeople,
  regression,
  splitLabor,
  staffVerdict,
  stats,
  whatIf,
} from "./worktime-stats";

const STAFF = "staff";
/** 근무 구분(대표 2026-12-20 "정상근무 시간 범위와 연장근무 시간 범위로 나누는 것도"): 전체·정상(영업일 정해진 시작~끝)·연장(그 밖 인정 시간, 쉬는 날 포함) */
type Shift = "all" | "norm" | "ot";
const SHIFTS: Record<Shift, string> = { all: "전체", norm: "정상 근무", ot: "연장·휴일" };
const shiftOf = (v: string | undefined): Shift => (v === "norm" || v === "ot" ? v : "all");
const hmOf = (v: string | undefined | null) => {
  const x = /^(\d{1,2}):(\d{2})$/.exec(v ?? "");
  return x ? Number(x[1]) * 60 + Number(x[2]) : null;
};
const ov = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

type Step = {
  id: string;
  wo: string;
  seq: number;
  process: string;
  part: string | null;
  lineIds: string[];
  who: string | null;
  whoName: string;
  std: number;
  startedAt: Date | null;
  endedAt: Date;
  min: number;
  roId: string;
  roNo: string;
  inAt: Date;
  plate: string;
  body: string;
  /** 이 칸 몫 견적 공임(원)·견적 시간(분) */
  won: number;
  estMin: number;
  /** 시작 전 기다린 시간(분, 시작~끝 그대로) */
  wait: number | null;
};

/** 기간에 끝난 칸(평가에서 빼는 칸·소급 추정값·0분 칸은 뺌)과 공임·대기 */
async function loadSteps(c: Ctx, p: { from: string; to: string }, ctx: Shared): Promise<Step[]> {
  const { start, end } = tsRange(p);
  const rows = await c.db
    .select({ s: workStep, ro: { id: repairOrder.id, no: repairOrder.docNo, inAt: repairOrder.inAt }, v: vehicle, who: appUser.name, woAt: workOrder.createdAt })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .leftJoin(appUser, eq(appUser.id, workStep.assignee))
    .where(and(gte(workStep.endedAt, start), lte(workStep.endedAt, end), ne(repairOrder.status, "cancelled")));
  // 부품 칸은 작업이 아니라 발주~입고라 뺀다(대표 2026-12-17)
  const keep = rows.filter((r) => r.s.endedAt && r.s.process !== "parts" && !noEval(r.s) && !r.s.estimated && (r.s.actualMinutes ?? 0) > 0);
  if (!keep.length) return [];
  const woIds = [...new Set(keep.map((r) => r.s.workOrderId))];
  const sib = await c.db
    .select({ id: workStep.id, wo: workStep.workOrderId, seq: workStep.seq, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt })
    .from(workStep)
    .where(inArray(workStep.workOrderId, woIds));
  const lineIds = [...new Set(sib.flatMap((s) => s.lineIds))];
  const lines = lineIds.length
    ? await c.db.select({ id: estimateLine.id, won: estimateLine.laborWon, min: estimateLine.laborMinutes, approved: estimateLine.approved, cat: estimateLine.category }).from(estimateLine).where(inArray(estimateLine.id, lineIds))
    : [];
  const ok = lines.filter((l) => l.approved !== false && l.cat !== "part");
  const won = splitLabor(sib, new Map(ok.map((l) => [l.id, l.won])));
  const est = splitLabor(sib, new Map(ok.map((l) => [l.id, l.min])));
  const byWo = new Map<string, typeof sib>();
  for (const s of sib) byWo.set(s.wo, [...(byWo.get(s.wo) ?? []), s]);
  const now = new Date();
  return keep.map((r) => {
    const s = r.s;
    // 대기 = 작업 보드와 같은 셈(cellWait): 같은 파츠 앞 칸이 다 끝난 때(없으면 지시서 만든 때)부터 시작까지 그대로(대표 2026-12-19)
    const wait = cellWait({ createdAt: r.woAt, cells: byWo.get(s.workOrderId) ?? [] }, s, now);
    return {
      id: s.id,
      wo: s.workOrderId,
      seq: s.seq,
      process: s.process,
      part: s.part,
      lineIds: s.lineIds,
      who: s.assignee,
      whoName: r.who ?? "배정 안 됨",
      std: s.stdMinutes,
      startedAt: s.startedAt,
      endedAt: s.endedAt!,
      min: exactMinutes(s)!,
      roId: r.ro.id,
      roNo: r.ro.no,
      inAt: r.ro.inAt,
      plate: r.v.plateNo,
      body: BODY_TYPES[bodyOf(r.v, ctx.bodyWords)],
      won: won.get(s.id) ?? 0,
      estMin: est.get(s.id) ?? 0,
      wait,
    };
  });
}

type Shared = Awaited<ReturnType<typeof shared>>;
async function shared(c: Ctx) {
  const [pt, cal, basis, book, levels, pol, jobs] = await Promise.all([
    loadPartsTask(c.db),
    loadShopCalendar(c.db),
    loadBasis(c.db),
    loadPeopleBasis(c.db),
    currentLevels(c.db),
    loadPolicy(c.db),
    c.db.select({ id: staffProfile.userId, job: staffProfile.job }).from(staffProfile),
  ]);
  const s = hmOf(pt.hours.start) ?? 9 * 60;
  const e = hmOf(pt.hours.end) ?? 18 * 60;
  // 휴게(점심·오전·오후·저녁, 설정 › 작업·검사 기준). 하루 업무 시간(분) = 업무 시작~끝 − 그 안의 휴게
  const brks = breaksOf(pt.hours);
  const dayMin = Math.max(60, e - s - brks.reduce((t, b) => t + ov(s, e, b.from, b.to), 0));
  const jobOf = new Map(jobs.map((j) => [j.id, j.job]));
  // 같은 사람·기간 근무 기록은 한 번만 읽는다(정상/연장 가르기·겹침 빼기가 같이 씀)
  const dayCache = new Map<string, Promise<Map<string, WorkerDay>>>();
  const daysOf = (who: string, from: string, to: string) => {
    const k = `${who}|${from}|${to}`;
    if (!dayCache.has(k)) dayCache.set(k, workerDays(c.db, who, from, to));
    return dayCache.get(k)!;
  };
  return { hours: pt.hours, cal, bodyWords: basis.bodyWords, book, levels, minSolo: pol["competency.min_solo_level"], start: s, end: e, brks, dayMin, jobOf, daysOf, deptOf: (uid: string) => deptOf(book, uid, jobOf.get(uid)) };
}

const dimValue = (s: Step, d: Dim) =>
  d === "car" ? `${s.plate} (${s.roNo})` : d === "body" ? s.body : d === "part" ? (s.part ?? "차 단위") : d === "process" ? processLabel(s.process) : s.whoName;

/** 보고서 안에서 다른 묶음·분포로 가는 주소(기간 유지, 비교는 기본) */
const hrefOf = (c: Ctx, b: string, g?: string) => {
  const per = c.p.kind === "custom" ? `k=custom&from=${c.p.from}&to=${c.p.to}` : `k=${c.p.kind}&at=${c.p.from}`;
  const keep = ["sh", "t"].map((k) => (c.opt?.[k] ? `&${k}=${encodeURIComponent(c.opt[k]!)}` : "")).join("");
  return `/reports/worktime?${per}&b=${encodeURIComponent(b)}${g ? `&g=${encodeURIComponent(g)}` : ""}${keep}`;
};

const H = (min: number) => round1(min / 60);

/** 사람마다 기간 출근 시간(분, 휴게 뺌)·연장·출근 일수. 출퇴근 기록(정정 반영), 퇴근을 안 찍은 날은 업무 끝까지 */
/**
 * 사람마다 근무(분): 출퇴근 기록(정정 반영), 근태 표와 같은 기준(대표 2026-12-18) — 영업일은 정해진 시작 시각부터
 * (그 전 승인 연장이 있으면 그 시각부터), 휴게(근로계약서 점심 우선, 설정 오전·오후·저녁) 뺌. 퇴근을 안 찍은 날은 업무 끝까지
 */
async function attendanceOf(c: Ctx, ctx: Shared, ids: string[], from: string, to: string) {
  const out = new Map<string, { att: number; over: number; days: number; norm: number }>();
  for (const uid of ids) {
    for (const d of (await ctx.daysOf(uid, from, to)).values()) {
      const f = d.from;
      const t = d.to ?? Math.max(f, ctx.end);
      if (t <= f) continue;
      const brks = breaksOf(ctx.hours, d.brk);
      const att = t - f - brks.reduce((x, b) => x + ov(f, t, b.from, b.to), 0);
      // 업무 시간 밖(연장) 분: 업무 시간 밖에 든 휴게(저녁 등)는 뺀다
      const inS = Math.max(f, ctx.start);
      const inE = Math.min(t, ctx.end);
      const over = Math.max(0, t - f - ov(f, t, ctx.start, ctx.end) - brks.reduce((x, b) => x + ov(f, t, b.from, b.to) - (inE > inS ? ov(inS, inE, b.from, b.to) : 0), 0));
      // 정상 근무(분): 그날 정상 구간(영업일 정해진 시작~끝)으로 자른 근무에서 휴게 뺌. 쉬는 날은 0
      const nd = normalDay({ ...d, to: t })!;
      const norm = nd.to! - nd.from - brks.reduce((x, b) => x + ov(nd.from, nd.to!, b.from, b.to), 0);
      const o = out.get(uid) ?? { att: 0, over: 0, days: 0, norm: 0 };
      out.set(uid, { att: o.att + att, over: o.over + over, days: o.days + 1, norm: o.norm + Math.max(0, norm) });
    }
  }
  return out;
}

/**
 * 작업자 기준 작업 시간(대표 2026-12-20 "각 칸의 작업시간은 변하지 않는다. 작업자 기준으로 여러 칸의 작업시간을 계산할 때 중복된 시간만 빼면"):
 * 한 사람의 칸 시작~끝 구간을 합쳐 겹친 시간은 한 번만 세고, 기간 밖은 잘라 낸 뒤 그 사람 출퇴근 안·휴게 뺌(칸 재는 법과 같음)으로 초 단위까지 잰다(분, 소수).
 * group 을 주면 사람×묶음(예: 공정)마다 따로 합친다. 담당 없는 칸·시작 시각 없는 칸은 칸 시간 그대로. 키 = `${사람}|${묶음}`
 */
async function unionMinutes(c: Ctx, ctx: Shared, xs: Step[], p: { from: string; to: string }, group: (s: Step) => string = () => "", sh: Shift = "all") {
  const { start, end } = tsRange(p);
  const out = new Map<string, number>();
  const add = (k: string, v: number) => out.set(k, (out.get(k) ?? 0) + v);
  const byWho = new Map<string, Step[]>();
  for (const s of xs) {
    if (!s.who || !s.startedAt) {
      add(`${s.who ?? ""}|${group(s)}`, s.min);
      continue;
    }
    byWho.set(s.who, [...(byWho.get(s.who) ?? []), s]);
  }
  for (const [who, mine] of byWho) {
    const lo = new Date(Math.max(start.getTime(), Math.min(...mine.map((s) => s.startedAt!.getTime()))));
    const hi = new Date(Math.min(end.getTime(), Math.max(...mine.map((s) => s.endedAt.getTime()))));
    const days = ctx.hours.on ? await ctx.daysOf(who, addDays(seoulDate(lo), -1), seoulDate(hi)) : new Map<string, WorkerDay>();
    const dayOf = (iso: string) => days.get(iso);
    // 근무 구분: 정상 = 정상 구간으로 자른 근무 안, 연장 = 전체 − 정상
    const measure = (a: Date, b: Date) => {
      const all = attendanceMs(a, b, ctx.hours, dayOf, () => false);
      if (sh === "all" || !ctx.hours.on) return sh === "ot" ? 0 : all;
      const norm = attendanceMs(a, b, ctx.hours, (iso) => normalDay(dayOf(iso)), () => false);
      return sh === "norm" ? norm : Math.max(0, all - norm);
    };
    const groups = new Map<string, [number, number][]>();
    for (const s of mine) {
      const a = Math.max(s.startedAt!.getTime(), start.getTime());
      const b = Math.min(s.endedAt.getTime(), end.getTime());
      if (b > a) groups.set(group(s), [...(groups.get(group(s)) ?? []), [a, b]]);
    }
    for (const [g, iv] of groups) {
      iv.sort((x, y) => x[0] - y[0]);
      let cur: [number, number] | null = null;
      const flush = () => cur && add(`${who}|${g}`, measure(new Date(cur[0]), new Date(cur[1])) / 60_000);
      for (const [a, b] of iv) {
        if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b);
        else {
          flush();
          cur = [a, b];
        }
      }
      flush();
    }
  }
  return out;
}
const whoOfKey = (k: string) => k.slice(0, k.indexOf("|"));

/**
 * 근무 구분으로 칸 몫 가르기(대표 2026-12-20): 칸 시간은 그대로 두고, 이 칸 시간 중 정상(또는 연장) 구간에 든 비율만큼
 * 작업 시간·표준 시간·견적 공임·견적 시간을 그 구분에 넣는다(18:30을 넘어간 칸은 초 단위로 나뉨). 그 구분에 1초도 안 든 칸은 뺀다.
 * 담당·시작 시각이 없는 칸, 작업 시간 재기를 끈 때는 정상으로 본다
 */
async function shiftSteps(ctx: Shared, xs: Step[], sh: Shift): Promise<Step[]> {
  if (sh === "all") return xs;
  const out: Step[] = [];
  const byWho = new Map<string, Step[]>();
  for (const s of xs) {
    if (!s.who || !s.startedAt || !ctx.hours.on) {
      if (sh === "norm") out.push(s);
      continue;
    }
    byWho.set(s.who, [...(byWho.get(s.who) ?? []), s]);
  }
  for (const [who, mine] of byWho) {
    const lo = seoulDate(new Date(Math.min(...mine.map((s) => s.startedAt!.getTime()))));
    const hi = seoulDate(new Date(Math.max(...mine.map((s) => s.endedAt.getTime()))));
    const days = await ctx.daysOf(who, addDays(lo, -1), hi);
    const dayOf = (iso: string) => days.get(iso);
    for (const s of mine) {
      const all = attendanceMs(s.startedAt!, s.endedAt, ctx.hours, dayOf, () => false);
      const norm = attendanceMs(s.startedAt!, s.endedAt, ctx.hours, (iso) => normalDay(dayOf(iso)), () => false);
      const fNorm = all > 0 ? Math.min(1, norm / all) : 1;
      const f = sh === "norm" ? fNorm : 1 - fNorm;
      if (s.min * f < 1 / 60) continue;
      out.push(f >= 1 ? s : { ...s, min: s.min * f, std: s.std * f, won: s.won * f, estMin: s.estMin * f });
    }
  }
  return out;
}

export const worktimeReport: Builder = async (c) => {
  const ctx = await shared(c);
  const view = c.opt?.b === STAFF ? STAFF : groupingKey(groupingOf(c.opt?.b));
  // 인력 판단은 공장 전체 밀린 일·예약과 연장근무를 함께 따지므로 대상·근무 구분 없이 전체로 본다
  const sh = view === STAFF ? "all" : shiftOf(c.opt?.sh);
  const [a0, b0] = await Promise.all([loadSteps(c, c.p, ctx), loadSteps(c, c.q, ctx)]);
  // 대상(대표 2026-12-20 "전체/개인별/부서별"): 부서 = 그 사람 소속(설정 › 인사 기준 › 부서), 개인 = 그 사람. 앞 기간도 같은 대상
  const tg = view === STAFF ? "" : (c.opt?.t ?? "");
  const inTarget = (uid: string | null) => (!tg ? true : !uid ? false : tg.startsWith("u:") ? uid === tg.slice(2) : tg.startsWith("d:") ? ctx.deptOf(uid) === tg.slice(2) : true);
  const [a1, b1] = [a0.filter((s) => inTarget(s.who)), b0.filter((s) => inTarget(s.who))];
  const [a, b] = await Promise.all([shiftSteps(ctx, a1, sh), shiftSteps(ctx, b1, sh)]);
  const people = new Map<string, string>();
  for (const s of [...a0, ...b0]) if (s.who) people.set(s.who, s.whoName);
  const views = {
    label: "분석 기준",
    help: "rep.v.worktime" as const,
    value: view,
    options: [...GROUPINGS.map((g) => ({ value: groupingKey(g), label: groupingLabel(g) })), { value: STAFF, label: "인력 판단·예측" }],
    note: "묶는 기준을 고르면 그 조합마다 통계를 냅니다. 표의 줄을 누르면 그 묶음의 분포를 그립니다. '인력 판단·예측'은 추가 인력이 필요한지 판정하고 인원을 줄이거나 늘렸을 때를 모의합니다(공장 전체로 봅니다).",
    filters: view === STAFF ? [] : [
      {
        key: "t" as const,
        label: "대상",
        value: tg,
        options: [
          { value: "", label: "전체" },
          ...ctx.book.depts.map((d) => ({ value: `d:${d.key}`, label: `${d.label} 부서` })),
          ...[...people.entries()].sort((x, y) => x[1].localeCompare(y[1], "ko")).map(([id, name]) => ({ value: `u:${id}`, label: name })),
        ],
      },
      { key: "sh" as const, label: "근무 구분", value: sh === "all" ? "" : sh, options: (Object.keys(SHIFTS) as Shift[]).map((k) => ({ value: k === "all" ? "" : k, label: SHIFTS[k] })) },
    ],
  };
  const kpiOf = (xs: Step[]) => {
    const st = stats(xs.map((s) => s.min));
    const mins = xs.reduce((t, s) => t + s.min, 0);
    const wonSum = xs.reduce((t, s) => t + s.won, 0);
    const withStd = xs.filter((s) => s.std > 0);
    return {
      n: xs.length,
      hours: mins / 60,
      median: st?.median ?? null,
      perHour: mins > 0 && wonSum > 0 ? wonSum / (mins / 60) : null,
      outRate: st && st.n >= 4 ? (st.outliers / st.n) * 100 : null,
      eff: withStd.length ? (withStd.reduce((t, s) => t + s.std, 0) / withStd.reduce((t, s) => t + s.min, 0)) * 100 : null,
    };
  };
  const ka = kpiOf(a);
  const kb = kpiOf(b);
  // 작업 시간 = 작업자마다 겹친 시간은 한 번, 기간 밖은 뺌(unionMinutes). 근무시간 대비 = 그 시간 ÷ 그 작업자들 출근 시간(휴게 뺌), 출퇴근 기록 있는 사람만 → 100%를 넘지 않음
  const attRatio = async (xs: Step[], p: { from: string; to: string }) => {
    const um = await unionMinutes(c, ctx, xs, p, undefined, sh);
    const ids = [...new Set(xs.map((s) => s.who).filter((x): x is string => !!x))];
    const att = await attendanceOf(c, ctx, ids, p.from, p.to < c.today ? p.to : c.today);
    // 분모도 같은 구분: 정상 = 정상 구간 근무, 연장 = 그 밖 인정 근무
    const attSum = [...att.values()].reduce((t, v) => t + (sh === "all" ? v.att : sh === "norm" ? v.norm : Math.max(0, v.att - v.norm)), 0);
    const workPunch = [...um.entries()].filter(([k]) => att.has(whoOfKey(k))).reduce((t, [, v]) => t + v, 0);
    // 표준 대비 효율의 분모: 표준 시간이 있는 칸만 같은 방식(작업자 기준, 겹침 한 번)으로(대표 2026-12-20 '진행')
    const umStd = await unionMinutes(c, ctx, xs.filter((s) => s.std > 0), p, undefined, sh);
    const stdWork = [...umStd.values()].reduce((t, v) => t + v, 0);
    return { hours: [...um.values()].reduce((t, v) => t + v, 0) / 60, ratio: attSum > 0 ? (workPunch / attSum) * 100 : null, stdWork, workPunch, attSum };
  };
  const [ua, ub] = await Promise.all([attRatio(a, c.p), attRatio(b, c.q)]);
  // 시간당 공임·효율도 작업 시간 칸과 같은 시간(작업자 기준, 겹침 한 번)으로 나눈다(대표 2026-12-20 "작업시간이 고쳐졌는데 왜 시간당 공임은 엇비슷한가?" → '진행')
  const fix = (k: typeof ka, xs: Step[], u: typeof ua) => {
    const won = xs.reduce((t, s) => t + s.won, 0);
    const std = xs.filter((s) => s.std > 0).reduce((t, s) => t + s.std, 0);
    k.hours = u.hours;
    k.perHour = u.hours > 0 && won > 0 ? won / u.hours : null;
    k.eff = u.stdWork > 0 && std > 0 ? (std / u.stdWork) * 100 : null;
  };
  fix(ka, a, ua);
  fix(kb, b, ub);
  const [ra, rb] = [ua.ratio, ub.ratio];
  const shNote = sh === "norm" ? " · 정상 근무(영업일 정해진 시작~끝) 안 시간만" : sh === "ot" ? " · 연장·휴일(정해진 시간 밖 승인 연장, 쉬는 날 출근) 시간만" : "";
  const kpis = [
    m("cells", "분석한 칸", "건", ka.n, kb.n, { note: `끝낸 공정 칸(부품·차체 자동·관제만·관제 저절로 완료·소급 추정 칸 뺌)${sh === "all" ? "" : ". 정상·연장에 걸친 칸은 그 구분에 든 시간 비율만큼만 셉니다"}` }),
    m("hours", "작업 시간", "시간", ka.hours, kb.hours, { note: `작업자마다 겹친 칸 시간은 한 번만, 기간 밖 시간은 뺌(출퇴근 안, 휴게 뺌)${shNote}` }),
    m("attRatio", "근무시간 대비 작업", "%", ra, rb, { note: `작업 시간(겹친 시간 한 번) ÷ 그 작업자들 근무시간(휴게 뺌, 같은 근무 구분). 100%를 넘지 않습니다(출퇴근 기록 있는 사람만)${shNote}` }),
    m("median", "칸당 작업 중앙값", "분", ka.median, kb.median, { better: "down" }),
    m("perHour", "시간당 공임", "원", ka.perHour, kb.perHour, { better: "up", note: "견적 공임(부품 뺌) ÷ 작업 시간(작업자 기준, 겹침 한 번)" }),
    m("eff", "표준 대비 효율", "%", ka.eff, kb.eff, { better: "up", note: "표준 시간 합 ÷ 표준 있는 칸의 작업 시간(작업자 기준, 겹침 한 번). 같이 연 칸은 표준을 칸마다 받으므로 100%를 넘을 수 있습니다" }),
    m("outRate", "튄 칸 비율", "%", ka.outRate, kb.outRate, { better: "down", note: "분석한 칸 전체를 시간순으로 세웠을 때 유난히 오래 걸린 칸의 비율(정하는 법은 아래 '튄 칸' 표 ? 도움말)" }),
  ];
  // 일용직 보조 시간(대표 2026-12-23): 일용직은 공정 칸을 누르지 않고, 휴게 뺀 근무시간 전부를 고른 보조 공정의 작업 시간으로 본다.
  // 칸 시간·중앙값·시간당 공임·효율은 그대로 두고 따로 보인다. 대상(부서·개인)·근무 구분을 고르면 넣지 않는다(일용직은 부서·정상/연장 구분이 없음)
  const withDaily = !tg && sh === "all";
  const [da, db] = withDaily ? await Promise.all([dailyHelp(c, a0, c.p), dailyHelp(c, b0, c.q)]) : [null, null];
  if (da && db && (da.total > 0 || db.total > 0)) {
    const mix = (u: typeof ua, d: typeof da) => (u.attSum + d.total > 0 ? ((u.workPunch + d.total) / (u.attSum + d.total)) * 100 : null);
    kpis.splice(
      3,
      0,
      m("dailyHours", "일용직 보조 시간", "시간", da.total / 60, db.total / 60, { note: "일용직 근무시간(휴게 뺌) 전부. 공정 칸 시간·중앙값·시간당 공임에는 넣지 않습니다" }),
      m("attRatioAll", "근무시간 대비 작업(일용 포함)", "%", mix(ua, da), mix(ub, db), { note: "(정직원 작업 시간 + 일용직 보조 시간) ÷ (정직원 근무시간 + 일용직 근무시간). 일용직은 근무시간 전부가 작업 시간입니다" }),
    );
  }
  if (view === STAFF) {
    const sp = await staffPart(c, ctx, a);
    if (da && da.total > 0) sp.tables.unshift(dailyTable(da, await unionMinutes(c, ctx, a, c.p, (s) => helpOfProcess(s.process) ?? "")));
    return { kpis, views, ...sp };
  }
  const part = await analysisPart(c, ctx, a, groupingOf(view), sh, ka.perHour);
  if (da && da.total > 0) part.tables.push(dailyTable(da, await unionMinutes(c, ctx, a, c.p, (s) => helpOfProcess(s.process) ?? "")));
  // 인건비 대비 공임(대표 2026-12-20 '진행'): 개인 시급이 드러나므로 급여를 보는 사람(대표·회계)만
  if (can(c.actor, "payroll.view")) {
    const [la, lb] = await Promise.all([laborCost(c, ctx, a1, c.p), laborCost(c, ctx, b1, c.q)]);
    const [pa, pb] = [la.perHour(sh), lb.perHour(sh)];
    const shWord = sh === "norm" ? "정상 근무 시간" : sh === "ot" ? "연장·휴일 시간" : "작업 시간";
    kpis.push(
      m("costHour", "시간당 인건비", "원", pa.cost, pb.cost, { better: "down", note: `실제 인건비(임금·연장 수당·4대 보험 전액·퇴직금 1/12) ÷ ${shWord}(작업자 기준). 대표·회계만 보임` }),
      m("marginHour", "시간당 남는 돈", "원", pa.margin, pb.margin, { better: "up", note: "(견적 공임 − 실제 인건비) ÷ 작업 시간(인건비를 셀 수 있는 작업자만). 대표·회계만 보임" }),
    );
    part.tables.splice(2, 0, costTable(la));
    if (da && db && (da.total > 0 || db.total > 0)) {
      const per = (d: typeof da) => (d.total > 0 ? Math.round(d.cost / (d.total / 60)) : null);
      kpis.push(
        m("dailyCost", "일용직 인건비", "원", da.cost, db.cost, { better: "down", note: "일한 날 기준 일당 + 회사가 낸 고용보험(근로자 몫 대납 포함)·산재보험. 대표·회계만 보임" }),
        m("dailyCostHour", "일용직 시간당 인건비", "원", per(da), per(db), { better: "down", note: "일용직 인건비 ÷ 일용직 근무시간(휴게 뺌). 대표·회계만 보임" }),
      );
    }
  }
  return { kpis, views, ...part };
};

// ── 일용직 보조 시간 ────────────────────────────

/** 기간 일용직 근무를 보조 공정별로 나눈다. 여러 공정을 고른 날은 그날 정직원이 그 공정 칸에서 일한 시간 비율로(없으면 똑같이) */
async function dailyHelp(c: Ctx, xs: Step[], p: { from: string; to: string }) {
  const rows = await dailyHelpRows(c.db, p.from, p.to < c.today ? p.to : c.today);
  const byHelp = new Map<DailyHelp, number>();
  if (!rows.length) return { byHelp, total: 0, days: 0, people: 0, cost: 0 };
  const staffDay = new Map<string, Partial<Record<DailyHelp, number>>>();
  for (const s of xs) {
    const h = helpOfProcess(s.process);
    if (!h) continue;
    const d = seoulDate(s.endedAt);
    const m0 = staffDay.get(d) ?? {};
    m0[h] = (m0[h] ?? 0) + s.min;
    staffDay.set(d, m0);
  }
  let total = 0;
  for (const r of rows) {
    total += r.minutes;
    for (const [h, v] of splitHelp(r.minutes, r.helps, staffDay.get(r.workDate) ?? {})) byHelp.set(h, (byHelp.get(h) ?? 0) + v);
  }
  return { byHelp, total, days: new Set(rows.map((r) => r.workDate)).size, people: new Set(rows.map((r) => r.workerId)).size, cost: rows.reduce((t, r) => t + r.cost, 0) };
}

function dailyTable(d: Awaited<ReturnType<typeof dailyHelp>>, staffUm: Map<string, number>): RTable {
  const staffOf = new Map<string, number>();
  for (const [k, v] of staffUm) {
    const g = k.slice(k.indexOf("|") + 1);
    if (g) staffOf.set(g, (staffOf.get(g) ?? 0) + v);
  }
  const rows: Row[] = (Object.keys(DAILY_HELPS) as DailyHelp[]).map((h) => {
    const st = staffOf.get(h) ?? 0;
    const dy = d.byHelp.get(h) ?? 0;
    return { cells: [DAILY_HELPS[h], H(st), H(dy), H(st + dy), st + dy > 0 ? round1((dy / (st + dy)) * 100) : null] };
  });
  return {
    key: "daily",
    title: `일용직 보조 시간(어림, ${d.people}명·${d.days}일)`,
    help: "rep.t.wtDaily",
    cols: [{ label: "공정" }, { label: "정직원 작업 시간", unit: "시간", num: true }, { label: "일용직 보조 시간", unit: "시간", num: true }, { label: "합계", unit: "시간", num: true }, { label: "일용직 몫", unit: "%", num: true }],
    rows,
    total: ["합계", H([...staffOf.entries()].filter(([g]) => g in DAILY_HELPS).reduce((t, [, v]) => t + v, 0)), H(d.total), H([...staffOf.entries()].filter(([g]) => g in DAILY_HELPS).reduce((t, [, v]) => t + v, 0) + d.total), null],
    note: "일용직은 공정 칸을 누르지 않습니다. 휴게 뺀 근무시간 전부를 그날 고른 보조 공정에 넣고, 여러 공정을 고른 날은 그날 정직원이 그 공정 칸에서 일한 시간 비율로 나눕니다(그날 기록이 없으면 똑같이). 탈부착 = 탈거·장착, 도장 = 조색 포함. 공정 칸 시간·중앙값·시간당 공임·인력 판단 가동률에는 넣지 않습니다.",
  };
}

// ── 인건비 대비 공임(대표·회계만) ────────────────────────────

const monthEnd = (ym: string) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;

type LaborRow = { who: string; name: string; has: boolean; estimated: boolean; owner?: boolean; normMin: number; otMin: number; normWon: number; otWon: number; normCost: number; otCost: number };
/**
 * 실제 인건비(대표 2026-12-20 "계약서 임금 + 연장근로시간(x1.5) + 4대 보험 회사 부담 + 퇴직금"): 그 달 사람마다
 * 급여대장(확정 전이면 계약서·근태로 어림)의 지급 총액 + 회사 몫(4대 보험 전액·퇴직금 1/12)을 그 달 작업 시간(작업자 기준, 겹침 한 번)에 나눠 싣는다.
 * 연장 몫(연장·휴일·야간 수당 + 그 비율의 회사 몫)은 연장 작업 시간에, 나머지는 정상 작업 시간에. 칸을 열지 않은 근무시간의 임금까지 작업 시간이 떠안는다.
 * 진행 중인 달은 월 고정 임금을 오늘까지 날 수 비율로 줄인다. 기간이 달 일부면 그 달 시간당 값 × 기간 안 시간
 */
async function laborCost(c: Ctx, ctx: Shared, xs: Step[], p: { from: string; to: string }) {
  const ids = [...new Set(xs.map((s) => s.who).filter((x): x is string => !!x))];
  const hi = p.to < c.today ? p.to : c.today;
  const acc = new Map<string, LaborRow>();
  for (const who of ids) acc.set(who, { who, name: xs.find((s) => s.who === who)?.whoName ?? "", has: false, estimated: false, normMin: 0, otMin: 0, normWon: 0, otWon: 0, normCost: 0, otCost: 0 });
  const [ns, os] = await Promise.all([shiftSteps(ctx, xs, "norm"), shiftSteps(ctx, xs, "ot")]);
  for (let ym = p.from.slice(0, 7); ym <= hi.slice(0, 7); ym = addDays(`${ym}-28`, 7).slice(0, 7)) {
    const mFrom = `${ym}-01`;
    const mTo = monthEnd(ym);
    const mHi = mTo < c.today ? mTo : c.today;
    const seg = { from: p.from > mFrom ? p.from : mFrom, to: hi < mTo ? hi : mTo };
    // 그 달 전체(오늘까지) 이 사람들의 칸 → 달 작업 시간(시간당 값의 분모)
    const monthSteps = (await loadSteps(c, { from: mFrom, to: mHi }, ctx)).filter((s) => s.who && acc.has(s.who));
    const [mn, mo, pn, po, costs] = await Promise.all([
      unionMinutes(c, ctx, monthSteps, { from: mFrom, to: mHi }, undefined, "norm"),
      unionMinutes(c, ctx, monthSteps, { from: mFrom, to: mHi }, undefined, "ot"),
      unionMinutes(c, ctx, xs, seg, undefined, "norm"),
      unionMinutes(c, ctx, xs, seg, undefined, "ot"),
      monthLaborCost(c.db, ym),
    ]);
    const days = Number(mTo.slice(8));
    const f = mHi < mTo ? Number(mHi.slice(8)) / days : 1;
    for (const r of acc.values()) {
      const k = `${r.who}|`;
      const sn = pn.get(k) ?? 0;
      const so = po.get(k) ?? 0;
      r.normMin += sn;
      r.otMin += so;
      const m = costs.get(r.who);
      if (!m) continue;
      r.has = true;
      r.estimated ||= m.estimated;
      if (m.owner) r.owner = true;
      const monN = mn.get(k) ?? 0;
      const monO = mo.get(k) ?? 0;
      // 연장 수당이 있는데 연장 칸 시간이 없으면 그 몫도 정상 시간이 떠안는다
      const otC = monO > 0 ? m.otCost : 0;
      const normC = (m.cost - m.otCost) * f + (monO > 0 ? 0 : m.otCost);
      if (monN > 0) r.normCost += (normC * sn) / monN;
      if (monO > 0) r.otCost += (otC * so) / monO;
    }
  }
  const wonOf = (ss: Step[], who: string) => ss.filter((s) => s.who === who).reduce((t, s) => t + s.won, 0);
  const rows = [...acc.values()].map((r) => ({ ...r, normWon: wonOf(ns, r.who), otWon: wonOf(os, r.who) }));
  rows.sort((x, y) => x.name.localeCompare(y.name, "ko"));
  /** 근무 구분에 맞춘 시간당 인건비·남는 돈(인건비를 셀 수 있는 사람만 같은 범위로) */
  const perHour = (sh: Shift) => {
    const paid = rows.filter((r) => r.has);
    const pick = (n: number, o: number) => (sh === "ot" ? 0 : n) + (sh === "norm" ? 0 : o);
    const min = paid.reduce((t, r) => t + pick(r.normMin, r.otMin), 0);
    const won = paid.reduce((t, r) => t + pick(r.normWon, r.otWon), 0);
    const cost = paid.reduce((t, r) => t + pick(r.normCost, r.otCost), 0);
    if (min <= 0) return { cost: null, margin: null };
    return { cost: cost / (min / 60), margin: (won - cost) / (min / 60) };
  };
  return { rows, perHour };
}

function costTable(l: Awaited<ReturnType<typeof laborCost>>): RTable {
  const per = (v: number, min: number) => (min > 0 ? Math.round(v / (min / 60)) : null);
  const line = (name: string, r: Pick<LaborRow, "normMin" | "otMin" | "normWon" | "otWon" | "normCost" | "otCost">, has: boolean) => [
    name,
    H(r.normMin),
    Math.round(r.normWon),
    has ? Math.round(r.normCost) : null,
    has ? per(r.normCost, r.normMin) : null,
    has ? per(r.normWon - r.normCost, r.normMin) : null,
    H(r.otMin),
    Math.round(r.otWon),
    has ? Math.round(r.otCost) : null,
    has ? per(r.otCost, r.otMin) : null,
    has ? per(r.otWon - r.otCost, r.otMin) : null,
  ];
  const rows: Row[] = l.rows.map((r) => {
    const cells = line(`${r.name}${r.owner ? " (대표·분석용)" : ""}${r.estimated ? " (어림)" : ""}`, r, r.has);
    const neg = [cells[5], cells[10]].some((v) => typeof v === "number" && v < 0);
    return { cells, tone: !r.has ? ("warn" as const) : neg ? ("danger" as const) : undefined };
  });
  const paid = l.rows.filter((r) => r.has);
  const sum = (k: "normMin" | "otMin" | "normWon" | "otWon" | "normCost" | "otCost") => paid.reduce((t, r) => t + r[k], 0);
  const total = line("합계(인건비 있는 사람)", { normMin: sum("normMin"), otMin: sum("otMin"), normWon: sum("normWon"), otWon: sum("otWon"), normCost: sum("normCost"), otCost: sum("otCost") }, true);
  return {
    key: "cost",
    title: "인건비 대비 공임(정상·연장, 대표·회계만)",
    help: "rep.t.wtCost",
    cols: [
      { label: "작업자" },
      { label: "정상 시간", unit: "시간", num: true },
      { label: "정상 공임", unit: "원", num: true },
      { label: "정상 인건비", unit: "원", num: true },
      { label: "정상 시간당 인건비", unit: "원", num: true },
      { label: "정상 시간당 남는 돈", unit: "원", num: true },
      { label: "연장 시간", unit: "시간", num: true },
      { label: "연장 공임", unit: "원", num: true },
      { label: "연장 인건비", unit: "원", num: true },
      { label: "연장 시간당 인건비", unit: "원", num: true },
      { label: "연장 시간당 남는 돈", unit: "원", num: true },
    ],
    rows,
    total,
    empty: "이 기간 끝낸 칸이 없습니다.",
    note: "인건비 = 그 달 지급 총액(계약서 임금·고정 연장분·연장·휴일 수당·회사가 낸 4대 보험 근로자 몫) + 회사 몫(4대 보험·산재·고용·퇴직금 1/12)을 그 달 작업 시간(작업자 기준, 겹친 시간 한 번)에 나눠 실은 값입니다. 연장 몫은 연장 시간에, 나머지는 정상 시간에 싣습니다. 칸을 열지 않은 근무시간의 임금도 작업 시간이 떠안습니다. (어림) = 급여대장이 아직 확정 전이라 계약서·근태로 계산한 달이 들어 있음, 진행 중인 달은 월 고정 임금을 오늘까지 날 수 비율로 셈. 빨강 = 남는 돈이 마이너스, 노랑 = 근로계약서가 없어 인건비를 셀 수 없음. 위 '대상' 거르기를 따릅니다.",
  };
}

// ── 묶음별 통계·분포·견적 대비 ────────────────────────────

async function analysisPart(c: Ctx, ctx: Shared, xs: Step[], dims: Dim[], sh: Shift, avgPerHour: number | null) {
  const key = (s: Step) => dims.map((d) => dimValue(s, d)).join(" · ");
  const groups = new Map<string, Step[]>();
  for (const s of xs) groups.set(key(s), [...(groups.get(key(s)) ?? []), s]);
  // 묶음 합계·효율·견적시간 대비·시간당 공임 = 묶음마다 작업자 기준(겹침 한 번) 시간(대표 2026-12-20 '진행').
  // 한 사람이 같은 때 다른 묶음 칸도 열었으면 그 시간은 묶음마다 들어간다(묶음 합 > 전체 가능). 평균·중앙값·분포는 칸 시간 그대로
  const sumBy = (m: Map<string, number>) => {
    const o = new Map<string, number>();
    for (const [k, v] of m) {
      const g = k.slice(k.indexOf("|") + 1);
      o.set(g, (o.get(g) ?? 0) + v);
    }
    return o;
  };
  const [gWork, gStdWork] = await Promise.all([unionMinutes(c, ctx, xs, c.p, key, sh).then(sumBy), unionMinutes(c, ctx, xs.filter((s) => s.std > 0), c.p, key, sh).then(sumBy)]);
  const b = groupingKey(dims);
  const list = [...groups.entries()].map(([k, ss]) => ({ k, ss, st: stats(ss.map((s) => s.min))! }));
  list.sort((x, y) => y.st.sum - x.st.sum);
  const isCar = dims.length === 1 && dims[0] === "car";
  const rows: Row[] = list.map(({ k, ss, st }) => {
    const mins = gWork.get(k) ?? 0;
    const won = ss.reduce((t, s) => t + s.won, 0);
    const est = ss.reduce((t, s) => t + s.estMin, 0);
    const withStd = ss.filter((s) => s.std > 0);
    const stdWork = gStdWork.get(k) ?? 0;
    const eff = withStd.length && stdWork > 0 ? (withStd.reduce((t, s) => t + s.std, 0) / stdWork) * 100 : null;
    const lead = isCar ? (Math.max(...ss.map((s) => s.endedAt.getTime())) - ss[0].inAt.getTime()) / 864e5 : null;
    const tone = st.cv != null && st.cv >= 60 && st.n >= 4 ? ("warn" as const) : undefined;
    return {
      cells: [
        ...k.split(" · "),
        st.n,
        H(mins),
        Math.round(st.mean),
        Math.round(st.median),
        Math.round(st.sd),
        st.cv == null ? null : round1(st.cv),
        Math.round(st.p90),
        withStd.length ? Math.round(withStd.reduce((t, s) => t + s.std, 0) / withStd.length) : null,
        eff == null ? null : round1(eff),
        est > 0 ? round1((mins / est) * 100) : null,
        won,
        won > 0 && mins > 0 ? Math.round(won / (mins / 60)) : null,
        st.outliers,
        ...(isCar ? [lead == null ? null : round1(lead)] : []),
      ],
      href: hrefOf(c, b, k),
      tone,
    };
  });
  const cols = [
    ...dims.map((d) => ({ label: DIMS[d] })),
    { label: "칸", unit: "건" as const, num: true },
    { label: "합계", unit: "시간" as const, num: true },
    { label: "평균", unit: "분" as const, num: true },
    { label: "중앙값", unit: "분" as const, num: true },
    { label: "표준편차", unit: "분" as const, num: true },
    { label: "변동계수", unit: "%" as const, num: true },
    { label: "P90", unit: "분" as const, num: true },
    { label: "표준", unit: "분" as const, num: true },
    { label: "효율", unit: "%" as const, num: true },
    { label: "견적시간 대비", unit: "%" as const, num: true },
    { label: "공임", unit: "원" as const, num: true },
    { label: "시간당 공임", unit: "원" as const, num: true },
    { label: "튐", unit: "건" as const, num: true },
    ...(isCar ? [{ label: "입고~공정완료", unit: "일" as const, num: true }] : []),
  ];
  // 분포를 그릴 묶음: 주소 g, 없으면 칸이 가장 많은 묶음
  const pick = list.find((x) => x.k === c.opt?.g) ?? [...list].sort((x, y) => y.st.n - x.st.n)[0];
  const charts: RChart[] = [];
  if (pick) charts.push(distChart(pick.k, pick.ss.map((s) => s.min), pick.ss.filter((s) => s.std > 0).map((s) => s.std)));
  // 묶음별 중앙값과 표준(앞 15개, 칸 많은 순)
  const top = [...list].sort((x, y) => y.st.n - x.st.n).slice(0, 15);
  charts.push({
    key: "medians",
    title: `${groupingLabel(dims)}별 중앙값·P90`,
    help: "rep.c.wtMedian",
    kind: "hbar",
    unit: "분",
    cats: top.map((x) => x.k),
    series: [
      { label: "중앙값", values: top.map((x) => Math.round(x.st.median)) },
      { label: "P90", values: top.map((x) => Math.round(x.st.p90)) },
    ],
    empty: "이 기간 끝낸 칸이 없습니다.",
    note: "칸이 많은 묶음 앞 15개. 중앙값 = 보통 걸리는 시간(절반은 이보다 빨리 끝남), P90 = 오래 걸릴 때(10번 중 9번은 이 안에 끝남). 둘 차이가 크면 같은 일인데 시간이 들쭉날쭉합니다.",
  });
  charts.push(laborChart(xs));
  // 튄 칸: 묶음 안에서 Q3+1.5×IQR 넘게 걸린 칸(4칸 이상 묶음만)
  const outs: Row[] = [];
  for (const { k, ss, st } of list) {
    if (st.n < 4) continue;
    for (const s of ss.filter((s) => s.min > st.hiFence))
      outs.push({ cells: [k, s.plate, s.roNo, s.part ?? "차 단위", processLabel(s.process), s.whoName, s.min, Math.round(st.median), round1(s.min / Math.max(1, st.median)), seoulDate(s.endedAt)], tone: "warn" });
  }
  outs.sort((x, y) => (y.cells[8] as number) - (x.cells[8] as number));
  // 시간당 공임이 낮은 묶음(공임이 있는 묶음, 낮은 순)
  const low = list
    .map(({ k, ss, st }) => ({ k, n: st.n, mins: gWork.get(k) ?? 0, won: ss.reduce((t, s) => t + s.won, 0), est: ss.reduce((t, s) => t + s.estMin, 0) }))
    .filter((x) => x.won > 0 && x.mins > 0)
    .map((x) => ({ ...x, ph: x.won / (x.mins / 60) }))
    .sort((x, y) => x.ph - y.ph);
  const avgPh = avgPerHour ?? 0;
  const tables: RTable[] = [
    {
      key: "groups",
      title: `${groupingLabel(dims)}별 작업시간 통계`,
      help: "rep.t.wtGroups",
      cols,
      rows,
      empty: "이 기간 끝낸 칸이 없습니다.",
      total: false,
      note: "합계·효율·견적시간 대비·시간당 공임은 묶음마다 작업자 기준(같이 연 칸의 겹친 시간은 한 번) 시간으로 셉니다. 한 사람이 같은 때 다른 묶음의 칸도 열었으면 그 시간은 묶음마다 들어가 묶음 합계를 더하면 핵심 숫자의 작업 시간보다 클 수 있습니다. 평균·중앙값·표준편차·P90은 칸 시간 그대로입니다. 줄을 누르면 그 묶음의 분포를 위 그림에 그립니다. 노란 줄 = 변동계수 60% 넘음(같은 일인데 시간이 크게 흔들림, 4칸 이상).",
    },
    {
      key: "labor",
      title: "견적 대비: 시간당 공임 낮은 순",
      help: "rep.t.wtLabor",
      cols: [{ label: groupingLabel(dims) }, { label: "칸", unit: "건", num: true }, { label: "작업", unit: "시간", num: true }, { label: "견적 시간", unit: "시간", num: true }, { label: "공임", unit: "원", num: true }, { label: "시간당 공임", unit: "원", num: true }, { label: "전체 평균 대비", unit: "%", num: true }],
      rows: low.map((x) => ({
        cells: [x.k, x.n, H(x.mins), x.est > 0 ? H(x.est) : null, x.won, Math.round(x.ph), avgPh ? round1((x.ph / avgPh) * 100) : null],
        tone: avgPh && x.ph < avgPh * 0.7 ? ("danger" as const) : avgPh && x.ph < avgPh * 0.9 ? ("warn" as const) : undefined,
        href: hrefOf(c, groupingKey(dims), x.k),
      })),
      empty: "공임이 연결된 칸이 없습니다(견적 줄과 이어진 칸만 셉니다).",
      total: false,
      note: `전체 시간당 공임 ${Math.round(avgPh).toLocaleString("ko-KR")}원. 빨강 = 평균의 70% 미만(공임 기준표·단가나 작업 방법을 다시 볼 후보), 노랑 = 90% 미만.`,
    },
    {
      key: "outliers",
      title: "튄 칸(묶음 안에서 너무 오래 걸린 칸)",
      help: "rep.t.wtOutliers",
      cols: [{ label: "묶음" }, { label: "차량번호" }, { label: "수리 건" }, { label: "파츠" }, { label: "공정" }, { label: "작업자" }, { label: "작업", unit: "분", num: true }, { label: "묶음 중앙값", unit: "분", num: true }, { label: "배수", num: true }, { label: "끝난 날" }],
      rows: outs.slice(0, 300),
      empty: "튄 칸이 없습니다(4칸 이상인 묶음만 봅니다).",
      total: false,
      folded: true,
      note: "튄 칸 = 같은 묶음의 다른 칸들보다 유난히 오래 걸린 칸(정하는 법은 ? 도움말). 배수 = 이 칸 시간 ÷ 묶음 중앙값. 끝 누르기를 잊었거나, 손상이 컸거나, 재작업이 섞였는지 확인합니다.",
    },
  ];
  return { charts, tables };
}

/** 막대 분포 + 정규분포 곡선 + 평균·중앙값·±2σ·표준 세로선 */
function distChart(name: string, mins: number[], stds: number[]): RChart {
  const st = stats(mins);
  const h = histogram(mins, st);
  const base: RChart = { key: "dist", title: `작업시간 분포 · ${name}`, help: "rep.c.wtDist", kind: "bar", unit: "건", cats: [], series: [{ label: "칸", values: [] }], empty: "분포를 그리려면 칸이 2개 넘게 있어야 합니다." };
  if (!h || !st) return base;
  const stdMed = stds.length ? (stats(stds)?.median ?? null) : null;
  const vm = [
    { at: h.pos(st.mean), label: `평균 ${Math.round(st.mean)}` },
    { at: h.pos(st.median), label: `중앙 ${Math.round(st.median)}` },
    ...(st.sd > 0 ? [{ at: h.pos(st.mean + 2 * st.sd), label: "+2σ" }] : []),
    ...(st.sd > 0 && st.mean - 2 * st.sd > h.edges[0] ? [{ at: h.pos(st.mean - 2 * st.sd), label: "−2σ" }] : []),
    ...(stdMed != null ? [{ at: h.pos(stdMed), label: `표준 ${Math.round(stdMed)}` }] : []),
  ].filter((x) => x.at >= 0 && x.at <= h.counts.length);
  return {
    ...base,
    cats: h.counts.map((_, i) => `${Math.round(h.edges[i])}~${i === h.counts.length - 1 ? "" : Math.round(h.edges[i + 1])}`),
    series: [{ label: "칸", values: h.counts }],
    curve: h.normal.map((v) => round1(v) ?? 0),
    vmarks: vm,
    note: `칸 ${st.n}개 · 평균 ${Math.round(st.mean)}분 · 중앙값 ${Math.round(st.median)}분 · 표준편차 ${Math.round(st.sd)}분 · 변동계수 ${st.cv == null ? "—" : Math.round(st.cv)}%. 선 = 같은 평균·표준편차의 정규분포(참고). 작업시간은 오른쪽 꼬리가 길어 중앙값을 기준으로 봅니다. 가로 = 작업 분.`,
  };
}

/** 칸별 작업시간(가로) × 견적 공임(세로) 점 그림 + 추세선 */
function laborChart(xs: Step[]): RChart {
  const pts = xs.filter((s) => s.won > 0).map((s) => ({ x: round1(s.min / 60) ?? 0, y: Math.round(s.won), tip: `${s.plate} ${s.part ?? ""} ${processLabel(s.process)} · ${s.whoName}` }));
  const reg = regression(pts);
  const shown = pts.length > 600 ? pts.filter((_, i) => i % Math.ceil(pts.length / 600) === 0) : pts;
  return {
    key: "labor",
    title: "견적 공임 대비 작업시간",
    help: "rep.c.wtLabor",
    kind: "scatter",
    unit: "원",
    cats: [],
    series: [],
    points: shown,
    xUnit: "시간",
    line: reg ? { a: reg.a, b: reg.b } : undefined,
    empty: "공임이 연결된 칸이 없습니다.",
    note: reg
      ? `점 = 칸 하나(가로 작업 시간, 세로 그 칸 몫 견적 공임). 선 = 추세(1시간 더 걸릴 때 공임 ${Math.round(reg.b).toLocaleString("ko-KR")}원 더), 상관계수 ${reg.r.toFixed(2)}. 선 아래 오른쪽 점일수록 시간에 비해 공임이 적은 칸입니다.`
      : "점이 3개 넘어야 추세선을 그립니다.",
  };
}

// ── 인력 판단·예측 ────────────────────────────────

async function staffPart(c: Ctx, ctx: Shared, xs: Step[]): Promise<{ charts: RChart[]; tables: RTable[]; notes: string[] }> {
  const R = STAFF_RULE;
  const isOpen = (iso: string) => isBusinessDay(ctx.cal, iso);
  // 기술자: 기술자 역할인 재직자 + 기간에 칸을 끝낸 사람
  const techRows = await c.db.select({ id: appUser.id, name: appUser.name }).from(userRole).innerJoin(appUser, eq(appUser.id, userRole.userId)).where(and(eq(userRole.role, "technician"), eq(appUser.active, true)));
  const names = new Map(techRows.map((t) => [t.id, t.name]));
  for (const s of xs) if (s.who && !names.has(s.who)) names.set(s.who, s.whoName);
  const ids = [...names.keys()];
  const people = ids.length || 1;

  // 출근 시간·연장(분): 출퇴근 기록(정정 반영). 퇴근을 안 찍은 날은 업무 끝까지
  const workedOf = (from: string, to: string) => attendanceOf(c, ctx, ids, from, to);
  let openDays = 0;
  for (let d = c.p.from; d <= c.p.to && d <= c.today; d = addDays(d, 1)) if (isOpen(d)) openDays++;
  const worked = await workedOf(c.p.from, c.p.to < c.today ? c.p.to : c.today);
  const hasPunch = worked.size > 0;
  // 출퇴근 기록이 없으면 영업일 × 하루 업무 시간으로 어림
  const attOf = (uid: string) => (hasPunch ? (worked.get(uid)?.att ?? 0) : openDays * ctx.dayMin);
  const overOf = (uid: string) => (hasPunch ? (worked.get(uid)?.over ?? 0) : 0);

  // 공정별: 할 수 있는 사람(역량 단계가 혼자 맡는 단계 이상, 직무를 안 정한 공정은 모두)
  const procs = [...new Set(xs.map((s) => s.process))];
  const capable = (proc: string, uid: string) => {
    const sk = skillOf(ctx.book, proc);
    return !sk || (ctx.levels.get(uid)?.[sk] ?? 0) >= ctx.minSolo;
  };
  // 사람마다 출근 시간을 공정에 나눔: 그 사람이 실제로 한 공정 비율대로, 기록이 없으면 할 수 있는 공정에 똑같이
  const cap = new Map<string, number>();
  // 사람×공정 작업 시간: 같은 사람·같은 공정에서 겹친 칸 시간은 한 번만(대표 2026-12-20), 기간 밖은 뺌
  const um = await unionMinutes(c, ctx, xs, c.p, (s) => s.process);
  const workOf = new Map<string, Map<string, number>>();
  const procWork = new Map<string, number>();
  for (const [k, v] of um) {
    const uid = whoOfKey(k);
    const proc = k.slice(k.indexOf("|") + 1);
    procWork.set(proc, (procWork.get(proc) ?? 0) + v);
    if (!uid) continue;
    const w = workOf.get(uid) ?? new Map<string, number>();
    w.set(proc, (w.get(proc) ?? 0) + v);
    workOf.set(uid, w);
  }
  // 사람 전체 작업 시간: 공정이 달라도 겹친 시간은 한 번만
  const umAll = await unionMinutes(c, ctx, xs, c.p);
  const workOfAll = (uid: string) => umAll.get(`${uid}|`) ?? 0;
  for (const uid of ids) {
    const att = attOf(uid);
    const w = workOf.get(uid);
    const tot = w ? [...w.values()].reduce((t, v) => t + v, 0) : 0;
    if (w && tot > 0) for (const [p, v] of w) cap.set(p, (cap.get(p) ?? 0) + (att * v) / tot);
    else {
      const can = procs.filter((p) => capable(p, uid));
      for (const p of can) cap.set(p, (cap.get(p) ?? 0) + att / can.length);
    }
  }
  // 지금 남은 칸(밀린 일): 표준 시간 × (실제 ÷ 표준) 보정, 표준 시간 없는 칸은 실제 중앙값(leftMin)
  const pend = await c.db
    .select({ process: workStep.process, part: workStep.part, std: workStep.stdMinutes, stat: workStep.stat, rscAuto: workStep.rscAuto })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .where(and(isNull(workStep.endedAt), isNull(workStep.waitParts), ne(workStep.process, "parts"), inArray(workOrder.status, ["planned", "working"])));
  const ratio = (p: string) => {
    const ss = xs.filter((s) => s.process === p && s.std > 0);
    const r = ss.length >= 3 ? ss.reduce((t, s) => t + s.min, 0) / ss.reduce((t, s) => t + s.std, 0) : 1;
    return Math.min(3, Math.max(0.3, r));
  };
  const median = (v: number[]) => stats(v)?.median ?? null;
  // 표준 시간이 없는 칸(도장처럼 기준표가 금액 항목, 관제에서 생긴 칸)은 같은 파츠×작업, 없으면 같은 작업의 실제 작업 중앙값으로 어림(대표 2026-12-18)
  const medBy = new Map<string, number>();
  for (const key of new Set(xs.flatMap((s) => [`${s.process}|${s.part ?? ""}`, s.process]))) {
    const v = median(xs.filter((s) => (key.includes("|") ? `${s.process}|${s.part ?? ""}` === key : s.process === key)).map((s) => s.min));
    if (v != null) medBy.set(key, v);
  }
  const leftMin = (x: { process: string; part: string | null; std: number }) => (x.std > 0 ? x.std * ratio(x.process) : (medBy.get(`${x.process}|${x.part ?? ""}`) ?? medBy.get(x.process) ?? 0));
  const procRows = [...new Set([...procs, ...pend.filter((x) => !noEval(x)).map((x) => x.process)])].map((p) => {
    const ss = xs.filter((s) => s.process === p);
    const work = procWork.get(p) ?? 0;
    const capMin = cap.get(p) ?? 0;
    const util = capMin > 0 ? (work / capMin) * 100 : null;
    const waits = ss.map((s) => s.wait).filter((w): w is number => w != null);
    const waitMed = median(waits);
    const waitP90 = stats(waits)?.p90 ?? null;
    const backlog = pend.filter((x) => x.process === p && !noEval(x)).reduce((t, x) => t + leftMin(x), 0);
    const perDay = openDays > 0 ? capMin / openDays : 0;
    const backlogDays = perDay > 0 ? backlog / perDay : backlog > 0 ? 99 : 0;
    const who = ids.filter((u) => capable(p, u)).length;
    const v = staffVerdict({ util, waitMed: waitMed == null ? null : waitMed / 60, backlogDays });
    return { p, who, work, capMin, util, waitMed, waitP90, backlog, backlogDays, v };
  });
  procRows.sort((x, y) => (y.util ?? -1) - (x.util ?? -1));

  const attAll = ids.reduce((t, u) => t + attOf(u), 0);
  // 사람마다 겹친 시간은 한 번만 센 작업 시간(출근 시간을 넘지 않음)
  const workAll = ids.reduce((t, u) => t + workOfAll(u), 0) + (umAll.get("|") ?? 0);
  const overAll = ids.reduce((t, u) => t + overOf(u), 0);
  const utilAll = attAll > 0 ? (workAll / attAll) * 100 : null;
  const overRate = attAll > 0 && hasPunch ? (overAll / attAll) * 100 : null;
  const waitAll = median(xs.map((s) => s.wait).filter((w): w is number => w != null));
  const backlogAll = procRows.reduce((t, r) => t + r.backlog, 0);
  const backlogDaysAll = attAll > 0 && openDays > 0 ? backlogAll / (attAll / openDays) : null;
  const overallV = staffVerdict({ util: utilAll, waitMed: waitAll == null ? null : waitAll / 60, backlogDays: backlogDaysAll, overtime: overRate });

  // 작업자별 부하. 동시 작업(대표 2026-12-17 "공정·파츠·차량 동시 작업으로 겹치는 시간 고려", 12-20 "중복된 시간만 빼면"):
  // 공정 칸은 겹쳐도 칸마다 시간을 저장하므로, 작업자 작업 시간은 겹친 시간을 한 번만 세고 겹친 비율(시작~끝 기준)을 같이 보인다
  const overlapOf = (u: string) => {
    const iv = xs.filter((x) => x.who === u && x.startedAt).map((x) => [x.startedAt!.getTime(), x.endedAt.getTime()] as const).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
    const total = iv.reduce((t, [a, b]) => t + (b - a), 0);
    let union = 0;
    let cur: [number, number] | null = null;
    for (const [a, b] of iv) {
      if (!cur || a > cur[1]) {
        if (cur) union += cur[1] - cur[0];
        cur = [a, b];
      } else cur[1] = Math.max(cur[1], b);
    }
    if (cur) union += cur[1] - cur[0];
    return total > 0 ? (1 - union / total) * 100 : null;
  };
  const workerRows: Row[] = ids
    .map((u) => {
      const att = attOf(u);
      const w = workOf.get(u);
      const work = workOfAll(u);
      const over = overOf(u);
      const main = w ? [...w.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([p]) => processLabel(p)).join("·") : "—";
      const util = att > 0 ? (work / att) * 100 : null;
      const ol = overlapOf(u);
      return { cells: [names.get(u) ?? "—", H(att), H(work), util == null ? null : round1(util), ol == null ? null : round1(ol), H(over), att > 0 && hasPunch ? round1((over / att) * 100) : null, main], tone: util != null && util >= R.high ? ("warn" as const) : undefined };
    })
    .sort((x, y) => ((y.cells[3] as number) ?? -1) - ((x.cells[3] as number) ?? -1));

  // ── 예측: 지난 12주 주별 작업 시간(오늘 기준, 기간과 무관) ──
  const today = c.today;
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 월=0
  const thisMon = addDays(today, -dow);
  const histFrom = addDays(thisMon, -7 * R.weeks);
  const hist = await loadSteps(c, { from: histFrom, to: addDays(thisMon, -1) }, ctx);
  const weekIdx = (d: Date) => Math.floor((Date.parse(`${seoulDate(d)}T00:00:00Z`) - Date.parse(`${histFrom}T00:00:00Z`)) / (7 * 864e5));
  const weekly = Array.from({ length: R.weeks }, () => 0);
  const weeklyBy = new Map<string, number[]>();
  for (const s of hist) {
    const i = weekIdx(s.endedAt);
    if (i < 0 || i >= R.weeks) continue;
    weekly[i] += s.min / 60;
    const arr = weeklyBy.get(s.process) ?? Array.from({ length: R.weeks }, () => 0);
    arr[i] += s.min / 60;
    weeklyBy.set(s.process, arr);
  }
  const fc = forecastWeeks(weekly, R.ahead);
  // 입고 예약 × 건당 작업 시간(지난 12주)
  const perCase = (() => {
    const by = new Map<string, number>();
    for (const s of hist) by.set(s.roId, (by.get(s.roId) ?? 0) + s.min / 60);
    return by.size ? [...by.values()].reduce((t, v) => t + v, 0) / by.size : 0;
  })();
  const resv = await c.db
    .select({ at: consultation.reservedAt })
    .from(consultation)
    .where(and(eq(consultation.result, "reserved"), gte(consultation.reservedAt, new Date(`${thisMon}T00:00:00+09:00`)), lte(consultation.reservedAt, new Date(`${addDays(thisMon, 7 * R.ahead - 1)}T23:59:59+09:00`))));
  const resvH = Array.from({ length: R.ahead }, () => 0);
  for (const r of resv) {
    if (!r.at) continue;
    const i = Math.floor((Date.parse(`${seoulDate(r.at)}T00:00:00Z`) - Date.parse(`${thisMon}T00:00:00Z`)) / (7 * 864e5));
    if (i >= 0 && i < R.ahead) resvH[i] += perCase;
  }
  // 1인 주 투입 시간: 지난 4주 출근 기록 평균(없으면 주 영업일 × 하루 업무 시간)
  const last4 = await workedOf(addDays(thisMon, -28), addDays(thisMon, -1));
  const att4 = [...last4.values()].reduce((t, v) => t + v.att, 0);
  let open4 = 0;
  for (let d = addDays(thisMon, -28); d < thisMon; d = addDays(d, 1)) if (isOpen(d)) open4++;
  const perPersonWeekH = last4.size ? att4 / 60 / 4 / people : ((open4 / 4) * ctx.dayMin) / 60;
  const demand = fc.values.map((v, i) => Math.max(v, resvH[i]));
  const backlogH = backlogAll / 60;
  // 첫 주에는 지금 밀린 일 중 '평소보다 많은 몫'(하루 가능 시간 × 기준 일수 넘는 몫)을 더한다
  const normalBacklogH = ((attAll > 0 && openDays > 0 ? attAll / openDays : people * ctx.dayMin) * R.backlogDays) / 60;
  demand[0] += Math.max(0, backlogH - normalBacklogH);
  const demandAvg = demand.reduce((t, v) => t + v, 0) / Math.max(1, demand.length);
  const meanJobH = (() => {
    const st = stats(hist.map((s) => s.min / 60));
    return st?.mean ?? 1;
  })();
  const fcRows: Row[] = demand.map((d, i) => {
    const need = needPeople(d, perPersonWeekH);
    const short = need == null ? null : round1(need - people);
    return {
      cells: [`${addDays(thisMon, 7 * i).slice(5)} 주`, round1(fc.values[i]), round1(resvH[i]), round1(d), round1(people * perPersonWeekH * (R.target / 100)), need == null ? null : round1(need), short],
      tone: short != null && short > 0.5 ? ("danger" as const) : short != null && short > 0 ? ("warn" as const) : undefined,
    };
  });
  // 인원 모의: 현재 −2 ~ +2명
  const simRows: Row[] = [-2, -1, 0, 1, 2]
    .map((k) => people + k)
    .filter((n) => n >= 1)
    .map((n) => {
      const w = whatIf(n, demandAvg, perPersonWeekH, meanJobH);
      const v = w.util == null ? null : staffVerdict({ util: w.util, waitMed: w.waitH, backlogDays: null });
      return {
        cells: [`${n}명${n === people ? " (지금)" : n > people ? ` (+${n - people})` : ` (${n - people})`}`, w.util == null ? null : round1(w.util), w.waitH == null ? "감당 못 함(일이 계속 밀림)" : `${round1(w.waitH)}시간`, round1(n * perPersonWeekH - demandAvg), v?.text ?? "—"],
        tone: w.waitH == null || (w.util ?? 0) >= R.high ? ("danger" as const) : (w.util ?? 0) >= R.watch ? ("warn" as const) : (w.util ?? 100) < R.low ? ("ok" as const) : undefined,
      };
    });
  // 공정별 예측: 지난 12주 공정별 추세로 앞으로 4주 평균
  const procFc: Row[] = [...weeklyBy.entries()]
    .map(([p, arr]) => {
      const f = forecastWeeks(arr, R.ahead).values;
      const avgH = f.reduce((t, v) => t + v, 0) / f.length;
      const who = ids.filter((u) => capable(p, u)).length;
      const need = needPeople(avgH, perPersonWeekH);
      const sim = (n: number) => (n > 0 ? round1((avgH / (n * perPersonWeekH)) * 100) : null);
      return { p, avgH, who, need, cells: [processLabel(p), round1(avgH), who, need == null ? null : round1(need), sim(who - 1), sim(who), sim(who + 1)] as (string | number | null)[] };
    })
    .sort((x, y) => y.avgH - x.avgH)
    .map((x) => ({ cells: x.cells, tone: x.need != null && x.need > x.who ? ("danger" as const) : x.need != null && x.need > x.who * 0.85 ? ("warn" as const) : undefined }));

  const charts: RChart[] = [
    {
      key: "util",
      title: "공정별 가동률",
      help: "rep.c.wtUtil",
      kind: "hbar",
      unit: "%",
      cats: procRows.map((r) => processLabel(r.p)),
      series: [{ label: "가동률", values: procRows.map((r) => (r.util == null ? null : round1(r.util))) }],
      tones: procRows.map((r) => r.v.tone),
      tags: procRows.map((r) => (r.util == null ? "—" : `${Math.round(r.util)}% · ${r.v.text}`)),
      marks: [
        { at: R.low, label: `${R.low}%` },
        { at: R.high, label: `${R.high}%` },
      ],
      empty: "이 기간 끝낸 칸이 없습니다.",
      note: "가동률 = 그 공정 작업 시간 ÷ 그 공정에 쓴 출근 시간(사람마다 실제로 한 공정 비율로 나눔). 색과 글자는 판정입니다.",
    },
    {
      key: "forecast",
      title: "주별 작업 시간: 지난 12주 실적과 앞으로 4주 예측",
      help: "rep.c.wtForecast",
      kind: "bar",
      unit: "시간",
      cats: [...weekly.map((_, i) => addDays(histFrom, 7 * i).slice(5)), ...demand.map((_, i) => addDays(thisMon, 7 * i).slice(5))],
      series: [
        { label: "실적", values: [...weekly.map((v) => round1(v)), ...demand.map(() => null)] },
        { label: "예측", values: [...weekly.map(() => null), ...demand.map((v) => round1(v))] },
      ],
      vmarks: [{ at: weekly.length, label: "이번 주" }],
      hline: { at: round1(people * perPersonWeekH * (R.target / 100)) ?? 0, label: `지금 ${people}명 목표 가동 ${Math.round(people * perPersonWeekH * (R.target / 100))}시간` },
      empty: "지난 12주 끝낸 칸이 없습니다.",
      note: `예측 = 추세선과 최근 4주 평균을 반씩, 입고 예약(예약 ${resv.length}건 × 건당 ${round1(perCase)}시간)이 더 크면 예약 기준. 첫 주에는 평소보다 많이 밀린 일을 더합니다. 가로선 = 지금 인원이 목표 가동률 ${R.target}%로 해낼 수 있는 시간.`,
    },
  ];
  const tables: RTable[] = [
    {
      key: "decision",
      title: "인력 판정 요약",
      help: "rep.t.wtDecision",
      cols: [{ label: "항목" }, { label: "값" }, { label: "기준" }, { label: "판정" }],
      rows: [
        { cells: ["전체 가동률", utilAll == null ? "—" : `${Math.round(utilAll)}%`, `${R.watch}% 주의 · ${R.high}% 검토`, overallV.text], tone: overallV.tone === "neutral" ? undefined : overallV.tone },
        { cells: ["칸 시작 전 대기(중앙값)", waitAll == null ? "—" : `${round1(waitAll / 60)}시간`, `${R.waitHours}시간 넘으면 신호`, waitAll != null && waitAll / 60 >= R.waitHours ? "신호" : "정상"], tone: waitAll != null && waitAll / 60 >= R.waitHours ? "warn" : undefined },
        { cells: ["지금 밀린 일", `${round1(backlogH)}시간 (${backlogDaysAll == null ? "—" : round1(backlogDaysAll)}일치)`, `${R.backlogDays}일치 넘으면 신호`, backlogDaysAll != null && backlogDaysAll >= R.backlogDays ? "신호" : "정상"], tone: backlogDaysAll != null && backlogDaysAll >= R.backlogDays ? "warn" : undefined },
        { cells: ["연장근무 비율", overRate == null ? "출퇴근 기록 없음" : `${round1(overRate)}%`, `${R.overtime}% 넘으면 신호`, overRate != null && overRate >= R.overtime ? "신호" : "정상"], tone: overRate != null && overRate >= R.overtime ? "warn" : undefined },
        {
          cells: ["앞으로 4주 필요 인원", `${round1(needPeople(demandAvg, perPersonWeekH) ?? 0)}명(지금 ${people}명)`, `목표 가동률 ${R.target}%`, (needPeople(demandAvg, perPersonWeekH) ?? 0) > people ? `${Math.ceil((needPeople(demandAvg, perPersonWeekH) ?? 0) - people)}명 부족 예상` : "지금 인원으로 가능"],
          tone: (needPeople(demandAvg, perPersonWeekH) ?? 0) > people ? "danger" : "ok",
        },
      ],
      total: false,
      note: "가동률이 검토 선을 넘고 대기·밀린 일·연장 중 하나라도 신호면 '인력 추가 검토'. 가동률만 높고 다른 신호가 없으면 아직은 흐름이 돌고 있다는 뜻입니다.",
    },
    {
      key: "process",
      title: "공정별 인력 판단",
      help: "rep.t.wtProcess",
      cols: [{ label: "공정" }, { label: "할 수 있는 사람", unit: "명", num: true }, { label: "작업", unit: "시간", num: true }, { label: "투입", unit: "시간", num: true }, { label: "가동률", unit: "%", num: true }, { label: "대기 중앙값", unit: "시간", num: true }, { label: "대기 P90", unit: "시간", num: true }, { label: "밀린 일", unit: "시간", num: true }, { label: "밀린 일수", unit: "일", num: true }, { label: "판정" }],
      rows: procRows.map((r) => ({
        cells: [processLabel(r.p), r.who, H(r.work), H(r.capMin), r.util == null ? null : round1(r.util), r.waitMed == null ? null : H(r.waitMed), r.waitP90 == null ? null : H(r.waitP90), H(r.backlog), round1(r.backlogDays), r.v.text],
        tone: r.v.tone === "neutral" ? undefined : r.v.tone,
      })),
      empty: "이 기간 끝낸 칸이 없습니다.",
      total: false,
      note: "할 수 있는 사람 = 역량(인사 › 역량) 단계가 혼자 맡는 단계 이상인 기술자. 대기 = 앞 칸이 끝난 뒤 시작까지 시간(출퇴근·업무 시간 상관없이 그대로, 작업 보드와 같은 셈). 밀린 일 = 지금 남은 칸의 표준 시간 × (이 기간 실제 ÷ 표준), 표준 시간이 없는 칸(도장 등)은 같은 파츠·작업의 실제 작업 중앙값.",
    },
    {
      key: "sim",
      title: "인원을 줄이거나 늘리면(앞으로 4주 평균)",
      help: "rep.t.wtSim",
      cols: [{ label: "인원" }, { label: "예상 가동률", unit: "%", num: true }, { label: "예상 평균 대기" }, { label: "주 여유", unit: "시간", num: true }, { label: "판정" }],
      rows: simRows,
      total: false,
      note: `예측 일감 주 ${round1(demandAvg)}시간, 1인 주 투입 ${round1(perPersonWeekH)}시간, 칸 평균 ${round1(meanJobH)}시간으로 계산. 대기는 대기열 모형(얼랑 C, M/M/c) 어림값이라 절대값보다 인원에 따른 변화로 봅니다. 주 여유가 음수면 그만큼 일이 밀립니다.`,
    },
    {
      key: "forecastTbl",
      title: "주별 일감 예측과 필요 인원",
      help: "rep.t.wtForecast",
      cols: [{ label: "주(월요일)" }, { label: "추세 예측", unit: "시간", num: true }, { label: "예약 기준", unit: "시간", num: true }, { label: "예측 일감", unit: "시간", num: true }, { label: "지금 인원 목표 가동", unit: "시간", num: true }, { label: "필요 인원", unit: "명", num: true }, { label: "부족", unit: "명", num: true }],
      rows: fcRows,
      total: false,
      note: `지난 12주 주별 작업 시간 추세 ${fc.trend == null ? "—" : `${fc.trend >= 0 ? "+" : ""}${round1(fc.trend)}시간/주`}. 필요 인원 = 예측 일감 ÷ (1인 주 투입 × 목표 가동률 ${R.target}%).`,
    },
    {
      key: "procFc",
      title: "공정별 앞으로 4주 예측과 인원 모의",
      help: "rep.t.wtProcFc",
      cols: [{ label: "공정" }, { label: "주 예측", unit: "시간", num: true }, { label: "할 수 있는 사람", unit: "명", num: true }, { label: "필요(전담 환산)", unit: "명", num: true }, { label: "1명 줄면 가동률", unit: "%", num: true }, { label: "지금 가동률", unit: "%", num: true }, { label: "1명 늘면 가동률", unit: "%", num: true }],
      rows: procFc,
      empty: "지난 12주 끝낸 칸이 없습니다.",
      total: false,
      note: "할 수 있는 사람이 그 공정만 한다고 볼 때의 가동률입니다(여러 공정을 하는 사람이 많으면 실제보다 낮게 나옴). 빨강 = 필요 인원이 할 수 있는 사람보다 많음 → 그 공정 역량을 가진 사람을 늘리거나(교육) 채용을 검토합니다.",
    },
    {
      key: "workers",
      title: "작업자별 부하",
      help: "rep.t.wtWorkers",
      cols: [{ label: "작업자" }, { label: "출근", unit: "시간", num: true }, { label: "작업", unit: "시간", num: true }, { label: "가동률", unit: "%", num: true }, { label: "동시 작업", unit: "%", num: true }, { label: "연장", unit: "시간", num: true }, { label: "연장 비율", unit: "%", num: true }, { label: "주로 한 공정" }],
      rows: workerRows,
      empty: "기술자가 없습니다.",
      total: false,
      folded: true,
      note: "작업 = 그 사람 칸 작업 시간 합(동시에 한 칸도 칸마다 저장, 출근 시간을 넘지 않게 자름). 동시 작업 = 칸 시작~끝이 서로 겹친 비율(공정·파츠·차량 상관없이). 가동률이 한 사람에게만 높으면 인원 추가보다 일 나누기(다른 공정 역량 키우기)가 먼저입니다.",
    },
  ];
  const notes = [
    hasPunch ? "투입 시간은 기술자 출퇴근 기록(정정 반영)에서 휴게를 뺀 시간입니다." : "출퇴근 기록이 없어 투입 시간을 영업일 × 하루 업무 시간으로 어림했습니다. 출퇴근을 찍으면 더 정확해집니다.",
    "작업 시간을 끝 누르기로 기록하지 않은 칸이 많으면 가동률이 낮게 나옵니다. 판정 전에 '분석한 칸' 수가 실제 일과 맞는지 봅니다.",
  ];
  return { charts, tables, notes };
}
