// 끝난 공정 칸 작업 시간 다시 재기(대표 2026-12-18 "작업자별 동시작업 공정이 있는데 그걸 제외해야 의미가 있는 것이지").
// 칸을 끝낼 때 재는 방법(cell-minutes workerMinutes)과 같다: 그 작업자 출근~퇴근 안, 휴게·휴일 뺌,
// 한 사람이 칸 여러 개를 겹쳐 하던 동안은 그 칸들이 표준 시간 비율로 나눠 가진다.
// - 지난 칸: 새 버전 뒤 한 번(recalcAllTick), 바꾸기 전 값은 보관해 설정 › 작업·검사 기준 › 파츠×작업에서 되돌린다.
// - 관제 값으로 시작·끝이 바뀐 칸, 예전 방식 공정 끝내기: 그 작업자의 겹치는 칸을 함께 다시 잰다(recalcSteps).
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { addDays, seoulDate } from "@/modules/platform/time";
import { workerDays } from "@/modules/staff/punch";
import { loadPartsTask } from "./parts-task-store";
import { attendanceRaw, sharedMinutes } from "./work-rules";

export const RECALC_KEY = "work.minutes_recalc";
/** 처음 한 번 돌 때의 표시. 재는 방법이 바뀌어 지난 칸을 다시 재야 하면 올린다 */
export const RECALC_VER = "v4"; // v2: 업체 견적 칸 표준 시간 채운 뒤(겹친 칸 나누는 비율이 표준 시간), v3: 영업일은 업무 시작 시각부터(대표 2026-12-18), v4: 휴일 출근도 영업일처럼(대표 2026-12-19)

type Row = { id: string; process: string; startedAt: Date | null; endedAt: Date | null; startedBy: string | null; assignee: string | null; stdMinutes: number; actualMinutes: number | null; stat: string | null; rscAuto: boolean; estimated: boolean };
export type RecalcState = { ver?: string; at?: string; n?: number; backup?: Record<string, number | null>; revertedAt?: string | null };

const cols = { id: workStep.id, process: workStep.process, startedAt: workStep.startedAt, endedAt: workStep.endedAt, startedBy: workStep.startedBy, assignee: workStep.assignee, stdMinutes: workStep.stdMinutes, actualMinutes: workStep.actualMinutes, stat: workStep.stat, rscAuto: workStep.rscAuto, estimated: workStep.estimated };

/** 작업자 시간으로 재는 칸: 부품(발주~입고)·진행만·관제만·관제 저절로 완료(작업자 미상)·소급 추정 칸은 빼고, 시작한 사람이 있는 칸 */
export const measured = (r: Row) => !!r.startedAt && r.process !== "parts" && r.stat !== "follow" && r.stat !== "rsc_only" && !r.rscAuto && !r.estimated && !!(r.startedBy ?? r.assignee);
const workerOf = (r: Row) => (r.startedBy ?? r.assignee)!;

/**
 * 한 작업자의 칸(rows, 그 사람의 겹칠 수 있는 칸 모두)에서 끝난 칸(targets)의 작업 분을 다시 잰다. 칸 id → 분
 */
async function measureWorker(db: Db, who: string, rows: Row[], targets: string[], ctx: Ctx, now: Date) {
  if (!targets.length) return new Map<string, number>();
  const lo = Math.min(...rows.map((r) => r.startedAt!.getTime()));
  const hi = Math.max(...rows.map((r) => (r.endedAt ?? now).getTime()));
  const days = ctx.hours.on ? await workerDays(db, who, addDays(seoulDate(new Date(lo)), -1), seoulDate(new Date(hi))) : new Map();
  const dayOf = (iso: string) => days.get(iso);
  return sharedMinutes(
    rows.map((r) => ({ id: r.id, start: r.startedAt!, end: r.endedAt, std: r.stdMinutes ?? 0 })),
    targets,
    now,
    // 출퇴근 기록이 없는 날은 0(설정 업무 시간으로 채우지 않음, 대표 2026-12-18 "출퇴근 기록이 없는 날도 작업시간에서 빼야지")
    (a, b) => attendanceRaw(a, b, ctx.hours, dayOf, NO_RECORD_DAY),
    // 근무시간 밖에서만 한 칸은 0(작업 시간 합이 근무시간 합을 넘지 않게, 대표 2026-12-18)
    () => 0,
  );
}

/** attendanceRaw 의 '기록 없는 영업일 = 설정 업무 시간'을 쓰지 않는다 */
const NO_RECORD_DAY = () => false;

type Ctx = Awaited<ReturnType<typeof loadCtx>>;
async function loadCtx(db: Db) {
  const { hours } = await loadPartsTask(db);
  const cal = await loadShopCalendar(db);
  return { hours, isOpen: (iso: string) => isBusinessDay(cal, iso) };
}

/** rows 중 끝난 칸을 작업자마다 다시 재서 바뀐 칸만 고친다. 바뀐 칸 id → 바꾸기 전 값 */
async function recalcRows(db: Db, rows: Row[], want: ((r: Row) => boolean) | null, now: Date) {
  const ctx = await loadCtx(db);
  const byWho = new Map<string, Row[]>();
  for (const r of rows.filter(measured)) byWho.set(workerOf(r), [...(byWho.get(workerOf(r)) ?? []), r]);
  const before: Record<string, number | null> = {};
  for (const [who, mine] of byWho) {
    const targets = mine.filter((r) => r.endedAt && (!want || want(r))).map((r) => r.id);
    const got = await measureWorker(db, who, mine, targets, ctx, now);
    for (const r of mine) {
      const v = got.get(r.id);
      if (v == null || v === r.actualMinutes) continue;
      before[r.id] = r.actualMinutes;
      await db.update(workStep).set({ actualMinutes: v }).where(eq(workStep.id, r.id));
    }
  }
  return before;
}

