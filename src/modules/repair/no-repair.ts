// 수리 없이 출고 DB 쪽(대표 2026-12-10). 규칙·문구는 no-repair-rules.ts.
// 한 번에: 답 안 받은 견적은 '승인 안 함'으로 닫고(승인한 견적은 기록 그대로), 작업 지시서는 '취소'로 닫아 작업 보드·관제 따라가기에서 빼고,
// 작성 중·승인 대기·승인된 발주서는 취소, 업체에 보낸 발주는 공장장 할 일, 그 수리 건으로 빠진 차량 부품은 재고로 되돌린다.
// 정비명세서를 만들지 않으므로 거래명세서·청구서에 올라가지 않는다.
import { and, asc, desc, eq, gte, inArray, isNotNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, estimate, estimateLine, purchaseOrder, repairOrder, stockItem, stockMove, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { normalizePlate } from "@/modules/customer/rules";
import { postMove } from "@/modules/purchase/cost";
import { isProcess, PROCESSES } from "./work-rules";
import { cleanNoRepairConfig, isNoRepairVia, noRepairBlock, partsToReturn, type NoRepair, type NoRepairConfig } from "./no-repair-rules";

export class NoRepairError extends UserError {}
type Actor = { id: string; roles: readonly Role[] };
const KEY = "repair.no_repair";
const OPEN_EST = ["draft", "review", "approved", "sent"];
const OPEN_PO = ["draft", "review", "approved"];
/** 되돌리는 재고: 차량 부품만(도료·소모품은 작업에 실제로 썼을 수 있다) */
const PART_KINDS = ["car_part", "part"];

export async function loadNoRepairConfig(db: Db): Promise<NoRepairConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return cleanNoRepairConfig(c?.data);
}

/** 설정 › 작업·검사 기준 › 수리 없이 출고(공장장·대표). 공장장이 바꾸면 대표에게 알린다 */
export async function saveNoRepairConfig(db: Db, actor: Actor, next: NoRepairConfig, now = new Date()) {
  if (!can(actor, "diag.confirm")) throw new NoRepairError("수리 없이 출고 설정은 공장장·대표가 고칩니다");
  const before = await loadNoRepairConfig(db);
  const data = cleanNoRepairConfig(next);
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "no_repair.config", entityType: "app_config", entityId: KEY, before, after: data });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", "수리 없이 출고 설정을 바꿨습니다", `no-repair-config:${now.toISOString()}`, "/settings/work-basis?tab=norepair");
}

const stepName = (s: { part: string | null; process: string }) => [s.part, isProcess(s.process) ? PROCESSES[s.process].label : s.process].filter(Boolean).join(" ");

/** 누르기 전에 보여 줄 것: 시작한 공정, 업체에 보낸 발주 */
export async function noRepairPreview(db: Db, roId: string) {
  const [r] = await db.select({ status: repairOrder.status, noRepair: repairOrder.noRepair }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) return null;
  const wos = await db.select({ id: workOrder.id }).from(workOrder).where(and(eq(workOrder.repairOrderId, roId), ne(workOrder.status, "cancelled")));
  const started = wos.length ? await db.select({ part: workStep.part, process: workStep.process }).from(workStep).where(and(inArray(workStep.workOrderId, wos.map((w) => w.id)), isNotNull(workStep.startedAt))) : [];
  const sent = await db.select({ docNo: purchaseOrder.docNo }).from(purchaseOrder).where(and(eq(purchaseOrder.repairOrderId, roId), eq(purchaseOrder.status, "sent")));
  return { block: noRepairBlock(r.status, r.noRepair), started: started.map(stepName), sentPos: sent.map((p) => p.docNo) };
}

