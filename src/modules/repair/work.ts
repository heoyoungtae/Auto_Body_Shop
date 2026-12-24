// 작업 지시서(F-04-01, STD-04): 승인한 견적 줄만으로 공정을 만들고, 공장장이 담당·예정일을 정하고,
// 기술자가 공정마다 시작·끝을 누르며 자주 검사·사진을 남긴다. 차례는 알림만 하고 막지 않는다(대표 2026-12-05 "우리 앱은 막힘없이").
// 공정 방식(대표 2026-12-05): 간소화 '파츠×작업 공정'(simple.parts_task)이 켜져 있으면 관제와 같은 파츠×작업 칸으로 만들고(parts-task.ts),
// 테크베이 차는 관제를 읽어 칸을 채우며, 다른 차는 작업자가 칸을 골라 잡는다(자동 배정 없음). 꺼져 있으면 예전 3묶음·12공정(백업 방식).
// 모든 공정이 끝나면 수리 건은 검사 대기(STD-05)로 넘어간다. 간소화 '최종 검사 건너뛰기'면 바로 출고 대기.
import { askRscSync } from "@/modules/partner/rsc-sync-queue";
import { passIfPending } from "./quick-inspect";
import { currentOut } from "./parts-out-rules";
import { rolesFor } from "@/modules/auth/permissions";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  appConfig,
  appUser,
  customer,
  estimate,
  estimateLine,
  repairOrder,
  vehicle, vehicleColor,
  workOrder,
  workStep,
} from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import {
  buildCells,
  cellBefore,
  cellSummary,
  isPartTask,
  subProcs,
  type CellDraft,
} from "./parts-task";
import { lineKeys, loadPartsTask, pairPlan, refreshCellStats, woPlan } from "./parts-task-store";
import { autoLocked, syncBodyAuto } from "./body-auto-store";
import { rolesOf, usersWithRole } from "@/modules/approval/line";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { branchDocNo, nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  removeStored,
  sniffImage,
  storeFile,
} from "@/modules/platform/storage";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays, seoulDate } from "@/modules/platform/time";
import { workerMinutes } from "./cell-minutes";
import { recalcSteps } from "./cell-recalc";
import { withStd } from "./std-time";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { isBusinessDay } from "@/modules/platform/business-days";
import { checkAssignment, currentLevels } from "@/modules/staff/service";
import { processEquipmentWarnings } from "@/modules/equipment/service";
import {
  candidatesFor,
  checkWorkplace,
  chooseWorkplace,
  fillWorkplaces,
  listWorkplaces,
  workplaceState,
} from "@/modules/platform/branch";
import { loadGroups, loadWorkBasis } from "./work-basis-store";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import {
  followedRoIds,
  techbayRoIds,
} from "@/modules/partner/rsc-follow-state";
import {
  blockers,
  buildSteps,
  checksFor,
  damageProgress,
  DETAIL_KEYS,
  finishIssues,
  groupIssues,
  groupLabel,
  groupOf,
  groupSteps,
  isProcess,
  minutesBetween,
  processLabel,
  splitMinutes,
  STEP_GROUPS,
  type GroupKey,
  type Process,
  type StepDraft,
} from "./work-rules";
import { noteAppPhoto } from "./photo-meta";
import { josa } from "@/modules/platform/josa";

export class WorkError extends UserError {}
type Actor = { id: string; roles: Role[] };
const BOSS: Role[] = rolesFor("work.assign");
const isBoss = (a: Actor) => a.roles.some((r) => BOSS.includes(r));
const clean = (s: string | null | undefined) => (s ?? "").trim() || null;

function mustBoss(a: Actor) {
  if (!isBoss(a))
    throw new WorkError("작업 지시·배정은 공장장(또는 대표)이 합니다");
}

/** 승인 받은 견적(가장 최근 차수) */
async function approvedEstimate(db: Db, roId: string) {
  const [e] = await db
    .select()
    .from(estimate)
    .where(
      and(
        eq(estimate.repairOrderId, roId),
        inArray(estimate.status, ["accepted", "partial"]),
      ),
    )
    .orderBy(desc(estimate.rev))
    .limit(1);
  return e ?? null;
}

/** 간소화 '파츠×작업 공정'이 켜져 있나(새 지시서 방식) */
export async function partsMode(db: Db, now = new Date()) {
  return (await loadPolicy(db, seoulDate(now)))["simple.parts_task"] === 1;
}

/** 승인 견적 줄 → 파츠×작업 칸(학습한 짝·설정 짝으로) */
export async function cellsFor(
  db: Db,
  lines: (typeof estimateLine.$inferSelect)[],
): Promise<CellDraft[]> {
  const [keys, cfg] = await Promise.all([
    lineKeys(db, lines),
    loadPartsTask(db),
  ]);
  return buildCells(
    lines.map((l) => ({ ...l, key: keys.get(l.id) ?? "-" })),
    cfg,
  );
}

/** 작업 지시서 만들기. 이미 있으면 그것을 돌려준다 */
export async function createWorkOrder(
  db: Db,
  actor: Actor,
  roId: string,
  now = new Date(),
) {
  mustBoss(actor);
  return makeWorkOrder(db, actor.id, roId, now);
}

/** 지시서 만들기 공통. actorId 가 null 이면 고객 승인 때 앱이 자동으로 만든 것(간소화 simple.work_order_auto) */
async function makeWorkOrder(
  db: Db,
  actorId: string | null,
  roId: string,
  now: Date,
) {
  const [r] = await db
    .select()
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  if (!r) throw new WorkError("없는 수리 건입니다");
  const e = await approvedEstimate(db, roId);
  if (!e || r.status !== "working")
    throw new WorkError("고객이 승인한 견적이 있어야 작업을 지시합니다");
  const [old] = await db
    .select({ id: workOrder.id })
    .from(workOrder)
    .where(eq(workOrder.estimateId, e.id));
  if (old) return { id: old.id, created: false };
  const lines = await db
    .select()
    .from(estimateLine)
    .where(
      and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true)),
    );
  const mode = (await partsMode(db, now)) ? "parts" : "steps";
  const steps: (StepDraft & { part?: string | null })[] =
    mode === "parts" ? await cellsFor(db, await withStd(db, lines)) : buildSteps(await withStd(db, lines));
  if (!steps.length) throw new WorkError("승인한 견적 항목이 없습니다");
  // 작업장은 공정 종류로 자동으로 채운다(대표 지시 2026-11-19). 작업장을 등록하지 않았으면 비워 둔다
  const filled = fillWorkplaces(steps, await workplaceState(db, r.branchId));
  return db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "WO", now, r.branchId);
    const [w] = await tx
      .insert(workOrder)
      .values({
        docNo,
        repairOrderId: roId,
        estimateId: e.id,
        dueDate: e.dueDate,
        createdBy: actorId,
        mode,
      })
      .returning({ id: workOrder.id });
    await tx
      .insert(workStep)
      .values(filled.map((s, i) => ({ ...s, workOrderId: w.id, seq: i + 1 })));
    // 통계·평가 구분(진행만·공통·관제만, 대표 2026-12-07)
    if (mode === "parts") await refreshCellStats(tx, w.id);
    await writeAudit(tx, {
      actorId,
      action: actorId ? "work.create" : "work.auto_create",
      entityType: "work_order",
      entityId: docNo,
      after: {
        ro: r.docNo,
        estimate: e.docNo,
        mode,
        steps: steps.map((s) =>
          s.part ? `${s.part} ${s.process}` : s.process,
        ),
      },
    });
    // 칸이 생겼으니 테크베이 차면 관제와 곧바로 맞춘다(대표 2026-12-22, 빠른 확인 타이머가 따로 읽음)
    askRscSync(roId);
    return { id: w.id, created: true };
  });
}

/**
 * 변경 견적 승인(대표 요청 2026-12-01): 앞 승인 견적으로 나간 작업 지시서를 새 차수에 잇는다.
 * 공정의 견적 줄은 같은 처음 줄(fromLineId)로 새 차수 줄에 바꿔 단다. 새 차수에서 빠진 줄만 걸린 공정은
 * 시작 전이면 지우고, 시작했으면 기록으로 남긴다. 새로 승인한 줄은 그 공정이 있으면 붙이고 없으면 공정을 더한다.
 */
