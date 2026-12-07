// 테크베이 관제를 읽어 우리 공정을 진행(대표 2026-12-05 "관제를 읽어들여 우리 공정을 진행", "관제는 읽기만").
// - 정한 간격(처음 10분)마다 공정이 남은 테크베이 차를 관제에서 찾아 작업 기록·이동 기록을 rsc_log 에 쌓고,
//   대응표(설정)에 따라 우리 공정의 시작·끝·담당을 채운다. 우리 앱에서 이미 끝낸 공정은 건드리지 않는다.
// - 관제를 두 번 넘게 잇달아 못 읽으면 공장장·대표에게 알리고, 정한 시간이 지나면 관제 차도 자동 배정으로 돌아간다(rsc-follow-state).
// - 상품화 완료 뒤에는 상품화 앱 결과보고서 사진을 받아 작업 사진으로 둔다(관제에는 사진이 없음).
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, inspection, portalOrder, repairOrder, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { normalizePlate } from "@/modules/customer/rules";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDateTime } from "@/modules/platform/time";
import { IMAGE_TYPES, sniffImage, storeFile } from "@/modules/platform/storage";
import { completeWorkIfDone } from "@/modules/repair/work";
import { RscError, RscLoginBlocked, RscShapeError, type RscDetail } from "./rsc";
import { pickRscCar, planFollow, type FollowStep } from "./rsc-follow-rules";
import { OLD_TO_NEW, planFollowParts, RSC_TASK_KEY } from "@/modules/repair/parts-task";
import { followBackfilled, followMissing, followOpts, followState, techbayRoIds, type FollowOpts, type FollowState, type MissingCar } from "./rsc-follow-state";
import { rscClient, rscInfo, rscPatch } from "./rsc-service";
import { refreshCellStats } from "@/modules/repair/parts-task-store";
import { currentOut, lastOutAt, type PartsOut } from "@/modules/repair/parts-out-rules";
import { fillEmptyCells, linesForRscPart, pairRscItems } from "./rsc-pair";

type Actor = { id: string; roles: Role[] };
export const RSC_NOTE = "관제에서 가져옴 · 자주 검사 기록 없음";
/** 이만큼 잇달아 못 읽으면 알린다 */
const ALERT_AFTER = 2;

type Car = { woId: string; docNo: string; status: string; roId: string; plate: string; roAt: Date; mode: string; completedAt: Date | null; partsOut: PartsOut[] };
/** 출고(작업 끝) 뒤에도 관제 출고가 확인될 때까지 이만큼 더 읽어 칸을 채운다(대표 2026-12-05 "출고를 막지 말고 사후에 데이터 채움") */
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
async function detailOf(c: Awaited<ReturnType<typeof rscClient>>, list: { id: number; plate: string }[], car: Car, otherRoAts: Date[] = []) {
  // 부품대기로 나가 있는 동안은 관제를 따르지 않는다(앞 관제 차의 '출고되어 자동완료'가 남은 공정을 끝내지 않게, 대표 2026-12-07)
  if (currentOut(car.partsOut)) return null;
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

const same = (x: Date | null, y: Date | null | undefined) => (!x && !y) || (!!x && !!y && Math.abs(x.getTime() - y.getTime()) < 60_000);

/**
 * 관제 상세 하나를 우리 공정에 반영. 바뀐 공정 수.
 * 이미 끝낸 공정·끝난 지시서도 관제 값으로 소급하고(대표 2026-12-05), 공정마다 바뀌기 전·후를 변경 기록(감사 로그 work.rsc)에 남긴다.
 * 수리 건 단계·최종 검사는 건드리지 않는다. 끝난 지시서는 다시 '작업 중'으로 돌리지 않는다
 */
async function applyCar(db: Db, car: Car, d: RscDetail, o: FollowOpts, userOf: (n: string | null) => string | null, now: Date) {
  if (car.mode === "parts") return applyCarParts(db, car, d, userOf, now, o);
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, car.woId));
  const fs: FollowStep[] = steps.map((s) => ({ id: s.id, process: s.process, seq: s.seq, stdMinutes: s.stdMinutes, startedAt: s.startedAt, endedAt: s.endedAt, assignee: s.assignee }));
  const ups = planFollow(fs, d, o.map);
  const changed: { step: string; rsc: string[]; worker: string | null; end: boolean; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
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
      if (s.actualMinutes !== (u.minutes ?? 0)) set.actualMinutes = u.minutes ?? 0;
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
  if (!changed.length) return 0;
  if (car.status === "planned") await db.update(workOrder).set({ status: "working", updatedAt: now }).where(eq(workOrder.id, car.woId));
  await writeAudit(db, { actorId: null, action: "work.rsc", entityType: "work_order", entityId: car.docNo, before: Object.fromEntries(changed.map((c) => [c.step, c.before])), after: { rscVehicle: d.id, backfill: car.status === "done", steps: changed.map((c) => ({ step: c.step, rsc: c.rsc, worker: c.worker, end: c.end, ...c.after })) } });
  if (car.status !== "done" && changed.some((c) => c.end)) await completeWorkIfDone(db, { id: car.woId, docNo: car.docNo, repairOrderId: car.roId }, now);
  return changed.length;
}

