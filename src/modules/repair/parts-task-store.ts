// 파츠×작업 짝 설정·학습(app_config 'work.parts_task', 대표 2026-12-05).
// 학습: 관제 기록(rsc_log)이 있는 테크베이 수리 건마다 승인 견적 줄(열쇠·종류)과 관제 파츠별 작업을 모아 learn() 한다.
// 매일 새벽(미니 PC 1분 보고)과 설정 화면 '지금 학습' 단추로. 대표가 고친 짝은 학습보다 먼저 쓴다.
import { and, desc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Db } from "@/db/client";
import { appConfig, auditLog, estimate, estimateLine, repairOrder, roDamage, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { ROLES, type Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_AHEAD, type AheadCfg, CELL_CHECK_EVERY, DEFAULT_CELL_CHECK, type CellCheckCfg, DEFAULT_CELL_STATS, DEFAULT_JAM, type JamCfg, type CellStatCfg, cellStat, withMoved, rscPuttySkip, type LineKind, DEFAULT_PARTS_TASK, DEFAULT_WORK_HOURS, EMPTY_LEARNED, learn, lineKey, cleanSmall, buildCells, cellKey, namedLines, partOf, rscProc, rscNameOfProc, PART_TASKS, RSC_PARTS, type LearnSample, type PartsTaskCfg, type WorkHours } from "./parts-task";
import { processLabel, workKind, type Process } from "./work-rules";
import { followedRoIds } from "@/modules/partner/rsc-follow-state";

/** 탈부착으로 볼 수 있는 견적 줄 종류(설정 고르기) */
export const DETACH_KIND_CHOICES = ["detach", "part"] as const satisfies readonly LineKind[];

const KEY = "work.parts_task";
type Actor = { id: string; roles: readonly Role[] };

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function normHours(raw: unknown): WorkHours {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (v: unknown, def: string) => (typeof v === "string" && TIME.test(v) ? v : def);
  // 휴게 칸은 빈 값(없음)도 받는다. 예전 저장 값에 없던 칸(오전·오후·저녁)은 처음 값
  const opt = (k: keyof WorkHours) => (typeof d[k] === "string" && (d[k] === "" || TIME.test(d[k] as string)) ? (d[k] as string) : (DEFAULT_WORK_HOURS[k] as string));
  return {
    on: d.on === undefined ? DEFAULT_WORK_HOURS.on : d.on !== false,
    start: t(d.start, DEFAULT_WORK_HOURS.start),
    end: t(d.end, DEFAULT_WORK_HOURS.end),
    breakStart: opt("breakStart"),
    breakEnd: opt("breakEnd"),
    amStart: opt("amStart"),
    amEnd: opt("amEnd"),
    pmStart: opt("pmStart"),
    pmEnd: opt("pmEnd"),
    dinnerStart: opt("dinnerStart"),
    dinnerEnd: opt("dinnerEnd"),
  };
}

export function normCellCheck(raw: unknown): CellCheckCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const every = Number(d.everyMin);
  return {
    band: d.band !== false,
    notify: Array.isArray(d.notify) ? (ROLES as readonly string[]).filter((r) => r !== "tablet" && (d.notify as unknown[]).includes(r)) : [...DEFAULT_CELL_CHECK.notify],
    everyMin: (CELL_CHECK_EVERY as readonly number[]).includes(every) ? every : DEFAULT_CELL_CHECK.everyMin,
    missing: d.missing !== false,
    extra: d.extra !== false,
    startedExtra: d.startedExtra !== false,
  };
}

function normJam(raw: unknown): JamCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const warnMin = num(d.warnMin, DEFAULT_JAM.warnMin, 10, 2880);
  return {
    on: d.on === undefined ? DEFAULT_JAM.on : d.on !== false,
    warnMin,
    jamMin: Math.max(warnMin, num(d.jamMin, DEFAULT_JAM.jamMin, 10, 4320)),
    warnCells: num(d.warnCells, DEFAULT_JAM.warnCells, 0, 99),
    jamCells: num(d.jamCells, DEFAULT_JAM.jamCells, 0, 99),
  };
}

export function normAhead(raw: unknown): AheadCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (d.need && typeof d.need === "object" ? d.need : null) as Record<string, unknown> | null;
  const need: Record<string, Process[]> = {};
  for (const p of PART_TASKS) {
    const v = n?.[p];
    // 자기보다 뒤 공정은 앞 공정이 될 수 없다(차례가 꼬이면 아무것도 시작 못 함)
    need[p] = Array.isArray(v) ? PART_TASKS.filter((x) => v.includes(x) && PART_TASKS.indexOf(x) < PART_TASKS.indexOf(p)) : [...(DEFAULT_AHEAD.need[p] ?? [])];
  }
  return {
    on: d.on === undefined ? DEFAULT_AHEAD.on : d.on !== false,
    need,
    unstarted: d.unstarted === "warn" ? "warn" : "block",
    started: d.started === "block" || d.started === "warn" ? d.started : "ask",
  };
}

