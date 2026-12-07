// 부품대기 출고·재입고 DB 쪽(대표 2026-12-07 '같은 수리 건 이어가기'). 규칙은 parts-out-rules.ts.
// 먼저 출고: 정비명세서 없이 내보내기만 기록하고 남은 공정에 표시(work_step.wait_parts). 수리 건은 '작업 중' 그대로.
// 재입고: 테크베이가 다시 상품화 접수한 주문(새 상담)을 같은 수리 건에 '2차'로 이어 붙인다(portal_order.repair_order_id).
// 새 견적·발급·승인 없음. 정비명세서·청구는 다 끝난 뒤 한 번만.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { consultation, portalOrder, repairOrder, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { normalizePlate } from "@/modules/customer/rules";
import { isProcess, PROCESSES } from "./work-rules";
import { awayDays, currentOut, newItems, visitNo, type PartsOut } from "./parts-out-rules";

export class PartsOutError extends UserError {}
type Actor = { id: string; roles: readonly Role[] };
const clean = (s: string | null | undefined) => (s ?? "").trim();

async function roRow(db: Db, roId: string) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) throw new PartsOutError("없는 수리 건입니다");
  return r;
}
async function lastWo(db: Db, roId: string) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  return w ?? null;
}

/** 공정 이름(파츠×작업이면 '파츠 작업') */
const stepName = (s: { part: string | null; process: string }) => [s.part, isProcess(s.process) ? PROCESSES[s.process].label : s.process].filter(Boolean).join(" ");

/** 부품대기 출고: 남은 공정에 표시하고 내보낸 기록을 남긴다(명세서·인수 서명 없음) */
export async function sendOutForParts(db: Db, actor: Actor, roId: string, input: { note: string; receiver: string }, now = new Date()) {
  if (!can(actor, "repair.write")) throw new PartsOutError("상담원·공장장·대표가 내보냅니다");
  const r = await roRow(db, roId);
  if (r.status !== "working") throw new PartsOutError("작업 중인 수리 건만 부품대기로 먼저 내보냅니다");
  if (currentOut(r.partsOut)) throw new PartsOutError("이미 부품대기로 나가 있습니다");
  const note = clean(input.note);
  if (!note) throw new PartsOutError("기다리는 부품을 적어 주세요(예: 운전석 테일램프)");
  const w = await lastWo(db, roId);
  if (!w) throw new PartsOutError("작업 지시서가 없습니다");
  const left = await db.select().from(workStep).where(and(eq(workStep.workOrderId, w.id), isNull(workStep.endedAt))).orderBy(asc(workStep.seq));
  if (!left.length) throw new PartsOutError("남은 공정이 없습니다. 최종 검사 뒤 출고 화면에서 내보내세요");
  await db.update(workStep).set({ waitParts: now }).where(inArray(workStep.id, left.map((s) => s.id)));
  const row: PartsOut = { outAt: now.toISOString(), outBy: actor.id, note, receiver: clean(input.receiver), steps: left.map((s) => s.id) };
  await db.update(repairOrder).set({ partsOut: [...(r.partsOut ?? []), row], updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "repair.parts_out", entityType: "repair_order", entityId: r.docNo, after: { note, receiver: row.receiver, steps: left.map(stepName), visit: visitNo(r.partsOut) } });
  await notifyRole(db, "plant_manager", `부품대기 출고: ${r.docNo} — ${note}. 남은 공정 ${left.length}개는 재입고 때 이어 합니다`, `parts-out-${roId}-${row.outAt}`, `/repairs/${roId}#parts-out`);
  return { steps: left.length };
}