/**
 * 관제 작업 이름 → 파츠×작업이 아는 이름(RSC_TASK_KEY). 모르는 이름은 설정 대응표(관제 이름 → 우리 공정)로 찾아 바꾼다.
 * 그래도 모르면 unknown 에 남긴다(그 작업은 따라가지 않음)
 */
export function canonTasks<T extends { name: string }>(tasks: T[], map: Record<string, string[]>) {
  const unknown: string[] = [];
  const out = tasks.map((t) => {
    if (RSC_TASK_KEY[t.name]) return t;
    const p = (map[t.name] ?? []).map((x) => OLD_TO_NEW[x]).find(Boolean);
    const key = p ? Object.keys(RSC_TASK_KEY).find((k) => RSC_TASK_KEY[k] === p) : undefined;
    if (key) return { ...t, name: key };
    if (!(t.name in map) && !unknown.includes(t.name)) unknown.push(t.name);
    return t;
  });
  return { tasks: out, unknown };
}

/**
 * 파츠×작업 지시서(대표 2026-12-05): 관제 칸과 1:1. 관제에만 있는 칸은 더하고, 관제에 없는 우리 파츠 칸(시작 전)은 뺀다.
 * 관제가 출고 때 저절로 완료한 칸은 작업자 미상(rscAuto, 평가에서 뺌). 공장장이 일괄로 끝낸 칸도 관제 값으로 다시 채운다
 */
