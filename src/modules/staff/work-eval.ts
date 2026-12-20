// 작업 효율 평가(대표 2026-12-05 "관제 기록 분석을 통해 평가표 … 정밀하고 신뢰성 있게", "전반적인 작업 효율 평가, 수시로·기간 임의로").
// 우리 공정 칸 기록(28. 작업시간 분석과 같은 칸·근태 기준 시간, 대표 2026-12-18)으로 작업자마다 품질·속도·작업량·기록 성실도·다능공 점수를 내고 배점으로 합쳐 판정한다.
// 기준·배점·조건·판정 기준은 설정 › 인사 기준 › 작업 효율 평가(app_config 'work-eval')에서 고친다(대표 원칙: 모든 규칙은 설정에서).
// 신뢰성: 같은 파츠×작업의 기준 시간(긴 기간 중앙값)과 비교, 이상 기록(시작 없음·너무 짧음/긺·몰아 누르기·저절로 완료)은 빼고 뺀 수를 보여 줌,
// 근거 건수가 모자라면 점수 대신 '자료 부족'.
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, repairOrder, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { noEval } from "@/modules/repair/parts-task";
import { exactMinutes, processLabel } from "@/modules/repair/work-rules";
import { bodyOf } from "@/modules/repair/body-map";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";

const KEY = "work-eval";
export const CRITERIA = [
  { k: "quality", label: "품질", desc: "다시 한 작업 비율" },
  { k: "speed", label: "속도", desc: "같은 파츠·작업 기준 시간 대비" },
  { k: "volume", label: "작업량", desc: "난이도를 반영한 완료 건수" },
  { k: "record", label: "기록 성실도", desc: "시작·완료를 제때 누른 비율" },
  { k: "multi", label: "다능공", desc: "해낸 작업 종류" },
] as const;
export type CritKey = (typeof CRITERIA)[number]["k"];

export type EvalOpts = {
  /** 배점(합 100) */
  weights: Record<CritKey, number>;
  /** 평가 조건: 기간 안 유효 작업이 이만큼 안 되면 '자료 부족' */
  minTasks: number;
  /** 이상 기록: 이보다 짧은 작업(분) */
  minMinutes: number;
  /** 이상 기록: 이보다 긴 작업(시간, 퇴근 때 완료를 잊은 것 등) */
  maxHours: number;
  /** 몰아 누르기: 같은 사람이 이 초 안에 이 건수 넘게 완료 */
  batchSeconds: number;
  batchCount: number;
  /** 기준 시간: 최근 며칠 기록의 중앙값, 표본이 이보다 적으면 작업 이름만으로 */
  baselineDays: number;
  baselineMin: number;
  /** 차형(세단·SUV…)마다 따로 기준 시간(대표 2026-12-05). 차형×파츠×작업 표본이 bodyMin 이상일 때만, 모자라면 파츠×작업 */
  byBody: boolean;
  bodyMin: number;
  /** 품질: 다시 한 작업 비율이 이만큼이면 0점(0%면 100점) */
  redoZero: number;
  /** 속도: 속도 지수(기준 시간 ÷ 걸린 시간 × 100)가 이 값이면 100점, 저 값이면 0점 */
  speedTop: number;
  speedZero: number;
  /** 다능공: 이 건수 이상 해낸 작업만 '할 줄 아는 작업' */
  multiMin: number;
  /** 판정 기준(총점 이상): A·B·C, 나머지 D */
  grades: { A: number; B: number; C: number };
};

export const EVAL_DEFAULTS: EvalOpts = {
  weights: { quality: 30, speed: 25, volume: 25, record: 10, multi: 10 },
  minTasks: 20,
  minMinutes: 1,
  maxHours: 10,
  batchSeconds: 60,
  batchCount: 3,
  baselineDays: 180,
  baselineMin: 5,
  byBody: true,
  bodyMin: 5,
  redoZero: 20,
  speedTop: 130,
  speedZero: 50,
  multiMin: 3,
  grades: { A: 85, B: 70, C: 55 },
};