export async function rebaseWorkOrder(
  db: Db,
  roId: string,
  estimateId: string,
  actorId: string | null,
  now = new Date(),
) {
  const wos = await db
    .select()
    .from(workOrder)
    .where(eq(workOrder.repairOrderId, roId))
    .orderBy(desc(workOrder.createdAt));
  const w =
    wos.find((x) => x.estimateId !== estimateId) &&
    !wos.some((x) => x.estimateId === estimateId)
      ? wos[0]
      : null;
  if (!w) return null;
  const [oldLines, newLines] = await Promise.all([
    db
      .select()
      .from(estimateLine)
      .where(eq(estimateLine.estimateId, w.estimateId)),
    db
      .select()
      .from(estimateLine)
      .where(
        and(
          eq(estimateLine.estimateId, estimateId),
          eq(estimateLine.approved, true),
        ),
      ),
  ]);
  const root = (l: { id: string; fromLineId: string | null }) =>
    l.fromLineId ?? l.id;
  const byRoot = new Map(newLines.map((l) => [root(l), l.id]));
  const oldRoot = new Map(oldLines.map((l) => [l.id, root(l)]));
  const steps = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, w.id))
    .orderBy(asc(workStep.seq));
  const covered = new Set<string>();
  const dropped: string[] = [];
  const orphan: string[] = [];
  const gone: { cell: string; startedAt: string | null; startedBy: string | null; endedAt: string | null; endedBy: string | null; actualMinutes: number | null }[] = [];
  for (const st of steps) {
    const ids = st.lineIds
      .map((x) => byRoot.get(oldRoot.get(x) ?? x))
      .filter((x): x is string => !!x);
    ids.forEach((x) => covered.add(x));
    // 부품 칸은 승인 때 시작하므로 도착(끝) 전이면 아직 손대지 않은 칸이다(대표 2026-12-19)
    // 견적에서 빠진 줄만 걸린 앱에만 칸은 시작·끝났어도 지운다(대표 2026-12-24 "견적에서 빠졌으면 지워야지, 앱에만 해당되고 관제에 있으면 그대로").
    // 사진이 붙은 칸은 사진을 잃지 않게 남기고 알린다. 지운 칸의 기록은 감사 기록에 남긴다
    if (!ids.length && st.lineIds.length && st.rscTaskId == null && (st.startedAt || st.endedAt) && !st.photos.length) {
      await db.delete(workStep).where(eq(workStep.id, st.id));
      gone.push({ cell: `${st.part ?? ""} ${processLabel(st.process)}`.trim(), startedAt: st.startedAt?.toISOString() ?? null, startedBy: st.startedBy, endedAt: st.endedAt?.toISOString() ?? null, endedBy: st.endedBy, actualMinutes: st.actualMinutes });
    } else if (!ids.length && st.lineIds.length && !st.endedAt && (!st.startedAt || st.process === "parts")) {
      await db.delete(workStep).where(eq(workStep.id, st.id));
      dropped.push(st.process);
    } else if (!ids.length && st.lineIds.length && !st.endedAt) {
      // 변경 견적에서 줄이 빠졌는데 이미 시작한 칸(대표 2026-12-14 빈틈 점검): 기록을 지키려고 남기고 공장장에게 알린다
      orphan.push(`${st.part ?? ""} ${processLabel(st.process)}`.trim());
      await db.update(workStep).set({ lineIds: st.lineIds }).where(eq(workStep.id, st.id));
    } else if (ids.length || !st.lineIds.length)
      await db
        .update(workStep)
        .set({ lineIds: ids.length ? ids : st.lineIds })
        .where(eq(workStep.id, st.id));
  }
  // 새로 승인한 줄(앞 지시서에 없던 줄)의 공정
  const fresh = newLines.filter((l) => !covered.has(l.id));
  const left = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, w.id))
    .orderBy(asc(workStep.seq));
  const added: string[] = [];
  const addedRows: {
    id: string;
    process: string;
    stdMinutes: number | null;
  }[] = [];
  if (fresh.length) {
    const [r] = await db
      .select({ branchId: repairOrder.branchId })
      .from(repairOrder)
      .where(eq(repairOrder.id, roId));
    const drafts: (StepDraft & { part?: string | null })[] =
      w.mode === "parts" ? await cellsFor(db, await withStd(db, fresh)) : buildSteps(await withStd(db, fresh));
    let seq = Math.max(0, ...left.map((s) => s.seq));
    // 테크베이 차(관제와 이어진 칸이 있음): 공정 칸 확인·관제 맞추기와 같은 계획으로 새 줄의 칸을 찾는다(대표 2026-12-22 07구0708
    // "이어 붙이려면 근거가 있어야": 이름만 같은 다른 기타 부품 관제 칸에 앰블럼 줄을 붙여 탈거·장착 칸이 안 생김). 차 단위 칸(외주·보정)은 예전대로
    const byPlan = w.mode === "parts" && left.some((x) => x.rscTaskId != null) ? await rebaseByPlan(db, w.id, roId, estimateId, left, fresh, drafts) : null;
    if (byPlan) {
      for (const a of byPlan.attach)
        await db.update(workStep).set({ lineIds: [...a.step.lineIds.filter((x) => !a.lineIds.includes(x)), ...a.lineIds], stdMinutes: a.step.stdMinutes + a.minutes }).where(eq(workStep.id, a.step.id));
      for (const c of fillWorkplaces(byPlan.make, await workplaceState(db, r?.branchId))) {
        const [row] = await db
          .insert(workStep)
          .values({ workOrderId: w.id, seq: ++seq, process: c.process, part: c.part, lineIds: c.lineIds, stdMinutes: c.stdMinutes, workplaceId: c.workplaceId, rscLocal: true })
          .returning({ id: workStep.id });
        added.push(c.process);
        addedRows.push({ id: row.id, process: c.process, stdMinutes: c.stdMinutes });
      }
    }
    const want = fillWorkplaces(
      drafts.filter((s) => s.lineIds.length && (!byPlan || !s.part)),
      await workplaceState(db, r?.branchId),
    );
    for (const s of want) {
      const same =
        left.find(
          (x) =>
            x.process === s.process &&
            (x.part ?? null) === (s.part ?? null) &&
            !x.endedAt,
        ) ??
        // 이미 떼어 놓은 파츠(탈거 끝·장착 전)에 더해진 줄은 탈거를 또 하지 않는다(대표 2026-12-16 252오7071 앞범퍼 상부 교환):
        // 끝난 탈거 칸에 줄만 붙인다. 새 탈거 칸을 만들면 숨은 '시작 전 탈거'이 샌딩을 막았다
        (s.process === "detach" && s.part ? partStillOff(left, s.part) : undefined);
      if (same)
        await db
          .update(workStep)
          .set({
            lineIds: [
              ...same.lineIds.filter((x) => !s.lineIds.includes(x)),
              ...s.lineIds,
            ],
            stdMinutes: same.stdMinutes + s.stdMinutes,
          })
          .where(eq(workStep.id, same.id));
      else {
        const [row] = await db
          .insert(workStep)
          .values({ ...s, workOrderId: w.id, seq: ++seq })
          .returning({ id: workStep.id });
        added.push(s.process);
        addedRows.push({
          id: row.id,
          process: s.process,
          stdMinutes: s.stdMinutes,
        });
      }
    }
  }
  if (w.mode === "parts") {
    await mergeDupDetach(db, w.id, actorId);
    await refreshCellStats(db, w.id);
  }
  // 다 끝난 지시서에 공정이 더해지면 다시 작업 중
  await db
    .update(workOrder)
    .set({
      estimateId,
      ...(added.length && w.status === "done"
        ? { status: "working" as const, completedAt: null }
        : {}),
      updatedAt: now,
    })
    .where(eq(workOrder.id, w.id));
  // 공정이 다 끝난 지시서에 더할 공정이 없으면 그대로 검사로
  if (!added.length && w.status === "done")
    await db
      .update(repairOrder)
      .set({ status: "inspecting", updatedAt: now })
      .where(and(eq(repairOrder.id, roId), eq(repairOrder.status, "working")));
  await writeAudit(db, {
    actorId,
    action: "work.rebase",
    entityType: "work_order",
    entityId: w.docNo,
    after: { estimate: estimateId, added, dropped, extraLines: fresh.length, ...(orphan.length ? { orphan } : {}), ...(gone.length ? { gone } : {}) },
  });
  if (orphan.length)
    await notifyRole(
      db,
      "plant_manager",
      `${w.docNo}: 변경 견적에서 빠진 줄의 칸 ${orphan.length}개가 이미 시작돼 남겨 두었습니다(${orphan.join(", ").slice(0, 120)}). 하지 않을 작업이면 작업 보드에서 정리해 주세요`,
      `rebase-orphan-${w.id}-${estimateId}`.slice(0, 180),
      `/work/${w.id}`,
    );
  // 더해진 공정도 처음 지시서처럼 자동 배정(대표 2026-12-05 "나중에 더해진 공정에도 자동 배정되어야"). 묶음이면 그 묶음 담당을 먼저 쓴다
  // 자동 배정이 실패해도 변경 견적 승인은 그대로 된다(대표 2026-12-05 "흐름이 막히면 안 된다")
  const auto = addedRows.length
    ? await autoAssignAdded(
        db,
        roId,
        w.id,
        w.docNo,
        left,
        addedRows,
        now,
      ).catch(() => null)
    : null;
  const tail = auto
    ? auto.left.length
      ? ` — 담당을 못 정한 ${auto.unit} ${auto.left.length}개(${auto.left.join("·")}), 배정해 주세요`
      : " — 더한 공정 담당 자동 배정 끝"
    : "";
  await notifyRole(
    db,
    "plant_manager",
    `변경 견적 승인: 작업 지시서 ${w.docNo}에 반영(공정 추가 ${added.length} · 뺌 ${dropped.length})${tail}`,
    `wo-rebase-${w.docNo}-${now.getTime()}`,
    `/work/${w.id}`,
  );
  // 칸·줄이 바뀌었으니 테크베이 차면 관제와 곧바로 맞춘다(대표 2026-12-22 07구0708: 변경 견적 부품 칸이 30분 동안 '앱에만'이 안 됨)
  askRscSync(roId);
  return { id: w.id, added, dropped };
}

type AssignUnit = {
  label: string;
  steps: { id: string; process: string; stdMinutes: number | null }[];
  prefer?: string | null;
};
/**
 * 자동 배정 공통: 단위(공정 하나 또는 묶음)마다 일이 가장 적은 사람(대상·차례는 설정 › 인사 기준) 중
 * 역량 단독 기준(STD-11 6절)을 넘는 사람을 담당으로 넣는다. prefer 가 있고 기준을 넘으면 그 사람을 먼저 쓴다.
 * 맞는 사람이 없으면 비워 두고 left 에 이름을 남긴다.
 */
async function autoAssignUnits(db: Db, units: AssignUnit[], today: string) {
  const pb = await loadPeopleBasis(db);
  const byMinutes = pb.assignOrder === "minutes";
  const techs = [
    ...new Set([
      ...(await usersWithRole(db, "technician")),
      ...(pb.assignPool === "tech_pm"
        ? await usersWithRole(db, "plant_manager")
        : []),
    ]),
  ];
  const load = new Map<string, number>();
  const weigh = (list: { stdMinutes: number | null }[]) =>
    byMinutes ? list.reduce((a, x) => a + (x.stdMinutes ?? 0), 0) : list.length;
  if (techs.length) {
    const open = await db
      .select({ a: workStep.assignee, stdMinutes: workStep.stdMinutes })
      .from(workStep)
      .where(and(inArray(workStep.assignee, techs), isNull(workStep.endedAt)));
    for (const t of techs) load.set(t, 0);
    for (const o of open)
      if (o.a) load.set(o.a, (load.get(o.a) ?? 0) + weigh([o]));
  }
  const got = new Map<string, string[]>();
  const left: string[] = [];
  const fits = async (u: string, unit: AssignUnit) => {
    for (const s of unit.steps)
      if (await checkAssignment(db, s.process, u, null, today)) return false;
    return true;
  };
  for (const unit of units) {
    let who: string | null =
      unit.prefer && (await fits(unit.prefer, unit)) ? unit.prefer : null;
    // 일이 적은 사람부터, 같으면 아이디 순(늘 같은 결과)
    if (!who)
      for (const u of [...load.entries()]
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
        .map(([x]) => x))
        if (await fits(u, unit)) {
          who = u;
          break;
        }
    if (!who) {
      left.push(unit.label);
      continue;
    }
    await db
      .update(workStep)
      .set({ assignee: who })
      .where(
        inArray(
          workStep.id,
          unit.steps.map((s) => s.id),
        ),
      );
    load.set(who, (load.get(who) ?? 0) + weigh(unit.steps));
    got.set(who, [...(got.get(who) ?? []), unit.label]);
  }
  return { got, left };
}

/** 변경 견적으로 더해진 공정 자동 배정(자동 지시서가 켜져 있고 '공장장이 직접 배정' 건이 아닐 때만) */
async function autoAssignAdded(
  db: Db,
  roId: string,
  woId: string,
  docNo: string,
  before: (typeof workStep.$inferSelect)[],
  rows: { id: string; process: string; stdMinutes: number | null }[],
  now: Date,
  why = "변경 견적",
) {
  const today = seoulDate(now);
  const p = await loadPolicy(db, today);
  if (p["simple.work_order_auto"] !== 1) return null;
  const [r] = await db
    .select({ manual: repairOrder.manualWorkOrder })
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  if (!r || r.manual) return null;
  // 파츠×작업 지시서: 작업자가 칸을 골라 잡는다(대표 2026-12-05), 자동 배정 없음
  const [wm] = await db
    .select({ mode: workOrder.mode })
    .from(workOrder)
    .where(eq(workOrder.id, woId));
  if (wm?.mode === "parts") return null;
  // 테크베이 관제 차: 담당은 관제 기록(실제 작업자)으로 정한다(대표 2026-12-05)
  if ((await followedRoIds(db, [roId], now)).size) return null;
  const grouped = p["simple.step_groups"] === 1;
  const gs = await loadGroups(db);
  // 묶음이면 같은 묶음의 앞 공정 담당(아직 안 끝난 공정 먼저)을 먼저 쓴다: 묶음 하나는 한 사람
  const units: AssignUnit[] = grouped
    ? STEP_GROUPS.map((g) => {
        const steps = rows.filter((x) => groupOf(x.process, gs) === g.key);
        const mates = before
          .filter((x) => groupOf(x.process, gs) === g.key && x.assignee)
          .sort((a, b) => Number(!!a.endedAt) - Number(!!b.endedAt));
        return {
          label: groupLabel(g.key, gs),
          steps,
          prefer: mates[0]?.assignee ?? null,
        };
      }).filter((u) => u.steps.length)
    : rows.map((x) => ({ label: processLabel(x.process), steps: [x] }));
  const { got, left } = await autoAssignUnits(db, units, today);
  await writeAudit(db, {
    actorId: null,
    action: "work.auto_assign",
    entityType: "work_order",
    entityId: docNo,
    after: { assigned: Object.fromEntries(got), left, why },
  });
  for (const [u, list] of got)
    await notifyUser(
      db,
      u,
      `작업 배정(자동, ${why}): ${docNo} ${list.join("·")}`,
      `work-auto-${woId}-${u}-${now.getTime()}`,
      `/work/${woId}`,
    );
  return { left, unit: grouped ? "묶음" : "공정", got };
}

/**
 * 담당 미정 공정 채우기(대표 2026-12-05 "이미 담당 미정도 자동 배정하라"): 진행 중인 지시서에서 담당이 빈 공정을
 * 처음 지시서와 같은 방법으로 자동 배정한다(자동 지시서 켬·'공장장 직접 배정' 건 아님). 미니PC 1분 보고에서 10분마다.
 * 맞는 사람이 없으면 비워 둔 채 다음 차례에 다시 본다(알림은 배정했을 때만)
 */
export async function fillUnassignedTick(db: Db, now = new Date()) {
  if (now.getUTCMinutes() % 10 !== 0) return 0;
  return fillUnassigned(db, now);
}