export function normPartsTask(raw: unknown): PartsTaskCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const parts: Record<string, string> = {};
  for (const [k, v] of Object.entries((d.parts ?? {}) as Record<string, unknown>)) if (typeof v === "string" && v.trim()) parts[k.slice(0, 60)] = v.trim().slice(0, 20);
  const tasks: Record<string, Process[]> = {};
  for (const [k, v] of Object.entries((d.tasks ?? {}) as Record<string, unknown>)) if (Array.isArray(v)) tasks[k.slice(0, 60)] = PART_TASKS.filter((p) => v.includes(p));
  const l = (d.learned ?? null) as PartsTaskCfg["learned"] | null;
  return {
    parts,
    tasks,
    learned: l && typeof l === "object" && l.parts && l.tasks ? { parts: l.parts, tasks: l.tasks, at: l.at ?? null, cars: l.cars ?? 0 } : EMPTY_LEARNED,
    minSamples: num(d.minSamples, DEFAULT_PARTS_TASK.minSamples, 1, 50),
    taskShare: num(d.taskShare, DEFAULT_PARTS_TASK.taskShare, 10, 100),
    claimAlertHours: num(d.claimAlertHours, DEFAULT_PARTS_TASK.claimAlertHours, 0, 72),
    hours: normHours(d.hours),
    bodyDetach: d.bodyDetach !== false,
    paintDetach: Array.isArray(d.paintDetach) ? RSC_PARTS.filter((p) => p !== "차체" && (d.paintDetach as unknown[]).includes(p)) : [...DEFAULT_PARTS_TASK.paintDetach],
    detachKinds: Array.isArray(d.detachKinds) ? DETACH_KIND_CHOICES.filter((k) => (d.detachKinds as unknown[]).includes(k)) : [...DEFAULT_PARTS_TASK.detachKinds],
    jam: normJam(d.jam),
    small: cleanSmall(d.small),
    ahead: normAhead(d.ahead),
    appOnly: d.appOnly !== false,
    rscOnlyMark: d.rscOnlyMark !== false,
    panelBody: d.panelBody !== false,
    useLearned: d.useLearned === true,
    doorCatch: d.doorCatch !== false,
    partNoPutty: d.partNoPutty === true,
    puttyByRsc: d.puttyByRsc !== false,
    cellCheck: normCellCheck(d.cellCheck),
    stats: { ...DEFAULT_CELL_STATS, ...Object.fromEntries(Object.entries((d.stats ?? {}) as Record<string, unknown>).filter(([k, v]) => k in DEFAULT_CELL_STATS && typeof v === "boolean")) },
  };
}

export async function loadPartsTask(db: Db): Promise<PartsTaskCfg> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return normPartsTask(c?.data);
}

async function put(db: Db, next: PartsTaskCfg, actorId: string | null, now: Date) {
  await db.insert(appConfig).values({ key: KEY, data: next, updatedBy: actorId, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actorId, updatedAt: now } });
}

const mustEdit = (a: Actor) => {
  if (!can(a, "settings.edit")) throw new UserError("파츠×작업 짝은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

/** 대표가 고친 짝·기준 저장. 빈 값 = 학습(또는 이름 규칙)으로 */
export async function savePartsTask(db: Db, actor: Actor, input: { parts: Record<string, string>; tasks: Record<string, string[]>; minSamples: number; taskShare: number; claimAlertHours: number; hours?: WorkHours; bodyDetach?: boolean; paintDetach?: string[]; stats?: CellStatCfg; detachKinds?: LineKind[]; jam?: JamCfg; small?: Record<string, string[]>; ahead?: AheadCfg; appOnly?: boolean; rscOnlyMark?: boolean; panelBody?: boolean; useLearned?: boolean; doorCatch?: boolean; partNoPutty?: boolean; puttyByRsc?: boolean; cellCheck?: CellCheckCfg }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPartsTask(db);
  const parts = Object.fromEntries(Object.entries(input.parts).filter(([, v]) => v && (RSC_PARTS as readonly string[]).includes(v)));
  const tasks = Object.fromEntries(Object.entries(input.tasks).map(([k, v]) => [k, PART_TASKS.filter((p) => v.includes(p))] as const).filter(([, v]) => v.length));
  const hours = input.hours ?? cur.hours;
  if (hours.on) {
    if (hours.end <= hours.start) throw new UserError("업무 시간을 확인해 주세요(끝이 시작보다 뒤)");
    // 휴게: 시작·끝을 둘 다 적거나 둘 다 비움, 끝이 시작보다 뒤. 점심·오전·오후는 업무 시간 안, 저녁은 업무 끝 뒤(연장근로 때만 빠짐)
    const pairs: [string, string | undefined, string | undefined, "in" | "after"][] = [
      ["점심", hours.breakStart, hours.breakEnd, "in"],
      ["오전 휴게", hours.amStart, hours.amEnd, "in"],
      ["오후 휴게", hours.pmStart, hours.pmEnd, "in"],
      ["저녁", hours.dinnerStart, hours.dinnerEnd, "after"],
    ];
    for (const [name, a, b, where] of pairs) {
      if (!a && !b) continue;
      if (!a || !b || b <= a) throw new UserError(`${name} 시간을 확인해 주세요(시작·끝을 둘 다, 끝이 시작보다 뒤)`);
      if (where === "in" && (a < hours.start || b > hours.end)) throw new UserError(`${name}은 업무 시간(${hours.start}~${hours.end}) 안이어야 합니다`);
      if (where === "after" && a < hours.end) throw new UserError(`저녁은 업무 끝(${hours.end}) 뒤여야 합니다(연장근로 때만 뺌)`);
    }
  }
  const next = normPartsTask({ ...cur, parts, tasks, minSamples: input.minSamples, taskShare: input.taskShare, claimAlertHours: input.claimAlertHours, hours, bodyDetach: input.bodyDetach ?? cur.bodyDetach, paintDetach: input.paintDetach ?? cur.paintDetach, stats: input.stats ?? cur.stats, detachKinds: input.detachKinds ?? cur.detachKinds, jam: input.jam ?? cur.jam, small: input.small ?? cur.small, ahead: input.ahead ?? cur.ahead, appOnly: input.appOnly ?? cur.appOnly, rscOnlyMark: input.rscOnlyMark ?? cur.rscOnlyMark, panelBody: input.panelBody ?? cur.panelBody, useLearned: input.useLearned ?? cur.useLearned, doorCatch: input.doorCatch ?? cur.doorCatch, partNoPutty: input.partNoPutty ?? cur.partNoPutty, puttyByRsc: input.puttyByRsc ?? cur.puttyByRsc, cellCheck: input.cellCheck ?? cur.cellCheck });
  await put(db, next, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: "work.parts_task", entityType: "app_config", entityId: KEY, before: { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, hours: cur.hours, bodyDetach: cur.bodyDetach, paintDetach: cur.paintDetach, stats: cur.stats, detachKinds: cur.detachKinds, jam: cur.jam, small: cur.small, ahead: cur.ahead, appOnly: cur.appOnly, rscOnlyMark: cur.rscOnlyMark, panelBody: cur.panelBody, useLearned: cur.useLearned, doorCatch: cur.doorCatch, partNoPutty: cur.partNoPutty, puttyByRsc: cur.puttyByRsc, cellCheck: cur.cellCheck }, after: { parts: next.parts, tasks: next.tasks, minSamples: next.minSamples, taskShare: next.taskShare, claimAlertHours: next.claimAlertHours, hours: next.hours, bodyDetach: next.bodyDetach, paintDetach: next.paintDetach, stats: next.stats, detachKinds: next.detachKinds, jam: next.jam, small: next.small, ahead: next.ahead, appOnly: next.appOnly, rscOnlyMark: next.rscOnlyMark, panelBody: next.panelBody, useLearned: next.useLearned, doorCatch: next.doorCatch, partNoPutty: next.partNoPutty, puttyByRsc: next.puttyByRsc, cellCheck: next.cellCheck } });
  // 통계·평가 구분을 바꾸면 지난 칸에도 바로 반영(보고서가 같은 기준으로 다시 셈)
  if (JSON.stringify(cur.stats) !== JSON.stringify(next.stats) || JSON.stringify(cur.detachKinds) !== JSON.stringify(next.detachKinds) || cur.panelBody !== next.panelBody || cur.useLearned !== next.useLearned || JSON.stringify(cur.parts) !== JSON.stringify(next.parts))
    for (const w of await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.mode, "parts"))) await refreshCellStats(db, w.id, next);
  // 업무 시간·휴게가 바뀌면 끝난 공정 칸 작업 시간을 새 기준으로 다시 잰다(대표 2026-12-18 "작업시간 계산은 모두 이것과 연동")
  if (JSON.stringify(cur.hours) !== JSON.stringify(next.hours)) await import("./cell-recalc").then((m) => m.recalcAll(db, { id: actor.id, roles: [...actor.roles] }, now));
  // 칸 만드는 규칙이 바뀌면 진행 중인 테크베이 차의 시작 전 칸을 저절로 다시 맞춘다(대표 2026-12-14). 시작한 칸은 그대로
  const rulesOf = (c: PartsTaskCfg) => JSON.stringify([c.parts, c.tasks, c.panelBody, c.useLearned, c.small, c.bodyDetach, c.paintDetach, c.doorCatch, c.partNoPutty, c.puttyByRsc, c.useLearned ? c.learned : null, c.minSamples]);
  if (rulesOf(cur) !== rulesOf(next)) return realignCells(db, actor.id, now);
  return null;
}

