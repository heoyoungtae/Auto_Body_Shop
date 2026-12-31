// 테크베이 관제를 읽어 우리 공정을 진행(대표 2026-12-05 "관제를 읽어들여 우리 공정을 진행", "관제는 읽기만").
// - 정한 간격(처음 10분)마다 공정이 남은 테크베이 차를 관제에서 찾아 작업 기록·이동 기록을 rsc_log 에 쌓고,
//   대응표(설정)에 따라 우리 공정의 시작·끝·담당을 채운다. 우리 앱에서 이미 끝낸 공정은 건드리지 않는다.
// - 관제를 두 번 넘게 잇달아 못 읽으면 공장장·대표에게 알리고, 정한 시간이 지나면 관제 차도 자동 배정으로 돌아간다(rsc-follow-state).
// - 상품화 앱 결과보고서 사진은 작업 중에도 받아 요청 줄별 작업 사진으로 둔다(관제에는 사진이 없음, result-photos.ts).
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, inspection, portalOrder, repairOrder, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { normalizePlate } from "@/modules/customer/rules";
import { recalcSteps } from "@/modules/repair/cell-recalc";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { loadNotifyBasis } from "@/modules/platform/notify-basis-store";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";
import { loadPolicy } from "@/modules/platform/policy";
import { IMAGE_TYPES, sniffImage, storeFile } from "@/modules/platform/storage";
import { completeWorkIfDone } from "@/modules/repair/work";
import { RscError, RscLoginBlocked, RscShapeError, type RscDetail } from "./rsc";
import { basisMode, fillOnly, fixPlan, pickRscCar, planFollow, type FixAct, type FollowStep } from "./rsc-follow-rules";
import { cellKey, PART_TASKS, planFollowParts, RSC_TASK_KEY, rscNameOfProc, rscProc } from "@/modules/repair/parts-task";
import { followBackfilled, followCache, followMissing, followOpts, followState, techbayRoIds, type FollowCache, type FollowOpts, type FollowState, type MissingCar } from "./rsc-follow-state";
import { createHash } from "node:crypto";
import { loadSync, workNow } from "./sync-timing";
import { isDue } from "./sync-timing-rules";
import { rscClient, rscInfo, rscPatch } from "./rsc-service";
import { loadPartsTask, matchPlan, realignWo, refreshCellStats, woPlan } from "@/modules/repair/parts-task-store";
import { autoLocked } from "@/modules/repair/body-auto-store";
import { currentOut, lastOutAt, type PartsOut } from "@/modules/repair/parts-out-rules";
import { fillEmptyCells, linesForRscPart, pairRscItems, warnPartLines } from "./rsc-pair";
import { fillPhotoTimes, placeOldPhotos, shrinkOldPhotos } from "./result-photos";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: Role[] };
export const RSC_NOTE = "관제에서 가져옴 · 자주 검사 기록 없음";
/** 이만큼 잇달아 못 읽으면 알린다(처음 값. 정책값 techbay.follow_alert_fails, 대표 2026-12-09) */
const ALERT_AFTER = 2;
const alertAfter = async (db: Db) => (await loadPolicy(db))["techbay.follow_alert_fails"] ?? ALERT_AFTER;

type Car = { woId: string; docNo: string; status: string; roId: string; plate: string; roAt: Date; mode: string; completedAt: Date | null; partsOut: PartsOut[] };
/** 출고(작업 끝) 뒤에도 관제 출고가 확인될 때까지 이만큼 더 읽어 칸을 채운다(대표 2026-12-05 "출고를 막지 말고 사후에 데이터 채움"). 처음 값, 정책값 techbay.follow_tail_days */
export const TAIL_DAYS = 14;

/** 공정이 남은 테크베이 차(작업 지시서 기준). done=true 면 끝난 지시서(소급용) */
async function openCars(db: Db, woId?: string, done = false): Promise<Car[]> {
  const rows = await db
    .select({ woId: workOrder.id, docNo: workOrder.docNo, status: workOrder.status, roId: repairOrder.id, plate: vehicle.plateNo, roAt: repairOrder.createdAt, mode: workOrder.mode, completedAt: workOrder.completedAt, partsOut: repairOrder.partsOut })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(woId ? eq(workOrder.id, woId) : done ? eq(workOrder.status, "done") : inArray(workOrder.status, ["planned", "working"]));
  const tb = await techbayRoIds(db, rows.map((r) => r.roId));
  return rows.filter((r) => tb.has(r.roId));
}

/**
 * 관제 차 목록에서 이 차: 번호판이 같은 것 중 가장 새것(수리 건보다 7일 넘게 먼저 생긴 차는 예전 입고로 보고 뺀다).
 * 같은 차의 다른 수리 건(앞 건·재접수 건)에 더 가까운 관제 차는 그 건 것(pickRscCar, 2026-12-07).
 * 재접수 건인데 관제에 새 차가 아직 없으면 아무것도 따라가지 않는다(앞 건의 끝난 작업이 새 건에 들어가지 않게)
 */
async function detailOf(c: Awaited<ReturnType<typeof rscClient>>, getList: () => Promise<{ id: number; plate: string }[]>, car: Car, otherRoAts: Date[] = [], knownId?: number) {
  // 부품대기로 나가 있는 동안은 관제를 따르지 않는다(앞 관제 차의 '출고되어 자동완료'가 남은 공정을 끝내지 않게, 대표 2026-12-07)
  if (currentOut(car.partsOut)) return null;
  // 지난번에 맞춘 관제 차가 있으면 그 차만 읽는다(차 목록 300대를 매번 읽지 않게, 대표 2026-12-11)
  if (knownId) {
    const d = await c.detail(knownId);
    if (pickRscCar([d], visitAt(car), otherRoAts, lastOutAt(car.partsOut))) return d;
  }
  const list = await getList();
  const key = normalizePlate(car.plate);
  const hits = list.filter((x) => normalizePlate(x.plate) === key).sort((a, b) => b.id - a.id);
  const seen: RscDetail[] = [];
  for (const h of hits.slice(0, 3)) {
    seen.push(await c.detail(h.id));
    const d = pickRscCar(seen, visitAt(car), otherRoAts, lastOutAt(car.partsOut));
    if (d) return d;
  }
  return null;
}

/** 이번 방문이 시작된 때: 부품대기 재입고면 마지막으로 다시 들어온 때, 아니면 수리 건 연 때 */
function visitAt(car: Car) {
  const back = [...car.partsOut].reverse().find((o) => o.backAt)?.backAt;
  return back ? new Date(back) : car.roAt;
}

/** 번호판마다 그 차의 수리 건 연 때(같은 차를 다시 받은 경우를 가르는 데) */
async function roTimesByPlate(db: Db, plates: string[]) {
  const out = new Map<string, Date[]>();
  if (!plates.length) return out;
  const rows = await db.select({ plate: vehicle.plateNo, at: repairOrder.createdAt }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(vehicle.plateNo, plates));
  for (const r of rows) {
    const k = normalizePlate(r.plate);
    out.set(k, [...(out.get(k) ?? []), r.at]);
  }
  return out;
}

/** 작업·이동 기록을 쌓는다(관제 기록 번호로 겹치지 않게) */
async function saveLogs(db: Db, d: RscDetail, roId: string) {
  const partName = new Map(d.tasks.map((t) => [t.partId, t.partName]));
  const taskOf = new Map(d.tasks.map((t) => [t.id, t]));
  const rows = [
    ...d.events.map((e) => ({ kind: "task", rscId: e.id, rscVehicleId: d.id, plate: d.plate, repairOrderId: roId, partId: taskOf.get(e.taskId)?.partId ?? null, partName: taskOf.get(e.taskId)?.partName ?? null, rscTaskId: e.taskId, task: e.task || taskOf.get(e.taskId)?.name || null, event: e.event, worker: e.worker, auto: e.auto, fromLoc: null, toLoc: taskOf.get(e.taskId)?.room ?? null, at: e.at })),
    ...d.moves.map((m) => ({ kind: "move", rscId: m.id, rscVehicleId: d.id, plate: d.plate, repairOrderId: roId, partId: m.partId, partName: partName.get(m.partId) ?? null, rscTaskId: null, task: null, event: "moved", worker: m.by, auto: false, fromLoc: m.from, toLoc: m.to, at: m.at })),
  ].filter((r) => Number.isFinite(r.rscId));
  for (let i = 0; i < rows.length; i += 200) await db.insert(rscLog).values(rows.slice(i, i + 200)).onConflictDoNothing();
  return rows.length;
}

