// 부품대기 출고·재입고 DB 쪽(대표 2026-12-07 '같은 수리 건 이어가기'). 규칙은 parts-out-rules.ts.
// 먼저 출고: 내보낸 기록을 남기고 남은 공정에 표시(work_step.wait_parts). 수리 건은 '작업 중' 그대로.
// 기다리는 부품은 승인 견적의 부품 줄에서 고른다(대표 2026-12-10). 일반 고객은 승인 견적 금액을 받고 정비명세서(선납 문구)를 먼저 발행한다.
// 재입고: 테크베이가 다시 상품화 접수한 주문(새 상담)을 같은 수리 건에 '2차'로 이어 붙인다(portal_order.repair_order_id).
// 새 견적·발급·승인 없음. 업체 고객(테크베이 등) 정비명세서·청구는 다 끝난 뒤 한 번만.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, customer, estimateLine, portalOrder, purchaseLine, purchaseOrder, repairOrder, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { normalizePlate } from "@/modules/customer/rules";
import { isProcess, PROCESSES } from "./work-rules";
import { awayDays, cleanPartsOutConfig, currentOut, lastEta, newItems, partState, prepayLine, visitNo, type PartsOut, type PartsOutConfig, type WaitPart } from "./parts-out-rules";
import { issuePrepaidStatement } from "./inspect";
import { receiptView, recordPayment } from "@/modules/money/receipts";
import { isPayInMethod, isReceiptKind, receiptProblem, type PayInMethod } from "@/modules/money/rules";
import { assertOpenDay } from "@/modules/money/lock";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { estimate } from "@/db/schema";
import { josa } from "@/modules/platform/josa";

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

const CFG_KEY = "repair.parts_out";

export async function loadPartsOutConfig(db: Db): Promise<PartsOutConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, CFG_KEY));
  return cleanPartsOutConfig(c?.data);
}

/** 설정 › 작업·검사 기준 › 수리 없이 출고 탭의 '부품대기 선납 문구'(공장장·대표). 공장장이 바꾸면 대표에게 알린다 */
export async function savePartsOutConfig(db: Db, actor: Actor, next: PartsOutConfig, now = new Date()) {
  if (!can(actor, "diag.confirm")) throw new PartsOutError("부품대기 출고 설정은 공장장·대표가 고칩니다");
  const before = await loadPartsOutConfig(db);
  const data = cleanPartsOutConfig(next);
  await db.insert(appConfig).values({ key: CFG_KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "parts_out.config", entityType: "app_config", entityId: CFG_KEY, before, after: data });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", "부품대기 선납 문구를 바꿨습니다", `parts-out-config:${now.toISOString()}`, "/settings/work-basis?tab=norepair");
}

/** 승인 견적의 부품 줄과 지금 형편(발주·입고). 발주 줄은 앞 차수 줄에 붙어 있을 수 있어 처음 줄(fromLineId)로 맞춘다 */
export async function waitPartsOf(db: Db, roId: string): Promise<WaitPart[]> {
  const w = await lastWo(db, roId);
  if (!w) return [];
  const lines = await db.select({ id: estimateLine.id, name: estimateLine.name, qty: estimateLine.qty, from: estimateLine.fromLineId, item: estimateLine.stockItemId }).from(estimateLine).where(and(eq(estimateLine.estimateId, w.estimateId), eq(estimateLine.category, "part"), eq(estimateLine.approved, true))).orderBy(asc(estimateLine.seq));
  if (!lines.length) return [];
  const all = await db.select({ id: estimateLine.id, from: estimateLine.fromLineId }).from(estimateLine).innerJoin(estimate, eq(estimate.id, estimateLine.estimateId)).where(eq(estimate.repairOrderId, roId));
  const rootOf = new Map(all.map((l) => [l.id, l.from ?? l.id]));
  const pls = await db
    .select({ lineId: purchaseLine.estimateLineId, received: purchaseLine.receivedQty, status: purchaseOrder.status, dueOn: purchaseOrder.dueOn, item: purchaseLine.stockItemId })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(eq(purchaseOrder.repairOrderId, roId));
  return lines.map((l) => {
    const root = l.from ?? l.id;
    // 같은 처음 줄이어도 품목이 다르면(줄을 고쳐 부품을 바꿈) 그 부품의 발주가 아니다(대표 2026-12-17)
    const mine = pls.filter((p) => p.lineId && (rootOf.get(p.lineId) ?? p.lineId) === root && (!l.item || !p.item || l.item === p.item)).map((p) => ({ status: p.status, dueOn: p.dueOn, receivedQty: p.received }));
    return { id: l.id, name: l.name, ...partState(l.qty, mine) };
  });
}