export async function fillUnassigned(db: Db, now = new Date()) {
  const p = await loadPolicy(db, seoulDate(now));
  if (p["simple.work_order_auto"] !== 1) return 0;
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
    })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .where(
      and(
        inArray(workOrder.status, ["planned", "working"]),
        eq(repairOrder.manualWorkOrder, false),
        eq(workOrder.mode, "steps"),
      ),
    );
  let n = 0;
  for (const w of wos) {
    const all = await db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, w.id));
    // 재작업(검사 불합격)은 누가 고칠지 공장장이 정한다
    const empty = all.filter(
      (s) => !s.assignee && !s.endedAt && s.process !== "rework",
    );
    if (!empty.length) continue;
    const r = await autoAssignAdded(
      db,
      w.roId,
      w.id,
      w.docNo,
      all,
      empty,
      now,
      "담당 미정 채움",
    ).catch(() => null);
    if (!r?.got.size) continue;
    const done = [...r.got.values()].flat();
    n += done.length;
    await notifyRole(
      db,
      "plant_manager",
      `담당 미정 자동 배정: ${w.docNo}(${w.roNo}) ${done.join("·")}${r.left.length ? ` — 못 정한 ${r.unit} ${r.left.join("·")}` : ""}`,
      `work-fill-${w.id}-${now.getTime()}`,
      `/work/${w.id}`,
    );
  }
  return n;
}

/**
 * 간소화(simple.work_order_auto, 대표 2026-11-24): 고객이 견적을 승인하면 지시서를 바로 만들고,
 * 공정마다 일이 가장 적은 사람(대상·차례는 설정 › 인사 기준) 중 역량 단독 기준(STD-11 6절)을 넘는 사람을 담당으로 넣는다.
 * 맞는 사람이 없으면 그 공정은 비워 두고 공장장에게 알린다. 수리 건에서 '공장장이 직접 배정'을 골랐으면 하지 않는다.
 * 고객 승인은 이 일이 실패해도 그대로 남는다(실패하면 공장장 할 일로 넘어감).
 */
export async function autoWorkOrder(db: Db, roId: string, now = new Date()) {
  const today = seoulDate(now);
  const p = await loadPolicy(db, today);
  if (p["simple.work_order_auto"] !== 1) return null;
  const [r] = await db
    .select({
      manual: repairOrder.manualWorkOrder,
      docNo: repairOrder.docNo,
      status: repairOrder.status,
    })
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  if (!r || r.manual || r.status !== "working") return null;
  try {
    const { id, created } = await makeWorkOrder(db, null, roId, now);
    if (!created) return null;
    const [w] = await db
      .select({ docNo: workOrder.docNo, mode: workOrder.mode })
      .from(workOrder)
      .where(eq(workOrder.id, id));
    // 파츠×작업(대표 2026-12-05): 테크베이 차는 관제를 읽고, 다른 차는 작업자가 칸을 골라 잡는다
    if (w.mode === "parts") {
      const tb = (await techbayRoIds(db, [roId])).has(roId);
      await writeAudit(db, {
        actorId: null,
        action: "work.auto_assign",
        entityType: "work_order",
        entityId: w.docNo,
        after: { parts: true, rsc: tb },
      });
      await notifyRole(
        db,
        "plant_manager",
        `작업 지시서 자동 생성: ${w.docNo}(${r.docNo}) — ${tb ? "테크베이 차라 관제를 읽어 파츠×작업 칸을 채웁니다" : "파츠×작업 칸을 작업자가 골라 잡습니다"}`,
        `work-auto-${id}`,
        `/work/${id}`,
      );
      if (!tb)
        await notifyRole(
          db,
          "technician",
          `새 작업: ${w.docNo}(${r.docNo}) — 할 파츠×작업 칸을 골라 잡아 주세요`,
          `work-claim-${id}`,
          `/work/${id}`,
        );
      return { id, assigned: 0, left: 0 };
    }
    // 테크베이 관제 차(대표 2026-12-05): 담당을 미리 정하지 않고 관제 기록(실제 작업자)으로 공정을 진행한다
    if ((await followedRoIds(db, [roId], now)).size) {
      await writeAudit(db, {
        actorId: null,
        action: "work.auto_assign",
        entityType: "work_order",
        entityId: w.docNo,
        after: { rsc: true },
      });
      await notifyRole(
        db,
        "plant_manager",
        `작업 지시서 자동 생성: ${w.docNo}(${r.docNo}) — 테크베이 관제 차라 공정·담당은 관제 기록을 따라갑니다`,
        `work-auto-${id}`,
        `/work/${id}`,
      );
      return { id, assigned: 0, left: 0 };
    }
    const steps = await db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, id))
      .orderBy(asc(workStep.seq));
    // 공정 3묶음(simple.step_groups)이면 묶음마다 한 사람(묶음의 모든 공정 역량 기준을 넘는 사람)
    const units =
      p["simple.step_groups"] === 1
        ? groupSteps(steps, await loadGroups(db)).map((g) => ({
            label: g.label,
            steps: g.steps,
          }))
        : steps.map((s) => ({ label: processLabel(s.process), steps: [s] }));
    const { got, left } = await autoAssignUnits(db, units, today);
    await writeAudit(db, {
      actorId: null,
      action: "work.auto_assign",
      entityType: "work_order",
      entityId: w.docNo,
      after: { assigned: Object.fromEntries(got), left },
    });
    for (const [u, list] of got)
      await notifyUser(
        db,
        u,
        `작업 배정(자동): ${w.docNo} ${list.join("·")}`,
        `work-auto-${id}-${u}`,
        `/work/${id}`,
      );
    await notifyRole(
      db,
      "plant_manager",
      left.length
        ? `작업 지시서 자동 생성: ${w.docNo}(${r.docNo}) — 담당을 못 정한 ${p["simple.step_groups"] === 1 ? "묶음" : "공정"} ${left.length}개(${left.join("·")}), 배정해 주세요`
        : `작업 지시서 자동 생성: ${w.docNo}(${r.docNo}) — 담당 자동 배정 끝, 바꿀 때만 여세요`,
      `work-auto-${id}`,
      `/work/${id}`,
    );
    return {
      id,
      assigned: [...got.values()].reduce((a, l) => a + l.length, 0),
      left: left.length,
    };
  } catch {
    return null;
  }
}

/** 수리 건마다: 이 건은 공장장이 직접 지시서를 만들고 배정한다(자동 지시서 끔) */
export async function setManualWorkOrder(
  db: Db,
  actor: Actor,
  roId: string,
  manual: boolean,
  now = new Date(),
) {
  mustBoss(actor);
  const [r] = await db
    .select({ docNo: repairOrder.docNo })
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  if (!r) throw new WorkError("없는 수리 건입니다");
  await db
    .update(repairOrder)
    .set({ manualWorkOrder: manual, updatedAt: now })
    .where(eq(repairOrder.id, roId));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.manual",
    entityType: "repair_order",
    entityId: r.docNo,
    after: { manual },
  });
}

async function woRow(db: Db, id: string) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.id, id));
  if (!w) throw new WorkError("없는 작업 지시서입니다");
  return w;
}
async function stepRow(db: Db, id: string) {
  const [s] = await db.select().from(workStep).where(eq(workStep.id, id));
  if (!s) throw new WorkError("없는 공정입니다");
  return { s, w: await woRow(db, s.workOrderId) };
}
const mustOpen = (w: { status: string; docNo: string }) => {
  if (w.status === "cancelled") throw new WorkError(`${w.docNo}${josa(w.docNo, "은")} 수리 없이 출고로 닫은 작업 지시서입니다`);
  if (w.status === "done")
    throw new WorkError(`${w.docNo}${josa(w.docNo, "은")} 작업이 끝나 검사로 넘어갔습니다`);
};

export async function saveWorkHeader(
  db: Db,
  actor: Actor,
  id: string,
  input: { dueDate: string; note: string },
  now = new Date(),
) {
  mustBoss(actor);
  const w = await woRow(db, id);
  mustOpen(w);
  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate))
    throw new WorkError("출고 약속일을 다시 골라 주세요");
  await db
    .update(workOrder)
    .set({
      dueDate: input.dueDate || null,
      note: clean(input.note),
      updatedAt: now,
    })
    .where(eq(workOrder.id, id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.header",
    entityType: "work_order",
    entityId: w.docNo,
    after: input,
  });
}

/** 공정 배정: 담당(기술자 또는 공장장)·예정일·표준 시간 */
export async function assignStep(
  db: Db,
  actor: Actor,
  stepId: string,
  input: {
    assignee: string;
    planDate: string;
    stdMinutes: number | null;
    mentor?: string | null;
    workplaceId?: string | null;
  },
  now = new Date(),
) {
  mustBoss(actor);
  const { s, w } = await stepRow(db, stepId);
  mustOpen(w);
  if (s.endedAt) throw new WorkError("끝난 공정은 다시 배정하지 않습니다");
  if (!input.assignee) throw new WorkError("담당자를 골라 주세요");
  const roles = await rolesOf(db, input.assignee);
  if (!roles.some((r) => r === "technician" || r === "plant_manager"))
    throw new WorkError("공정 담당은 기술자(또는 공장장)입니다");
  if (input.planDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.planDate))
    throw new WorkError("예정일을 다시 골라 주세요");
  const mentor = input.mentor || null;
  if (mentor === input.assignee)
    throw new WorkError("지도자는 담당과 다른 사람이어야 합니다");
  // 역량 표(F-11-02): 단독 기준 미만이면 지도자 함께(STD-11 6절)
  const issue = await checkAssignment(
    db,
    s.process,
    input.assignee,
    mentor,
    seoulDate(now),
  );
  if (issue) throw new WorkError(issue);
  // 작업장: 공장장이 바꿀 때만 넘어온다(같은 종류가 하나면 칸이 없음)
  let workplaceId = s.workplaceId;
  if (input.workplaceId && input.workplaceId !== s.workplaceId) {
    const [r] = await db
      .select({ branchId: repairOrder.branchId })
      .from(repairOrder)
      .where(eq(repairOrder.id, w.repairOrderId));
    await checkWorkplace(db, r.branchId, input.workplaceId);
    workplaceId = input.workplaceId;
  }
  await db
    .update(workStep)
    .set({
      assignee: input.assignee,
      mentor,
      planDate: input.planDate || null,
      stdMinutes: input.stdMinutes ?? s.stdMinutes,
      workplaceId,
    })
    .where(eq(workStep.id, stepId));
  await db
    .update(workOrder)
    .set({ updatedAt: now })
    .where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.assign",
    entityType: "work_order",
    entityId: w.docNo,
    after: {
      step: s.process,
      assignee: input.assignee,
      mentor,
      planDate: input.planDate,
    },
  });
  if (input.assignee !== s.assignee)
    await notifyUser(
      db,
      input.assignee,
      `작업 배정: ${w.docNo} ${processLabel(s.process)}${input.planDate ? ` (${input.planDate})` : ""}`,
      `work-assign-${stepId}-${input.assignee}`,
      `/work/${w.id}`,
    );
}

/** 이 칸(공정)을 할 수 있나: 담당 본인·공장장. 파츠×작업이면 아무도 안 잡은 칸은 기술자 누구나(잡으면서 함) */
const mayWork = (a: Actor, s: { assignee: string | null }, parts = false) =>
  s.assignee === a.id ||
  isBoss(a) ||
  (parts && !s.assignee && a.roles.includes("technician"));

/** 공정 시작. 담당이 정해져 있어야 한다. 앞 공정이 안 끝났으면 알림만(대표 2026-12-05 "막힘없이") */
export async function startStep(
  db: Db,
  actor: Actor,
  stepId: string,
  now = new Date(),
) {
  const { s, w } = await stepRow(db, stepId);
  mustOpen(w);
  if (!s.assignee) throw new WorkError("공장장이 담당을 정한 뒤에 시작합니다");
  if (!mayWork(actor, s))
    throw new WorkError("담당 기술자(또는 공장장)만 시작할 수 있습니다");
  if (s.startedAt) throw new WorkError("이미 시작한 공정입니다");
  const all = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, w.id));
  const before = blockers(all, s).map((b) => processLabel(b.process));
  // 작업장이 비어 있으면(작업장을 나중에 등록했거나 재작업) 지금 덜 붐비는 곳으로 채운다
  let workplaceId = s.workplaceId;
  if (!workplaceId) {
    const [r] = await db
      .select({ branchId: repairOrder.branchId })
      .from(repairOrder)
      .where(eq(repairOrder.id, w.repairOrderId));
    const prev =
      all
        .filter((x) => x.seq < s.seq && x.workplaceId)
        .sort((a, b) => b.seq - a.seq)[0]?.workplaceId ?? null;
    const st = await workplaceState(db, r.branchId);
    workplaceId = chooseWorkplace(s.process, st.wps, st.inUse, prev, st.kinds, st.prefer[placeKey(s.process, s.part)]);
  }
  await db
    .update(workStep)
    .set({ startedAt: now, startedBy: actor.id, workplaceId })
    .where(eq(workStep.id, stepId));
  if (w.status === "planned")
    await db
      .update(workOrder)
      .set({ status: "working", updatedAt: now })
      .where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.start",
    entityType: "work_order",
    entityId: w.docNo,
    after: { step: s.process, ...(before.length ? { before } : {}) },
  });
  // 설비 경고(STD-08 5.4): 사용 금지 설비나 오늘 점검 안 한 A등급 설비. 막지는 않고 알린다
  const warnings = await processEquipmentWarnings(
    db,
    s.process,
    seoulDate(now),
  );
  if (warnings.length)
    await notifyRole(
      db,
      "plant_manager",
      `${w.docNo} ${processLabel(s.process)} 시작 — 설비 확인: ${warnings.join(" / ")}`,
      `work-eq-${stepId}`,
      `/work/${w.id}`,
    );
  return { warnings, before };
}