export async function loadEvalOpts(db: Db): Promise<EvalOpts> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Partial<EvalOpts>;
  return { ...EVAL_DEFAULTS, ...d, weights: { ...EVAL_DEFAULTS.weights, ...(d.weights ?? {}) }, grades: { ...EVAL_DEFAULTS.grades, ...(d.grades ?? {}) } };
}

export function evalIssues(o: EvalOpts): string[] {
  const out: string[] = [];
  const sum = CRITERIA.reduce((a, c) => a + o.weights[c.k], 0);
  if (sum !== 100) out.push(`배점 합이 ${sum}점입니다. 100점이 되게 맞춰 주세요`);
  if (CRITERIA.some((c) => !Number.isInteger(o.weights[c.k]) || o.weights[c.k] < 0)) out.push("배점은 0 이상 정수입니다");
  if (!(o.grades.A > o.grades.B && o.grades.B > o.grades.C && o.grades.C > 0 && o.grades.A <= 100)) out.push("판정 기준은 A > B > C, 100 이하입니다");
  if (!(o.speedTop > o.speedZero && o.speedZero >= 0)) out.push("속도 100점 기준이 0점 기준보다 커야 합니다");
  if (!(o.redoZero > 0 && o.redoZero <= 100)) out.push("품질 0점 기준은 1~100%입니다");
  if (o.minTasks < 1 || o.minMinutes < 0 || o.maxHours <= 0 || o.batchSeconds < 1 || o.batchCount < 2 || o.baselineDays < 7 || o.baselineMin < 1 || o.multiMin < 1 || o.bodyMin < 1) out.push("조건 숫자를 확인해 주세요");
  return out;
}

export async function saveEvalOpts(db: Db, actor: { id: string; roles: Role[] }, o: EvalOpts) {
  if (!can(actor, "settings.edit")) throw new UserError("작업 효율 평가 기준은 대표가 정합니다");
  const issues = evalIssues(o);
  if (issues.length) throw new UserError(issues.join(" / "));
  const before = await loadEvalOpts(db);
  await db.insert(appConfig).values({ key: KEY, data: o, updatedBy: actor.id }).onConflictDoUpdate({ target: appConfig.key, set: { data: o, updatedBy: actor.id, updatedAt: new Date() } });
  await writeAudit(db, { actorId: actor.id, action: "work_eval.settings", entityType: "app_config", entityId: KEY, before, after: o });
}

export async function resetEvalOpts(db: Db, actor: { id: string; roles: Role[] }) {
  await saveEvalOpts(db, actor, EVAL_DEFAULTS);
}

// ───────────── 계산 ─────────────

type Log = typeof rscLog.$inferSelect;
/** 관제 작업 하나(시작·완료 이음) */
export type EvTask = { id: number; /** 근태 기준 작업 시간(분, 공정 칸 끝에 잰 값 = 28 작업시간 분석과 같음). 없으면 시작~끝 */ min?: number; vehicle: number; plate: string; roId: string | null; part: number | null; partName: string; task: string; start: Date | null; end: Date; worker: string | null; auto: boolean; /** 우리 칸에서 관제만(실제 작업 아님) */ rscOnly?: boolean; /** 차형(body-map BODY_TYPES 키), 수리 건 차량에서 */ body?: string | null };
export type Excl = { task: EvTask; why: string };

export function joinTasks(logs: Log[]): EvTask[] {
  const by = new Map<number, Log[]>();
  for (const l of logs) if (l.kind === "task" && l.rscTaskId != null) by.set(l.rscTaskId, [...(by.get(l.rscTaskId) ?? []), l]);
  const out: EvTask[] = [];
  for (const [id, ls] of by) {
    const done = ls.filter((x) => x.event === "completed").sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    if (!done) continue;
    const st = ls.filter((x) => x.event === "started").sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    out.push({ id, vehicle: done.rscVehicleId, plate: done.plate, roId: done.repairOrderId, part: done.partId, partName: done.partName ?? "파츠", task: done.task ?? "작업", start: st?.at ?? null, end: done.at, worker: done.auto ? null : (done.worker ?? st?.worker ?? null), auto: done.auto });
  }
  return out;
}