/** 공정 칸 확인 문구(대표 2026-12-16 "'규칙'이라 하면 헷갈린다, 까닭을 정확히"). 띠·알림·설정 화면이 같이 쓴다 */
export const CHECK_TEXT = {
  missing: "견적엔 있는데 칸이 없음",
  extra: { estimate: "견적 변경으로 빠진 작업(시작 전)", rule: "설정 기준 변경으로 빠진 작업(시작 전)" },
  started: { estimate: "견적 변경으로 빠진 작업인데 시작한 칸", rule: "설정 기준 변경으로 빠진 작업인데 시작한 칸" },
} as const;
export type CellCheck = {
  woId: string;
  docNo: string;
  plate: string | null;
  roId: string;
  issues: string[];
  /** '다시 맞추기'로 정리되는 것이 있는 차(빠진 칸·시작 전 규칙에 없는 칸). 시작한 칸만 걸린 차는 false(대표 2026-12-16 "다시 맞춰지지도 않는데 다시 맞추기 나오면 잘못") */
  fixable: boolean;
  /** 규칙에 없는데 시작한 칸: 띠의 차 줄에서 '실제로 함(견적에 줄)·안 함(칸 지움)'으로 정리 */
  started: { id: string; label: string }[];
};
/**
 * 칸 스스로 점검(대표 2026-12-14 "매번 수정과 업데이트를 반복할 수 없다"): 진행 중인 테크베이 차마다
 * 지금 규칙으로 생겨야 하는데 없는 칸, 규칙에 없는 앱만 칸(견적에 없는 파츠 등)을 찾는다. 무엇을 볼지는 설정 › 파츠×작업 '공정 칸 확인'.
 * 관제만 칸은 보지 않는다(대표 2026-12-15: 관제만은 규칙대로 나뉜 칸이라 확인할 것이 아님)
 */
export async function cellChecks(db: Db, now = new Date(), cfg?: CellCheckCfg): Promise<CellCheck[]> {
  cfg ??= (await loadPartsTask(db)).cellCheck;
  if (!cfg.missing && !cfg.extra && !cfg.startedExtra) return [];
  const cars = await missingRuleCells(db, now);
  const name = (x: { part: string; process: string }) => `${x.part} ${processLabel(x.process as Process)}`;
  const byWhy = (xs: StaleCell[], text: Record<StaleCell["why"], string>) =>
    (["estimate", "rule"] as const).flatMap((w) => {
      const ys = xs.filter((x) => x.why === w);
      return ys.length ? [`${text[w]}: ${ys.map(name).join(", ")}`] : [];
    });
  return cars
    .map((c) => ({
      woId: c.woId,
      docNo: c.docNo,
      plate: c.plate,
      roId: c.roId,
      fixable: (cfg.missing && c.cells.length > 0) || (cfg.extra && c.extra.length > 0),
      started: cfg.startedExtra ? c.startedExtra.map((x) => ({ id: x.id, label: name(x) })) : [],
      issues: [
        ...(cfg.missing && c.cells.length ? [`${CHECK_TEXT.missing}: ${c.cells.map(name).join(", ")}`] : []),
        ...(cfg.extra ? byWhy(c.extra, CHECK_TEXT.extra) : []),
        ...(cfg.startedExtra ? byWhy(c.startedExtra, CHECK_TEXT.started) : []),
      ],
    }))
    .filter((c) => c.issues.length);
}