/** 공정 사진(시작한 뒤, 끝나기 전) */
export async function addStepPhoto(
  db: Db,
  actor: Actor,
  stepId: string,
  bytes: Uint8Array,
  now = new Date(),
) {
  const { s, w } = await stepRow(db, stepId);
  mustOpen(w);
  if (!mayWork(actor, s, w.mode === "parts"))
    throw new WorkError("담당 기술자(또는 공장장)만 사진을 올립니다");
  if (s.endedAt) throw new WorkError("끝난 공정에는 사진을 올리지 않습니다");
  // 공정 3묶음이면 '시작' 단추가 없다: 묶음의 첫 사진을 올린 때가 그 묶음의 시작이다
  if (!s.startedAt) {
    // 파츠×작업: 첫 사진을 올린 때가 그 칸의 시작(시작 단추를 따로 누르지 않아도 됨)
    if (w.mode === "parts")
      await db
        .update(workStep)
        .set({
          startedAt: now,
          startedBy: actor.id,
          assignee: s.assignee ?? actor.id,
        })
        .where(eq(workStep.id, s.id));
    else if (!(await groupMode(db, now)))
      throw new WorkError("시작한 공정에만 사진을 올립니다");
    else
      await startGroup(
        db,
        actor,
        w,
        groupOf(s.process, await loadGroups(db)),
        now,
      );
  }
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES)
    throw new WorkError("사진이 비었거나 너무 큽니다(6MB까지)");
  const type = sniffImage(bytes);
  if (!type) throw new WorkError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
  if (s.photos.length >= 12)
    throw new WorkError("공정당 사진은 12장까지입니다");
  const path = await storeFile(`wo/${w.docNo}`, bytes, IMAGE_TYPES[type]);
  await noteAppPhoto(db, path, bytes);
  await db
    .update(workStep)
    .set({ photos: [...s.photos, path] })
    .where(eq(workStep.id, stepId));
}

export async function removeStepPhoto(
  db: Db,
  actor: Actor,
  stepId: string,
  path: string,
) {
  const { s, w } = await stepRow(db, stepId);
  mustOpen(w);
  if (!mayWork(actor, s, w.mode === "parts") || s.endedAt)
    throw new WorkError("끝나지 않은 내 공정의 사진만 지웁니다");
  if (!s.photos.includes(path)) return;
  await db
    .update(workStep)
    .set({ photos: s.photos.filter((p) => p !== path) })
    .where(eq(workStep.id, stepId));
  await removeStored(path);
}

export type FinishInput = {
  checks: string[];
  detail: Record<string, string>;
  note: string;
};

/** 공정 끝: 자주 검사를 모두 확인하고 사진·기록을 남긴다. 마지막 공정이면 검사 대기로 */
export async function finishStep(
  db: Db,
  actor: Actor,
  stepId: string,
  input: FinishInput,
  now = new Date(),
) {
  const { s, w } = await stepRow(db, stepId);
  mustOpen(w);
  if (!mayWork(actor, s))
    throw new WorkError("담당 기술자(또는 공장장)만 끝낼 수 있습니다");
  if (!s.startedAt) throw new WorkError("시작하지 않은 공정입니다");
  if (s.endedAt) throw new WorkError("이미 끝난 공정입니다");
  const detail = Object.fromEntries(
    Object.entries(input.detail)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  );
  const { procs } = await loadWorkBasis(db);
  const checks = isProcess(s.process)
    ? procs[s.process].checks.filter((c) => input.checks.includes(c))
    : [];
  const issues = finishIssues(
    s.process,
    { checks, photos: s.photos.length, detail },
    procs,
  );
  if (issues.length) throw new WorkError(issues.join(" / "));
  await db
    .update(workStep)
    .set({
      endedAt: now,
      endedBy: actor.id,
      actualMinutes: minutesBetween(s.startedAt, now),
      checks,
      detail,
      note: clean(input.note),
    })
    .where(eq(workStep.id, stepId));
  // 작업 시간은 그 작업자 출퇴근 안(휴게 뺌)으로 다시 잰다(대표 2026-12-19)
  await recalcSteps(db, [stepId], now);
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.finish",
    entityType: "work_order",
    entityId: w.docNo,
    after: {
      step: s.process,
      minutes: minutesBetween(s.startedAt, now),
      std: s.stdMinutes,
    },
  });
  return completeIfDone(db, w, now);
}

/** 남은 공정이 없으면 작업 끝 → 검사 대기(STD-05) */
export async function completeWorkIfDone(
  db: Db,
  w: { id: string; docNo: string; repairOrderId: string },
  now: Date,
) {
  return completeIfDone(db, w, now);
}

async function completeIfDone(
  db: Db,
  w: { id: string; docNo: string; repairOrderId: string },
  now: Date,
) {
  const left = await db
    .select({ id: workStep.id })
    .from(workStep)
    .where(and(eq(workStep.workOrderId, w.id), isNull(workStep.endedAt)));
  if (left.length) return { done: false };
  await db
    .update(workOrder)
    .set({ status: "done", completedAt: now, updatedAt: now })
    .where(eq(workOrder.id, w.id));
  const [r] = await db
    .select({ docNo: repairOrder.docNo, insurance: repairOrder.insurance })
    .from(repairOrder)
    .where(eq(repairOrder.id, w.repairOrderId));
  await db
    .update(repairOrder)
    .set({ status: "inspecting", updatedAt: now })
    .where(
      and(
        eq(repairOrder.id, w.repairOrderId),
        eq(repairOrder.status, "working"),
      ),
    );
  // 상품화 완료·최종 검사를 먼저 눌러 검사자를 맡겨 둔 차는 바로 합격(대표 2026-12-11)
  if (await passIfPending(db, w.repairOrderId, now)) return { done: true, passed: true };
  for (const role of ["quality", "plant_manager"] as const)
    await notifyRole(
      db,
      role,
      `최종 검사 대기: ${r.docNo}(${w.docNo}) — 작업 공정 화면의 보고서 창에서 '최종 검사'(보험 차는 정식 검사)를 누릅니다`,
      `work-done-${w.docNo}-${role}`,
      `/work`,
    );
  return { done: true };
}

/**
 * 칸이 모두 끝났는데 열려 있는 작업 지시서를 닫는다(대표 2026-12-18 30너3763 "관제 따라가기가 아니라 실시간 적용").
 * 칸을 끝내는 길(태블릿·휴대폰·관제 받기)은 그 자리에서 닫지만, 데이터 고치기 등 다른 길로 칸이 끝나도 1분 안에 닫히게 한다.
 */
export async function closeDoneWorkTick(db: Db, now = new Date()) {
  const ws = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, repairOrderId: workOrder.repairOrderId })
    .from(workOrder)
    .where(
      and(
        inArray(workOrder.status, ["planned", "working"]),
        sql`exists (select 1 from ${workStep} s where s.work_order_id = ${workOrder.id})`,
        sql`not exists (select 1 from ${workStep} s where s.work_order_id = ${workOrder.id} and s.ended_at is null)`,
      ),
    );
  for (const w of ws) await completeIfDone(db, w, now);
  return ws.length;
}

/** 간소화 '공정 3묶음'이 켜져 있나 */
export async function groupMode(db: Db, now = new Date()) {
  return (await loadPolicy(db, seoulDate(now)))["simple.step_groups"] === 1;
}

async function groupRows(db: Db, woId: string, key: GroupKey) {
  const all = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, woId));
  const gs = await loadGroups(db);
  const g = groupSteps(all, gs).find((x) => x.key === key);
  if (!g) throw new WorkError("이 작업에 없는 묶음입니다");
  return { all, g, gs };
}

/** 묶음 시작(첫 사진을 올릴 때). 앞 묶음이 남아 있어도 막지 않는다(대표 2026-12-05) */
async function startGroup(
  db: Db,
  actor: Actor,
  w: { id: string; docNo: string; status: string; repairOrderId: string },
  key: GroupKey,
  now = new Date(),
) {
  const { all, g } = await groupRows(db, w.id, key);
  const todo = g.steps.filter((s) => !s.startedAt && !s.endedAt);
  if (!todo.length) return;
  const [r] = await db
    .select({ branchId: repairOrder.branchId })
    .from(repairOrder)
    .where(eq(repairOrder.id, w.repairOrderId));
  const st = await workplaceState(db, r.branchId);
  for (const s of todo) {
    const prev =
      all
        .filter((x) => x.seq < s.seq && x.workplaceId)
        .sort((a, b) => b.seq - a.seq)[0]?.workplaceId ?? null;
    const workplaceId =
      s.workplaceId ??
      chooseWorkplace(s.process, st.wps, st.inUse, prev, st.kinds, st.prefer[placeKey(s.process, s.part)]);
    await db
      .update(workStep)
      .set({ startedAt: now, startedBy: actor.id, workplaceId })
      .where(eq(workStep.id, s.id));
  }
  if (w.status === "planned")
    await db
      .update(workOrder)
      .set({ status: "working", updatedAt: now })
      .where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.start",
    entityType: "work_order",
    entityId: w.docNo,
    after: { group: key, steps: todo.map((s) => s.process) },
  });
  const warnings = [
    ...new Set(
      (
        await Promise.all(
          [...new Set(todo.map((s) => s.process))].map((p) =>
            processEquipmentWarnings(db, p, seoulDate(now)),
          ),
        )
      ).flat(),
    ),
  ];
  if (warnings.length)
    await notifyRole(
      db,
      "plant_manager",
      `${w.docNo} ${g.label} 시작 — 설비 확인: ${warnings.join(" / ")}`,
      `work-eq-${w.id}-${key}`,
      `/work/${w.id}`,
    );
}

/** 사진을 묶음 단위로 받나: 간소화가 켜져 있고 보험 수리가 아닐 때(보험 건은 공정마다 1장).
 *  묶음 단위면 묶음에 있어야 하는 최소 장수(정책값 work.group_min_photos, 처음 0=선택), 아니면 false */
export async function photoPerGroup(
  db: Db,
  roId: string,
  now = new Date(),
): Promise<number | false> {
  const policy = await loadPolicy(db, seoulDate(now));
  if (policy["simple.photo_per_group"] !== 1) return false;
  const [r] = await db
    .select({ insurance: repairOrder.insurance })
    .from(repairOrder)
    .where(eq(repairOrder.id, roId));
  return r?.insurance === "self"
    ? Math.max(0, Math.min(5, Math.round(policy["work.group_min_photos"])))
    : false;
}

/**
 * 묶음 끝(간소화 '공정 3묶음'): 묶음 안의 남은 공정을 한 번에 끝낸다. 자주 검사는 공정마다 체크한 것으로 남고,
 * 조색 배합·건조 조건·용접 방식은 그 공정 기록으로 나눠 담는다. 실제 시간은 묶음 시작(첫 사진)부터 지금까지를 표준 시간 비율로 나눈다.
 */