/** 재입고(같은 수리 건 이어가기). 상품화 새 주문이 있으면 그 주문을 '몇 차'로 이어 붙인다 */
export async function backFromParts(db: Db, actor: Actor, roId: string, by: { orderId?: string; orderNo?: string } = {}, now = new Date()) {
  if (!can(actor, "repair.write")) throw new PartsOutError("상담원·공장장·대표가 받습니다");
  const r = await roRow(db, roId);
  const cur = currentOut(r.partsOut);
  if (!cur) throw new PartsOutError("부품대기로 나가 있는 차가 아닙니다");
  const list = [...(r.partsOut ?? [])];
  list[list.length - 1] = { ...cur, backAt: now.toISOString(), backBy: actor.id, ...(by.orderId ? { orderId: by.orderId } : {}), ...(by.orderNo ? { orderNo: by.orderNo } : {}) };
  const wos = await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.repairOrderId, roId));
  const waiting = wos.length ? await db.select({ id: workStep.id }).from(workStep).where(and(inArray(workStep.workOrderId, wos.map((x) => x.id)), isNull(workStep.endedAt))) : [];
  // 남은 공정은 다시 보통 공정으로. 앞 관제 차의 작업 번호는 지워 이번 방문 관제 차와 이름으로 다시 짝짓게 한다
  if (waiting.length) await db.update(workStep).set({ waitParts: null, rscTaskId: null }).where(inArray(workStep.id, waiting.map((s) => s.id)));
  await db.update(repairOrder).set({ partsOut: list, updatedAt: now }).where(eq(repairOrder.id, roId));
  const visit = visitNo(list);
  await writeAudit(db, { actorId: actor.id, action: "repair.parts_back", entityType: "repair_order", entityId: r.docNo, after: { visit, order: by.orderNo ?? by.orderId ?? null, waited: cur.note, steps: waiting.length } });
  await notifyRole(db, "plant_manager", `부품대기 재입고: ${r.docNo} ${visit}차 입고 — ${cur.note}. 남은 공정 ${waiting.length}개를 이어 하세요`, `parts-back-${roId}-${visit}`, `/repairs/${roId}#parts-out`);
  return { visit, steps: waiting.length };
}

export type ResumeHint = { roId: string; docNo: string; outAt: string; note: string; days: number };

/** 같은 차(번호판)로 부품대기로 나가 있는 수리 건 */
async function outRosOf(db: Db, vehicleIds: string[], now: Date): Promise<ResumeHint[]> {
  if (!vehicleIds.length) return [];
  const rows = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, partsOut: repairOrder.partsOut }).from(repairOrder).where(and(inArray(repairOrder.vehicleId, vehicleIds), eq(repairOrder.status, "working")));
  return rows.flatMap((r) => {
    const o = currentOut(r.partsOut);
    return o ? [{ roId: r.id, docNo: r.docNo, outAt: o.outAt, note: o.note, days: awayDays(o, now) }] : [];
  });
}

/** 상담(불러온 주문)의 차가 부품대기로 나가 있는 수리 건이면 그 건(이어 받기 후보) */
export async function resumeHintOf(db: Db, consultationId: string, now = new Date()): Promise<ResumeHint | null> {
  const [c] = await db.select({ vehicleId: consultation.vehicleId, result: consultation.result }).from(consultation).where(eq(consultation.id, consultationId));
  if (!c?.vehicleId || c.result === "converted") return null;
  return (await outRosOf(db, [c.vehicleId], now))[0] ?? null;
}

/** 아직 안 불러온 주문(번호판만)도 같은 차가 부품대기로 나가 있으면 알린다 */
export async function resumeHintForOrder(db: Db, o: { plateNo?: string | null }, now = new Date()): Promise<ResumeHint | null> {
  const key = normalizePlate(o.plateNo ?? "");
  if (!key) return null;
  const rows = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, partsOut: repairOrder.partsOut, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.status, "working"));
  for (const r of rows) {
    const c = currentOut(r.partsOut);
    if (c && normalizePlate(r.plate) === key) return { roId: r.id, docNo: r.docNo, outAt: c.outAt, note: c.note, days: awayDays(c, now) };
  }
  return null;
}

const itemTexts = (payload: unknown) => {
  const it = (payload as { items?: unknown } | null)?.items;
  return Array.isArray(it) ? it.map((x) => String((x as { content?: unknown })?.content ?? "").trim()).filter(Boolean) : [];
};

/**
 * 불러온 재입고 주문(상담)을 부품대기로 나가 있던 수리 건에 이어 붙인다: 주문에 수리 건을 적고, 상담은 '입고됨'으로,
 * 수리 건은 재입고. 작업 내용 확인·새 견적은 하지 않는다. 앞 주문에 없던 요청 줄이 있으면 공장장에게 '확인 필요'로 알린다
 */