/** 정한 간격마다 정한 역할에게 알림(같은 내용은 한 번만, 설정 › 파츠×작업 '공정 칸 확인') */
export async function cellCheckTick(db: Db, now = new Date()) {
  const cfg = (await loadPartsTask(db)).cellCheck;
  if (!cfg.notify.length) return 0;
  if ((now.getUTCHours() * 60 + now.getUTCMinutes()) % cfg.everyMin !== 5 % cfg.everyMin) return 0;
  const list = await cellChecks(db, now, cfg);
  for (const c of list) {
    const sig = createHash("sha1").update(c.issues.join("|")).digest("hex").slice(0, 10);
    for (const role of cfg.notify) await notifyRole(db, role as Role, `${c.plate ?? c.docNo} 공정 칸 확인 필요 — ${c.issues.join(" / ")}`.slice(0, 300), `cell-check-${c.woId}-${sig}`, `/work/${c.woId}`);
  }
  return list.length;
}

/** 승인 견적 줄의 열쇠 만들기(손상 부위 id 불러옴) */
export async function lineKeys(db: Db, lines: { id: string; damageId: string | null; name: string }[], small?: Record<string, string[]>) {
  small ??= (await loadPartsTask(db)).small;
  const ids = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const dm = ids.length ? await db.select({ id: roDamage.id, part: roDamage.part }).from(roDamage).where(inArray(roDamage.id, ids)) : [];
  const partOf = new Map(dm.map((d) => [d.id, d.part]));
  return new Map(lines.map((l) => [l.id, lineKey(l, l.damageId ? partOf.get(l.damageId) : null, small)]));
}

/** 학습 표본: 관제 기록이 있는 테크베이 수리 건 */
export async function learnSamples(db: Db): Promise<LearnSample[]> {
  const logs = await db
    .select({ ro: rscLog.repairOrderId, part: rscLog.partName, task: rscLog.task })
    .from(rscLog)
    .where(and(eq(rscLog.kind, "task"), isNotNull(rscLog.repairOrderId), isNotNull(rscLog.partName), isNotNull(rscLog.task)));
  const byRo = new Map<string, Map<string, Set<string>>>();
  for (const l of logs) {
    const m = byRo.get(l.ro!) ?? new Map<string, Set<string>>();
    m.set(l.part!, (m.get(l.part!) ?? new Set()).add(l.task!));
    byRo.set(l.ro!, m);
  }
  const out: LearnSample[] = [];
  // 관제 작업 이름은 설정 대응표로 파츠×작업이 아는 이름으로 맞춘다(대표 2026-12-09)
  const { followOpts } = await import("@/modules/partner/rsc-follow-state");
  const map = (await followOpts(db)).map;
  const canon = (n: string) => {
    const p = rscProc(n, map);
    return (p && rscNameOfProc(p)) || n;
  };
  for (const [ro, parts] of byRo) {
    const [e] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, ro), inArray(estimate.status, ["accepted", "partial"]))).orderBy(desc(estimate.rev)).limit(1);
    if (!e) continue;
    const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true)));
    if (!lines.length) continue;
    const keys = await lineKeys(db, lines);
    out.push({ lines: lines.map((l) => ({ key: keys.get(l.id)!, kind: workKind(l) })), rsc: [...parts].map(([part, tasks]) => ({ part, tasks: [...new Set([...tasks].map(canon))] })) });
  }
  return out;
}

/** 지금 학습(설정 단추·매일 새벽). 표본 수를 돌려준다 */
export async function learnNow(db: Db, actor: Actor | null, now = new Date()) {
  if (actor) mustEdit(actor);
  const cur = await loadPartsTask(db);
  const samples = await learnSamples(db);
  const learned = learn(samples, cur.taskShare, 60, now);
  await put(db, { ...cur, learned }, actor?.id ?? null, now);
  await writeAudit(db, { actorId: actor?.id ?? null, action: "work.parts_learn", entityType: "app_config", entityId: KEY, after: { cars: learned.cars, parts: Object.keys(learned.parts).length, tasks: Object.keys(learned.tasks).length } });
  return learned.cars;
}

/** 미니 PC 1분 보고: 매일 새벽 3시 10분(서울)에 한 번 */
export async function partsLearnTick(db: Db, now = new Date()) {
  if (now.getUTCHours() !== 18 || now.getUTCMinutes() !== 10) return;
  await learnNow(db, null, now).catch(() => {});
}

/**
 * 작업 지시서 칸들의 통계·평가 구분(stat·판 수)을 다시 정한다(대표 2026-12-07). 칸·작업 기록은 건드리지 않는다.
 * 칸을 만들거나 견적 줄이 바뀌거나(관제 읽기·변경 견적) 칸을 끝낼 때 부른다. 바꾼 칸 수
 */
export async function refreshCellStats(db: Db, woId: string, cfg?: PartsTaskCfg): Promise<number> {
  const steps = await db.select({ id: workStep.id, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds, rscTaskId: workStep.rscTaskId, statFixed: workStep.statFixed, stat: workStep.stat, panels: workStep.panels, startedAt: workStep.startedAt, endedAt: workStep.endedAt, rscAuto: workStep.rscAuto, startedBy: workStep.startedBy, endedBy: workStep.endedBy }).from(workStep).where(eq(workStep.workOrderId, woId));
  if (!steps.some((s) => s.part)) return 0;
  const ids = [...new Set(steps.flatMap((s) => s.lineIds))];
  const lines = ids.length ? await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(inArray(estimateLine.id, ids)) : [];
  const kindOf = new Map(lines.map((l) => [l.id, workKind(l)]));
  const full = cfg ?? (await loadPartsTask(db));
  const c = full.stats;
  // 관제만 판단: 관제 칸이 있으면 우리 규칙으로 생길 칸(승인 견적)과 견준다
  let exp: Set<string> | null = null;
  if (steps.some((s) => s.rscTaskId != null)) {
    const [w] = await db.select({ ro: workOrder.repairOrderId }).from(workOrder).where(eq(workOrder.id, woId));
    if (w) exp = (await expectedCells(db, [w.ro], full)).get(w.ro) ?? null;
    // 파츠만 어긋난 관제 칸은 실제 작업(관제만 아님)
    if (exp) exp = withMoved(steps.filter((s) => s.rscTaskId != null).map((s) => cellKey(s.part, s.process)), exp).expected;
  }
  const [wr] = await db.select({ ro: workOrder.repairOrderId }).from(workOrder).where(eq(workOrder.id, woId));
  const own = wr ? await ownProcs(db, steps.map((s) => ({ ...s, wo: woId })), [{ id: woId, ro: wr.ro }], full).then((m) => new Map([...m].map(([k, v]) => [k.id, v]))) : new Map<string, Set<string>>();
  let n = 0;
  for (const s of steps) {
    const want = cellStat(s, s.lineIds.map((i) => kindOf.get(i)).filter((k): k is NonNullable<typeof k> => !!k), c, full.detachKinds, exp, own.get(s.id));
    if (want.stat === (s.stat ?? null) && want.panels === (s.panels ?? null)) continue;
    await db.update(workStep).set({ stat: want.stat, panels: want.panels }).where(eq(workStep.id, s.id));
    n++;
  }
  return n;
}