/** 관제 작업자 이름 → 우리 직원: 설정의 이름 연결 먼저, 없으면 이름이 같은 직원 한 명 */
export async function nameMap(db: Db, o: FollowOpts) {
  const users = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.active, true));
  return (name: string | null) => {
    if (!name) return null;
    const set = o.names[name];
    if (set && users.some((u) => u.id === set)) return set;
    const same = users.filter((u) => u.name.replace(/\s/g, "") === name.replace(/\s/g, ""));
    return same.length === 1 ? same[0].id : null;
  };
}

/** 태블릿에서 방금 시작한 칸은 관제 읽기가 따라올 때까지 비우지 않는다 */
const RESET_GRACE_MS = 5 * 60_000;
const same = (x: Date | null, y: Date | null | undefined) => (!x && !y) || (!!x && !!y && Math.abs(x.getTime() - y.getTime()) < 60_000);

/**
 * 관제 상세 하나를 우리 공정에 반영. 바뀐 공정 수.
 * 이미 끝낸 공정·끝난 지시서도 관제 값으로 소급하고(대표 2026-12-05), 공정마다 바뀌기 전·후를 변경 기록(감사 로그 work.rsc)에 남긴다.
 * 수리 건 단계·최종 검사는 건드리지 않는다. 끝난 지시서는 다시 '작업 중'으로 돌리지 않는다
 */
async function applyCar(db: Db, car: Car, d: RscDetail, o: FollowOpts, userOf: (n: string | null) => string | null, now: Date, f?: typeof fetch) {
  if (car.mode === "parts") return applyCarParts(db, car, d, userOf, now, o, f);
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, car.woId));
  const fs: FollowStep[] = steps.map((s) => ({ id: s.id, process: s.process, seq: s.seq, stdMinutes: s.stdMinutes, startedAt: s.startedAt, endedAt: s.endedAt, assignee: s.assignee }));
  const ups = planFollow(fs, d, o.map);
  const changed: { step: string; rsc: string[]; worker: string | null; end: boolean; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
  const recalc: string[] = [];
  for (const u of ups) {
    const s = steps.find((x) => x.id === u.id)!;
    const uid = userOf(u.worker);
    const set: Partial<typeof workStep.$inferInsert> = {};
    if (u.end) {
      const start = u.start ?? u.end;
      if (!same(s.startedAt, start)) set.startedAt = start;
      if (!same(s.endedAt, u.end)) set.endedAt = u.end;
      if (uid && s.assignee !== uid) set.assignee = uid;
      if (uid && s.endedBy !== uid) set.endedBy = uid;
      // 작업 시간은 걸린 달력 시간이 아니라 작업자 출퇴근 안(휴게 뺌)으로 다시 잰다(아래 recalcSteps)
      if (Object.keys(set).length || s.actualMinutes == null) recalc.push(s.id);
      if (Object.keys(set).length && !(s.note ?? "").includes(RSC_NOTE)) set.note = [s.note, `${RSC_NOTE}${u.worker ? ` · 관제 작업자 ${u.worker}` : ""}`].filter(Boolean).join(" / ");
    } else {
      if (!s.startedAt && u.start) {
        set.startedAt = u.start;
        set.startedBy = uid;
      }
      if (uid && !s.assignee) set.assignee = uid;
    }
    if (!Object.keys(set).length) continue;
    const before = Object.fromEntries(Object.keys(set).map((k) => [k, (s as Record<string, unknown>)[k] ?? null]));
    // 처음 관제 값으로 바꿀 때 우리 앱 값을 남긴다(비교용, 대표 2026-12-05)
    if (!s.appRecord) set.appRecord = { assignee: s.assignee, startedAt: s.startedAt?.toISOString() ?? null, startedBy: s.startedBy, endedAt: s.endedAt?.toISOString() ?? null, endedBy: s.endedBy, actualMinutes: s.actualMinutes, note: s.note, at: now.toISOString() };
    await db.update(workStep).set(set).where(eq(workStep.id, s.id));
    changed.push({ step: s.process, rsc: u.rscTasks, worker: u.worker, end: !!u.end, before, after: Object.fromEntries(Object.entries(set).filter(([k]) => k !== "appRecord")) });
  }
  if (recalc.length) await recalcSteps(db, recalc, now);
  if (!changed.length) return 0;
  if (car.status === "planned") await db.update(workOrder).set({ status: "working", updatedAt: now }).where(eq(workOrder.id, car.woId));
  await writeAudit(db, { actorId: null, action: "work.rsc", entityType: "work_order", entityId: car.docNo, before: Object.fromEntries(changed.map((c) => [c.step, c.before])), after: { rscVehicle: d.id, backfill: car.status === "done", steps: changed.map((c) => ({ step: c.step, rsc: c.rsc, worker: c.worker, end: c.end, ...c.after })) } });
  if (car.status !== "done" && changed.some((c) => c.end)) await completeWorkIfDone(db, { id: car.woId, docNo: car.docNo, repairOrderId: car.roId }, now);
  return changed.length;
}

/**
 * 관제 작업 이름 → 파츠×작업이 아는 이름(RSC_TASK_KEY). 설정 대응표(관제 이름 → 우리 공정)가 먼저, 없으면 처음 값(rscProc).
 * 그래도 모르면 unknown 에 남긴다(그 작업은 따라가지 않음)
 */
export function canonTasks<T extends { name: string }>(tasks: T[], map: Record<string, string[]>) {
  const unknown: string[] = [];
  const out = tasks.map((t) => {
    const p = rscProc(t.name, map);
    const key = p ? rscNameOfProc(p) : undefined;
    if (key) return key === t.name ? t : { ...t, name: key };
    if (!(t.name in map) && !unknown.includes(t.name)) unknown.push(t.name);
    return t;
  });
  return { tasks: out, unknown };
}

/**
 * 파츠×작업 지시서(대표 2026-12-05): 관제 칸과 1:1. 관제에만 있는 칸은 더하고, 관제에 없는 우리 파츠 칸(시작 전)은 뺀다.
 * 관제가 출고 때 저절로 완료한 칸은 작업자 미상(rscAuto, 평가에서 뺌). 공장장이 일괄로 끝낸 칸도 관제 값으로 다시 채운다
 */