const minutes = (t: EvTask) => (t.min != null ? t.min : t.start ? (t.end.getTime() - t.start.getTime()) / 60_000 : null);
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

/** 이상 기록 고르기: 이유가 있으면 뺀다 */
export function flagTasks(tasks: EvTask[], o: EvalOpts): Map<number, string> {
  const why = new Map<number, string>();
  for (const t of tasks) {
    if (t.auto) why.set(t.id, "출고 때 저절로 완료");
    else if (t.rscOnly) why.set(t.id, "관제만 칸(실제 작업 아님)");
    else if (!t.worker) why.set(t.id, "작업자 없음");
    else if (!t.start) why.set(t.id, "시작 기록 없음");
    else {
      const m = minutes(t)!;
      if (m < o.minMinutes) why.set(t.id, `${o.minMinutes}분 미만`);
      else if (m > o.maxHours * 60) why.set(t.id, `${o.maxHours}시간 넘음`);
    }
  }
  // 몰아 누르기: 같은 사람이 batchSeconds 안에 batchCount 건 넘게 완료
  const byW = new Map<string, EvTask[]>();
  for (const t of tasks) if (t.worker && !t.auto && !t.rscOnly) byW.set(t.worker, [...(byW.get(t.worker) ?? []), t]);
  for (const ts of byW.values()) {
    const s = [...ts].sort((a, b) => a.end.getTime() - b.end.getTime());
    for (let i = 0; i < s.length; i++) {
      let j = i;
      while (j + 1 < s.length && s[j + 1].end.getTime() - s[i].end.getTime() <= o.batchSeconds * 1000) j++;
      if (j - i + 1 > o.batchCount) for (let k = i; k <= j; k++) if (!why.has(s[k].id)) why.set(s[k].id, "몰아 누르기");
    }
  }
  return why;
}

/** 기준 시간(분): (차형×)파츠×작업 중앙값 → 파츠×작업 → 작업 이름, 표본이 모자라면 다음 단계 */
export function baselines(valid: EvTask[], o: EvalOpts) {
  const bpt = new Map<string, number[]>();
  const pt = new Map<string, number[]>();
  const tk = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, k: string, v: number) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const t of valid) {
    const m = minutes(t)!;
    if (t.body) push(bpt, `${t.body}|${t.partName}|${t.task}`, m);
    push(pt, `${t.partName}|${t.task}`, m);
    push(tk, t.task, m);
  }
  const all = median(valid.map((t) => minutes(t)!)) ?? 1;
  const of = (t: EvTask) => {
    if (o.byBody && t.body) {
      const z = bpt.get(`${t.body}|${t.partName}|${t.task}`) ?? [];
      if (z.length >= o.bodyMin) return { min: median(z)!, n: z.length, by: "차형·파츠·작업" as const };
    }
    const a = pt.get(`${t.partName}|${t.task}`) ?? [];
    if (a.length >= o.baselineMin) return { min: median(a)!, n: a.length, by: "파츠·작업" as const };
    const b = tk.get(t.task) ?? [];
    if (b.length >= o.baselineMin) return { min: median(b)!, n: b.length, by: "작업" as const };
    return null;
  };
  const table = [
    ...[...pt.entries()].filter(([, xs]) => xs.length >= o.baselineMin).map(([k, xs]) => ({ body: null as string | null, part: k.split("|")[0], task: k.split("|")[1], n: xs.length, median: median(xs)! })),
    ...(o.byBody ? [...bpt.entries()].filter(([, xs]) => xs.length >= o.bodyMin).map(([k, xs]) => ({ body: k.split("|")[0] as string | null, part: k.split("|")[1], task: k.split("|")[2], n: xs.length, median: median(xs)! })) : []),
  ];
  return { of, all, table };
}