/** 관제 칸마다 그 관제 파츠가 맡은 요청의 승인 견적 줄로 우리 규칙이 만드는 작업들(대표 2026-12-14 전수 점검, cellStat own) */
export async function ownProcs<T extends { rscTaskId: number | null; wo: string }>(db: Db, steps: T[], wos: { id: string; ro: string }[], cfg: PartsTaskCfg): Promise<Map<T, Set<string>>> {
  const out = new Map<T, Set<string>>();
  if (cfg.stats.byLine === false || !steps.some((s) => s.rscTaskId != null)) return out;
  const { rscReqLines } = await import("./rsc-part-tags");
  const req = await rscReqLines(db, steps, wos);
  const ids = [...new Set([...req.values()].flat())];
  if (!ids.length) return out;
  const ls = await db.select().from(estimateLine).where(and(inArray(estimateLine.id, ids), eq(estimateLine.approved, true)));
  const keys = await lineKeys(db, ls, cfg.small);
  const byId = new Map(ls.map((l) => [l.id, { ...l, key: keys.get(l.id) ?? "-" }]));
  const memo = new Map<string, Set<string>>();
  for (const s of steps) {
    const mine = s.rscTaskId != null ? req.get(s.rscTaskId) : undefined;
    if (!mine?.length) continue;
    const k = [...mine].sort().join(",");
    if (!memo.has(k)) memo.set(k, new Set(buildCells(mine.map((i) => byId.get(i)).filter((x): x is NonNullable<typeof x> => !!x), cfg).map((c) => c.process)));
    out.set(s, memo.get(k)!);
  }
  return out;
}

/** 수리 건마다 승인 견적으로 생길 칸 열쇠 '파츠|작업'(대표 2026-12-14 관제만 표시). 승인 견적이 없으면 넣지 않음(판단 안 함) */
export async function expectedCells(db: Db, roIds: string[], cfg?: PartsTaskCfg) {
  const out = new Map<string, Set<string>>();
  if (!roIds.length) return out;
  cfg ??= await loadPartsTask(db);
  const ests = await db.select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), inArray(estimate.status, ["accepted", "partial"])));
  const last = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if (!last.has(e.ro) || last.get(e.ro)!.rev < e.rev) last.set(e.ro, e);
  const estIds = [...last.values()].map((e) => e.id);
  if (!estIds.length) return out;
  const lines = await db.select().from(estimateLine).where(and(inArray(estimateLine.estimateId, estIds), eq(estimateLine.approved, true)));
  const keys = await lineKeys(db, lines, cfg.small);
  for (const [ro, e] of last) {
    const mine = lines.filter((l) => l.estimateId === e.id);
    out.set(ro, new Set(buildCells(mine.map((l) => ({ ...l, key: keys.get(l.id) ?? "-" })), cfg).map((c) => cellKey(c.part, c.process))));
  }
  return out;
}

export type DroppedRow = { at: Date; docNo: string; plate: string | null; part: string; process: string; lines: string[]; /** 앱만 칸으로 남김 */ kept: boolean };
/**
 * 관제가 지운 칸 보고서(읽기만, 대표 2026-12-14 "정확도·신뢰도 검증"): 관제 따라가기 기록(work.rsc)에서 지운 칸과 앱만으로 남긴 칸을 모은다.
 * lines = 지금 승인 견적에서 그 파츠·작업을 이름으로 적은 줄(있으면 앱만 기준으로는 남겼을 칸)
 */
export async function droppedReport(db: Db, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const logs = await db.select({ at: auditLog.at, doc: auditLog.entityId, after: auditLog.after }).from(auditLog).where(and(eq(auditLog.action, "work.rsc"), gte(auditLog.at, since))).orderBy(desc(auditLog.at));
  const raw: { at: Date; doc: string; part: string; process: string; local: boolean }[] = [];
  for (const l of logs) {
    const a = (l.after ?? {}) as { cells?: Record<string, unknown>[] };
    for (const c of a.cells ?? []) {
      const t = typeof c.drop === "string" ? c.drop : typeof c.local === "string" ? c.local : null;
      if (!t || !l.doc) continue;
      const i = t.lastIndexOf(" ");
      raw.push({ at: l.at, doc: l.doc, part: t.slice(0, i), process: t.slice(i + 1), local: typeof c.local === "string" });
    }
  }
  const docs = [...new Set(raw.map((r) => r.doc))];
  const wos = docs.length ? await db.select({ doc: workOrder.docNo, ro: workOrder.repairOrderId, plate: vehicle.plateNo }).from(workOrder).innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId)).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(workOrder.docNo, docs)) : [];
  const woOf = new Map(wos.map((w) => [w.doc, w]));
  const cfg = await loadPartsTask(db);
  const roIds = [...new Set(wos.map((w) => w.ro))];
  const ests = roIds.length ? await db.select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), inArray(estimate.status, ["accepted", "partial"]))) : [];
  const last = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if (!last.has(e.ro) || last.get(e.ro)!.rev < e.rev) last.set(e.ro, e);
  const estIds = [...last.values()].map((e) => e.id);
  const lines = estIds.length ? await db.select({ id: estimateLine.id, estimateId: estimateLine.estimateId, name: estimateLine.name, category: estimateLine.category, laborCode: estimateLine.laborCode, damageId: estimateLine.damageId }).from(estimateLine).where(and(inArray(estimateLine.estimateId, estIds), eq(estimateLine.approved, true))) : [];
  const keys = await lineKeys(db, lines, cfg.small);
  const linePart = (l: (typeof lines)[number]) => partOf(keys.get(l.id) ?? "-", cfg).part;
  const rows: DroppedRow[] = raw.map((r) => {
    const w = woOf.get(r.doc);
    const e = w ? last.get(w.ro) : undefined;
    const mine = e ? lines.filter((l) => l.estimateId === e.id && linePart(l) === r.part) : [];
    return { at: r.at, docNo: r.doc, plate: w?.plate ?? null, part: r.part, process: r.process, lines: [...new Set(namedLines({ part: r.part, process: r.process }, mine, linePart).map((l) => l.name))], kept: r.local };
  });
  const byProc: Record<string, { all: number; named: number }> = {};
  for (const r of rows.filter((x) => !x.kept)) {
    const b = (byProc[r.process] ??= { all: 0, named: 0 });
    b.all++;
    if (r.lines.length) b.named++;
  }
  return { days, rows, byProc, kept: raw.filter((r) => r.local).length };
}

