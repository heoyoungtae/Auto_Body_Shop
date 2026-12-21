// 상품화 완료된 테크베이 차 합격·출고 자동(대표 2026-12-16 "상품화 완료된 것은 출고된 것인데", 카드 '합격·출고까지 자동').
// 작업 칸이 다 끝났고 상품화 앱 주문이 상품화 완료이면(우리 앱에서 눌렀든 상품화 앱·관제에서 끝냈든)
// 최종 검사 합격 → 정비명세서 발급(주행거리는 입고 때 값) → 외상 출고를 이어 적고 공장장에게 알린다.
// 설정 › 간소화 '상품화 완료된 테크베이 차 합격·출고 자동'(simple.techbay_auto_out, 처음 값 켬)으로 켜고 끈다.
// 그 앞에 상품화 완료됐는데 남은 칸을 닫는다(대표 2026-12-21, closeSpDoneCells): 관제 칸은 관제가 닫은 시각, 그 밖엔 상품화 완료 시각.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { repairOrder, rscLog, userRole, vehicle, workOrder, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { DELIVERY_NOTICES } from "./inspect-rules";
import { techbayOrderOfRo } from "./item-link-store";

/** 자동 출고 때 인수자 칸에 적는 이름 */
export const AUTO_OUT_RECEIVER = "테크베이(상품화 완료)";

/** 자동 출고할 차인가: 테크베이 상품화 완료·자비·작업 지시서 끝·검사 대기나 출고 대기 */
export function autoOutReady(c: { roStatus: string; insurance: string; spStatus: string | null | undefined; woStatus: string | null | undefined }) {
  return c.spStatus === "completed" && c.insurance === "self" && c.woStatus === "done" && (c.roStatus === "inspecting" || c.roStatus === "ready");
}

/** 상품화 완료로 닫은 칸 메모 */
export const SP_DONE_NOTE = "상품화 완료로 회사 처리";