async function applyCarParts(db: Db, car: Car, d: RscDetail, userOf: (n: string | null) => string | null, now: Date, o: FollowOpts, f?: typeof fetch) {
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, car.woId));
  // 관제 작업 이름이 바뀌어도 설정 › 테크베이 › 관제 따라가기 대응표에 새 이름을 적으면 따라간다(대표 2026-12-07 "예고 없는 업데이트")
  const { tasks, unknown } = canonTasks(d.tasks, o.map);
  // 앱에만 칸을 관제 작업과 짝지을 땐 요청(요N)으로 확인한다(대표 2026-12-22)
  const reqLines = steps.some((s) => s.rscLocal && s.rscTaskId == null)
    ? await (await import("@/modules/repair/rsc-part-tags")).rscPartLines(db, car.woId, car.roId, [...new Set(tasks.map((t) => t.partId).filter((x): x is number => x != null))])
    : undefined;
  const plan = planFollowParts(
    steps.map((s) => ({ id: s.id, process: s.process, part: s.part, startedAt: s.startedAt, endedAt: s.endedAt, assignee: s.assignee, rscTaskId: s.rscTaskId, rscLocal: s.rscLocal, lineIds: s.lineIds })),
    tasks,
    d.events,
    reqLines,
  );
  const { ups, links } = plan;
  // 모르는 작업 이름이 있으면 우리 칸을 지우지 않는다(관제가 이름을 바꿨을 수 있음). 대표에게 한 번 알린다
  const drops = unknown.length ? [] : plan.drops;
  for (const n of unknown) await notifyRole(db, "owner", `관제에 모르는 작업 이름 '${n}'${josa(n, "이")} 있습니다(관제가 바뀌었을 수 있음). 설정 › 테크베이 › 관제 따라가기 대응표에 이 이름을 우리 공정과 이어 주세요. 그때까지 이 작업은 따라가지 않습니다`, `rsc-unknown-task-${n}`.slice(0, 180), "/settings/techbay?tab=rsc");
  // 번호 사슬(대표 2026-12-06): 상품화 ↔ 관제 요청 항목 짝(처음 한 번 글로), 짝지은 칸에 관제 작업 번호 저장
  const byItem = await pairRscItems(db, car.roId, d);
  const changed: Record<string, unknown>[] = [];
  const recalc: string[] = [];
  // 앱만 칸이 관제 작업과 이어지면 앱만 표시를 푼다(그때부터 관제로 보냄)
  for (const l of links) {
    const was = steps.find((x) => x.id === l.cellId);
    await db.update(workStep).set({ rscTaskId: l.taskId, ...(was?.rscLocal ? { rscLocal: false } : {}) }).where(eq(workStep.id, l.cellId));
    if (was?.rscLocal) changed.push({ linked: `${was.part} ${was.process}` });
  }
  const before: Record<string, unknown> = {};
  let seq = Math.max(0, ...steps.map((s) => s.seq));
  // 관제에 없는 우리 칸(대표 2026-12-14 "우리 앱이 네 가지로 만든 칸은 실제 작업"): 지우지 않고 앱만 칸으로 남긴다(관제로 안 보냄).
  // 우리 규칙으로 생길 칸이 아닌 것(예전에 관제에서 들어왔던 칸)만 지운다. 설정 › 작업·검사 기준 › 파츠×작업 '관제에 없는 우리 칸'
  const ptCfg = await loadPartsTask(db);
  const taskIds = new Set(tasks.map((t) => t.id));
  // 관제에서 짝지은 작업이 지워진 칸(시작·끝난 칸 포함): 짝을 풀고 우리 규칙 칸이면 앱만으로, 공장장에게 한 번 알린다
  const dead = unknown.length || !tasks.length ? [] : steps.filter((x) => x.rscTaskId != null && !taskIds.has(x.rscTaskId));
  // 우리 규칙 칸 계획(대표 2026-12-19 공정 칸 규칙): 관제 파츠마다 그 파츠가 맡은 요청 줄로 만든 칸. 관제에 없는 계획 칸만 앱만으로 남긴다
  const rscParts = [...new Map(tasks.filter((t) => t.partId != null).map((t) => [t.partId!, t.partName] as const))].map(([id, name]) => ({ id, name, procs: tasks.filter((t) => t.partId === id).map((t) => RSC_TASK_KEY[t.name]).filter((x): x is NonNullable<typeof x> => !!x) }));
  const ourPlan = drops.length || dead.length ? await woPlan(db, { id: car.woId, ro: car.roId }, ptCfg, steps, rscParts) : null;
  const appKeys = ourPlan ? new Set(ourPlan.cells.filter((c) => c.part && (c.rscPart == null || !tasks.some((t) => t.partId === c.rscPart && RSC_TASK_KEY[t.name] === c.process))).map((c) => cellKey(c.part, c.process))) : null;
  const ours = (x: { part: string | null; process: string }) => !appKeys || appKeys.has(cellKey(x.part, x.process));
  for (const x of dead) {
    if (drops.includes(x.id) && !(ptCfg.appOnly && ours(x))) continue; // 아래에서 지움
    const local = ptCfg.appOnly && ours(x);
    await db.update(workStep).set({ rscTaskId: null, rscLocal: local }).where(eq(workStep.id, x.id));
    x.rscTaskId = null;
    x.rscLocal = local;
    changed.push({ unlinked: `${x.part} ${x.process}`, local });
  }
  if (dead.length) await notifyRole(db, "plant_manager", `관제에서 ${car.plate} 차의 작업 ${dead.length}개가 지워졌습니다(${dead.map((x) => `${x.part ?? ""} ${x.process}`).join(", ").slice(0, 120)}). 우리 규칙 칸은 앱만으로 남겼습니다`, `rsc-dead-${car.woId}-${now.toISOString().slice(0, 10)}`, `/work/${car.woId}`);
  const gone: { part: string | null; process: string; lineIds: string[] }[] = [];
  for (const id of drops) {
    const s = steps.find((x) => x.id === id)!;
    if (ptCfg.appOnly && ours(s)) {
      if (s.rscLocal) continue;
      await db.update(workStep).set({ rscLocal: true }).where(eq(workStep.id, id));
      changed.push({ local: `${s.part} ${s.process}` });
      continue;
    }
    await db.delete(workStep).where(eq(workStep.id, id));
    changed.push({ drop: `${s.part} ${s.process}` });
    gone.push({ part: s.part, process: s.process, lineIds: s.lineIds });
  }
  // 지운 칸의 견적 줄이 다른 파츠로 옮겨 갔으면 그 파츠에 같은 작업 칸을 앱만으로 더한다(대표 2026-12-21 50도8376 "복원도 판금 칸을 만들어야",
  // 소급 없이 이후부터: 이번 읽기에서 지운 칸의 줄이 다른 파츠로 간 것만). 관제에 그 작업이 있으면 아래 관제 읽기가 칸을 만든다
  if (gone.some((g) => g.lineIds.length)) {
    const now2 = await db.select().from(workStep).where(eq(workStep.workOrderId, car.woId));
    const p2 = await woPlan(db, { id: car.woId, ro: car.roId }, ptCfg, now2, rscParts);
    if (p2) {
      const add = matchPlan(p2, now2).missing.filter(
        (c) => c.part && PART_TASKS.includes(c.process) && gone.some((g) => g.process === c.process && cellKey(g.part, "") !== cellKey(c.part, "") && g.lineIds.some((l) => c.lineIds.includes(l))) && (c.rscPart == null || !tasks.some((t) => t.partId === c.rscPart && RSC_TASK_KEY[t.name] === c.process)),
      );
      for (const c of add) {
        await db.insert(workStep).values({ workOrderId: car.woId, seq: ++seq, process: c.process, part: c.part, lineIds: c.lineIds, stdMinutes: c.stdMinutes, rscLocal: true });
        changed.push({ moved: `${c.part} ${c.process}`, local: true });
      }
    }
  }
  // 관제에 없는 부품 칸(견적 승인 때 저절로 시작, 도착 전): 지우지 않고 앱만 칸으로(관제로 안 보냄, 태블릿에서 우리 앱에만 끝 기록. 대표 2026-12-21)
  for (const id of plan.parks) {
    const s = steps.find((x) => x.id === id)!;
    await db.update(workStep).set({ rscLocal: true }).where(eq(workStep.id, id));
    changed.push({ local: `${s.part} ${s.process}` });
  }
  const mode = basisMode(o, { spDone: await spDoneOf(db, car.roId), woDone: car.status === "done" });
  const fixes: { cell: { id: string; part: string | null; process: string; assignee: string | null }; u: (typeof ups)[number]; act: FixAct; ours: boolean }[] = [];
  for (const u of ups) {
    let s = u.id ? steps.find((x) => x.id === u.id) : undefined;
    if (!s) {
      // 관제에만 있는 칸: 그 관제 파츠가 맡은 요청(요N)의 견적 줄, 짝이 없으면(딸린 파츠) 같은 파츠 이름의 견적 줄을 이어 받는다
      const byReq = u.partId != null ? await linesForRscPart(db, car.woId, car.roId, d.partItems?.[u.partId], byItem) : null;
      // 도어캐치는 관제에 여러 개일 수 있어 같은 관제 파츠의 칸에서만 받는다(남의 도어 줄을 받지 않음, 대표 2026-12-25). 없으면 아래 fillEmptyCells 가 도어 한 짝을 잇는다
      const partOfTask = (id: number | null) => (id != null ? d.tasks.find((t) => t.id === id)?.partId : undefined);
      const alike = (x: (typeof steps)[number]) => x.part === u.part && (u.part !== "도어캐치" || u.partId == null || partOfTask(x.rscTaskId) === u.partId);
      const lineIds = byReq ?? [...new Set(steps.filter(alike).flatMap((x) => x.lineIds))];
      // 같은 관제 작업 번호 칸이 그 사이 생겼으면(다른 읽기가 먼저 만듦) 그것을 쓴다(점검 10번)
      const [dup] = u.taskId != null ? await db.select().from(workStep).where(and(eq(workStep.workOrderId, car.woId), eq(workStep.rscTaskId, u.taskId))).limit(1) : [];
      if (dup) s = dup;
      else {
        const [row] = await db.insert(workStep).values({ workOrderId: car.woId, seq: ++seq, process: u.process, part: u.part, lineIds, rscTaskId: u.taskId ?? null }).returning();
        s = row;
        changed.push({ add: u.rsc });
      }
    }
    const uid = u.auto ? null : userOf(u.worker);
    // 관제만 칸(실제 작업 아님)은 관제가 출고 때 저절로 끝내면 우리도 끝낸다(대표 2026-12-18 30너3763 "우리 앱에서 완료된 것으로 나타냈어야").
    // 상품화 완료 검사가 관제만 칸을 남은 일로 세지 않으므로 같은 기준. '출고 자동 완료 칸 안 채움'은 실제 작업 칸에만. 작업자 없음·평가 제외(rscAuto)
    if (u.auto && u.end && !s.endedAt && s.stat === "rsc_only" && mode !== "follow" && mode !== "fix") {
      const fset: Partial<typeof workStep.$inferInsert> = { startedAt: s.startedAt ?? u.start ?? u.end, endedAt: u.end, rscAuto: true, actualMinutes: u.minutes ?? 0 };
      before[s.id] = Object.fromEntries(Object.keys(fset).map((k) => [k, (s as Record<string, unknown>)[k] ?? null]));
      if (!(s.note ?? "").includes(RSC_NOTE)) fset.note = [s.note, `${RSC_NOTE} · 관제만 칸, 관제가 출고 때 저절로 완료(작업자 미상)`].filter(Boolean).join(" / ");
      await db.update(workStep).set(fset).where(eq(workStep.id, s.id));
      changed.push({ cell: u.rsc, worker: null, auto: true, end: true, rscOnly: true });
      continue;
    }
    // 차체 탈거·장착 자동 칸(대표 2026-12-22): 관제 값을 받지 않고 늘 다른 파츠 칸으로 정한다(관제 먼저 출고 때도)
    if (autoLocked(s)) continue;
    // 우리 앱 기준(대표 2026-12-15): 진행 중인 차는 관제 값을 받지 않고 관제를 맞추고, 상품화 먼저 완료된 주문은 빈 칸만 채운다
    if (mode === "keep") continue;
    if (mode === "fix" && !u.auto) {
      // 미리 고치기 끔(처음 값, 대표 2026-12-18): 관제에서만 바뀐 값은 받지만 않는다. 관제는 우리 앱에서 누를 때 보내기 전에 맞춘다
      if (!o.fixAhead) continue;
      const act = fixPlan(s, u, uid, now, RESET_GRACE_MS);
      if (act.kind !== "none" && act.kind !== "wait" && u.taskId != null) fixes.push({ cell: s, u, act, ours: !!uid });
      continue;
    }
    if (mode === "fill") {
      if (u.auto && o.skipAuto) continue;
      const fset: Partial<typeof workStep.$inferInsert> = fillOnly(s, u, uid);
      if (fset.endedAt && u.auto) fset.rscAuto = true;
      if (!Object.keys(fset).length) continue;
      before[s.id] = Object.fromEntries(Object.keys(fset).map((k) => [k, (s as Record<string, unknown>)[k] ?? null]));
      if (!(s.note ?? "").includes(RSC_NOTE)) fset.note = [s.note, `${RSC_NOTE} · 상품화 먼저 완료, 빈 칸만 관제 값${u.worker ? ` · 관제 작업자 ${u.worker}` : ""}`].filter(Boolean).join(" / ");
      await db.update(workStep).set(fset).where(eq(workStep.id, s.id));
      if (fset.endedAt && !u.auto) recalc.push(s.id);
      changed.push({ cell: u.rsc, worker: u.worker, auto: u.auto, end: !!fset.endedAt, fill: true });
      continue;
    }
    const set: Partial<typeof workStep.$inferInsert> = {};
    if (u.end) {
      // 부품 칸 시작은 견적 승인 때(대표 2026-12-19): 이미 시작한 부품 칸은 관제 시작으로 바꾸지 않는다
      const start = s.process === "parts" && s.startedAt ? s.startedAt : (u.start ?? u.end);
      if (!same(s.startedAt, start)) set.startedAt = start;
      if (!same(s.endedAt, u.end)) set.endedAt = u.end;
      if (uid && s.assignee !== uid) set.assignee = uid;
      if (uid && s.endedBy !== uid) set.endedBy = uid;
      if (u.auto && !s.rscAuto) set.rscAuto = true;
      // 관제 저절로 완료(작업자 미상)는 시작~끝 그대로, 나머지는 작업자 시간으로 다시 잰다(대표 2026-12-18)
      if (u.auto || s.rscAuto) {
        if (s.actualMinutes !== (u.minutes ?? 0)) set.actualMinutes = u.minutes ?? 0;
      } else if (Object.keys(set).length || s.actualMinutes == null) recalc.push(s.id);
      const tag = u.auto ? `${RSC_NOTE} · 관제가 출고 때 저절로 완료(작업자 미상)` : `${RSC_NOTE}${u.worker ? ` · 관제 작업자 ${u.worker}` : ""}`;
      if (Object.keys(set).length && !(s.note ?? "").includes(RSC_NOTE)) set.note = [s.note, tag].filter(Boolean).join(" / ");
    } else if (u.reset) {
      // 관제는 대기(아무도 안 잡음): 작업 중·담당을 비운다(대표 2026-12-11). 방금 태블릿에서 시작한 칸은 관제 읽기가 따라올 때까지 둔다
      if (s.startedAt && now.getTime() - s.startedAt.getTime() < RESET_GRACE_MS) continue;
      if (s.startedAt) set.startedAt = null;
      if (s.startedBy) set.startedBy = null;
      if (s.assignee) set.assignee = null;
    } else if (u.follow) {
      // 관제에서 잡은 사람을 따라간다(대표 2026-12-11): 다른 사람이 이어 잡으면 담당·시작도 그 사람으로
      if (s.assignee !== uid) {
        set.assignee = uid;
        set.startedBy = uid;
        if (u.start && !same(s.startedAt, u.start)) set.startedAt = u.start;
      } else if (!s.startedAt && u.start) set.startedAt = u.start;
    } else {
      if (!s.startedAt && u.start) {
        set.startedAt = u.start;
        set.startedBy = uid;
      }
      if (uid && !s.assignee) set.assignee = uid;
    }
    if (!Object.keys(set).length) continue;
    before[s.id] = Object.fromEntries(Object.keys(set).map((k) => [k, (s as Record<string, unknown>)[k] ?? null]));
    if (!s.appRecord && (s.startedAt || s.endedAt || s.assignee)) set.appRecord = { assignee: s.assignee, startedAt: s.startedAt?.toISOString() ?? null, startedBy: s.startedBy, endedAt: s.endedAt?.toISOString() ?? null, endedBy: s.endedBy, actualMinutes: s.actualMinutes, note: s.note, at: now.toISOString() };
    await db.update(workStep).set(set).where(eq(workStep.id, s.id));
    changed.push({ cell: u.rsc, worker: u.worker, auto: u.auto, end: !!u.end, ...(u.reset ? { reset: true } : {}) });
  }
  if (fixes.length) for (const r of await fixRsc(db, car, d, fixes, o, now, f)) changed.push(r);
  // 줄 없는 칸(관제 파츠 이름이 우리와 다를 때 생김) → 요청 짝 또는 어느 칸에도 없는 승인 줄(예전 칸도 고침)
  for (const f of await fillEmptyCells(db, car.woId, car.roId, d, byItem)) changed.push({ lines: f.id, n: f.lineIds.length });
  // 견적 줄이 관제 파츠의 요청과 짜임이 안 맞으면 공장장 알림(대표 2026-12-19 잇기 3번, 줄마다 한 번)
  if (car.status !== "done") await warnPartLines(db, car.woId, car.roId, d, byItem);
  // 관제를 읽을 때마다 진행 중인 차를 계획대로 맞춘다(대표 2026-12-31, 처음 읽기 포함). 모르는 관제 작업 이름이 있거나 관제 칸이 비면 두고,
  // '관제에 없는 우리 칸' 설정을 끄면 앱만 칸을 만들지 않는다. 시작한 칸은 건드리지 않는다
  if (car.status !== "done" && !unknown.length && tasks.length && ptCfg.appOnly) {
    const r = await realignWo(db, car.woId, new Map(tasks.filter((t) => t.partId != null).map((t) => [t.id, t.partId!] as const)));
    if (r) changed.push({ realign: true, ...(r.cells.length ? { added: r.cells } : {}), ...(r.removed.length ? { removed: r.removed } : {}) });
  }
  // 통계·평가 구분(진행만·공통·관제만, 대표 2026-12-07). 구분만 바뀐 것은 기록하지 않는다
  await refreshCellStats(db, car.woId);
  if (recalc.length) await recalcSteps(db, recalc, now);
  // 칸은 모두 끝났는데 지시서가 열려 있으면(관제 밖에서 칸을 채움 등) 여기서 닫는다(대표 2026-12-18 30너3763)
  if (!changed.length) {
    if (car.status !== "done" && steps.length) await completeWorkIfDone(db, { id: car.woId, docNo: car.docNo, repairOrderId: car.roId }, now);
    return 0;
  }
  if (car.status === "planned") await db.update(workOrder).set({ status: "working", updatedAt: now }).where(eq(workOrder.id, car.woId));
  await writeAudit(db, { actorId: null, action: "work.rsc", entityType: "work_order", entityId: car.docNo, before, after: { rscVehicle: d.id, parts: true, backfill: car.status === "done", cells: changed } });
  if (car.status !== "done" && changed.some((c) => c.end || c.drop)) await completeWorkIfDone(db, { id: car.woId, docNo: car.docNo, repairOrderId: car.roId }, now);
  return changed.length;
}