/** 다시 한 작업: 같은 차·파츠의 같은 작업이 또 완료되면, 앞서 완료한 사람의 작업을 '다시 한 작업'으로 본다 */
export function redoOf(all: EvTask[]) {
  const by = new Map<string, EvTask[]>();
  for (const t of all) {
    const k = `${t.vehicle}|${t.part}|${t.task}`;
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  const redo = new Set<number>();
  for (const ts of by.values()) {
    const s = [...ts].sort((a, b) => a.end.getTime() - b.end.getTime());
    for (let i = 0; i < s.length - 1; i++) redo.add(s[i].id);
  }
  return redo;
}

export type EvalRow = {
  worker: string;
  done: number;
  valid: number;
  excluded: number;
  batch: number;
  redo: number;
  redoRate: number;
  speedIndex: number | null;
  speedN: number;
  volume: number;
  kinds: string[];
  scores: Record<CritKey, number | null>;
  total: number | null;
  grade: "A" | "B" | "C" | "D" | "자료 부족";
};

/** 기간 안(완료 시각) 작업으로 평가. baseLogs 는 기준 시간을 셀 긴 기간 기록 */
export function evaluate(periodTasks: EvTask[], baseTasks: EvTask[], o: EvalOpts) {
  const baseFlags = flagTasks(baseTasks, o);
  const baseValid = baseTasks.filter((t) => !baseFlags.has(t.id));
  const base = baselines(baseValid, o);
  const flags = flagTasks(periodTasks, o);
  const redo = redoOf(baseTasks);
  const workers = [...new Set(periodTasks.filter((t) => t.worker && !t.auto && !t.rscOnly).map((t) => t.worker!))];
  const raw = workers.map((w) => {
    const mine = periodTasks.filter((t) => t.worker === w && !t.auto && !t.rscOnly);
    const valid = mine.filter((t) => !flags.has(t.id));
    const ratios: number[] = [];
    let volume = 0;
    for (const t of valid) {
      const b = base.of(t);
      if (b) ratios.push((b.min / Math.max(minutes(t)!, 0.5)) * 100);
      volume += (b?.min ?? base.all) / base.all;
    }
    const kindsCnt = new Map<string, number>();
    for (const t of mine) kindsCnt.set(t.task, (kindsCnt.get(t.task) ?? 0) + 1);
    const redoN = mine.filter((t) => redo.has(t.id)).length;
    return {
      worker: w,
      done: mine.length,
      valid: valid.length,
      excluded: mine.length - valid.length,
      batch: mine.filter((t) => flags.get(t.id) === "몰아 누르기").length,
      redo: redoN,
      redoRate: mine.length ? (redoN / mine.length) * 100 : 0,
      speedIndex: median(ratios),
      speedN: ratios.length,
      volume,
      kinds: [...kindsCnt.entries()].filter(([, n]) => n >= o.multiMin).map(([k]) => k),
    };
  });
  const allKinds = new Set(baseTasks.map((t) => t.task)).size || 1;
  const maxVol = Math.max(0, ...raw.filter((r) => r.valid >= o.minTasks).map((r) => r.volume));
  const rows: EvalRow[] = raw.map((r) => {
    const enough = r.valid >= o.minTasks;
    const scores: Record<CritKey, number | null> = {
      quality: enough ? r1(clamp(100 - (r.redoRate / o.redoZero) * 100)) : null,
      speed: enough && r.speedIndex != null ? r1(clamp(((r.speedIndex - o.speedZero) / (o.speedTop - o.speedZero)) * 100)) : null,
      volume: enough && maxVol ? r1(clamp((r.volume / maxVol) * 100)) : null,
      record: enough && r.done ? r1(clamp((r.valid / r.done) * 100)) : null,
      multi: enough ? r1(clamp((r.kinds.length / allKinds) * 100)) : null,
    };
    // 점수 못 낸 항목(속도 기준 시간 없음 등)은 그 배점을 뺀 나머지로 100점 환산
    const got = CRITERIA.filter((c) => scores[c.k] != null);
    const w = got.reduce((a, c) => a + o.weights[c.k], 0);
    const total = enough && w ? r1(got.reduce((a, c) => a + scores[c.k]! * o.weights[c.k], 0) / w) : null;
    const grade = total == null ? "자료 부족" : total >= o.grades.A ? "A" : total >= o.grades.B ? "B" : total >= o.grades.C ? "C" : "D";
    return { ...r, scores, total, grade };
  });
  rows.sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || b.done - a.done);
  const excl: Excl[] = periodTasks.filter((t) => flags.has(t.id)).map((t) => ({ task: t, why: flags.get(t.id)! }));
  return { rows, excl, base, allKinds };
}