type SpLive = { status?: string; doneAt?: string; doneSeen?: string; readAt?: string; at?: string };
/** 상품화 완료 시각: 상품화 앱 완료 시각 → 밖에서 끝난 주문의 완료 시각 → 우리가 완료를 처음 본 시각 */
export function spDoneTime(payload: unknown): Date | null {
  const p = (payload ?? {}) as { live?: SpLive; outside?: { completedAt?: string } };
  const l = p.live;
  if (l?.status !== "completed") return null;
  const kst = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v) ? new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v.replace(" ", "T")}+09:00`) : null);
  for (const v of [l.doneAt, p.outside?.completedAt, l.doneSeen, l.readAt, l.at]) {
    const d = kst(v);
    if (d && !Number.isNaN(d.getTime())) return d;
  }
  return null;
}

/**
 * 남은 칸 닫는 계획(대표 2026-12-21 266소4055): 상품화 완료된 차의 안 끝난 칸.
 * 관제 칸(관제 작업과 짝)은 관제가 닫았을 때만(관제 기록 완료 시각, 출고 자동 완료 포함 — '출고 자동 완료 칸 안 채움'은 진행 중인 차에만), 아직이면 기다린다.
 * 사람이 시작한 칸 = 대신 끝냄(작업자 그대로, 끝 = 상품화 완료 시각),
 * 사람이 시작하지 않은 칸(부품 칸은 견적 승인 때 저절로 시작) = 회사 처리(작업자 없음, 시작 그대로·없으면 완료 시각, 평가 제외)
 */
export function spDonePlan(cells: { id: string; rscTaskId: number | null; startedAt: Date | null; endedAt: Date | null; assignee: string | null }[], doneAt: Date, rscDone: Map<number, Date> = new Map()) {
  return cells
    .filter((c) => !c.endedAt && (c.rscTaskId == null || rscDone.has(c.rscTaskId)))
    .map((c) => {
      // 관제 칸은 관제가 닫은 시각(출고 자동 완료 등), 그 밖엔 상품화 완료 시각
      const at = c.rscTaskId != null ? rscDone.get(c.rscTaskId)! : doneAt;
      const start = c.startedAt ?? at;
      const end = new Date(Math.max(at.getTime(), start.getTime()));
      return { id: c.id, startedAt: start, endedAt: end, byPerson: !!c.assignee };
    });
}

/** 상품화 완료됐는데 우리 앱 칸이 남은 테크베이 차: 남은 칸을 상품화 완료 시각으로 닫는다. 닫은 칸 수 */
export async function closeSpDoneCells(db: Db, now = new Date()) {
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, repairOrderId: workOrder.repairOrderId, plate: vehicle.plateNo, createdAt: workOrder.createdAt })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(inArray(workOrder.status, ["planned", "working"]));
  let n = 0;
  for (const w of wos) {
    const o = await techbayOrderOfRo(db, w.repairOrderId);
    const doneAt = o ? spDoneTime(o.payload) : null;
    // 상품화 완료 뒤에 만든 지시서(재입고 등)는 그 완료와 상관없는 새 일이라 건드리지 않는다
    if (!doneAt || w.createdAt.getTime() > doneAt.getTime()) continue;
    const cells = await db.select().from(workStep).where(and(eq(workStep.workOrderId, w.id), isNull(workStep.endedAt)));
    // 관제가 닫은 작업(완료 기록): 작업 번호 → 마지막 완료 시각
    const ids = [...new Set(cells.map((c) => c.rscTaskId).filter((x): x is number => x != null))];
    const logs = ids.length ? await db.select({ t: rscLog.rscTaskId, at: rscLog.at }).from(rscLog).where(and(eq(rscLog.kind, "task"), eq(rscLog.event, "completed"), inArray(rscLog.rscTaskId, ids))) : [];
    const rscDone = new Map<number, Date>();
    for (const l of logs) if (l.t != null && (!rscDone.has(l.t) || rscDone.get(l.t)!.getTime() < l.at.getTime())) rscDone.set(l.t, l.at);
    const plan = spDonePlan(cells, doneAt, rscDone);
    if (!plan.length) continue;
    const { recalcSteps } = await import("./cell-recalc");
    for (const x of plan) {
      const c = cells.find((y) => y.id === x.id)!;
      const note = [c.note, x.byPerson ? `${SP_DONE_NOTE}(대신 끝냄, 작업자 그대로)` : SP_DONE_NOTE].filter(Boolean).join(" / ");
      await db
        .update(workStep)
        .set(x.byPerson ? { endedAt: x.endedAt, endedBy: null, note } : { startedAt: x.startedAt, endedAt: x.endedAt, endedBy: null, rscAuto: true, actualMinutes: 0, note })
        .where(and(eq(workStep.id, x.id), isNull(workStep.endedAt)));
    }
    const people = plan.filter((x) => x.byPerson).map((x) => x.id);
    if (people.length) await recalcSteps(db, people, now);
    const label = (id: string) => {
      const c = cells.find((y) => y.id === id)!;
      return `${c.part ?? ""} ${c.process}`.trim();
    };
    await writeAudit(db, { actorId: null, action: "work.sp_done_close", entityType: "work_order", entityId: w.docNo, after: { doneAt: doneAt.toISOString(), rsc: plan.filter((x) => cells.find((y) => y.id === x.id)?.rscTaskId != null).map((x) => label(x.id)), company: plan.filter((x) => !x.byPerson).map((x) => label(x.id)), finishFor: people.map(label) } });
    const { completeWorkIfDone } = await import("./work");
    await completeWorkIfDone(db, w, now);
    n += plan.length;
  }
  return n;
}

let running = false;

/** 1분 보고마다: 켜져 있고 대상 차가 있을 때만. 출고한 차 수 */
export async function techbayAutoOutTick(db: Db, now = new Date()) {
  if (running) return 0;
  running = true;
  try {
    // 상품화 완료됐는데 남은 우리 칸은 상품화 완료 시각으로 닫는다(대표 2026-12-21, 자동 출고 설정과 상관없이)
    await closeSpDoneCells(db, now).catch(() => 0);
    const pol = await loadPolicy(db, seoulDate(now));
    if (pol["simple.techbay_auto_out"] !== 1) return 0;
    const ros = await db
      .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, insurance: repairOrder.insurance, mileage: repairOrder.mileage, carMileage: vehicle.mileage, plate: vehicle.plateNo })
      .from(repairOrder)
      .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
      .where(inArray(repairOrder.status, ["inspecting", "ready"]));
    if (!ros.length) return 0;
    const [own] = await db.select({ id: userRole.userId }).from(userRole).where(eq(userRole.role, "owner")).limit(1);
    if (!own) return 0;
    const actor = { id: own.id, roles: ["owner" as const] };
    const { passSpDone } = await import("./quick-inspect");
    const { issueStatement, deliver } = await import("./inspect");
    let n = 0;
    for (const r of ros) {
      const o = await techbayOrderOfRo(db, r.id);
      if (!o) continue;
      const sp = (o.payload as { live?: { status?: string } } | null)?.live?.status;
      const [w] = await db.select({ status: workOrder.status }).from(workOrder).where(eq(workOrder.repairOrderId, r.id)).orderBy(desc(workOrder.createdAt)).limit(1);
      if (!autoOutReady({ roStatus: r.status, insurance: r.insurance, spStatus: sp, woStatus: w?.status })) continue;
      try {
        if (r.status === "inspecting" && !(await passSpDone(db, r.id, own.id, now))) continue;
        const mileage = r.mileage ?? r.carMileage;
        await issueStatement(db, actor, r.id, { mileageOut: mileage ?? null }, now);
        await deliver(db, actor, r.id, { payMethod: "credit", notices: Object.keys(DELIVERY_NOTICES), receiverName: AUTO_OUT_RECEIVER, proxy: false, proxyNote: "", signaturePng: null, creditOk: true, noSign: true }, now);
        await writeAudit(db, { actorId: null, action: "repair.auto_out", entityType: "repair_order", entityId: r.docNo, after: { plate: r.plate, from: r.status, order: o.extId } });
        await notifyRole(db, "plant_manager", `${r.plate} ${r.docNo}: 상품화 완료라 최종 검사 합격·출고를 앱이 적었습니다(설정 › 간소화)`, `auto-out-${r.id}`, `/repairs/${r.id}`);
        n++;
      } catch (e) {
        // 못 하면(주행거리 없음·외상 업체 아님 등) 사람이 출고 화면에서. 한 번만 알린다
        const why = e instanceof Error ? e.message : String(e);
        await notifyRole(db, "plant_manager", `${r.plate} ${r.docNo}: 상품화 완료됐지만 자동 출고를 못 했습니다 — ${why}. 출고 화면에서 직접 출고해 주세요`, `auto-out-fail-${r.id}`, `/repairs/${r.id}/delivery`);
      }
    }
    return n;
  } finally {
    running = false;
  }
}