/** 이 수리 건의 상품화 주문이 이미 상품화 완료인가(상태 읽기가 적어 둔 값) */
async function spDoneOf(db: Db, roId: string) {
  const [r] = await db.select({ payload: portalOrder.payload }).from(portalOrder).innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId)).where(and(eq(repairOrder.id, roId), eq(portalOrder.platform, "techbay"))).limit(1);
  return (r?.payload as { live?: { status?: string } } | null)?.live?.status === "completed";
}

/**
 * 진행 중인 차: 관제를 우리 칸에 맞춘다(대표 2026-12-15). 변경(시작 취소·완료 취소·작업자 바꾸기)은 회사 관제 계정으로.
 * 실패해도 우리 칸은 그대로 두고 알림만. 같은 칸 알림은 하루 한 번
 */
async function fixRsc(db: Db, car: Car, d: RscDetail, fixes: { cell: { id: string; part: string | null; process: string; assignee: string | null }; u: { taskId?: number; rsc: string }; act: FixAct; ours?: boolean }[], o: FollowOpts, now: Date, f?: typeof fetch) {
  const out: Record<string, unknown>[] = [];
  const nb = await loadNotifyBasis(db);
  const dones: string[] = [];
  const errs: string[] = [];
  const co = await rscClient(db, f).catch(() => null);
  const { rscWorkerIdOf } = await import("@/modules/repair/tablet-rsc");
  for (const x of fixes) {
    const t = d.tasks.find((y) => y.id === x.u.taskId);
    if (!t) continue;
    let did = "";
    let err = "";
    try {
      if (!co) throw new Error("회사 관제 계정이 없습니다");
      if (x.act.kind === "cancelComplete") {
        await co.cancelComplete(t.partId, t.id);
        if ("alsoStart" in x.act && x.act.alsoStart) await co.cancelStart(t.partId, t.id);
        did = "alsoStart" in x.act && x.act.alsoStart ? "관제 완료·시작 취소" : "관제 완료 취소";
      } else if (x.act.kind === "cancelStart") {
        await co.cancelStart(t.partId, t.id);
        did = "관제 시작 취소";
      } else if (x.act.kind === "reassign" && x.cell.assignee) {
        const wid = await rscWorkerIdOf(db, x.cell.assignee, f);
        if (wid == null) throw new Error("우리 담당의 관제 작업자 번호를 모릅니다");
        await co.reassign(t.partId, t.id, wid);
        did = "관제 작업자를 우리 담당으로";
      }
    } catch (e) {
      err = e instanceof Error ? e.message.slice(0, 120) : String(e);
    }
    if (!did && !err) continue;
    out.push({ fix: x.u.rsc, ...(did ? { did } : {}), ...(err ? { error: err } : {}) });
    // 칸 이름: 관제 작업 이름이 파츠 이름으로 시작하면 파츠 이름을 거듭 쓰지 않는다('앞범퍼 앞범퍼 부품' → '앞범퍼 부품')
    const part = x.cell.part ?? "";
    const label = (part && !x.u.rsc.startsWith(part) ? `${part} ${x.u.rsc}` : x.u.rsc).replace(/\s+/g, " ").trim();
    if (err) errs.push(`${label}(${err})`);
    // 우리 직원이 아닌 관제 계정(테크베이 쪽 입고 이동 등)이 바꾼 것을 되돌린 것은 알리지 않는다(설정 › 알림 기준, 작업 기록에는 남음)
    else if (!(nb.quietRscOutsider && !x.ours)) dones.push(`${label} ${did}`);
  }
  // 알림은 차 한 대에 하루 한 건(대표 2026-12-16 "알림이 너무 많다"): 그 차에서 되돌린 칸을 한 줄로 모은다
  const day = seoulDate(now);
  if (dones.length) {
    const text = `${car.plate} ${dones.join(", ")}: 관제에서만 바뀐 값이라 우리 앱 기준으로 되돌렸습니다. 실제로 한 작업이면 작업자가 우리 앱에서 다시 누르게 해 주세요`;
    for (const r of o.fixTo) await notifyRole(db, r as Role, text, `rsc-fix-${car.woId}-${day}`, `/work/${car.woId}`);
  }
  if (errs.length) {
    const text = `${car.plate} ${errs.join(", ")}: 관제가 우리 앱과 달라 맞추려 했지만 못 했습니다. 관제 작업 보드에서 확인해 주세요`;
    for (const r of o.fixTo) await notifyRole(db, r as Role, text, `rsc-fixerr-${car.woId}-${day}`, `/work/${car.woId}`);
  }
  return out;
}