export async function finishGroup(
  db: Db,
  actor: Actor,
  woId: string,
  key: string,
  input: FinishInput,
  now = new Date(),
) {
  const w = await woRow(db, woId);
  mustOpen(w);
  if (!(await groupMode(db, now)))
    throw new WorkError(
      "공정 3묶음이 꺼져 있습니다. 공정마다 시작·끝을 눌러 주세요",
    );
  if (!STEP_GROUPS.some((g) => g.key === key))
    throw new WorkError("알 수 없는 묶음입니다");
  const { all, g, gs } = await groupRows(db, woId, key as GroupKey);
  if (g.done) throw new WorkError("이미 끝난 묶음입니다");
  const todo = g.steps.filter((s) => !s.endedAt);
  if (!todo.some((s) => mayWork(actor, s)))
    throw new WorkError("이 묶음 담당 기술자(또는 공장장)만 끝낼 수 있습니다");
  if (todo.some((s) => !s.assignee))
    throw new WorkError(
      "담당이 정해지지 않은 공정이 있습니다. 공장장이 담당을 정한 뒤에 끝냅니다",
    );
  const detail = Object.fromEntries(
    Object.entries(input.detail)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  );
  const perGroup = await photoPerGroup(db, w.repairOrderId, now);
  const { procs } = await loadWorkBasis(db);
  const issues = groupIssues(
    todo.map((s) => ({ process: s.process, photos: s.photos.length })),
    { checks: input.checks, detail },
    perGroup,
    procs,
  );
  if (issues.length) throw new WorkError(issues.join(" / "));
  // 묶음 시작: 먼저 시작한 공정(첫 사진) 시각, 없으면 앞 묶음이 끝난 때
  const started = todo.map((s) => s.startedAt).filter((d): d is Date => !!d);
  const prevEnd = all
    .filter((s) => s.endedAt && groupOf(s.process, gs) !== key)
    .map((s) => s.endedAt!.getTime());
  const start = started.length
    ? new Date(Math.min(...started.map((d) => d.getTime())))
    : prevEnd.length
      ? new Date(Math.max(...prevEnd))
      : now;
  const mins = splitMinutes(
    minutesBetween(start, now),
    todo.map((s) => s.stdMinutes ?? 0),
  );
  const note = clean(input.note);
  for (const [i, s] of todo.entries()) {
    const checks = isProcess(s.process)
      ? procs[s.process].checks.filter((c) =>
          checksFor(s.process, input.checks).includes(c),
        )
      : [];
    const mine: Record<string, string> = Object.fromEntries(
      Object.entries(detail as Record<string, string>).filter(([k]) =>
        (DETAIL_KEYS[s.process] ?? []).includes(k),
      ),
    );
    await db
      .update(workStep)
      .set({
        startedAt: s.startedAt ?? start,
        startedBy: s.startedBy ?? actor.id,
        endedAt: now,
        endedBy: actor.id,
        actualMinutes: mins[i],
        checks,
        detail: mine,
        note: i === todo.length - 1 ? note : s.note,
      })
      .where(eq(workStep.id, s.id));
  }
  await recalcSteps(db, todo.map((s) => s.id), now);
  await db
    .update(workOrder)
    .set({
      status: w.status === "planned" ? "working" : w.status,
      updatedAt: now,
    })
    .where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.finish_group",
    entityType: "work_order",
    entityId: w.docNo,
    after: {
      group: key,
      steps: todo.map((s) => s.process),
      minutes: minutesBetween(start, now),
    },
  });
  return completeIfDone(db, w, now);
}

/** 묶음 담당 한꺼번에 정하기(공장장). 공정마다 역량 기준을 확인한다 */
export async function assignGroup(
  db: Db,
  actor: Actor,
  woId: string,
  key: string,
  input: { assignee: string; planDate: string },
  now = new Date(),
) {
  mustBoss(actor);
  if (!STEP_GROUPS.some((g) => g.key === key))
    throw new WorkError("알 수 없는 묶음입니다");
  const { g } = await groupRows(db, woId, key as GroupKey);
  for (const s of g.steps.filter((x) => !x.endedAt))
    await assignStep(
      db,
      actor,
      s.id,
      {
        assignee: input.assignee,
        planDate: input.planDate,
        stdMinutes: null,
        mentor: null,
      },
      now,
    );
}

export async function getWorkOrder(db: Db, id: string) {
  const w = await woRow(db, id);
  const [r] = await db
    .select()
    .from(repairOrder)
    .where(eq(repairOrder.id, w.repairOrderId));
  const [[v], [c], [e], steps, lines, techIds, bossIds] = await Promise.all([
    db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId)),
    db
      .select({ name: customer.name })
      .from(customer)
      .where(eq(customer.id, r.customerId)),
    db
      .select({
        docNo: estimate.docNo,
        id: estimate.id,
        status: estimate.status,
      })
      .from(estimate)
      .where(eq(estimate.id, w.estimateId)),
    db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, id))
      .orderBy(asc(workStep.seq)),
    db
      .select()
      .from(estimateLine)
      .where(
        and(
          eq(estimateLine.estimateId, w.estimateId),
          eq(estimateLine.approved, true),
        ),
      )
      .orderBy(asc(estimateLine.seq)),
    usersWithRole(db, "technician"),
    usersWithRole(db, "plant_manager"),
  ]);
  const ids = [
    ...new Set([
      ...techIds,
      ...bossIds,
      ...steps
        .flatMap((s) => [s.assignee, s.mentor])
        .filter((x): x is string => !!x),
    ]),
  ];
  const levels = await currentLevels(db);
  const wpState = await workplaceState(db, r.branchId);
  const wpName = new Map(
    (await listWorkplaces(db, { branchId: r.branchId })).map((x) => [
      x.id,
      x.name,
    ]),
  );
  const users = ids.length
    ? await db
        .select({ id: appUser.id, name: appUser.name })
        .from(appUser)
        .where(inArray(appUser.id, ids))
    : [];
  const nameOf = (uid: string | null) =>
    users.find((u) => u.id === uid)?.name ?? null;
  return {
    ...w,
    ro: r,
    vehicle: v,
    customerName: c?.name ?? "",
    estimate: e,
    lines,
    steps: steps.map((s) => ({
      ...s,
      assigneeName: nameOf(s.assignee),
      mentorName: nameOf(s.mentor),
      blockedBy:
        s.startedAt || w.mode === "parts"
          ? []
          : blockers(steps, s).map((b) => processLabel(b.process)),
      /** 파츠×작업: 같은 파츠의 앞 작업 중 안 끝난 것(차례 알림, 막지 않음) */
      before:
        w.mode === "parts" && !s.startedAt && !s.endedAt
          ? cellBefore(steps, s).map(label)
          : [],
      workplaceName: s.workplaceId ? (wpName.get(s.workplaceId) ?? null) : null,
      /** 바꿀 수 있는 작업장(같은 종류). 하나 이하면 화면에 고르는 칸을 두지 않는다 */
      wpChoices: candidatesFor(s.process, wpState.wps, wpState.kinds).map(
        (x) => ({ id: x.id, name: x.name }),
      ),
    })),
    workers: [
      ...techIds.map((uid) => ({
        id: uid,
        name: nameOf(uid) ?? "",
        role: "기술자",
        levels: levels.get(uid) ?? {},
      })),
      ...bossIds
        .filter((b) => !techIds.includes(b))
        .map((uid) => ({
          id: uid,
          name: nameOf(uid) ?? "",
          role: "공장장",
          levels: levels.get(uid) ?? {},
        })),
    ],
  };
}

export async function workOrdersOfRo(db: Db, roId: string) {
  return db
    .select()
    .from(workOrder)
    .where(eq(workOrder.repairOrderId, roId))
    .orderBy(desc(workOrder.createdAt));
}

/** 작업 현황판: 진행 중인 작업 지시서와 지금 공정, 그리고 지시서가 아직 없는 승인 건 */
/** branchId: 지금 보는 지점만(없으면 전체) */
export async function workBoard(
  db: Db,
  now = new Date(),
  branchId?: string | null,
) {
  const today = seoulDate(now);
  const inBranch = branchId ? eq(repairOrder.branchId, branchId) : undefined;
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      status: workOrder.status,
      mode: workOrder.mode,
      dueDate: workOrder.dueDate,
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
      customerName: customer.name,
      plateNo: vehicle.plateNo,
      model: vehicle.model,
      partsOut: repairOrder.partsOut,
    })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(inArray(workOrder.status, ["planned", "working"]), inBranch))
    .orderBy(asc(workOrder.dueDate))
    // 부품대기로 나가 있는 차는 작업 보드·할 일에서 뺀다(재입고하면 다시 보임, 대표 2026-12-07)
    .then((rows) => rows.filter((w) => !currentOut(w.partsOut)).map(({ partsOut: _p, ...w }) => w));
  const steps = wos.length
    ? await db
        .select()
        .from(workStep)
        .where(
          inArray(
            workStep.workOrderId,
            wos.map((w) => w.id),
          ),
        )
        .orderBy(asc(workStep.seq))
    : [];
  const userIds = [
    ...new Set(steps.map((s) => s.assignee).filter((x): x is string => !!x)),
  ];
  const users = userIds.length
    ? await db
        .select({ id: appUser.id, name: appUser.name })
        .from(appUser)
        .where(inArray(appUser.id, userIds))
    : [];
  // 관제를 따르는 테크베이 차는 담당이 비어 있어도 '담당 없는 공정'으로 세지 않는다(관제 기록이 담당을 채움)
  const rsc = await followedRoIds(
    db,
    wos.map((w) => w.roId),
    now,
  );
  const board = wos.map((w) => {
    const mine = steps.filter((s) => s.workOrderId === w.id);
    const current =
      mine.find((s) => s.startedAt && !s.endedAt) ??
      mine.find((s) => !s.endedAt) ??
      null;
    return {
      ...w,
      late: !!w.dueDate && w.dueDate < today,
      total: mine.length,
      done: mine.filter((s) => s.endedAt).length,
      // 파츠×작업은 작업자가 칸을 골라 잡으므로 '담당 미정'을 공장장 할 일로 세지 않는다(안 잡은 칸 알림이 따로 감)
      unassigned:
        rsc.has(w.roId) || w.mode === "parts"
          ? 0
          : mine.filter((s) => !s.assignee && !s.endedAt).length,
      rsc: rsc.has(w.roId),
      summary: w.mode === "parts" ? cellSummary(mine) : null,
      current: current
        ? {
            process: current.process,
            started: !!current.startedAt,
            assignee:
              users.find((u) => u.id === current.assignee)?.name ?? null,
          }
        : null,
    };
  });
  const waiting = await db
    .select({
      roId: repairOrder.id,
      roNo: repairOrder.docNo,
      customerName: customer.name,
      plateNo: vehicle.plateNo,
    })
    .from(repairOrder)
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(repairOrder.status, "working"), inBranch));
  const withWo = new Set(
    (await db.select({ roId: workOrder.repairOrderId }).from(workOrder)).map(
      (x) => x.roId,
    ),
  );
  return { board, needOrder: waiting.filter((x) => !withWo.has(x.roId)) };
}

/** 내 할 일: 기술자는 내 공정(시작 가능·작업 중), 공장장은 지시서 만들기·배정 안 된 공정 */
export async function workTodos(db: Db, user: Actor, now = new Date()) {
  const out: {
    key: string;
    kind: "order" | "assign" | "mine";
    label: string;
    href: string;
    detail: string;
    started?: boolean;
  }[] = [];
  const { board, needOrder } = await workBoard(
    db,
    now,
    (user as { viewBranchId?: string | null }).viewBranchId,
  );
  if (isBoss(user)) {
    for (const n of needOrder)
      out.push({
        key: `wo-${n.roId}`,
        kind: "order",
        label: `${n.roNo} ${n.customerName} ${n.plateNo}`,
        href: `/repairs/${n.roId}#work`,
        detail: "고객 승인 끝 — 작업 지시서를 만들고 공정을 배정합니다",
      });
    for (const b of board)
      if (b.unassigned)
        out.push({
          key: `wa-${b.id}`,
          kind: "assign",
          label: `${b.docNo}(${b.roNo})`,
          href: `/work/${b.id}`,
          detail: `담당 안 정한 공정 ${b.unassigned}개`,
        });
  }
  if (board.length) {
    const steps = await db
      .select()
      .from(workStep)
      .where(
        and(
          inArray(
            workStep.workOrderId,
            board.map((b) => b.id),
          ),
          eq(workStep.assignee, user.id),
          isNull(workStep.endedAt),
        ),
      );
    if (await groupMode(db, now)) {
      // 공정 3묶음: 지금 할 차례인 묶음마다 한 줄
      for (const woId of [...new Set(steps.map((s) => s.workOrderId))]) {
        const b = board.find((x) => x.id === woId)!;
        const g = groupSteps(
          await db
            .select()
            .from(workStep)
            .where(eq(workStep.workOrderId, woId)),
          await loadGroups(db),
        ).find((x) => x.open);
        if (!g || !g.steps.some((s) => s.assignee === user.id && !s.endedAt))
          continue;
        const started = g.steps.some((s) => s.startedAt && !s.endedAt);
        out.push({
          key: `wg-${woId}-${g.key}`,
          kind: "mine",
          label: `${g.label}: ${b.roNo} ${b.plateNo}`,
          href: `/work/${woId}#group-${g.key}`,
          detail: started
            ? "작업 중 — 끝나면 자주 검사를 확인하고 '묶음 끝'"
            : "할 차례 — 첫 사진을 올리면 시작됩니다",
          started,
        });
      }
      return out;
    }
    for (const s of steps) {
      const all = await db
        .select()
        .from(workStep)
        .where(eq(workStep.workOrderId, s.workOrderId));
      const b = board.find((x) => x.id === s.workOrderId)!;
      if (s.startedAt || !blockers(all, s).length)
        out.push({
          key: `ws-${s.id}`,
          kind: "mine",
          label: `${processLabel(s.process)}: ${b.roNo} ${b.plateNo}`,
          href: `/work/${b.id}#step-${s.id}`,
          detail: s.startedAt
            ? "작업 중 — 끝나면 자주 검사·사진을 남기고 '끝'"
            : `시작할 수 있습니다${s.planDate ? ` · 예정 ${s.planDate}` : ""}`,
          started: !!s.startedAt,
        });
    }
  }
  return out;
}