export async function resumeFromOrder(db: Db, actor: Actor, consultationId: string, roId: string, now = new Date()) {
  const [o] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultationId));
  if (!o) throw new PartsOutError("불러온 주문이 아닙니다");
  if (o.repairOrderId) throw new PartsOutError("이미 수리 건에 이어 붙인 주문입니다");
  const [c] = await db.select().from(consultation).where(eq(consultation.id, consultationId));
  const r = await roRow(db, roId);
  if (!c || c.vehicleId !== r.vehicleId) throw new PartsOutError("같은 차의 수리 건에만 이어 붙입니다");
  if (!currentOut(r.partsOut)) throw new PartsOutError(`${r.docNo}는 부품대기로 나가 있는 수리 건이 아닙니다`);
  const [first] = r.consultationId ? await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.consultationId, r.consultationId)) : [];
  const added = newItems(itemTexts(first?.payload), itemTexts(o.payload));
  await db
    .update(portalOrder)
    .set({ repairOrderId: roId, checked: { at: now.toISOString(), by: actor.id, lines: [], resumeRoId: roId } as { at: string; by: string; lines: unknown[] } })
    .where(eq(portalOrder.id, o.id));
  await db.update(consultation).set({ result: "converted", updatedAt: now }).where(eq(consultation.id, consultationId));
  const b = await backFromParts(db, actor, roId, { orderId: o.id, orderNo: o.extNo ?? o.extId }, now);
  if (added.length) await notifyRole(db, "plant_manager", `확인 필요: ${r.docNo} 재입고 주문에 앞 주문에 없던 요청 ${added.length}줄 — ${added.join(", ").slice(0, 120)}. 같은 일이면 그대로, 새 일이면 변경 견적으로 더하세요`, `parts-new-${roId}-${b.visit}`, `/repairs/${roId}#parts-out`);
  return { ...b, added, docNo: r.docNo, orderId: o.id };
}

/** 수리 건 화면 '부품대기 출고' 칸 값 */
export async function partsOutView(db: Db, roId: string, now = new Date()) {
  const r = await roRow(db, roId);
  const list = r.partsOut ?? [];
  const cur = currentOut(list);
  const w = await lastWo(db, roId);
  const steps = w ? await db.select({ id: workStep.id, part: workStep.part, process: workStep.process, endedAt: workStep.endedAt, waitParts: workStep.waitParts }).from(workStep).where(eq(workStep.workOrderId, w.id)).orderBy(asc(workStep.seq)) : [];
  const left = steps.filter((s) => !s.endedAt).map((s) => ({ id: s.id, name: stepName(s), wait: !!s.waitParts }));
  const orders = await db.select({ id: portalOrder.id, extNo: portalOrder.extNo, extId: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.repairOrderId, roId));
  return { status: r.status, list, cur, days: cur ? awayDays(cur, now) : 0, visit: visitNo(list), left, orders };
}

/** 할 일(상담원·공장장): 부품대기로 나가 있는 차 — 부품이 들어왔는지 챙긴다 */
export async function partsOutTodos(db: Db, now = new Date()) {
  const rows = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, partsOut: repairOrder.partsOut, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.status, "working"));
  return rows.flatMap((r) => {
    const o = currentOut(r.partsOut);
    if (!o) return [];
    const d = awayDays(o, now);
    return [{ key: `parts-out-${r.id}`, when: d >= 7 ? ("late" as const) : ("soon" as const), what: `부품대기 출고 중: ${r.docNo} ${r.plate} · ${d}일째`, detail: `기다리는 부품: ${o.note}. 부품이 들어오면 업체에 재입고를 알리고, 차가 오면 불러온 주문에서 '이어 받기'`, href: `/repairs/${r.id}#parts-out` }];
  });
}

/** 지금 밖에 있는 수리 건 id(공장 안 차 목록에서 뺄 때) */
export async function outRoIds(db: Db, roIds: string[]) {
  if (!roIds.length) return new Set<string>();
  const rows = await db.select({ id: repairOrder.id, partsOut: repairOrder.partsOut }).from(repairOrder).where(inArray(repairOrder.id, roIds));
  return new Set(rows.filter((r) => currentOut(r.partsOut)).map((r) => r.id));
}