/** 차 목록을 다시 읽는 간격·같은 상세라도 다시 맞추는 간격(우리 쪽 공정이 바뀐 경우를 놓치지 않게) */
const LIST_AGAIN_MS = 60 * 60_000;
/**
 * 우리 쪽 지문(대표 2026-12-22 "칸이 생길 때 관제랑 맞춰 보고, 관제에 아직 칸이 없으면 늦어도 3분"): 작업 지시서의 견적·공정 칸이 같으면 같다.
 * 관제 상세가 그대로여도 우리 견적·칸이 바뀌었으면(변경 견적 승인으로 칸·줄이 더해짐 등) 그 읽기에서 바로 맞춘다
 */
async function ourSig(db: Db, woId: string) {
  const [w] = await db.select({ est: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId));
  const st = await db
    .select({ id: workStep.id, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, startedAt: workStep.startedAt, endedAt: workStep.endedAt, assignee: workStep.assignee })
    .from(workStep)
    .where(eq(workStep.workOrderId, woId));
  const rows = st.map((x) => [x.id, x.part, x.process, [...x.lineIds].sort(), x.rscTaskId, x.rscLocal, x.startedAt?.getTime() ?? null, x.endedAt?.getTime() ?? null, x.assignee]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash("sha1").update(JSON.stringify([w?.est ?? null, rows])).digest("base64url");
}

/** 관제 상세 지문: 작업·이동·상태가 같으면 같다 */
function sigOf(d: RscDetail, car: Car) {
  const { shapeWarn: _w, ...rest } = d as RscDetail & { shapeWarn?: unknown };
  return createHash("sha1").update(JSON.stringify([rest, car.status, car.mode])).digest("base64url");
}

async function setState(db: Db, st: FollowState) {
  await rscPatch(db, { followState: st }, null);
}

/** 읽기 한 번(차 목록 + 차마다 상세). 실패는 던진다 */
/**
 * 읽기 한 번(차 목록 + 차마다 상세). 목록·로그인·모양 문제는 던진다.
 * 차 한 대 문제는 그 차만 건너뛰고 알린다(대표 2026-12-07 점검 3번: 한 차 때문에 모든 차가 멈추지 않게).
 * 다만 모든 차가 실패하면 관제 쪽 문제로 보고 던진다
 */
async function readCars(db: Db, cars: Car[], o: FollowOpts, now: Date, f?: typeof fetch, manual = false, force = manual, partial = false) {
  const c = await rscClient(db, f, manual);
  // 차 목록은 맞춘 번호가 없는 차가 있을 때, 또는 한 시간에 한 번만 읽는다(바뀐 것만, 대표 2026-12-11)
  const cache = await followCache(db);
  const fresh = !force && cache.listAt && now.getTime() - Date.parse(cache.listAt) < LIST_AGAIN_MS;
  const ids: Record<string, number> = fresh ? { ...(cache.ids ?? {}) } : {};
  const sigs = cache.sig ?? {};
  let listAt = fresh ? cache.listAt! : null;
  let list: { id: number; plate: string }[] | null = null;
  const getList = async () => {
    if (!list) {
      list = await c.allCars();
      listAt = now.toISOString();
    }
    return list;
  };
  const nextSig: Record<string, { s: string; at: string; o?: string }> = {};
  // 관제도 우리 칸도 그대로일 때 다시 맞추는 간격(설정 › 테크베이 › 동기화 시간, 0 = 그대로면 다시 맞추지 않음)
  const againMs = (await loadSync(db)).again * 60_000;
  let skipped = 0;
  const userOf = await nameMap(db, o);
  let steps = 0;
  let logs = 0;
  let found = 0;
  const released: string[] = [];
  const missing: Car[] = [];
  const failedCars: { car: Car; msg: string }[] = [];
  const warn = new Set<string>();
  const roTimes = await roTimesByPlate(db, [...new Set(cars.map((x) => x.plate))]);
  for (const car of cars) {
    try {
      const d = await withCarLock(car.woId, async () => {
        const d = await detailOf(c, getList, car, roTimes.get(normalizePlate(car.plate)) ?? [], ids[car.woId]);
        if (!d) return null;
        ids[car.woId] = d.id;
        d.shapeWarn?.forEach((w) => warn.add(w));
        // 관제 상세도 우리 견적·칸도 지난번과 같고 다시 맞추기 간격 안이면 우리 쪽은 다시 맞추지 않는다(바뀐 것만, 대표 2026-12-11).
        // 어느 한쪽이라도 바뀌었으면 바로 맞춘다(대표 2026-12-22: 변경 견적으로 생긴 칸이 30분 동안 관제와 안 맞춰짐)
        const s = sigOf(d, car);
        const was = sigs[car.woId];
        const mine = await ourSig(db, car.woId);
        if (!force && was?.s === s && was.o === mine && (againMs <= 0 || now.getTime() - Date.parse(was.at) < againMs)) {
          nextSig[car.woId] = was;
          skipped++;
          return d;
        }
        logs += await saveLogs(db, d, car.roId);
        // 예전 공정 방식 지시서도 요청 항목 짝은 남긴다(파츠×작업은 applyCarParts 안에서)
        if (car.mode !== "parts") await pairRscItems(db, car.roId, d);
        steps += await applyCar(db, car, d, o, userOf, now, f);
        // 맞춘 뒤의 우리 칸을 지문으로(맞추기가 바꾼 칸 때문에 다음 읽기에서 또 맞추지 않게)
        nextSig[car.woId] = { s, at: now.toISOString(), o: await ourSig(db, car.woId) };
        return d;
      });
      if (!d) {
        if (!currentOut(car.partsOut)) missing.push(car);
        continue;
      }
      found++;
      if (d.status === "출고") released.push(car.woId);
    } catch (e) {
      // 로그인 멈춤·모양 바뀜은 모든 차에 같은 문제다
      if (e instanceof RscShapeError || e instanceof RscLoginBlocked) throw e;
      failedCars.push({ car, msg: e instanceof RscError ? e.message : e instanceof Error ? e.message.slice(0, 120) : "읽지 못함" });
    }
  }
  if (failedCars.length && failedCars.length === cars.length) throw failedCars[0].msg ? new RscError(failedCars[0].msg) : new RscError("관제 차를 하나도 읽지 못했습니다");
  // 상세에 작업자·생긴 때 칸이 없어짐(공정은 맞춤): 대표에게 하루 한 번
  if (warn.size) await notifyRole(db, "owner", `관제 차 상세에 ${[...warn].join(", ")} 칸이 없습니다(관제가 바뀌었을 수 있음). 공정은 계속 맞추지만 작업자·생긴 때를 모릅니다`, `rsc-shape-warn-${now.toISOString().slice(0, 10)}`, "/settings/techbay?tab=rsc");
  await noteMissing(db, cars, missing, failedCars, o, now);
  // 지금 따라가는 차 것만 남긴다
  const keep = new Set(cars.map((x) => x.woId));
  // 빠른 확인(일부 차만 읽음)은 다른 차의 맞춘 번호·지문을 지우지 않고 덧붙인다
  const nextCache: FollowCache = partial
    ? { listAt: listAt ?? cache.listAt, ids: { ...(cache.ids ?? {}), ...ids }, sig: { ...(cache.sig ?? {}), ...nextSig } }
    : { listAt: listAt ?? undefined, ids: Object.fromEntries(Object.entries(ids).filter(([k]) => keep.has(k))), sig: nextSig };
  if (JSON.stringify(nextCache) !== JSON.stringify(cache)) await rscPatch(db, { followCache: nextCache }, null);
  return { found, steps, logs, released, skipped };
}

/** 같은 작업 지시서를 자동 읽기와 '지금 읽기'가 동시에 고치지 않게(같은 칸이 두 번 생기는 것 막기, 점검 10번) */
const carLocks = new Map<string, Promise<unknown>>();
async function withCarLock<T>(woId: string, fn: () => Promise<T>): Promise<T> {
  const prev = carLocks.get(woId) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  carLocks.set(woId, run);
  try {
    return await run;
  } finally {
    if (carLocks.get(woId) === run) carLocks.delete(woId);
  }
}

/**
 * 관제에서 못 찾은 차·못 읽은 차(대표 2026-12-07 점검 2·3번): 처음 못 찾은 때를 남기고, 정한 시간(설정 '자동 배정으로 돌아가는 시간')이
 * 지나면 공장장에게 한 번 알리고 그 차만 우리 앱 방식(작업자가 칸을 잡음)으로 돌린다. 다시 찾으면 지운다.
 * 끝난 지시서(출고 뒤 꼬리 읽기·소급)는 알리지 않는다
 */
async function noteMissing(db: Db, cars: Car[], missing: Car[], failedCars: { car: Car; msg: string }[], o: FollowOpts, now: Date) {
  const before = await followMissing(db);
  const next: Record<string, MissingCar> = {};
  const open = (c: Car) => c.status !== "done";
  const mark = async (car: Car, why: string) => {
    const was = before[car.roId];
    const m: MissingCar = { since: was?.since ?? now.toISOString(), why, docNo: car.docNo, plate: car.plate, ...(was?.alerted ? { alerted: was.alerted } : {}) };
    if (!m.alerted && now.getTime() - Date.parse(m.since) >= o.fallbackHours * 3600_000) {
      m.alerted = now.toISOString();
      await notifyRole(db, "plant_manager", `${car.docNo} ${car.plate}: ${why} ${o.fallbackHours}시간이 지나 이 차는 우리 앱 방식(작업자가 칸을 잡음)으로 돌렸습니다. 관제에 이 차가 있는지(번호판·입고 작업지시) 확인하세요`, `rsc-missing-${car.roId}`, `/work/${car.woId}`);
    }
    next[car.roId] = m;
  };
  for (const car of missing.filter(open)) await mark(car, "관제에서 이 차를 찾지 못했습니다.");
  for (const { car, msg } of failedCars.filter((x) => open(x.car))) await mark(car, `관제에서 이 차를 읽지 못했습니다(${msg.slice(0, 60)}).`);
  // 이번에 읽은 차 가운데 찾은 차는 지우고, 이번에 안 읽은 차(다른 작업 지시서)의 기록은 그대로 둔다
  const read = new Set(cars.map((c) => c.roId));
  for (const [roId, m] of Object.entries(before)) if (!read.has(roId)) next[roId] = m;
  if (JSON.stringify(next) !== JSON.stringify(before)) await rscPatch(db, { followMissing: next }, null);
}

async function ok(db: Db, before: FollowState, now: Date) {
  await setState(db, { lastTry: now.toISOString(), lastOk: now.toISOString(), fails: 0, lastError: null, alertedAt: null, shape: null });
  if (before.alertedAt) await notifyRole(db, "plant_manager", "테크베이 관제를 다시 읽습니다. 관제 차 공정은 관제 기록을 따라갑니다", `rsc-follow-ok-${now.toISOString().slice(0, 13)}`, "/work");
}

async function failed(db: Db, before: FollowState, e: unknown, now: Date) {
  const msg = e instanceof RscError ? e.message : "관제시스템을 읽다가 문제가 생겼습니다";
  const fails = (before.fails ?? 0) + 1;
  // 모양 바뀜·로그인 멈춤(대표 2026-12-07 "예고 없는 업데이트"): 기다리지 않고 바로 알리고, 테크베이 차는 바로 우리 앱 방식으로(followActive)
  const hard = e instanceof RscShapeError || e instanceof RscLoginBlocked;
  const st: FollowState = { ...before, lastTry: now.toISOString(), fails, lastError: `${now.toISOString()} ${msg}`, shape: hard ? msg : null };
  if (hard && !before.shape) {
    st.alertedAt = now.toISOString();
    const title = `테크베이 관제 읽기를 멈췄습니다: ${msg}. 관제 차는 지금부터 우리 앱 방식(작업자가 칸을 잡음)으로 진행하고, 관제에는 평소대로 입력하세요. ? 도움말 '막혔을 때'를 보세요`;
    for (const role of ["plant_manager", "owner"] as const) await notifyRole(db, role, title, `rsc-follow-stop-${now.toISOString().slice(0, 10)}-${role}`, "/settings/techbay?tab=rsc");
  } else if (fails >= (await alertAfter(db)) && !before.alertedAt) {
    st.alertedAt = now.toISOString();
    const last = before.lastOk ? seoulDateTime(new Date(before.lastOk)) : "없음";
    const o = await followOpts(db);
    const title = `테크베이 관제를 못 읽고 있습니다(마지막 성공 ${last}): ${msg}. 관제 차 공정은 공장장이 직접 끝낼 수 있고, ${o.fallbackHours}시간 넘게 못 읽으면 자동 배정으로 돌아갑니다`;
    for (const role of ["plant_manager", "owner"] as const) await notifyRole(db, role, title, `rsc-follow-fail-${st.alertedAt}-${role}`, "/settings/techbay?tab=rsc");
  }
  await setState(db, st);
  return msg;
}

/** 미니 PC 1분 보고마다: 정한 간격이 되었고 공정이 남은 테크베이 차가 있으면 관제를 읽는다 */
export async function rscFollowTick(db: Db, now = new Date(), f?: typeof fetch) {
  const o = await followOpts(db);
  const info = await rscInfo(db);
  if (!o.on || !info.username || !info.hasPassword) return;
  const st = await followState(db);
  // 간격은 설정 › 테크베이 › 동기화 시간(근무 시간·쉬는 시간, 실패가 이어지면 늘림, 대표 2026-12-11)
  const t = await loadSync(db);
  if (!isDue(t, "rsc", await workNow(db, t, now), st.lastTry, st.fails ?? 0, now)) return;
  // 끝난 지시서 소급(대표 2026-12-05 "이미 끝낸 공정과 끝난 작업 지시서도 소급"): 지시서마다 한 번, 한 번에 10건씩.
  // 작업이 끝난 지 TAIL_DAYS 안인 지시서는 관제 출고가 확인될 때까지 매번 읽어 칸을 채운다(대표 2026-12-05 "사후에 데이터 채움")
  const backfilled = await followBackfilled(db);
  const done = await openCars(db, undefined, true);
  const tailFrom = now.getTime() - ((await loadPolicy(db))["techbay.follow_tail_days"] ?? TAIL_DAYS) * 86400_000;
  const tail = done.filter((c) => c.completedAt && c.completedAt.getTime() >= tailFrom && !backfilled[c.woId]?.startsWith("rel:"));
  const old = done.filter((c) => !backfilled[c.woId] && !tail.includes(c)).slice(0, 10);
  const cars = [...(await openCars(db)), ...tail, ...old];
  if (cars.length) {
    await setState(db, { ...st, lastTry: now.toISOString() });
    try {
      const r = await readCars(db, cars, o, now, f);
      await ok(db, st, now);
      const rel = r.released.filter((id) => done.some((c) => c.woId === id));
      if (old.length || rel.length) await rscPatch(db, { followBackfilled: { ...backfilled, ...Object.fromEntries(old.map((c) => [c.woId, now.toISOString()])), ...Object.fromEntries(rel.map((id) => [id, `rel:${now.toISOString()}`])) } }, null);
    } catch (e) {
      await failed(db, st, e, now);
    }
  } else await setState(db, { ...st, lastTry: now.toISOString() });
  // 결과보고서 사진(대표 2026-12-07): 요청 줄별 공정에 놓고, 보관 기간이 지난 원본은 줄인다(result-photos.ts).
  // 새 사진 받기는 상품화 상태 읽기 뒤로 옮김(점검 ④, service.ts techbayStateTick)
  if (o.photos) {
    await placeOldPhotos(db, now).catch(() => {});
    // 이미 받은 사진의 찍은 시각 되찾기(대표 2026-12-09)
    await fillPhotoTimes(db, now, f, 10).catch(() => {});
  }
  await shrinkOldPhotos(db, now, o).catch(() => {});
}

/**
 * 빠른 확인(대표 2026-12-12, fast-sync.ts)이 관제 작업 보드에서 바뀐 차를 찾았을 때: 그 관제 차와 짝인 우리 차만 읽는다.
 * 짝(맞춘 관제 차 번호)이 아직 없는 차는 번호판이 같으면 읽는다. 읽을 차가 없으면 관제에 묻지 않는다
 */
export async function rscFollowCars(db: Db, rscIds: number[], plates: string[], now = new Date(), f?: typeof fetch) {
  const o = await followOpts(db);
  if (!o.on || (!rscIds.length && !plates.length)) return { read: 0, steps: 0 };
  const cache = await followCache(db);
  const known = cache.ids ?? {};
  const want = new Set(rscIds);
  const keys = new Set(plates.map(normalizePlate).filter(Boolean));
  const cars = (await openCars(db)).filter((c) => (known[c.woId] ? want.has(known[c.woId]) : keys.has(normalizePlate(c.plate))));
  if (!cars.length) return { read: 0, steps: 0 };
  const r = await readCars(db, cars, o, now, f, false, false, true);
  return { read: cars.length, steps: r.steps, ro: [...new Set(cars.map((c) => c.roId))] };
}

/**
 * 차 한 대만 관제를 바로 읽어 공정 칸을 맞춘다(대표 2026-12-15 상품화 완료 창 열 때·보내기 직전, 공정 칸에서 관제로 보내기 전).
 * 관제 따라가기가 꺼졌거나 회사 계정이 없거나 진행 중인 테크베이 차가 아니면 null. 못 읽으면 error
 */
export async function rscSyncRo(db: Db, roId: string, now = new Date(), f?: typeof fetch, force = false): Promise<{ ok: boolean; found?: boolean; error?: string } | null> {
  const o = await followOpts(db);
  if (!o.on) return null;
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) return null;
  const cars = (await openCars(db)).filter((c) => c.roId === roId);
  if (!cars.length) return null;
  try {
    const r = await readCars(db, cars, o, now, f, false, force, true);
    return { ok: true, found: !!r.found };
  } catch (e) {
    return { ok: false, error: e instanceof RscError ? e.message : "관제를 읽지 못했습니다" };
  }
}