/** 한꺼번에 배정: 담당이 없는 남은 공정을 한 사람·한 날로(공정마다 다시 고르지 않게) */
export async function assignRest(
  db: Db,
  actor: Actor,
  woId: string,
  input: { assignee: string; planDate: string },
  now = new Date(),
) {
  mustBoss(actor);
  const steps = await db
    .select()
    .from(workStep)
    .where(
      and(
        eq(workStep.workOrderId, woId),
        isNull(workStep.endedAt),
        isNull(workStep.assignee),
      ),
    );
  if (!steps.length) throw new WorkError("담당을 정할 공정이 없습니다");
  const bad: string[] = [];
  for (const s of steps)
    if (
      await checkAssignment(db, s.process, input.assignee, null, seoulDate(now))
    )
      bad.push(processLabel(s.process));
  if (bad.length)
    throw new WorkError(
      `역량이 단독 기준에 못 미치는 공정이 있어 한꺼번에 정할 수 없습니다: ${bad.join(", ")}. 그 공정은 지도자를 함께 정해 하나씩 배정해 주세요`,
    );
  for (const s of steps)
    await assignStep(
      db,
      actor,
      s.id,
      { assignee: input.assignee, planDate: input.planDate, stdMinutes: null },
      now,
    );
  return steps.length;
}

// ── 파츠×작업(대표 2026-12-05) ─────────────────────────────────────────────

/** 배운 자리 열쇠(learn/classify-learn-store placeKey 와 같음) */
const placeKey = (process: string, part: string | null | undefined) => `${process}|${part ?? ""}`;
const label = (s: { part: string | null; process: string }) =>
  `${s.part ? `${s.part} ` : ""}${processLabel(s.process)}`;

async function partsRows(db: Db, woId: string, ids: string[], doneOk = false) {
  const w = await woRow(db, woId);
  // 끝 되돌리기는 검사 대기(지시서 done)에도 된다 — 합격 여부는 mustBeforePass 가 본다(대표 2026-12-13)
  if (!(doneOk && w.status === "done")) mustOpen(w);
  if (w.mode !== "parts") throw new WorkError("파츠×작업 지시서가 아닙니다");
  const all = await db
    .select()
    .from(workStep)
    .where(eq(workStep.workOrderId, woId));
  const cells = all.filter((x) => ids.includes(x.id));
  if (!cells.length) throw new WorkError("칸을 골라 주세요");
  return { w, all, cells };
}

/** 차체 탈거·장착 자동 칸은 사람이 누르지 않는다(대표 2026-12-22) */
export const AUTO_MSG = "차체 탈거·장착은 다른 파츠 칸으로 저절로 채웁니다(누르지 않음, 설정 › 작업·검사 기준 › 파츠×작업)";
export function mustNotAuto(c: { part: string | null; process: string; stat?: string | null; bodyManual?: boolean | null }) {
  if (autoLocked(c)) throw new WorkError(AUTO_MSG);
}

const mustTech = (a: Actor) => {
  if (!isBoss(a) && !a.roles.includes("technician"))
    throw new WorkError("작업 칸은 기술자(또는 공장장)가 잡습니다");
};

/**
 * 칸 잡기(테크베이 아닌 차, 대표 2026-12-05 "배정 단위는 파츠×작업, 작업자가 선택").
 * 아무도 안 잡은 칸만 잡는다(먼저 잡은 사람이 가짐). 역량 기준(STD-11)에 모자라도 막지 않고 공장장에게 알린다
 */
export async function claimCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
  now = new Date(),
) {
  mustTech(actor);
  const { w, cells } = await partsRows(db, woId, ids);
  const got: string[] = [];
  const taken: string[] = [];
  const warn: string[] = [];
  for (const c of cells) {
    if (c.endedAt || autoLocked(c)) continue;
    if (c.assignee && c.assignee !== actor.id) {
      taken.push(label(c));
      continue;
    }
    if (c.assignee === actor.id) continue;
    await db
      .update(workStep)
      .set({ assignee: actor.id })
      .where(and(eq(workStep.id, c.id), isNull(workStep.assignee)));
    got.push(label(c));
    const issue = await checkAssignment(
      db,
      c.process,
      actor.id,
      null,
      seoulDate(now),
    );
    if (issue) warn.push(`${label(c)}: ${issue}`);
  }
  if (got.length)
    await writeAudit(db, {
      actorId: actor.id,
      action: "work.claim",
      entityType: "work_order",
      entityId: w.docNo,
      after: { cells: got, ...(warn.length ? { warn } : {}) },
    });
  if (warn.length)
    await notifyRole(
      db,
      "plant_manager",
      `${w.docNo} 역량 기준 확인(막지 않음): ${warn.join(" / ")}`,
      `work-claim-warn-${w.id}-${now.getTime()}`,
      `/work/${w.id}`,
    );
  return { got, taken, warn };
}

/** 내가 잡은 시작 전 칸 놓기(공장장은 누구 칸이든) */
export async function unclaimCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
) {
  const { w, cells } = await partsRows(db, woId, ids);
  const out: string[] = [];
  for (const c of cells) {
    if (c.startedAt || c.endedAt || !c.assignee) continue;
    if (c.assignee !== actor.id && !isBoss(actor)) continue;
    await db
      .update(workStep)
      .set({ assignee: null })
      .where(eq(workStep.id, c.id));
    out.push(label(c));
  }
  if (out.length)
    await writeAudit(db, {
      actorId: actor.id,
      action: "work.unclaim",
      entityType: "work_order",
      entityId: w.docNo,
      after: { cells: out },
    });
  return out;
}

/** 공장장이 칸 담당을 정함(여러 칸 한 번에). 역량 기준은 알림만 */
/** 담당 정하기에서 '미정(비우기)' 값 */
export const UNASSIGN = "__none";

export async function assignCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
  assignee: string,
  now = new Date(),
) {
  mustBoss(actor);
  const { w, cells } = await partsRows(db, woId, ids);
  // 미정으로 되돌리기(대표 2026-12-06): 시작 전 칸만. 작업자가 다시 골라 잡는다
  if (assignee === UNASSIGN) {
    const free = cells.filter((c) => !c.startedAt && !c.endedAt && c.assignee);
    if (!free.length)
      throw new WorkError("미정으로 돌릴 칸이 없습니다(시작한 칸은 담당을 비우지 않음)");
    await db.update(workStep).set({ assignee: null }).where(inArray(workStep.id, free.map((c) => c.id)));
    await writeAudit(db, { actorId: actor.id, action: "work.assign", entityType: "work_order", entityId: w.docNo, before: { cells: free.map((c) => ({ cell: label(c), assignee: c.assignee })) }, after: { cells: free.map(label), assignee: null } });
    return free.length;
  }
  const roles = await rolesOf(db, assignee);
  if (!roles.some((r) => r === "technician" || r === "plant_manager"))
    throw new WorkError("담당은 기술자(또는 공장장)입니다");
  const todo = cells.filter((c) => !c.endedAt && !autoLocked(c));
  if (!todo.length) throw new WorkError(cells.some(autoLocked) ? AUTO_MSG : "담당을 정할 칸이 없습니다(끝난 칸)");
  await db
    .update(workStep)
    .set({ assignee })
    .where(
      inArray(
        workStep.id,
        todo.map((c) => c.id),
      ),
    );
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.assign",
    entityType: "work_order",
    entityId: w.docNo,
    after: { cells: todo.map(label), assignee },
  });
  await notifyUser(
    db,
    assignee,
    `작업 배정: ${w.docNo} ${todo.map(label).join("·")}`,
    `work-assign-${w.id}-${assignee}-${now.getTime()}`,
    `/work/${w.id}`,
  );
  return todo.length;
}

/** 칸 시작(고른 칸, 빈 칸은 잡으면서). 같은 파츠의 앞 작업이 남아 있으면 알림만(막지 않음) */
export async function startCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
  now = new Date(),
) {
  mustTech(actor);
  const { w, all, cells } = await partsRows(db, woId, ids);
  const todo = cells.filter(
    (c) => !c.startedAt && !c.endedAt && mayWork(actor, c, true) && !autoLocked(c),
  );
  if (!todo.length)
    throw new WorkError(
      cells.every(autoLocked) ? AUTO_MSG : "시작할 칸이 없습니다(이미 시작했거나 다른 사람이 잡은 칸)",
    );
  const before = [
    ...new Set(todo.flatMap((c) => cellBefore(all, c).map(label))),
  ];
  const [r] = await db
    .select({ branchId: repairOrder.branchId })
    .from(repairOrder)
    .where(eq(repairOrder.id, w.repairOrderId));
  const st = await workplaceState(db, r.branchId);
  for (const c of todo) {
    const prev =
      all
        .filter((x) => x.part === c.part && x.workplaceId && x.id !== c.id)
        .sort((a, b) => b.seq - a.seq)[0]?.workplaceId ?? null;
    const workplaceId =
      c.workplaceId ??
      chooseWorkplace(c.process, st.wps, st.inUse, prev, st.kinds, st.prefer[placeKey(c.process, c.part)]);
    await db
      .update(workStep)
      .set({
        startedAt: now,
        startedBy: actor.id,
        assignee: c.assignee ?? actor.id,
        workplaceId,
      })
      .where(eq(workStep.id, c.id));
  }
  if (w.status === "planned")
    await db
      .update(workOrder)
      .set({ status: "working", updatedAt: now })
      .where(eq(workOrder.id, w.id));
  // 차체 탈거·장착 자동(대표 2026-12-22): 다른 파츠 칸이 바뀌면 차체 칸도 그 순간 다시 정한다
  await syncBodyAuto(db, w.id, now, { actorId: actor.id }).catch(() => 0);
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.start",
    entityType: "work_order",
    entityId: w.docNo,
    after: { cells: todo.map(label), ...(before.length ? { before } : {}) },
  });
  const warnings = [
    ...new Set(
      (
        await Promise.all(
          [...new Set(todo.map((c) => c.process))].map((p) =>
            processEquipmentWarnings(db, p, seoulDate(now)),
          ),
        )
      ).flat(),
    ),
  ];
  if (warnings.length)
    await notifyRole(
      db,
      "plant_manager",
      `${w.docNo} ${todo.map(label).join("·")} 시작 — 설비 확인: ${warnings.join(" / ")}`,
      `work-eq-${w.id}-${now.getTime()}`,
      `/work/${w.id}`,
    );
  return { started: todo.length, before, warnings };
}

/** 칸을 끝낼 때 빠진 것(자주 검사·사진). finishCells 와 같은 검사 */
async function cellIssues(
  db: Db,
  roId: string,
  all: { process: string; photos: string[] }[],
  process: string,
  input: { checks: string[]; detail: Record<string, string> },
  now: Date,
) {
  const per = await photoPerGroup(db, roId, now);
  const { procs } = await loadWorkBasis(db);
  const photos = all
    .filter((c) => c.process === process)
    .reduce((a, c) => a + c.photos.length, 0);
  return groupIssues(
    subProcs(process).map((p) => ({ process: p, photos })),
    input,
    per,
    procs,
  );
}