export type MatchCar = { docNo: string; plate: string | null; match: number; app: string[]; rsc: string[]; /** 파츠 어긋남: '관제 파츠 작업 ← 우리 파츠' */ moved: string[] };
/**
 * 칸 일치 기록(대표 2026-12-14 "우리 앱이 정한 칸과 관제가 정한 칸의 일치 여부를 기록 관리하여 원인 파악과 개선에"):
 * 관제를 따르는 지시서의 파츠 칸마다 일치(관제 작업과 짝)·앱만(rsc_local)·관제만(구분 rsc_only)을 센다.
 * 짝 의심 = 같은 차에서 같은 작업이 앱만(파츠 A)·관제만(파츠 B)으로 갈린 것 → 파츠 짝(설정 › 파츠×작업)을 고칠 후보
 */
export async function matchReport(db: Db, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, plate: vehicle.plateNo, ro: workOrder.repairOrderId })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(workOrder.mode, "parts"), gte(workOrder.updatedAt, since)));
  const cfg = await loadPartsTask(db);
  const exps = await expectedCells(db, [...new Set(wos.map((w) => w.ro))], cfg);
  const raw = wos.length ? await db.select({ wo: workStep.workOrderId, part: workStep.part, process: workStep.process, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, stat: workStep.stat, statFixed: workStep.statFixed, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt, rscAuto: workStep.rscAuto }).from(workStep).where(inArray(workStep.workOrderId, wos.map((w) => w.id))) : [];
  // 전수 점검(대표 2026-12-14 "판정 기준의 정확도"): 저장된 구분이 아니라 지금 기준으로 다시 판정해 센다(읽기만, 끝난 차도)
  const lineIds = [...new Set(raw.flatMap((x) => x.lineIds ?? []))];
  const ls = lineIds.length ? await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(inArray(estimateLine.id, lineIds)) : [];
  const kindOf = new Map(ls.map((l) => [l.id, workKind(l)]));
  const woRo = new Map(wos.map((w) => [w.id, w.ro]));
  const expOf = new Map<string, Set<string> | null>();
  for (const w of wos) {
    const e = exps.get(w.ro);
    const rs = raw.filter((x) => x.wo === w.id && x.rscTaskId != null);
    expOf.set(w.id, e ? withMoved(rs.map((x) => cellKey(x.part, x.process)), e).expected : null);
  }
  let restat = 0;
  const own = await ownProcs(db, raw, wos, cfg);
  const steps = raw.map((x) => {
    if (!x.part || !woRo.has(x.wo)) return x;
    const want = cellStat(x, (x.lineIds ?? []).map((i) => kindOf.get(i)).filter((k): k is NonNullable<typeof k> => !!k), cfg.stats, cfg.detachKinds, expOf.get(x.wo) ?? null, own.get(x)).stat;
    if ((want ?? null) !== (x.stat ?? null)) restat++;
    return { ...x, stat: want };
  });
  const byProc: Record<string, { match: number; app: number; rsc: number; moved: number }> = {};
  const pairs = new Map<string, { app: string; rsc: string; process: string; cars: number }>();
  const cars: MatchCar[] = [];
  for (const w of wos) {
    const mine = steps.filter((x) => x.wo === w.id && x.part && PART_TASKS.includes(x.process as Process));
    if (!mine.some((x) => x.rscTaskId != null || x.rscLocal)) continue; // 관제를 따르지 않는 차
    const car: MatchCar = { docNo: w.docNo, plate: w.plate, match: 0, app: [], rsc: [], moved: [] };
    const exp = exps.get(w.ro);
    const wm = exp ? withMoved(mine.filter((x) => x.rscTaskId != null).map((x) => cellKey(x.part, x.process)), exp) : null;
    const moved = wm?.moved ?? new Map<string, string>();
    const seenMoved = new Set<string>();
    for (const x of mine) {
      const b = (byProc[x.process] ??= { match: 0, app: 0, rsc: 0, moved: 0 });
      const our = x.rscTaskId != null && !x.rscLocal && x.stat !== "rsc_only" ? moved.get(cellKey(x.part, x.process)) : undefined;
      if (our) {
        b.moved++;
        const k = `${our.split("|")[0]}|${x.part}|${x.process}`;
        car.moved.push(`${x.part} ${x.process} ← ${our.split("|")[0]}`);
        if (!seenMoved.has(k)) {
          seenMoved.add(k);
          const p = pairs.get(k) ?? { app: our.split("|")[0], rsc: x.part!, process: x.process, cars: 0 };
          p.cars++;
          pairs.set(k, p);
        }
        continue;
      }
      const name = `${x.part} ${x.process}`;
      if (x.rscLocal) { b.app++; car.app.push(name); }
      else if (x.stat === "rsc_only") { b.rsc++; car.rsc.push(name); }
      else if (x.rscTaskId != null) { b.match++; car.match++; }
    }
    const seen = new Set<string>();
    for (const a of mine.filter((x) => x.rscLocal))
      for (const r of mine.filter((x) => x.stat === "rsc_only" && x.process === a.process && x.part !== a.part)) {
        const k = `${a.part}|${r.part}|${a.process}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const p = pairs.get(k) ?? { app: a.part!, rsc: r.part!, process: a.process, cars: 0 };
        p.cars++;
        pairs.set(k, p);
      }
    cars.push(car);
  }
  return { days, cars, byProc, pairs: [...pairs.values()].sort((a, b) => b.cars - a.cars), restat };
}

/** 지금은 생기지 않는 앱만 칸. why = 까닭(대표 2026-12-16 "무슨 규칙? 정확한 설명"): estimate = 칸의 견적 줄이 지금 견적에 없음(견적 변경), rule = 견적 줄은 그대로인데 설정 기준이 바뀜 */
export type StaleCell = { id: string; part: string; process: string; why: "estimate" | "rule" };
export type MissingCar = {
  woId: string;
  docNo: string;
  plate: string | null;
  roId: string;
  cells: { part: string; process: Process; lineIds: string[]; stdMinutes: number }[];
  /** 지금 규칙으로는 생기지 않는 앱만 칸(시작 전) → 다시 맞출 때 뺀다(대표 2026-12-14 05노5249 뒷범퍼) */
  extra: StaleCell[];
  /** 지금 규칙엔 없는데 이미 시작한 앱만 칸 → 그대로 두고 알림만 */
  startedExtra: StaleCell[];
};
/**
 * 지난 규칙으로 지워진 우리 칸 찾기(대표 2026-12-14 빈틈 점검 "이미 지워진 칸"): 진행 중인 테크베이 차만,
 * 승인 견적에 우리 규칙을 돌려 생길 파츠 칸 가운데 지금 없는 칸. 끝난 차는 보지 않는다
 */
export async function missingRuleCells(db: Db, now = new Date()): Promise<MissingCar[]> {
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, ro: workOrder.repairOrderId, est: workOrder.estimateId, plate: vehicle.plateNo })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(workOrder.mode, "parts"), inArray(workOrder.status, ["planned", "working"])));
  const tb = await followedRoIds(db, wos.map((w) => w.ro), now);
  const mine = wos.filter((w) => tb.has(w.ro) && w.est);
  if (!mine.length) return [];
  const cfg = await loadPartsTask(db);
  const lines = await db.select().from(estimateLine).where(and(inArray(estimateLine.estimateId, mine.map((w) => w.est!)), eq(estimateLine.approved, true)));
  const keys = await lineKeys(db, lines, cfg.small);
  const steps = await db.select({ id: workStep.id, wo: workStep.workOrderId, part: workStep.part, process: workStep.process, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt }).from(workStep).where(inArray(workStep.workOrderId, mine.map((w) => w.id)));
  const out: MissingCar[] = [];
  for (const w of mine) {
    const own = steps.filter((x) => x.wo === w.id);
    const have = new Set(own.map((x) => cellKey(x.part, x.process)));
    const drafts = buildCells(lines.filter((l) => l.estimateId === w.est).map((l) => ({ ...l, key: keys.get(l.id) ?? "-" })), cfg);
    // 관제가 같은 작업을 다른 파츠로 가진 칸(파츠 어긋남)은 되살리지 않는다
    const rscKeys = own.filter((x) => x.rscTaskId != null).map((x) => cellKey(x.part, x.process));
    const draftKeys = new Set(drafts.map((d) => cellKey(d.part, d.process)));
    const { covered } = withMoved(rscKeys, draftKeys);
    // 교환한 파츠 샌딩은 관제를 따름(대표 2026-12-15 119조2813): 관제에 그 파츠 샌딩이 없으면 빠진 칸이 아니다
    for (const k of rscPuttySkip(draftKeys, rscKeys, cfg)) covered.add(k);
    // 같은 요청 줄을 다른 이름의 관제 칸이 같은 작업으로 모두 이었으면 그 관제 칸이 실제 작업(대표 2026-12-14 전수 점검)
    if (cfg.stats.byLine !== false && own.some((y) => y.rscTaskId != null)) {
      const { rscReqLines } = await import("./rsc-part-tags");
      const req = await rscReqLines(db, own, [{ id: w.id, ro: w.ro }]);
      for (const d of drafts) if (d.lineIds.length && own.some((y) => y.rscTaskId != null && y.part !== d.part && y.process === d.process && d.lineIds.every((l) => (req.get(y.rscTaskId!) ?? []).includes(l)))) covered.add(cellKey(d.part, d.process));
    }
    const cells = drafts.filter((d) => d.part && PART_TASKS.includes(d.process) && !have.has(cellKey(d.part, d.process)) && !covered.has(cellKey(d.part, d.process))).map((d) => ({ part: d.part!, process: d.process, lineIds: d.lineIds, stdMinutes: d.stdMinutes }));
    // 앱만 칸 중 지금 규칙으로 생기지 않는 칸(규칙이 바뀌기 전에 만든 칸)
    const want = new Set(drafts.filter((d) => !covered.has(cellKey(d.part, d.process))).map((d) => cellKey(d.part, d.process)));
    const stale = own.filter((x) => x.rscLocal && x.part && !want.has(cellKey(x.part, x.process)));
    const nowLines = new Set(lines.filter((l) => l.estimateId === w.est).map((l) => l.id));
    const why = (x: { lineIds: string[] }): StaleCell["why"] => (x.lineIds.length && !x.lineIds.some((id) => nowLines.has(id)) ? "estimate" : "rule");
    const extra = stale.filter((x) => !x.startedAt && !x.endedAt).map((x) => ({ id: x.id, part: x.part!, process: x.process, why: why(x) }));
    const startedExtra = stale.filter((x) => x.startedAt || x.endedAt).map((x) => ({ id: x.id, part: x.part!, process: x.process, why: why(x) }));
    if (cells.length || extra.length || startedExtra.length) out.push({ woId: w.id, docNo: w.docNo, plate: w.plate, roId: w.ro, cells, extra, startedExtra });
  }
  return out;
}

/**
 * 앱만 칸 다시 맞추기(대표 2026-12-14): 빠진 우리 칸은 앱만으로 더하고(관제에 같은 작업이 생기면 관제 읽을 때 이어짐),
 * 지금 규칙으로 생기지 않는 시작 전 앱만 칸은 뺀다. 시작한 칸은 두고 목록에만. 대표만
 */
export async function restoreRuleCells(db: Db, actor: Actor, now = new Date()) {
  mustEdit(actor);
  return realignCells(db, actor.id, now);
}

/**
 * 규칙에 없는데 시작한 칸 지우기(대표 2026-12-16 252오7071 앞범퍼 판금): 견적이 바뀌어 지금 규칙엔 없는 앱만 칸을
 * 실제로 하지 않았을 때 공장장·대표가 작업 공정 띠에서 지운다(확인 창). 관제로 보낸 적 없는 앱만 칸만. 사진이 붙은 칸은 지우지 않는다
 */
export async function dropStartedExtra(db: Db, actor: Actor, woId: string, cellId: string, now = new Date()) {
  if (!can(actor, "work.assign")) throw new UserError("시작한 칸 지우기는 공장장·대표가 합니다(권한표 '작업 배정')");
  const car = (await missingRuleCells(db, now)).find((c) => c.woId === woId);
  const x = car?.startedExtra.find((s) => s.id === cellId);
  if (!car || !x) throw new UserError("이미 정리됐거나 지금 규칙에 있는 칸입니다. 화면을 새로 보세요");
  const [s] = await db.select().from(workStep).where(and(eq(workStep.id, cellId), eq(workStep.workOrderId, woId), eq(workStep.rscLocal, true)));
  if (!s) throw new UserError("지울 수 있는 칸이 아닙니다(관제에 있는 칸)");
  if (s.photos.length) throw new UserError("사진이 붙은 칸은 지우지 않습니다. 사진을 먼저 빼 주세요");
  await db.delete(workStep).where(eq(workStep.id, cellId));
  const label = `${x.part} ${processLabel(x.process as Process)}`;
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.drop_started_extra",
    entityType: "work_order",
    entityId: car.docNo,
    before: { cell: label, startedAt: s.startedAt?.toISOString() ?? null, startedBy: s.startedBy, endedAt: s.endedAt?.toISOString() ?? null, endedBy: s.endedBy, actualMinutes: s.actualMinutes },
    after: { reason: "견적·규칙에 없고 실제로 하지 않음" },
  });
  await refreshCellStats(db, woId);
  return label;
}

/** 앱만 칸 다시 맞추기 본체(대표 버튼·규칙 바꿀 때 저절로, 대표 2026-12-14 "매번 수정과 업데이트를 반복할 수 없다") */
async function realignCells(db: Db, actorId: string | null, now: Date) {
  const cars = await missingRuleCells(db, now);
  let n = 0;
  let removed = 0;
  for (const c of cars) {
    if (c.extra.length) {
      await db.delete(workStep).where(and(inArray(workStep.id, c.extra.map((x) => x.id)), eq(workStep.rscLocal, true), isNull(workStep.startedAt), isNull(workStep.endedAt)));
      removed += c.extra.length;
      await writeAudit(db, { actorId, action: "work.realign_cells", entityType: "work_order", entityId: c.docNo, after: { removed: c.extra.map((x) => `${x.part} ${processLabel(x.process)}`) } });
    }
    if (!c.cells.length) {
      if (c.extra.length) await refreshCellStats(db, c.woId);
      continue;
    }
    const [m] = await db.select({ seq: workStep.seq }).from(workStep).where(eq(workStep.workOrderId, c.woId)).orderBy(desc(workStep.seq)).limit(1);
    let seq = m?.seq ?? 0;
    for (const x of c.cells) {
      await db.insert(workStep).values({ workOrderId: c.woId, seq: ++seq, process: x.process, part: x.part, lineIds: x.lineIds, stdMinutes: x.stdMinutes, rscLocal: true });
      n++;
    }
    await writeAudit(db, { actorId, action: "work.restore_cells", entityType: "work_order", entityId: c.docNo, after: { cells: c.cells.map((x) => `${x.part} ${processLabel(x.process)}`) } });
    await refreshCellStats(db, c.woId);
  }
  return { cars: cars.length, cells: n, removed };
}


/**
 * 회사 근무 시간·휴게만 바꾼다(대표 2026-12-18, 전 직원 근태 화면 ✎). 값은 이 설정 하나(파츠×작업 '업무 시간')라
 * 근태 표·연장·급여·작업시간 분석·공정 칸이 같이 따른다. 끝난 공정 칸은 저장할 때 새 기준으로 다시 잰다(recalcAll)
 */
export async function saveWorkHours(db: Db, actor: Actor, h: Pick<WorkHours, "start" | "end" | "breakStart" | "breakEnd" | "dinnerStart" | "dinnerEnd">, now = new Date()) {
  const cur = await loadPartsTask(db);
  await savePartsTask(db, actor, { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, hours: { ...cur.hours, ...h } }, now);
}

/**
 * 관제 작업 번호 중 우리 공정 칸에서 '관제만'(실제로 하지 않는 칸)인 것(대표 2026-12-18 "관제만 칸은 작업시간 분석에서 제외").
 * 관제 기록으로 계산하는 보고서(관제 기록 분석·작업 효율 평가)가 우리 칸 기준과 같게 빼려고 쓴다
 */
export async function rscOnlyTaskIds(db: Db, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db.select({ t: workStep.rscTaskId }).from(workStep).where(and(eq(workStep.stat, "rsc_only"), inArray(workStep.rscTaskId, ids)));
  return new Set(rows.map((r) => r.t).filter((x): x is number => x != null));
}