/** 공정이 남은 테크베이 차가 있나(빠른 확인은 진행 중인 차가 있을 때만) */
export async function rscHasOpen(db: Db) {
  return (await openCars(db)).length > 0;
}

/** 작업 지시서 '관제에서 지금 읽기'(공장장·대표) */
export async function rscFollowNow(db: Db, actor: Actor, woId: string, now = new Date(), f?: typeof fetch) {
  if (!can(actor, "work.assign")) throw new UserError("관제에서 읽기는 공장장(또는 대표)이 합니다");
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) throw new UserError("설정 › 테크베이 › 관제시스템에 관제 계정을 먼저 넣어 주세요");
  // woId 없으면 진행 중인 테크베이 차 모두(작업 공정 화면 '관제 못 읽음' 줄, 대표 2026-12-11)
  const cars = await openCars(db, woId || undefined);
  if (!cars.length) throw new UserError(woId ? "테크베이 차의 작업 지시서가 아닙니다" : "진행 중인 테크베이 차가 없습니다");
  const o = await followOpts(db);
  const st = await followState(db);
  try {
    const r = await readCars(db, cars, o, now, f, false, true);
    await ok(db, st, now);
    if (!r.found) return "관제에서 이 차를 찾지 못했습니다(번호판·입고 날짜 확인). 공정은 그대로 둡니다";
    return r.steps ? `관제 기록으로 공정 ${r.steps}개를 진행했습니다` : "관제를 읽었습니다. 새로 진행할 공정은 없습니다";
  } catch (e) {
    throw new UserError(await failed(db, st, e, now));
  }
}