/**
 * 끝내기 전에 먼저 본다: 태블릿·휴대폰은 관제에 '끝'을 보낸 뒤 우리 칸을 끝내므로,
 * 우리 검사(자주 검사·사진)에 걸릴 칸이면 관제에 보내기 전에 멈춘다(관제는 끝, 우리는 작업 중으로 어긋나지 않게)
 */
export async function mustFinishable(db: Db, woId: string, process: string, checks: string[], now = new Date()) {
  const w = await woRow(db, woId);
  const all = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
  const issues = await cellIssues(db, w.repairOrderId, all, process, { checks, detail: {} }, now);
  if (issues.length) throw new WorkError(issues.join(" / "));
}

/**
 * 작업 끝(파츠×작업): 한 작업의 고른 칸을 한 번에 끝낸다(여러 판 함께 도장 등).
 * 자주 검사는 작업 단위로 한 번(조색/도장은 조색·마스킹·도장·건조 기준을 함께). 사진은 그 작업 칸들에 올린 것을 함께 센다.
 * 칸마다 그 작업자 출퇴근 안으로 잰다(나누지 않음, 대표 2026-12-19). 시작하지 않은 칸은 같은 파츠의 앞 작업이 끝난 때(없으면 지금)부터
 */
export async function finishCells(
  db: Db,
  actor: Actor,
  woId: string,
  process: string,
  ids: string[],
  input: FinishInput,
  now = new Date(),
) {
  mustTech(actor);
  const { w, all, cells } = await partsRows(db, woId, ids);
  const todo = cells.filter((c) => c.process === process && !c.endedAt);
  if (!todo.length) throw new WorkError("끝낼 칸이 없습니다");
  if (todo.some(autoLocked)) throw new WorkError(AUTO_MSG);
  // 끝은 시작한 칸만(대표 2026-12-06: 시작 없이 끝내면 걸린 시간·기다린 시간이 안 잡힘)
  if (todo.some((c) => !c.startedAt))
    throw new WorkError(
      "시작하지 않은 칸은 끝낼 수 없습니다. 먼저 '시작'을 누르세요",
    );
  if (todo.some((c) => !mayWork(actor, c, true)))
    throw new WorkError(
      "다른 사람이 잡은 칸은 그 사람(또는 공장장)이 끝냅니다",
    );
  const detail = Object.fromEntries(
    Object.entries(input.detail)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  );
  const issues = await cellIssues(db, w.repairOrderId, all, process, { checks: input.checks, detail }, now);
  const { procs } = await loadWorkBasis(db);
  const subs = subProcs(process);
  if (issues.length) throw new WorkError(issues.join(" / "));
  const startOf = (c: (typeof all)[number]) => {
    if (c.startedAt) return c.startedAt;
    const prevEnd = cellBefore(
      all.map((x) => ({ ...x, endedAt: null })),
      c,
    )
      .map((x) => all.find((y) => y.id === x.id)!.endedAt?.getTime() ?? 0)
      .filter((t) => t > 0);
    return prevEnd.length ? new Date(Math.max(...prevEnd)) : now;
  };
  // 사람마다 출퇴근이 다르므로 작업자별로 잰다. 겹친 칸도 나누지 않는다(대표 2026-12-19 "공정칸의 작업시간은 작업자 출퇴근 시간을 기준으로")
  const workerOf = (c: (typeof todo)[number]) => c.startedBy ?? c.assignee ?? actor.id;
  const byWho = new Map<string, typeof todo>();
  for (const c of todo) byWho.set(workerOf(c), [...(byWho.get(workerOf(c)) ?? []), c]);
  // 부품 칸은 발주~입고(달력 시간)라 작업자 시간과 나누지 않는다(대표 2026-12-17)
  const note = clean(input.note);
  // 작업한 사람의 출근~퇴근 안의 시간만 잰다(대표 2026-12-06). 출퇴근 기록 없는 날은 설정 › 작업·검사 기준 › 파츠×작업 업무 시간
  const { hours } = await loadPartsTask(db);
  const cal = await loadShopCalendar(db);
  const isOpen = (iso: string) => isBusinessDay(cal, iso);
  for (const [who, group] of byWho) {
    const work = group.filter((c) => c.process !== "parts");
    const got = await workerMinutes(db, who, work.map((c) => ({ id: c.id, start: startOf(c), std: c.stdMinutes ?? 0 })), hours, isOpen, now);
    const mins = group.map((c) => (c.process === "parts" ? minutesBetween(startOf(c), now) : (got.get(c.id) ?? 0)));
    for (const [i, c] of group.entries()) {
      const checks = input.checks.filter(
        (v) =>
          subs.some((p) => v.startsWith(`${p}|`)) &&
          subs.some(
            (p) =>
              isProcess(p) && procs[p].checks.includes(v.slice(p.length + 1)),
          ),
      );
      const mine = Object.fromEntries(
        Object.entries(detail as Record<string, string>).filter(([k]) =>
          subs.some((p) => (DETAIL_KEYS[p] ?? []).includes(k)),
        ),
      );
      await db
        .update(workStep)
        .set({
          startedAt: c.startedAt ?? startOf(c),
          startedBy: c.startedBy ?? actor.id,
          assignee: c.assignee ?? actor.id,
          endedAt: now,
          endedBy: actor.id,
          actualMinutes: mins[i],
          checks,
          detail: mine,
          note: note ?? c.note,
        })
        .where(eq(workStep.id, c.id));
    }
  }
  if (w.status === "planned")
    await db
      .update(workOrder)
      .set({ status: "working", updatedAt: now })
      .where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.finish_cells",
    entityType: "work_order",
    entityId: w.docNo,
    after: { process, cells: todo.map(label) },
  });
  await syncBodyAuto(db, w.id, now, { actorId: actor.id, noClose: true }).catch(() => 0);
  return completeIfDone(db, w, now);
}

/**
 * 남은 칸·공정 모두 끝(공장장, 모든 방식). 대표 2026-12-05: 차례가 엇갈려 남은 칸 때문에 차가 묶이지 않게.
 * 자주 검사 기록은 없이 '공장장 일괄 끝'으로 남기고, 테크베이 차는 나중에 관제 값으로 다시 채워진다
 */
export async function finishRest(
  db: Db,
  actor: Actor,
  woId: string,
  now = new Date(),
) {
  mustBoss(actor);
  const w = await woRow(db, woId);
  mustOpen(w);
  const left = await db
    .select()
    .from(workStep)
    .where(and(eq(workStep.workOrderId, woId), isNull(workStep.endedAt)));
  if (!left.length) throw new WorkError("남은 공정이 없습니다");
  // 차체 자동 칸은 다른 칸을 끝낸 뒤 그것으로 정하고, 그래도 남으면(근거 칸 없음) 함께 끝낸다
  const finishLeft = async (rows: typeof left) => {
  for (const c of rows)
    await db
      .update(workStep)
      .set({
        startedAt: c.startedAt ?? now,
        startedBy: c.startedBy ?? actor.id,
        endedAt: now,
        endedBy: actor.id,
        actualMinutes: c.startedAt ? minutesBetween(c.startedAt, now) : 0,
        note: [c.note, REST_NOTE].filter(Boolean).join(" / "),
      })
      .where(eq(workStep.id, c.id));
  };
  await finishLeft(left.filter((c) => !autoLocked(c)));
  await syncBodyAuto(db, w.id, now, { actorId: actor.id, noClose: true, force: true }).catch(() => 0);
  await finishLeft(await db.select().from(workStep).where(and(eq(workStep.workOrderId, woId), isNull(workStep.endedAt))));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.finish_rest",
    entityType: "work_order",
    entityId: w.docNo,
    after: {
      steps: left.map((c) =>
        label({ part: c.part ?? null, process: c.process }),
      ),
    },
  });
  return { n: left.length, ...(await completeIfDone(db, w, now)) };
}
export const REST_NOTE = "공장장 일괄 끝 · 자주 검사 기록 없음";

/**
 * 아무도 안 잡은 칸 알림(대표 2026-12-05): 파츠×작업 지시서(관제를 따르지 않는 차)에서 정한 시간(설정, 처음 2시간)
 * 넘게 아무도 안 잡은 칸이 있으면 공장장에게 하루 한 번 알린다. 미니 PC 1분 보고에서 10분마다
 */
export async function claimAlertTick(db: Db, now = new Date()) {
  if (now.getUTCMinutes() % 10 !== 5) return 0;
  const cfg = await loadPartsTask(db);
  if (!cfg.claimAlertHours) return 0;
  const wos = await db
    .select({
      id: workOrder.id,
      docNo: workOrder.docNo,
      roId: workOrder.repairOrderId,
      createdAt: workOrder.createdAt,
    })
    .from(workOrder)
    .where(
      and(
        inArray(workOrder.status, ["planned", "working"]),
        eq(workOrder.mode, "parts"),
      ),
    );
  const old = wos.filter(
    (w) =>
      now.getTime() - w.createdAt.getTime() > cfg.claimAlertHours * 3600_000,
  );
  if (!old.length) return 0;
  const followed = await followedRoIds(
    db,
    old.map((w) => w.roId),
    now,
  );
  let n = 0;
  for (const w of old.filter((x) => !followed.has(x.roId))) {
    const empty = await db
      .select({ part: workStep.part, process: workStep.process, stat: workStep.stat, bodyManual: workStep.bodyManual })
      .from(workStep)
      .where(
        and(
          eq(workStep.workOrderId, w.id),
          isNull(workStep.assignee),
          isNull(workStep.endedAt),
        ),
      );
    const list = empty.filter((c) => c.process !== "rework" && !autoLocked(c));
    if (!list.length) continue;
    n++;
    await notifyRole(
      db,
      "plant_manager",
      `아무도 안 잡은 작업 칸 ${list.length}개: ${w.docNo} ${list
        .slice(0, 4)
        .map((c) => label({ part: c.part ?? null, process: c.process }))
        .join(
          "·",
        )}${list.length > 4 ? " 외" : ""} — ${cfg.claimAlertHours}시간 넘게 담당 없음`,
      `work-claim-alert-${w.id}-${seoulDate(now)}`,
      `/work/${w.id}`,
    );
  }
  return n;
}

/** 수리 건의 부위별 작업 진행(가장 최근 작업 지시서 기준). 지시서가 없으면 null */
export async function roProgress(db: Db, roId: string, damageIds: string[]) {
  const [w] = await db
    .select()
    .from(workOrder)
    .where(eq(workOrder.repairOrderId, roId))
    .orderBy(desc(workOrder.createdAt))
    .limit(1);
  if (!w) return null;
  const [steps, lines] = await Promise.all([
    db.select().from(workStep).where(eq(workStep.workOrderId, w.id)),
    db
      .select({
        id: estimateLine.id,
        damageId: estimateLine.damageId,
        approved: estimateLine.approved,
      })
      .from(estimateLine)
      .where(eq(estimateLine.estimateId, w.estimateId)),
  ]);
  return damageProgress(damageIds, lines, steps);
}

/**
 * 파츠×작업 칸의 작업장 바꾸기(대표 2026-12-06): 시작할 때 저절로 정한 자리를 같은 종류의 다른 작업장으로.
 * 그 칸 담당·공장장만, 끝난 칸은 못 바꿈. 감사 로그 work.move 에 전·후
 */
export async function moveCell(
  db: Db,
  actor: Actor,
  woId: string,
  cellId: string,
  workplaceId: string,
  now = new Date(),
) {
  const { w, cells } = await partsRows(db, woId, [cellId]);
  const c = cells[0];
  if (!c) throw new WorkError("칸을 찾지 못했습니다");
  if (c.endedAt) throw new WorkError("끝난 칸은 자리를 바꾸지 않습니다");
  if (!mayWork(actor, c, true))
    throw new WorkError("그 칸의 담당이나 공장장만 자리를 바꿉니다");
  if (!workplaceId) throw new WorkError("바꿀 작업장을 골라 주세요");
  if (workplaceId === c.workplaceId) return { changed: false, label: label(c) };
  const [r] = await db
    .select({ branchId: repairOrder.branchId })
    .from(repairOrder)
    .where(eq(repairOrder.id, w.repairOrderId));
  const st = await workplaceState(db, r.branchId);
  if (!candidatesFor(c.process, st.wps, st.kinds).some((x) => x.id === workplaceId))
    throw new WorkError(`${processLabel(c.process)}에 쓰는 작업장이 아닙니다`);
  await db.update(workStep).set({ workplaceId }).where(eq(workStep.id, c.id));
  await db.update(workOrder).set({ updatedAt: now }).where(eq(workOrder.id, w.id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.move",
    entityType: "work_order",
    entityId: w.docNo,
    before: { cell: label(c), workplaceId: c.workplaceId },
    // 작업·파츠도 남긴다(작업 자리 배우기, 대표 2026-12-07)
    after: { cell: label(c), workplaceId, process: c.process, part: c.part },
  });
  return { changed: true, label: label(c) };
}