/**
 * 이 칸들의 작업자가 그 무렵 겹쳐 한 끝난 칸을 함께 다시 잰다(관제 값으로 시작·끝이 바뀐 뒤, 예전 방식 공정 끝낸 뒤).
 * 바뀐 칸 수
 */
export async function recalcSteps(db: Db, ids: string[], now = new Date()) {
  if (!ids.length) return 0;
  const seed = (await db.select(cols).from(workStep).where(inArray(workStep.id, ids))).filter(measured);
  if (!seed.length) return 0;
  const who = [...new Set(seed.map(workerOf))];
  // 그 사람들의 칸 중 바뀐 칸 무렵(앞뒤 하루)에 걸친 칸
  const lo = Math.min(...seed.map((r) => r.startedAt!.getTime())) - 86_400_000;
  const hi = Math.max(...seed.map((r) => (r.endedAt ?? now).getTime())) + 86_400_000;
  const rows = (await db.select(cols).from(workStep).where(and(isNotNull(workStep.startedAt), ne(workStep.process, "parts"))))
    .filter((r) => who.includes((r.startedBy ?? r.assignee) ?? "") && r.startedAt!.getTime() <= hi && (r.endedAt ?? now).getTime() >= lo);
  const touched = new Set(ids);
  // 바뀐 칸과 시간이 겹치는 칸만 고친다(멀리 떨어진 지난 칸은 그대로)
  const span = new Map<string, [number, number][]>();
  for (const r of seed) span.set(workerOf(r), [...(span.get(workerOf(r)) ?? []), [r.startedAt!.getTime(), (r.endedAt ?? now).getTime()]]);
  const near = (r: Row) => touched.has(r.id) || (span.get(workerOf(r)) ?? []).some(([a, b]) => r.startedAt!.getTime() < b && (r.endedAt ?? now).getTime() > a);
  return Object.keys(await recalcRows(db, rows, near, now)).length;
}

export async function recalcState(db: Db): Promise<RecalcState> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, RECALC_KEY));
  return (c?.data as RecalcState | undefined) ?? {};
}
async function saveState(db: Db, s: RecalcState, now: Date) {
  await db.insert(appConfig).values({ key: RECALC_KEY, data: s, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: s, updatedAt: now } });
}

/** 모든 끝난 칸을 지금 방식으로 다시 잰다. 바꾸기 전 값은 보관(되돌리기용, 앞서 보관한 값이 있으면 그 값을 남김) */
export async function recalcAll(db: Db, actor: { id: string; roles: Role[] } | null, now = new Date()) {
  if (actor && !can(actor, "settings.edit")) throw new UserError("설정을 바꿀 권한이 없습니다");
  const actorId = actor?.id ?? null;
  const rows = await db.select(cols).from(workStep).where(and(isNotNull(workStep.startedAt), ne(workStep.process, "parts")));
  const before = await recalcRows(db, rows, null, now);
  const old = await recalcState(db);
  const backup = { ...before, ...(old.revertedAt ? {} : (old.backup ?? {})) };
  const n = Object.keys(before).length;
  await saveState(db, { ver: RECALC_VER, at: now.toISOString(), n, backup, revertedAt: null }, now);
  await writeAudit(db, { actorId, action: "work.minutes_recalc", entityType: "work_order", entityId: null, before: { cells: n }, after: { ver: RECALC_VER, rule: "출퇴근 안·휴게 뺌·겹친 칸 나눔" } });
  return n;
}

/** 새 버전 뒤 한 번: 지난 칸을 겹친 시간 나눠 다시 잰다(대표 2026-12-18) */
export async function recalcAllTick(db: Db) {
  const s = await recalcState(db);
  if (s.ver === RECALC_VER) return 0;
  // 표준 시간 맞추기(std-time)가 끝난 뒤에 돈다
  const [f] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, "work.std_sync"));
  if (!f) return 0;
  return recalcAll(db, null);
}

/** 다시 재기 전 값으로 되돌린다(그 뒤 다시 잰 칸은 지금 값을 덮음). 되돌린 칸 수 */
export async function revertRecalc(db: Db, actor: { id: string; roles: Role[] }, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("설정을 바꿀 권한이 없습니다");
  const actorId = actor.id;
  const s = await recalcState(db);
  const backup = s.backup ?? {};
  const ids = Object.keys(backup);
  for (const id of ids) await db.update(workStep).set({ actualMinutes: backup[id] }).where(eq(workStep.id, id));
  await saveState(db, { ...s, backup: {}, revertedAt: now.toISOString() }, now);
  await writeAudit(db, { actorId, action: "work.minutes_recalc_revert", entityType: "work_order", entityId: null, before: { cells: ids.length }, after: {} });
  return ids.length;
}

/**
 * 한 작업자의 그날(서울) 걸친 끝난 칸을 다시 잰다 — 근태(출퇴근 정정·연장)가 확정될 때(대표 2026-12-18 "작업시간 계산은 모두 이것과 연동")
 */
export async function recalcDay(db: Db, who: string, day: string, now = new Date()) {
  const lo = new Date(`${day}T00:00:00+09:00`).getTime();
  const hi = new Date(`${addDays(day, 2)}T00:00:00+09:00`).getTime(); // 자정 넘긴 근무까지
  const ids = (await db.select(cols).from(workStep).where(and(isNotNull(workStep.endedAt), ne(workStep.process, "parts"))))
    .filter((r) => measured(r) && workerOf(r) === who && r.startedAt!.getTime() < hi && r.endedAt!.getTime() > lo)
    .map((r) => r.id);
  return recalcSteps(db, ids, now);
}