/** 기간에 끝난 공정 칸을 평가 작업으로(28 작업시간 분석 loadSteps 와 같은 거르기) */
export async function cellTasks(db: Db, from: Date, end: Date): Promise<EvTask[]> {
  const rows = await db
    .select({ s: workStep, roId: repairOrder.id, plate: vehicle.plateNo, who: appUser.name })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .leftJoin(appUser, eq(appUser.id, workStep.assignee))
    .where(and(gte(workStep.endedAt, from), lte(workStep.endedAt, end), ne(repairOrder.status, "cancelled")));
  const keep = rows.filter((r) => r.s.endedAt && r.s.process !== "parts" && !noEval(r.s) && !r.s.estimated && (r.s.actualMinutes ?? 0) > 0);
  // 같은 수리 건·파츠·공정이 다시 끝나면 다시 한 작업(재작업 지시서 칸)
  const roNo = new Map<string, number>();
  const partNo = new Map<string, number>();
  const num = (m: Map<string, number>, k: string) => m.get(k) ?? (m.set(k, m.size + 1), m.size);
  return keep.map((r, i) => ({
    id: i + 1,
    min: exactMinutes(r.s)!,
    vehicle: num(roNo, r.roId),
    plate: r.plate,
    roId: r.roId,
    part: num(partNo, r.s.part ?? "차 단위"),
    partName: r.s.part ?? "차 단위",
    task: processLabel(r.s.process),
    start: r.s.startedAt,
    end: r.s.endedAt!,
    worker: r.who ?? null,
    auto: false,
  }));
}

/** DB에서 읽어 평가(보고서·시험이 같이 씀) */
export async function evaluatePeriod(db: Db, start: Date, end: Date, o?: EvalOpts) {
  const opts = o ?? (await loadEvalOpts(db));
  const from = new Date(Math.min(start.getTime(), end.getTime() - opts.baselineDays * 86400_000));
  // 28. 작업시간 분석과 같은 기준(대표 2026-12-18 "모든 공정 데이터 분석은 28 기준", "작업시간은 근태관리 기준"):
  // 우리 공정 칸, 시간은 칸 끝에 근태(인정 근무·휴게)로 잰 값. 진행만·관제만·출고 자동 완료·부품·소급 추정 칸은 뺀다
  const all = await cellTasks(db, from, end);
  // 차형: 관제 차에 이어진 수리 건의 차량(차량정보 차형, 비면 모델 이름으로 짐작)
  if (opts.byBody) {
    const roIds = [...new Set(all.map((t) => t.roId).filter((x): x is string => !!x))];
    if (roIds.length) {
      const { bodyWords } = await loadBasis(db);
      const vs2 = await db.select({ ro: repairOrder.id, bodyType: vehicle.bodyType, modelBody: vehicle.modelBody, model: vehicle.model, maker: vehicle.maker }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(repairOrder.id, roIds));
      const body = new Map(vs2.map((v) => [v.ro, bodyOf(v, bodyWords)]));
      for (const t of all) t.body = t.roId ? (body.get(t.roId) ?? null) : null;
    }
  }
  const baseTasks = all.filter((t) => t.end >= from && t.end <= end);
  const periodTasks = all.filter((t) => t.end >= start && t.end <= end);
  return { ...evaluate(periodTasks, baseTasks, opts), opts };
}