/** 관제 따라가기 상태(작업 현황·지시서 알림 줄): 못 읽는 중이면 마지막 성공 시각 */
export async function rscFollowBanner(db: Db) {
  const o = await followOpts(db);
  const info = await rscInfo(db);
  if (!o.on || !info.username || !info.hasPassword) return null;
  const st = await followState(db);
  if ((st.fails ?? 0) < (await alertAfter(db))) return null;
  return { lastOk: st.lastOk ?? null, error: st.lastError ?? null, fallbackHours: o.fallbackHours };
}

/** 이 수리 건에 쌓인 관제 기록 수(작업 지시서 표시용) */
export async function rscLogCount(db: Db, roId: string) {
  return (await db.select({ id: rscLog.id }).from(rscLog).where(eq(rscLog.repairOrderId, roId))).length;
}

/** 설정 화면 값: 따라가기 기준·지금 상태·관제에서 본 작업자 이름(이름 연결용)·직원 목록 */
export async function rscFollowInfo(db: Db) {
  const [o, st] = await Promise.all([followOpts(db), followState(db)]);
  const workers = await db.selectDistinct({ name: rscLog.worker }).from(rscLog).where(and(eq(rscLog.auto, false), eq(rscLog.kind, "task")));
  const users = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.active, true));
  const logs = (await db.select({ id: rscLog.id }).from(rscLog)).length;
  const restorable = await rscRestorable(db);
  return { restorable, opts: o, state: st, workers: [...new Set([...workers.map((w) => w.name).filter((x): x is string => !!x), ...Object.keys(o.names)])].sort(), users: users.sort((a, b) => a.name.localeCompare(b.name)), logs };
}