async function applyCarParts(db: Db, car: Car, d: RscDetail, userOf: (n: string | null) => string | null, now: Date, o: FollowOpts) {
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, car.woId));
  // 관제 작업 이름이 바뀌어도 설정 › 테크베이 › 관제 따라가기 대응표에 새 이름을 적으면 따라간다(대표 2026-12-07 "예고 없는 업데이트")
  const { tasks, unknown } = canonTasks(d.tasks, o.map);
  const plan = planFollowParts(
    steps.map((s) => ({ id: s.id, process: s.process, part: s.part, startedAt: s.startedAt, endedAt: s.endedAt, assignee: s.assignee, rscTaskId: s.rscTaskId })),
    tasks,
    d.events,
  );
  const { ups, links } = plan;
  // 모르는 작업 이름이 있으면 우리 칸을 지우지 않는다(관제가 이름을 바꿨을 수 있음). 대표에게 한 번 알린다
  const drops = unknown.length ? [] : plan.drops;
  for (const n of unknown) await notifyRole(db, "owner", `관제에 모르는 작업 이름 '${n}'이 있습니다(관제가 바뀌었을 수 있음). 설정 › 테크베이 › 관제 따라가기 대응표에 이 이름을 우리 공정과 이어 주세요. 그때까지 이 작업은 따라가지 않습니다`, `rsc-unknown-task-${n}`.slice(0, 180), "/settings/techbay?tab=rsc");
  // 번호 사슬(대표 2026-12-06): 상품화 ↔ 관제 요청 항목 짝(처음 한 번 글로), 짝지은 칸에 관제 작업 번호 저장
  const byItem = await pairRscItems(db, car.roId, d);
  for (const l of links) await db.update(workStep).set({ rscTaskId: l.taskId }).where(eq(workStep.id, l.cellId));
  const changed: Record<string, unknown>[] = [];
  const before: Record<string, unknown> = {};
  let seq = Math.max(0, ...steps.map((s) => s.seq));
  for (const id of drops) {
    const s = steps.find((x) => x.id === id)!;
    await db.delete(workStep).where(eq(workStep.id, id));
    changed.push({ drop: `${s.part} ${s.process}` });
  }
  for (const u of ups) {
    let s = u.id ? steps.find((x) => x.id === u.id) : undefined;
    if (!s) {
      // 관제에만 있는 칸: 그 관제 파츠가 맡은 요청(요N)의 견적 줄, 짝이 없으면(딸린 파츠) 같은 파츠 이름의 견적 줄을 이어 받는다
      const byReq = u.partId != null ? await linesForRscPart(db, car.woId, car.roId, d.partItems?.[u.partId], byItem) : null;
      const lineIds = byReq ?? [...new Set(steps.filter((x) => x.part === u.part).flatMap((x) => x.lineIds))];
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
    const set: Partial<typeof workStep.$inferInsert> = {};
    if (u.end) {
      const start = u.start ?? u.end;
      if (!same(s.startedAt, start)) set.startedAt = start;
      if (!same(s.endedAt, u.end)) set.endedAt = u.end;
      if (uid && s.assignee !== uid) set.assignee = uid;
      if (uid && s.endedBy !== uid) set.endedBy = uid;
      if (u.auto && !s.rscAuto) set.rscAuto = true;
      if (s.actualMinutes !== (u.minutes ?? 0)) set.actualMinutes = u.minutes ?? 0;
      const tag = u.auto ? `${RSC_NOTE} · 관제가 출고 때 저절로 완료(작업자 미상)` : `${RSC_NOTE}${u.worker ? ` · 관제 작업자 ${u.worker}` : ""}`;
      if (Object.keys(set).length && !(s.note ?? "").includes(RSC_NOTE)) set.note = [s.note, tag].filter(Boolean).join(" / ");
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
    changed.push({ cell: u.rsc, worker: u.worker, auto: u.auto, end: !!u.end });
  }
  // 줄 없는 칸(관제 파츠 이름이 우리와 다를 때 생김) → 요청 짝 또는 어느 칸에도 없는 승인 줄(예전 칸도 고침)
  for (const f of await fillEmptyCells(db, car.woId, car.roId, d, byItem)) changed.push({ lines: f.id, n: f.lineIds.length });
  // 통계·평가 구분(진행만·공통·관제만, 대표 2026-12-07). 구분만 바뀐 것은 기록하지 않는다
  await refreshCellStats(db, car.woId);
  if (!changed.length) return 0;
  if (car.status === "planned") await db.update(workOrder).set({ status: "working", updatedAt: now }).where(eq(workOrder.id, car.woId));
  await writeAudit(db, { actorId: null, action: "work.rsc", entityType: "work_order", entityId: car.docNo, before, after: { rscVehicle: d.id, parts: true, backfill: car.status === "done", cells: changed } });
  if (car.status !== "done" && changed.some((c) => c.end || c.drop)) await completeWorkIfDone(db, { id: car.woId, docNo: car.docNo, repairOrderId: car.roId }, now);
  return changed.length;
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
async function readCars(db: Db, cars: Car[], o: FollowOpts, now: Date, f?: typeof fetch, manual = false) {
  const c = await rscClient(db, f, manual);
  const list = await c.allCars();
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
        const d = await detailOf(c, list, car, roTimes.get(normalizePlate(car.plate)) ?? []);
        if (!d) return null;
        d.shapeWarn?.forEach((w) => warn.add(w));
        logs += await saveLogs(db, d, car.roId);
        // 예전 공정 방식 지시서도 요청 항목 짝은 남긴다(파츠×작업은 applyCarParts 안에서)
        if (car.mode !== "parts") await pairRscItems(db, car.roId, d);
        steps += await applyCar(db, car, d, o, userOf, now);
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
  return { found, steps, logs, released };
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
  } else if (fails >= ALERT_AFTER && !before.alertedAt) {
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
  if (st.lastTry && now.getTime() - Date.parse(st.lastTry) < o.every * 60_000 - 5_000) return;
  // 끝난 지시서 소급(대표 2026-12-05 "이미 끝낸 공정과 끝난 작업 지시서도 소급"): 지시서마다 한 번, 한 번에 10건씩.
  // 작업이 끝난 지 TAIL_DAYS 안인 지시서는 관제 출고가 확인될 때까지 매번 읽어 칸을 채운다(대표 2026-12-05 "사후에 데이터 채움")
  const backfilled = await followBackfilled(db);
  const done = await openCars(db, undefined, true);
  const tailFrom = now.getTime() - TAIL_DAYS * 86400_000;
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
  if (o.photos) await rscPhotos(db, now, f).catch(() => {});
}

/** 작업 지시서 '관제에서 지금 읽기'(공장장·대표) */
export async function rscFollowNow(db: Db, actor: Actor, woId: string, now = new Date(), f?: typeof fetch) {
  if (!can(actor, "work.assign")) throw new UserError("관제에서 읽기는 공장장(또는 대표)이 합니다");
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) throw new UserError("설정 › 테크베이 › 관제시스템에 관제 계정을 먼저 넣어 주세요");
  const cars = await openCars(db, woId);
  if (!cars.length) throw new UserError("테크베이 차의 작업 지시서가 아닙니다");
  const o = await followOpts(db);
  const st = await followState(db);
  try {
    const r = await readCars(db, cars, o, now, f);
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
  if ((st.fails ?? 0) < ALERT_AFTER) return null;
  return { lastOk: st.lastOk ?? null, error: st.lastError ?? null, fallbackHours: o.fallbackHours };
}

/** 상품화 완료된 테크베이 차의 결과보고서 사진을 작업 사진으로(차마다 한 번, 못 받으면 1시간 뒤 다시) */
export async function rscPhotos(db: Db, now = new Date(), f?: typeof fetch) {
  const since = new Date(now.getTime() - 14 * 86400_000);
  const rows = await db
    .select({ poId: portalOrder.id, extId: portalOrder.extId, payload: portalOrder.payload, woId: workOrder.id, docNo: workOrder.docNo })
    .from(portalOrder)
    .innerJoin(repairOrder, eq(repairOrder.consultationId, portalOrder.consultationId))
    .innerJoin(workOrder, eq(workOrder.repairOrderId, repairOrder.id))
    .where(and(eq(portalOrder.platform, "techbay"), eq(workOrder.status, "done"), gte(workOrder.completedAt, since)))
    .orderBy(desc(workOrder.completedAt));
  type P = { mediaSaved?: string; mediaTry?: string; mediaFiles?: Record<string, string> };
  const todo = rows.filter((r) => {
    const p = (r.payload ?? {}) as P;
    return !p.mediaSaved && (!p.mediaTry || now.getTime() - Date.parse(p.mediaTry) > 3600_000);
  });
  if (!todo.length) return 0;
  const { techbayClient } = await import("./service");
  const tb = await techbayClient(db, null, f);
  let saved = 0;
  for (const r of todo.slice(0, 3)) {
    const mark = async (p: P) => {
      const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, r.poId));
      await db.update(portalOrder).set({ payload: { ...((cur?.payload ?? {}) as object), ...p } }).where(eq(portalOrder.id, r.poId));
    };
    const d = await tb.orderReport(r.extId).catch(() => null);
    if (!d || d.state.status !== "completed") {
      await mark({ mediaTry: now.toISOString() });
      continue;
    }
    // 결과보고서 사진 자리(팝업 /api/techbay-media 의 item·photo 와 같음: item -1 = 전체 사진)
    const urls = [...(d.report.images ?? []).map((url, i) => ({ url, key: `-1:${i}` })), ...d.report.items.flatMap((it, ii) => (it.urls ?? []).map((url, i) => ({ url, key: `${ii}:${i}` })))];
    const files: Record<string, string> = {};
    const steps = (await db.select().from(workStep).where(eq(workStep.workOrderId, r.woId))).filter((s) => s.process !== "rework").sort((a, b) => b.seq - a.seq);
    const target = steps[0];
    if (!target) {
      await mark({ mediaSaved: now.toISOString() });
      continue;
    }
    const paths: string[] = [];
    let missed = 0;
    for (const { url, key } of urls) {
      if (target.photos.length + paths.length >= 12) break;
      try {
        const res = await tb.media(url);
        if (!res.ok) {
          missed++;
          continue;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        const type = bytes.length <= 15 * 1024 * 1024 ? sniffImage(bytes) : null;
        if (!type) continue; // 영상·큰 파일은 상품화 앱에서 본다
        const path = await storeFile(`wo/${r.docNo}`, bytes, IMAGE_TYPES[type]);
        paths.push(path);
        files[key] = path;
      } catch {
        missed++;
      }
    }
    if (missed && !paths.length) {
      await mark({ mediaTry: now.toISOString() });
      continue;
    }
    if (paths.length) {
      const [cur] = await db.select({ photos: workStep.photos }).from(workStep).where(eq(workStep.id, target.id));
      await db.update(workStep).set({ photos: [...(cur?.photos ?? []), ...paths] }).where(eq(workStep.id, target.id));
      await writeAudit(db, { actorId: null, action: "work.rsc_photos", entityType: "work_order", entityId: r.docNo, after: { step: target.process, photos: paths.length } });
    }
    await mark({ mediaSaved: now.toISOString(), mediaFiles: files });
    saved += paths.length;
  }
  return saved;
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
export async function rscFollowSettings(db: Db, actor: Actor, input: FollowOpts) {
  if (!can(actor, "settings.edit")) throw new UserError("관제 따라가기 기준은 대표가 정합니다");
  if (!Number.isInteger(input.every) || input.every < 5 || input.every > 60) throw new UserError("읽는 간격은 5~60분입니다");
  if (!Number.isInteger(input.fallbackHours) || input.fallbackHours < 1 || input.fallbackHours > 24) throw new UserError("자동 배정으로 돌아가는 시간은 1~24시간입니다");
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
  const next: FollowOpts = { on: input.on, every: input.every, fallbackHours: input.fallbackHours, photos: input.photos, map, names };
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
    const d = await detailOf(c, await c.allCars(), car, (await roTimesByPlate(db, [car.plate])).get(normalizePlate(car.plate)) ?? []);
    if (!d) return { left: [], error: "관제에서 이 차를 찾지 못했습니다" };
    const left = d.tasks.filter((t) => !t.completedAt && t.status !== "완료").map((t) => `${t.partName} ${t.name}`);
    return { left };
  } catch (e) {
    return { left: [], error: e instanceof RscError ? e.message : "관제를 읽지 못했습니다" };
  }
}