/** 최종 검사·상품화 완료로 합격한 뒤에는 끝을 되돌리지 않는다(재작업으로) */
export async function mustBeforePass(db: Db, woId: string) {
  const [r] = await db.select({ ro: repairOrder.status }).from(workOrder).innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId)).where(eq(workOrder.id, woId));
  if (r && !["working", "inspecting"].includes(r.ro)) throw new WorkError("최종 검사(상품화 완료)에 합격한 차는 끝을 되돌릴 수 없습니다. 고칠 것이 있으면 재작업으로 다시 엽니다");
  await mustNotSpDone(db, woId);
}

/** 상품화 앱 주문이 상품화 완료인 테크베이 차인가(우리가 마지막으로 읽은 값) */
export async function spDoneOfWo(db: Db, woId: string) {
  const [w] = await db.select({ roId: workOrder.repairOrderId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!w) return false;
  const { techbayOrderOfRo } = await import("./item-link-store");
  const o = await techbayOrderOfRo(db, w.roId);
  return (o?.payload as { live?: { status?: string } } | null)?.live?.status === "completed";
}
/** 상품화 완료된 차는 공정 칸을 누르지 못한다(대표 2026-12-16 "상품화 완료된 것인데? 기능 비활성 시켜야지") */
export async function mustNotSpDone(db: Db, woId: string) {
  if (await spDoneOfWo(db, woId)) throw new WorkError("상품화 완료된 차라 공정 칸을 바꿀 수 없습니다. 고칠 것이 있으면 재작업으로 다시 엽니다");
}

/** 끝을 되돌려 칸이 다시 남으면: 지시서는 진행 중으로, 검사 대기였던 수리 건은 작업 중으로(대표 2026-12-13 "최종 검사 전까지 남아 있어야") */
export async function reopenWorkOrder(db: Db, woId: string, now: Date) {
  const [w] = await db.update(workOrder).set({ status: "working", completedAt: null, updatedAt: now }).where(eq(workOrder.id, woId)).returning({ roId: workOrder.repairOrderId });
  if (w) await db.update(repairOrder).set({ status: "working", updatedAt: now }).where(and(eq(repairOrder.id, w.roId), eq(repairOrder.status, "inspecting")));
}

/**
 * 잘못 누른 '끝' 되돌리기(공장장·대표·끝낸 작업자 본인, 대표 2026-12-06·12-13). 최종 검사·상품화 완료 합격 전까지(검사 대기도 됨, 대표 2026-12-13). 합격 뒤는 재작업으로.
 * 시작 시각·담당은 그대로 두고 끝 시각·걸린 시간·자주 검사만 비운다. 감사 로그 work.reopen 에 전 값
 */
export async function reopenCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
  now = new Date(),
) {
  const { w, cells } = await partsRows(db, woId, ids, true);
  const done = cells.filter((c) => c.endedAt);
  if (!done.length) throw new WorkError("되돌릴 끝난 칸이 없습니다");
  if (done.some(autoLocked)) throw new WorkError("차체 탈거·장착 자동 칸은 되돌리지 않습니다. 근거가 된 다른 파츠 칸을 되돌리면 저절로 다시 정합니다");
  // 공장장·대표, 또는 그 칸을 끝낸 작업자 본인(대표 2026-12-13 "끝낸 작업자도")
  if (!isBoss(actor) && !done.every((c) => (c.endedBy ?? c.assignee) === actor.id))
    throw new WorkError("끝을 되돌리는 것은 그 칸을 끝낸 작업자 본인이나 공장장·대표만 합니다");
  await mustBeforePass(db, w.id);
  await db
    .update(workStep)
    .set({ endedAt: null, endedBy: null, actualMinutes: null, actualSeconds: null, checks: [], rscAuto: false })
    .where(inArray(workStep.id, done.map((c) => c.id)));
  await reopenWorkOrder(db, w.id, now);
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.reopen",
    entityType: "work_order",
    entityId: w.docNo,
    before: { cells: done.map((c) => ({ cell: label(c), endedAt: c.endedAt?.toISOString() ?? null, endedBy: c.endedBy, actualMinutes: c.actualMinutes, checks: c.checks })) },
    after: { cells: done.map(label) },
  });
  // 끝 되돌리기(대표 2026-12-22 "추천대로"): 차체 자동 칸도 다시 정하고, 테크베이 차는 회사 관제 계정으로 완료 취소
  await syncBodyAuto(db, w.id, now, { actorId: actor.id }).catch(() => 0);
  return done.map(label);
}

/**
 * '관제만' 칸 확인(공장장, 대표 2026-12-07): 견적에 탈부착이 없는데 관제가 붙인 파츠 탈거·장착이 실제로 한 일이면 on=true.
 * 평가에 다시 넣고, 견적에 탈부착이 빠졌다고 견적 담당에게 알린다. on=false 는 다시 '관제만'으로. 바꾼 칸
 */
export async function fixDetachCells(
  db: Db,
  actor: Actor,
  woId: string,
  ids: string[],
  on: boolean,
  now = new Date(),
) {
  mustBoss(actor);
  const { w, cells } = await partsRows(db, woId, ids);
  const pick = cells.filter((c) => (on ? c.stat === "rsc_only" : c.statFixed));
  if (!pick.length) throw new WorkError(on ? "'관제만' 칸을 골라 주세요" : "'실제로 뗌'으로 바꾼 칸을 골라 주세요");
  await db.update(workStep).set({ statFixed: on }).where(inArray(workStep.id, pick.map((c) => c.id)));
  await refreshCellStats(db, w.id);
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.fix_detach",
    entityType: "work_order",
    entityId: w.docNo,
    after: { cells: pick.map(label), detached: on },
  });
  if (on) {
    const [r] = await db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, w.repairOrderId));
    await notifyRole(
      db,
      "advisor",
      `견적에 탈부착이 빠졌습니다: ${r?.docNo ?? w.docNo} ${[...new Set(pick.map((c) => c.part))].join("·")} — 실제로 떼어 작업했습니다. 변경 견적에 탈부착을 더할지 보세요`,
      `fix-detach-${w.docNo}-${[...new Set(pick.map((c) => c.part))].join("-")}`,
      `/repairs/${w.repairOrderId}`,
    );
  }
  return pick.map(label);
}

type CellRow = { id: string; part: string | null; process: string; startedAt: Date | null; endedAt: Date | null; lineIds: string[]; stdMinutes: number };
/** 떼어 놓은 채인 파츠의 끝난 탈거 칸: 탈거는 끝났고 그 파츠 장착은 아직 안 끝남 */
/**
 * 변경 견적 잇기(테크베이 차): 새 승인 견적 전체 계획(woPlan)을 지금 칸에 맞대(pairPlan, 공정 칸 확인과 같은 짝짓기),
 * 새 줄이 든 계획 칸마다 맡은 칸에 줄을 붙이고, 맡은 칸이 없거나 이미 끝났으면 앱에만 칸을 새로 만든다.
 * 끝난 탈거는 그 파츠 장착이 아직이면(떼어 놓은 채) 그 칸에 붙인다(대표 2026-12-16 252오7071). 계획을 못 만들면 null(예전 방식)
 */
async function rebaseByPlan(
  db: Db,
  woId: string,
  roId: string,
  estimateId: string,
  left: (typeof workStep.$inferSelect)[],
  fresh: { id: string }[],
  drafts: (StepDraft & { part?: string | null })[],
) {
  const plan = await woPlan(db, { id: woId, ro: roId, est: estimateId }, await loadPartsTask(db), left);
  // 관제 칸의 관제 파츠를 하나라도 모르면(관제 기록이 아직 없음) 계획이 관제 파츠를 빠뜨리므로 예전 방식으로
  if (!plan || left.some((s) => s.rscTaskId != null && !plan.partOfTask.has(s.rscTaskId))) return null;
  const freshIds = new Set(fresh.map((l) => l.id));
  const { pairs } = pairPlan(plan, left);
  // 새 줄 몫 표준 시간: 새 줄만으로 만든 칸(drafts)의 같은 작업 시간을 줄 수로 나눠 붙인다
  const minutes = (process: string, ids: string[]) =>
    Math.round(drafts.filter((d) => d.process === process).reduce((a, d) => a + (d.lineIds.length ? (d.stdMinutes * d.lineIds.filter((x) => ids.includes(x)).length) / d.lineIds.length : 0), 0));
  const attach: { step: (typeof left)[number]; lineIds: string[]; minutes: number }[] = [];
  const make: { process: Process; part: string | null; lineIds: string[]; stdMinutes: number }[] = [];
  for (const p of pairs) {
    const ids = p.cell.lineIds.filter((x) => freshIds.has(x));
    if (!ids.length) continue;
    const st = p.step;
    const stillOff =
      st?.endedAt && st.process === "detach" && pairs.some((q) => q.cell.process === "assemble" && q.cell.rscPart === p.cell.rscPart && q.cell.part === p.cell.part && q.step && !q.step.endedAt);
    if (st && (!st.endedAt || stillOff)) {
      const a = attach.find((x) => x.step.id === st.id);
      if (a) a.lineIds.push(...ids.filter((x) => !a.lineIds.includes(x)));
      else attach.push({ step: st, lineIds: ids, minutes: minutes(p.cell.process, ids) });
    } else make.push({ process: p.cell.process as Process, part: p.cell.part, lineIds: st ? ids : p.cell.lineIds, stdMinutes: st ? minutes(p.cell.process, ids) : p.cell.stdMinutes });
  }
  return { attach, make };
}

export function partStillOff<T extends CellRow>(cells: T[], part: string): T | undefined {
  const mine = cells.filter((x) => x.part === part);
  if (mine.some((x) => x.process === "assemble" && x.endedAt)) return undefined;
  return mine.find((x) => x.process === "detach" && x.endedAt);
}
/** 같은 파츠에 끝난 탈거와 시작 전 탈거가 함께 있으면 시작 전 칸을 끝난 칸에 합친다(다시 떼는 경우만 빼고) */
export function dupDetach<T extends CellRow>(cells: T[]): { keep: T; drop: T[] }[] {
  const parts = [...new Set(cells.filter((x) => x.part && x.process === "detach").map((x) => x.part!))];
  return parts.flatMap((part) => {
    const mine = cells.filter((x) => x.part === part);
    const keep = mine.find((x) => x.process === "detach" && x.endedAt);
    // 다시 떼는 경우만 남김: 장착을 한 번 끝냈고 새 장착 칸이 또 남아 있을 때. 장착까지 다 끝났거나 아직 떼어 놓은 채면 숨은 칸이다
    const again = mine.some((x) => x.process === "assemble" && x.endedAt) && mine.some((x) => x.process === "assemble" && !x.endedAt);
    const drop = mine.filter((x) => x.process === "detach" && !x.startedAt && !x.endedAt);
    return keep && !again && drop.length ? [{ keep, drop }] : [];
  });
}
/** 숨은 두 번째 탈거 칸 정리(대표 2026-12-16 252오7071): 견적 줄은 끝난 탈거 칸으로 옮기고 시작 전 칸은 지운다 */
export async function mergeDupDetach(db: Db, woId: string, actorId: string | null) {
  const cells = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
  const found = dupDetach(cells);
  if (!found.length) return 0;
  const [w] = await db.select({ docNo: workOrder.docNo }).from(workOrder).where(eq(workOrder.id, woId));
  for (const { keep, drop } of found) {
    await db
      .update(workStep)
      .set({ lineIds: [...new Set([...keep.lineIds, ...drop.flatMap((x) => x.lineIds)])], stdMinutes: keep.stdMinutes + drop.reduce((a, x) => a + x.stdMinutes, 0) })
      .where(eq(workStep.id, keep.id));
    await db.delete(workStep).where(inArray(workStep.id, drop.map((x) => x.id)));
    await writeAudit(db, { actorId, action: "work.merge_detach", entityType: "work_order", entityId: w?.docNo ?? woId, after: { part: keep.part, kept: keep.id, dropped: drop.map((x) => x.id) } });
  }
  return found.length;
}