/** 설정 저장(대표). 대응표: 관제 작업 이름 → 우리 공정(재작업 빼고), 이름 연결: 관제 이름 → 직원 */
export async function rscFollowSettings(db: Db, actor: Actor, input: Omit<FollowOpts, "every" | "appBasis" | "fillDone" | "skipAuto" | "fixTo" | "fixAhead"> & Partial<Pick<FollowOpts, "appBasis" | "fillDone" | "skipAuto" | "fixTo" | "fixAhead">>) {
  if (!can(actor, "settings.edit")) throw new UserError("관제 따라가기 기준은 대표가 정합니다");
  if (!Number.isInteger(input.fallbackHours) || input.fallbackHours < 1 || input.fallbackHours > 24) throw new UserError("자동 배정으로 돌아가는 시간은 1~24시간입니다");
  if (!Number.isInteger(input.photoEdge) || input.photoEdge < 1200 || input.photoEdge > 4000) throw new UserError("사진 줄이는 크기는 1200~4000칸입니다");
  if (!Number.isInteger(input.photoKeepMonths) || input.photoKeepMonths < 0 || input.photoKeepMonths > 24) throw new UserError("원본 보관 기간은 0~24개월입니다");
  if (!Number.isInteger(input.photoMargin) || input.photoMargin < 0 || input.photoMargin > 120) throw new UserError("사진을 작업에 넣는 여유 시간은 0~120분입니다");
  if (!Number.isInteger(input.photoBurst) || input.photoBurst < 0 || input.photoBurst > 30) throw new UserError("함께 누름으로 보는 시간은 0~30분입니다");
  if (!Number.isInteger(input.photoAfter) || input.photoAfter < 0 || input.photoAfter > 180) throw new UserError("사진 뒤 칸 시작으로 보는 시간은 0~180분입니다");
  if (!Number.isInteger(input.photoBefore) || input.photoBefore < 0 || input.photoBefore > 60) throw new UserError("작업 전 사진으로 보는 시간은 0~60분입니다");
  const { isProcess } = await import("@/modules/repair/work-rules");
  const map: Record<string, string[]> = {};
  for (const [k, ps] of Object.entries(input.map)) {
    const name = k.trim();
    if (!name) continue;
    map[name] = [...new Set(ps.filter((p) => isProcess(p) && p !== "rework"))];
  }
  const users = new Set((await db.select({ id: appUser.id }).from(appUser)).map((u) => u.id));
  const names = Object.fromEntries(Object.entries(input.names).filter(([k, v]) => k.trim() && users.has(v)));
  const before = await followOpts(db);
  const next: FollowOpts = { on: input.on, every: (await followOpts(db)).every, fallbackHours: input.fallbackHours, photos: input.photos, photoEdge: input.photoEdge, photoKeepMonths: input.photoKeepMonths, photoMargin: input.photoMargin, photoBurst: input.photoBurst, photoBefore: input.photoBefore, photoAfter: input.photoAfter, map, names, appBasis: input.appBasis ?? true, fillDone: input.fillDone ?? true, skipAuto: input.skipAuto ?? true, fixTo: (input.fixTo ?? ["plant_manager"]).filter((r) => ["owner", "plant_manager"].includes(r)), fixAhead: input.fixAhead ?? false };
  await rscPatch(db, { follow: next }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "rsc.follow_settings", entityType: "app_config", entityId: "techbay-rsc", before, after: next });
}

/**
 * 관제 반영 되돌리기(대표 2026-12-05 "문제가 생겼을 때 원래값을 복원할 백업"): 관제 따라가기를 끄고,
 * 관제 값으로 바꾼 공정을 남겨 둔 우리 앱 원래 값으로 되돌린다. 그 때문에 끝났던 지시서는 다시 작업 중으로,
 * 최종 검사를 아직 시작하지 않은 수리 건은 작업 중으로 돌린다. 쌓인 관제 기록(rsc_log)은 지우지 않는다
 */
export async function rscFollowRestore(db: Db, actor: Actor, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("관제 반영 되돌리기는 대표가 합니다");
  const o = await followOpts(db);
  await rscPatch(db, { follow: { ...o, on: false }, followBackfilled: {} }, actor.id);
  const rows = await db.select().from(workStep).where(isNotNull(workStep.appRecord));
  const wos = new Set<string>();
  for (const s of rows) {
    const r = s.appRecord!;
    const d = (v: string | null) => (v ? new Date(v) : null);
    await db.update(workStep).set({ assignee: r.assignee, startedAt: d(r.startedAt), startedBy: r.startedBy ?? null, endedAt: d(r.endedAt), endedBy: r.endedBy, actualMinutes: r.actualMinutes, note: r.note ?? null, appRecord: null }).where(eq(workStep.id, s.id));
    wos.add(s.workOrderId);
  }
  let reopened = 0;
  for (const id of wos) {
    const steps = await db.select({ startedAt: workStep.startedAt, endedAt: workStep.endedAt }).from(workStep).where(eq(workStep.workOrderId, id));
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, id));
    if (!w) continue;
    const left = steps.some((x) => !x.endedAt);
    const status = !left ? w.status : steps.some((x) => x.startedAt) ? "working" : "planned";
    if (status === w.status) continue;
    await db.update(workOrder).set({ status, completedAt: left ? null : w.completedAt, updatedAt: now }).where(eq(workOrder.id, id));
    if (w.status === "done" && left) {
      reopened++;
      const [ins] = await db.select({ id: inspection.id }).from(inspection).where(eq(inspection.repairOrderId, w.repairOrderId)).limit(1);
      if (!ins) await db.update(repairOrder).set({ status: "working", updatedAt: now }).where(and(eq(repairOrder.id, w.repairOrderId), eq(repairOrder.status, "inspecting")));
    }
  }
  await writeAudit(db, { actorId: actor.id, action: "work.rsc_restore", entityType: "app_config", entityId: "techbay-rsc", after: { steps: rows.length, workOrders: wos.size, reopened } });
  return `관제 따라가기를 끄고 공정 ${rows.length}개(작업 지시서 ${wos.size}건)를 원래 값으로 되돌렸습니다${reopened ? `. 다시 작업 중이 된 지시서 ${reopened}건` : ""}`;
}

/** 되돌릴 수 있는 공정 수(설정 화면) */
export async function rscRestorable(db: Db) {
  return (await db.select({ id: workStep.id }).from(workStep).where(isNotNull(workStep.appRecord))).length;
}

/**
 * 출고 화면 알림(대표 2026-12-05 "출고를 막지 말고 사후에 데이터 채움"): 테크베이 차면 관제에 아직 남은 작업.
 * 막지 않는다. 못 읽으면 error 로 알리고, 출고 뒤에도 관제 출고가 확인될 때까지 계속 읽어 칸을 채운다
 */
export async function rscLeftOf(db: Db, roId: string, f?: typeof fetch): Promise<{ left: string[]; error?: string } | null> {
  if (!(await techbayRoIds(db, [roId])).has(roId)) return null;
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) return null;
  const [car] = await db
    .select({ woId: workOrder.id, docNo: workOrder.docNo, status: workOrder.status, roId: repairOrder.id, plate: vehicle.plateNo, roAt: repairOrder.createdAt, mode: workOrder.mode, completedAt: workOrder.completedAt, partsOut: repairOrder.partsOut })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(eq(repairOrder.id, roId))
    .orderBy(desc(workOrder.createdAt))
    .limit(1);
  if (!car) return null;
  try {
    const c = await rscClient(db, f);
    const d = await detailOf(c, () => c.allCars(), car, (await roTimesByPlate(db, [car.plate])).get(normalizePlate(car.plate)) ?? [], (await followCache(db)).ids?.[car.woId]);
    if (!d) return { left: [], error: "관제에서 이 차를 찾지 못했습니다" };
    const left = d.tasks.filter((t) => !t.completedAt && t.status !== "완료").map((t) => `${t.partName} ${t.name}`);
    return { left };
  } catch (e) {
    return { left: [], error: e instanceof RscError ? e.message : "관제를 읽지 못했습니다" };
  }
}