/** 일반 고객(업체 고객이 아님)인가: 일반 고객은 먼저 출고 때 승인 견적 금액을 받는다(대표 2026-12-10) */
async function isGeneral(db: Db, customerId: string) {
  const [c] = await db.select({ kind: customer.kind }).from(customer).where(eq(customer.id, customerId));
  return c?.kind !== "business";
}

export type SendOutInput = {
  /** 기다리는 부품(승인 견적의 부품 줄 id) */
  lineIds?: string[];
  /** 견적에 부품 줄이 없을 때만 쓰는 글(예전 방식) */
  note?: string;
  /** 차 가져간 사람 또는 세워 둔 구역 */
  receiver: string;
  /** 일반 고객 수납: card·cash·transfer·receivable */
  payMethod?: string;
  receiptKind?: string;
  receiptNo?: string;
};

/** 부품대기 출고: 남은 공정에 표시하고 내보낸 기록을 남긴다. 일반 고객은 승인 견적 금액 수납 + 정비명세서(선납 문구) 먼저 발행 */
export async function sendOutForParts(db: Db, actor: Actor, roId: string, input: SendOutInput, now = new Date()) {
  if (!can(actor, "repair.write")) throw new PartsOutError("상담원·공장장·대표가 내보냅니다");
  const r = await roRow(db, roId);
  if (r.status !== "working") throw new PartsOutError("작업 중인 수리 건만 부품대기로 먼저 내보냅니다");
  if (currentOut(r.partsOut)) throw new PartsOutError("이미 부품대기로 나가 있습니다");
  const parts = await waitPartsOf(db, roId);
  const picked = parts.filter((p) => (input.lineIds ?? []).includes(p.id));
  const note = picked.length ? picked.map((p) => p.name).join(", ") : clean(input.note);
  if (!note) throw new PartsOutError(parts.length ? "기다리는 부품을 골라 주세요" : "기다리는 부품을 적어 주세요(예: 운전석 테일램프)");
  const w = await lastWo(db, roId);
  if (!w) throw new PartsOutError("작업 지시서가 없습니다");
  const left = await db.select().from(workStep).where(and(eq(workStep.workOrderId, w.id), isNull(workStep.endedAt))).orderBy(asc(workStep.seq));
  if (!left.length) throw new PartsOutError("남은 공정이 없습니다. 최종 검사 뒤 출고 화면에서 내보내세요");

  // 일반 고객: 승인 견적 금액을 받고 내보낸다(대표 2026-12-10). 보험 건은 고객 몫만
  let prepaid: PartsOut["prepaid"];
  if (await isGeneral(db, r.customerId)) {
    const method = clean(input.payMethod);
    if (method !== "receivable" && !isPayInMethod(method)) throw new PartsOutError("일반 고객은 견적 금액을 받고 내보냅니다. 받은 방법(카드·현금·계좌 이체, 못 받았으면 미수)을 골라 주세요");
    const kind = method === "card" ? "card_slip" : clean(input.receiptKind) || "cash_receipt";
    if (isPayInMethod(method)) {
      if (!can(actor, "money.receive")) throw new PartsOutError("수납은 상담원·공장장·회계 담당·대표가 기록합니다");
      if (!isReceiptKind(kind)) throw new PartsOutError("고객에게 준 증빙을 골라 주세요");
      const v = await receiptView(db, roId);
      const pol = await loadPolicy(db, seoulDate(now));
      if (v.remain > 0) {
        const prob = receiptProblem(method as PayInMethod, kind, v.remain, clean(input.receiptNo), pol["tax.cash_receipt_must"]);
        if (prob) throw new PartsOutError(prob);
        await assertOpenDay(db, seoulDate(now), r.branchId);
      }
    }
    const cfg = await loadPartsOutConfig(db);
    const names = picked.length ? picked.map((p) => p.name) : [note];
    const st = await issuePrepaidStatement(db, { id: actor.id, roles: [...actor.roles] }, roId, { text: prepayLine(cfg.prepayText, names, lastEta(picked)), parts: names, lineIds: picked.map((p) => p.id), outOn: seoulDate(now) }, now);
    let amount = 0;
    let payNo: string | null = null;
    if (isPayInMethod(method)) {
      const v = await receiptView(db, roId);
      amount = Math.max(0, v.remain);
      if (amount > 0) {
        const p = await recordPayment(db, { id: actor.id, roles: [...actor.roles] }, roId, { method, amountWon: amount, receivedOn: seoulDate(now), receiptKind: kind, receiptNo: clean(input.receiptNo), payerName: clean(input.receiver), note: `부품대기 선납(${note})` }, now);
        payNo = p.docNo;
      }
    } else {
      const v = await receiptView(db, roId);
      await notifyRole(db, "accounting", `미수 부품대기 출고: ${r.docNo} ${Math.max(0, v.remain).toLocaleString("ko-KR")}원 — 수납을 챙기세요(STD-12)`, `ar-pout-${r.docNo}-${now.toISOString()}`, `/repairs/${roId}/delivery`);
    }
    prepaid = { method, amountWon: amount, statementNo: st.docNo, paymentNo: payNo };
  }

  await db.update(workStep).set({ waitParts: now }).where(inArray(workStep.id, left.map((s) => s.id)));
  const row: PartsOut = { outAt: now.toISOString(), outBy: actor.id, note, receiver: clean(input.receiver), steps: left.map((s) => s.id), ...(picked.length ? { lines: picked.map((p) => p.id) } : {}), ...(prepaid ? { prepaid } : {}) };
  await db.update(repairOrder).set({ partsOut: [...(r.partsOut ?? []), row], updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "repair.parts_out", entityType: "repair_order", entityId: r.docNo, after: { note, receiver: row.receiver, steps: left.map(stepName), visit: visitNo(r.partsOut), ...(prepaid ? { prepaid } : {}) } });
  await notifyRole(db, "plant_manager", `부품대기 출고: ${r.docNo} — ${note}. 남은 공정 ${left.length}개는 재입고 때 이어 합니다`, `parts-out-${roId}-${row.outAt}`, `/repairs/${roId}#parts-out`);
  return { steps: left.length, prepaid: prepaid ?? null };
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
  if (!currentOut(r.partsOut)) throw new PartsOutError(`${r.docNo}${josa(r.docNo, "은")} 부품대기로 나가 있는 수리 건이 아닙니다`);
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
  const parts = r.status === "working" ? await waitPartsOf(db, roId) : [];
  const general = await isGeneral(db, r.customerId);
  const remain = general && !cur && r.status === "working" ? Math.max(0, (await receiptView(db, roId)).remain) : 0;
  // 테크베이 차: 같은 차로 새로 불러온 주문(재접수)이 있으면 그 상담 — '이어 받기' 단추(대표 2026-12-10)
  const again = cur
    ? (
        await db
          .select({ id: consultation.id, createdAt: consultation.createdAt, extNo: portalOrder.extNo })
          .from(consultation)
          .innerJoin(portalOrder, eq(portalOrder.consultationId, consultation.id))
          .where(and(eq(consultation.vehicleId, r.vehicleId), isNull(portalOrder.repairOrderId)))
          .orderBy(desc(consultation.createdAt))
      ).find((c) => c.createdAt && c.createdAt.getTime() >= new Date(cur.outAt).getTime() && c.id !== r.consultationId) ?? null
    : null;
  return { status: r.status, list, cur, days: cur ? awayDays(cur, now) : 0, visit: visitNo(list), left, orders, parts, general, remain, again };
}

/** 차를 가져간 사람·구역 고르기 목록: 고객(업체) 이름·담당자 + 공장 배치도에서 차 놓는 구역 */
export async function receiverOptions(db: Db, roId: string): Promise<string[]> {
  const r = await roRow(db, roId);
  const [c] = await db.select({ name: customer.name, contact: customer.contactName }).from(customer).where(eq(customer.id, r.customerId));
  const { loadPlan } = await import("@/modules/dashboard/floor-store");
  const zones = (await loadPlan(db)).plan.zones.filter((z) => z.role === "room" || z.role === "ready").map((z) => z.name.trim());
  const past = (r.partsOut ?? []).map((o) => o.receiver);
  return [...new Set([c?.contact ?? "", c?.name ?? "", ...past, ...zones].map((x) => (x ?? "").trim()).filter(Boolean))];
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