export async function sendOutNoRepair(db: Db, actor: Actor, roId: string, input: { reason: string; confirmName: string; confirmVia: string }, now = new Date()) {
  if (!can(actor, "repair.write")) throw new NoRepairError("상담원·공장장·대표가 내보냅니다");
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) throw new NoRepairError("없는 수리 건입니다");
  const block = noRepairBlock(r.status, r.noRepair);
  if (block) throw new NoRepairError(block);
  const reason = input.reason.trim().slice(0, 60);
  if (!reason) throw new NoRepairError("수리 안 하는 까닭을 골라 주세요");
  const confirmName = input.confirmName.trim().slice(0, 40) || null;
  const confirmVia = isNoRepairVia(input.confirmVia) ? input.confirmVia : null;

  const ests = await db.select({ id: estimate.id, docNo: estimate.docNo, status: estimate.status }).from(estimate).where(eq(estimate.repairOrderId, roId));
  const openEsts = ests.filter((e) => OPEN_EST.includes(e.status));
  const wos = await db.select({ id: workOrder.id, status: workOrder.status }).from(workOrder).where(eq(workOrder.repairOrderId, roId));
  const liveWos = wos.filter((w) => w.status !== "cancelled");
  const started = liveWos.length ? await db.select({ part: workStep.part, process: workStep.process }).from(workStep).where(and(inArray(workStep.workOrderId, liveWos.map((w) => w.id)), isNotNull(workStep.startedAt))).orderBy(asc(workStep.seq)) : [];
  const pos = await db.select({ id: purchaseOrder.id, docNo: purchaseOrder.docNo, status: purchaseOrder.status }).from(purchaseOrder).where(eq(purchaseOrder.repairOrderId, roId));
  const cancelPos = pos.filter((p) => OPEN_PO.includes(p.status));
  const sentPos = pos.filter((p) => p.status === "sent");
  const moves = await db
    .select({ itemId: stockMove.itemId, qty: stockMove.qty, amountWon: stockMove.amountWon })
    .from(stockMove)
    .innerJoin(stockItem, eq(stockItem.id, stockMove.itemId))
    .where(and(eq(stockMove.repairOrderId, roId), eq(stockMove.reason, "use"), inArray(stockItem.kind, PART_KINDS), eq(stockItem.expiryTracked, false)));
  const back = partsToReturn(moves);
  const returned: NoRepair["returned"] = [];
  const why = `수리 없이 출고: ${reason}`;

  await db.transaction(async (tx) => {
    for (const e of openEsts) {
      await tx.update(estimateLine).set({ approved: false }).where(eq(estimateLine.estimateId, e.id));
      await tx
        .update(estimate)
        .set({ status: "declined", approvedAt: now, approvalMethod: "partner", approverName: confirmName ?? "수리 없이 출고", approvalRef: why, approvalRecordedBy: actor.id, updatedAt: now })
        .where(eq(estimate.id, e.id));
    }
    if (liveWos.length) await tx.update(workOrder).set({ status: "cancelled", updatedAt: now }).where(inArray(workOrder.id, liveWos.map((w) => w.id)));
    if (cancelPos.length) await tx.update(purchaseOrder).set({ status: "cancelled", cancelReason: why, updatedAt: now }).where(inArray(purchaseOrder.id, cancelPos.map((p) => p.id)));
    for (const b of back) {
      const [it] = await tx.select().from(stockItem).where(eq(stockItem.id, b.itemId));
      if (!it) continue;
      await tx.update(stockItem).set({ qty: it.qty + b.qty, updatedAt: now }).where(eq(stockItem.id, it.id));
      await postMove(tx, it, { branchId: r.branchId, qty: b.qty, reason: "use", ref: r.docNo, repairOrderId: roId, note: `${why} — 재고로 되돌림`, by: actor.id, at: now }, b.unitWon);
      returned.push({ item: it.name, qty: b.qty });
    }
    const rec: NoRepair = {
      at: now.toISOString(),
      by: actor.id,
      reason,
      confirmName,
      confirmVia,
      fromStatus: r.status,
      estimates: openEsts.map((e) => e.docNo),
      cancelledPos: cancelPos.map((p) => p.docNo),
      sentPos: sentPos.map((p) => p.docNo),
      returned,
      startedSteps: started.map(stepName),
    };
    await tx.update(repairOrder).set({ status: "cancelled", noRepair: rec, updatedAt: now }).where(eq(repairOrder.id, roId));
  });
  await writeAudit(db, { actorId: actor.id, action: "repair.no_repair", entityType: "repair_order", entityId: r.docNo, before: { status: r.status }, after: { reason, confirmName, confirmVia, estimates: openEsts.map((e) => e.docNo), cancelledPos: cancelPos.map((p) => p.docNo), sentPos: sentPos.map((p) => p.docNo), returned, started: started.map(stepName) } });
  const extra = [sentPos.length ? `업체에 보낸 발주 ${sentPos.map((p) => p.docNo).join(", ")} — 업체에 취소 연락 뒤 발주서에서 취소하세요` : "", started.length ? `시작한 공정 ${started.length}개 — 뗀 부품을 다시 달았는지 확인하세요` : ""].filter(Boolean).join(" / ");
  await notifyRole(db, "plant_manager", `수리 없이 출고: ${r.docNo} — ${reason}${extra ? `. ${extra}` : ""}`, `no-repair-${roId}`, `/repairs/${roId}#no-repair`);
  return { estimates: openEsts.length, cancelledPos: cancelPos.length, sentPos: sentPos.length, returned: returned.length, started: started.length };
}

export type NoRepairHint = { roId: string; docNo: string; reason: string; days: number };

async function recentOf(db: Db, where: { vehicleIds?: string[]; plate?: string }, now: Date): Promise<NoRepairHint | null> {
  const cfg = await loadNoRepairConfig(db);
  if (!cfg.recentDays) return null;
  const since = new Date(now.getTime() - cfg.recentDays * 86400_000);
  const rows = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, noRepair: repairOrder.noRepair, plate: vehicle.plateNo, vehicleId: repairOrder.vehicleId, updatedAt: repairOrder.updatedAt })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(repairOrder.status, "cancelled"), isNotNull(repairOrder.noRepair), gte(repairOrder.updatedAt, since), where.vehicleIds?.length ? inArray(repairOrder.vehicleId, where.vehicleIds) : undefined))
    .orderBy(desc(repairOrder.updatedAt));
  const key = where.plate ? normalizePlate(where.plate) : "";
  for (const r of rows) {
    if (!r.noRepair || new Date(r.noRepair.at) < since) continue;
    if (key && normalizePlate(r.plate) !== key) continue;
    return { roId: r.id, docNo: r.docNo, reason: r.noRepair.reason, days: Math.max(0, Math.floor((now.getTime() - new Date(r.noRepair.at).getTime()) / 86400_000)) };
  }
  return null;
}

/** 상담(불러온 주문)의 차가 최근 수리 없이 출고한 차인가 */
export async function noRepairHintOf(db: Db, consultationId: string, now = new Date()): Promise<NoRepairHint | null> {
  const [c] = await db.select({ vehicleId: consultation.vehicleId, result: consultation.result }).from(consultation).where(eq(consultation.id, consultationId));
  if (!c?.vehicleId || c.result === "converted") return null;
  return recentOf(db, { vehicleIds: [c.vehicleId] }, now);
}

/** 아직 안 불러온 주문(번호판만) */
export async function noRepairHintForOrder(db: Db, o: { plateNo?: string | null }, now = new Date()): Promise<NoRepairHint | null> {
  if (!normalizePlate(o.plateNo ?? "")) return null;
  return recentOf(db, { plate: o.plateNo ?? "" }, now);
}
