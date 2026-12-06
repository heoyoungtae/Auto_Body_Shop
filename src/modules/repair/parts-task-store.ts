// 파츠×작업 짝 설정·학습(app_config 'work.parts_task', 대표 2026-12-05).
// 학습: 관제 기록(rsc_log)이 있는 테크베이 수리 건마다 승인 견적 줄(열쇠·종류)과 관제 파츠별 작업을 모아 learn() 한다.
// 매일 새벽(미니 PC 1분 보고)과 설정 화면 '지금 학습' 단추로. 대표가 고친 짝은 학습보다 먼저 쓴다.
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimate, estimateLine, roDamage, rscLog } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_PARTS_TASK, DEFAULT_WORK_HOURS, EMPTY_LEARNED, learn, lineKey, PART_TASKS, RSC_PARTS, type LearnSample, type PartsTaskCfg, type WorkHours } from "./parts-task";
import { workKind, type Process } from "./work-rules";

const KEY = "work.parts_task";
type Actor = { id: string; roles: readonly Role[] };

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function normHours(raw: unknown): WorkHours {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (v: unknown, def: string) => (typeof v === "string" && TIME.test(v) ? v : def);
  const out = { on: d.on === undefined ? DEFAULT_WORK_HOURS.on : d.on !== false, start: t(d.start, DEFAULT_WORK_HOURS.start), end: t(d.end, DEFAULT_WORK_HOURS.end), breakStart: typeof d.breakStart === "string" && (d.breakStart === "" || TIME.test(d.breakStart)) ? d.breakStart : DEFAULT_WORK_HOURS.breakStart, breakEnd: typeof d.breakEnd === "string" && (d.breakEnd === "" || TIME.test(d.breakEnd)) ? d.breakEnd : DEFAULT_WORK_HOURS.breakEnd };
  return out;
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
export async function savePartsTask(db: Db, actor: Actor, input: { parts: Record<string, string>; tasks: Record<string, string[]>; minSamples: number; taskShare: number; claimAlertHours: number; hours?: WorkHours; bodyDetach?: boolean }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPartsTask(db);
  const parts = Object.fromEntries(Object.entries(input.parts).filter(([, v]) => v && (RSC_PARTS as readonly string[]).includes(v)));
  const tasks = Object.fromEntries(Object.entries(input.tasks).map(([k, v]) => [k, PART_TASKS.filter((p) => v.includes(p))] as const).filter(([, v]) => v.length));
  const hours = input.hours ?? cur.hours;
  if (hours.on && (hours.end <= hours.start || (hours.breakStart && hours.breakEnd && (hours.breakEnd <= hours.breakStart || hours.breakStart < hours.start || hours.breakEnd > hours.end)))) throw new UserError("업무 시간을 확인해 주세요(끝이 시작보다 뒤, 휴게는 업무 시간 안)");
  const next = normPartsTask({ ...cur, parts, tasks, minSamples: input.minSamples, taskShare: input.taskShare, claimAlertHours: input.claimAlertHours, hours, bodyDetach: input.bodyDetach ?? cur.bodyDetach });
  await put(db, next, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: "work.parts_task", entityType: "app_config", entityId: KEY, before: { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, hours: cur.hours, bodyDetach: cur.bodyDetach }, after: { parts: next.parts, tasks: next.tasks, minSamples: next.minSamples, taskShare: next.taskShare, claimAlertHours: next.claimAlertHours, hours: next.hours, bodyDetach: next.bodyDetach } });
}

/** 승인 견적 줄의 열쇠 만들기(손상 부위 id 불러옴) */
export async function lineKeys(db: Db, lines: { id: string; damageId: string | null; name: string }[]) {
  const ids = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const dm = ids.length ? await db.select({ id: roDamage.id, part: roDamage.part }).from(roDamage).where(inArray(roDamage.id, ids)) : [];
  const partOf = new Map(dm.map((d) => [d.id, d.part]));
  return new Map(lines.map((l) => [l.id, lineKey(l, l.damageId ? partOf.get(l.damageId) : null)]));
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
  for (const [ro, parts] of byRo) {
    const [e] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, ro), inArray(estimate.status, ["accepted", "partial"]))).orderBy(desc(estimate.rev)).limit(1);
    if (!e) continue;
    const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true)));
    if (!lines.length) continue;
    const keys = await lineKeys(db, lines);
    out.push({ lines: lines.map((l) => ({ key: keys.get(l.id)!, kind: workKind(l) })), rsc: [...parts].map(([part, tasks]) => ({ part, tasks: [...tasks] })) });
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
