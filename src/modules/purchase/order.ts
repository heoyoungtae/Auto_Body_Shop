// 발주·입고 검수(STD-07 5·6절, F-07-02)
// 수리 건 부품: 고객이 승인한 견적의 부품 줄로 발주서를 저절로 만든다(5.1). 도료·소모품: 안전 재고 아래면 재고 화면에서 만든다(5.2).
// 작성(공장장) → 승인(전결 '발주·외주': 금액별) → 발주서 보내기(승인 전에는 못 보냄) → 납기 회신 → 입고 검수(합격분 재고·차량 연결, 불합격분 반품 대기) → 세금계산서 연결.
import { loadPolicy } from "@/modules/platform/policy";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { isPayTerm } from "@/modules/money/rules";
import { postMove } from "./cost";
import { recordPrice } from "./price";
import { branchStock } from "./transfer";
import { buyUnitOf, isStockKind, packOf, poDueDefault } from "./rules";
import { appUser, customer, estimate, estimateLine, purchaseLine, purchaseOrder, purchaseReceipt, repairOrder, stockItem, stockLot, supplier, supplierPrice, vehicle, workOrder } from "@/db/schema";
import { carOfRo, linkOrderLines, positionsOf, quickPart, resolveItem } from "./car-part";
import { orderState } from "./order-match";
import { rolesOf } from "@/modules/approval/line";
import { can } from "@/modules/auth/permissions";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { resolveApprover } from "@/modules/platform/delegation";
import { actorBranch, branchDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { addDays, seoulDate } from "@/modules/platform/time";
import { issueNc } from "@/modules/quality/nc";
import { isPartCode, PART_CODES } from "@/modules/repair/estimate-rules";
import { isSentVia, lateForRepair, poIssues, poTotals, receiptNeed, SENT_VIA } from "./rules";
import { loadMoneyBasis } from "./money-basis-store";
import { markEmergency, usableSupplier } from "./supplier";
import { josa } from "@/modules/platform/josa";

export class PurchaseError extends UserError {}
type Actor = { id: string; roles: Role[] };
const clean = (s: string | null | undefined) => (s ?? "").trim() || null;
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function poRow(db: Db, id: string) {
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, id));
  if (!o) throw new PurchaseError("발주서를 찾을 수 없습니다");
  return o;
}

function mustOrder(actor: Actor) {
  if (!can(actor, "purchase.order")) throw new PurchaseError("발주는 공장장·대표가 합니다");
}

function mustDraft(o: { status: string; docNo: string }) {
  if (o.status !== "draft") throw new PurchaseError(`${o.docNo}${josa(o.docNo, "은")} 작성 중이 아니라 고칠 수 없습니다${o.status === "review" ? "(승인 대기 — 승인자가 되돌리면 고칠 수 있음)" : ""}`);
}

async function recalc(db: Db, id: string) {
  const lines = await db.select({ qty: purchaseLine.qty, unitWon: purchaseLine.unitWon }).from(purchaseLine).where(eq(purchaseLine.orderId, id));
  const t = poTotals(lines);
  await db.update(purchaseOrder).set({ supplyWon: t.supply, totalWon: t.total, updatedAt: new Date() }).where(eq(purchaseOrder.id, id));
  return t;
}

/** 수리 건 출고 약속일: 작업 지시서 → 견적 순 */
export async function roDueDate(db: Db, roId: string) {
  const [w] = await db.select({ d: workOrder.dueDate }).from(workOrder).where(and(eq(workOrder.repairOrderId, roId), isNotNull(workOrder.dueDate))).orderBy(desc(workOrder.createdAt)).limit(1);
  if (w?.d) return w.d;
  const [e] = await db.select({ d: estimate.dueDate }).from(estimate).where(and(eq(estimate.repairOrderId, roId), isNotNull(estimate.dueDate))).orderBy(desc(estimate.createdAt)).limit(1);
  return e?.d ?? null;
}

/** payTerm 을 비우면 업체 결제 조건을 따른다 */
export type OrderHeader = { supplierId: string; dueOn: string; note: string; payTerm?: string; payDay?: number | null };

/** 요청 납기 처음 값: 정책값 stock.po_due_cutoff_hour(처음 17시) 전이면 오늘, 뒤면 다음 날(대표 2026-12-10) */
export async function defaultDueOn(db: Db, now = new Date()) {
  return poDueDefault(now, (await loadPolicy(db, seoulDate(now)))["stock.po_due_cutoff_hour"]);
}

export async function createOrder(db: Db, actor: Actor, input: { kind: "repair" | "stock"; repairOrderId?: string | null; supplierId?: string | null; dueOn?: string | null; note?: string; lines?: LineInput[] }, now = new Date()) {
  mustOrder(actor);
  if (input.kind === "repair" && !input.repairOrderId) throw new PurchaseError("수리 건 부품 발주는 수리 건에서 만듭니다");
  // 만들 때 품목을 같이 적었으면(한꺼번에 넣기) 먼저 확인한다. 품목 없이 만들어도 되고 나중에 넣는다
  const vals = input.lines?.some((l) => l.name.trim()) ? await prepareLines(db, input.kind, input.lines, { actorId: actor.id, supplierId: input.supplierId ?? null, roId: input.repairOrderId ?? null, now }) : [];
  // 수리 건 발주는 그 수리 건의 지점, 재고 발주는 발주하는 사람의 지금 지점
  const [ro] = input.repairOrderId ? await db.select({ b: repairOrder.branchId }).from(repairOrder).where(eq(repairOrder.id, input.repairOrderId)) : [];
  const branchId = ro?.b ?? actorBranch(actor);
  // 거래(transaction) 밖에서 미리 읽는다(안에서 db 로 읽으면 연결 하나인 DB에서 멈춤)
  const dueOn = input.dueOn || (await defaultDueOn(db, now));
  const id = await db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "PO", now, branchId);
    const [o] = await tx
      .insert(purchaseOrder)
      .values({ docNo, branchId, kind: input.kind, repairOrderId: input.repairOrderId ?? null, supplierId: input.supplierId || null, dueOn, note: clean(input.note), createdBy: actor.id, createdAt: now, updatedAt: now })
      .returning({ id: purchaseOrder.id });
    let seq = 0;
    for (const v of vals) await tx.insert(purchaseLine).values({ orderId: o.id, seq: ++seq, ...v });
    return o.id;
  });
  await recalc(db, id);
  return id;
}

/**
 * 5.1 견적 승인 → 승인한 부품 줄로 발주서(작성 중)를 만든다. 이미 발주서에 들어간 견적 줄은 빼고, 없으면 만들지 않는다.
 * 줄마다 등록 품목을 잇고(없으면 간편 등록), 품목의 거래처별로 발주서를 나눠 업체·단가(업체 단가표)를 미리 채운다.
 * 거래처를 모르는 줄은 한 장에 모아 공장장이 업체를 고른다.
 */
export async function draftFromEstimate(db: Db, estimateId: string, actorId: string | null, now = new Date()) {
  const st = await orderState(db, estimateId);
  const e = st?.e ? (await db.select().from(estimate).where(eq(estimate.id, estimateId)))[0] : null;
  if (!st || !e || (e.status !== "accepted" && e.status !== "partial")) return null;
  // 이미 발주한 부품은 다시 넣지 않는다. 같은 처음 줄이어도 품목이 바뀌었으면(줄을 고쳐 부품을 바꿈) 새 부품으로 발주하고,
  // 수량이 늘었으면 늘어난 만큼만 발주한다(대표 2026-12-17 "새로 들어간 부품이 자동발주 안됨")
  const left = st.parts.filter((p) => st.short.has(p.id)).map((p) => ({ ...p, qty: st.short.get(p.id)! }));
  if (!left.length) return null;
  const [ro] = await db.select({ docNo: repairOrder.docNo, branchId: repairOrder.branchId }).from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const dueDefault = await defaultDueOn(db, now);
  const made = await db.transaction(async (tx) => {
    // 원칙(대표 2026-12-01): 등록되지 않은 부품은 쓰지 않는다 — 줄마다 등록 품목을 정한다(없으면 간편 등록·보완 필요)
    const car = await carOfRo(tx, e.repairOrderId);
    const pos = await positionsOf(tx, left.map((p) => p.id));
    const rows: { p: (typeof left)[number]; itemId: string; supplierId: string | null; unitWon: number }[] = [];
    for (const p of left) {
      const r = await resolveItem(tx, actorId, { ...p, stockItemId: p.stockItemId ?? pos.get(p.id)?.stockItemId }, { car, position: pos.get(p.id)?.position, make: true, supplierId: p.supplierId }, now);
      const itemId = r.id!;
      if (!p.stockItemId) await tx.update(estimateLine).set({ stockItemId: itemId }).where(eq(estimateLine.id, p.id));
      // 업체는 견적 부품 줄에서 고른 주문 업체(대표 2026-12-08: 거래처가 그때그때 달라 품목 거래처를 그대로 쓰면 잘못 주문된다).
      // 고르지 않은 줄은 품목 거래처로 채우지 않고 '업체 고를 발주서'로 모아 공장장이 고른다. 단가는 그 업체 단가표에서
      const [it] = await tx.select({ unitWon: stockItem.unitWon }).from(stockItem).where(eq(stockItem.id, itemId));
      let supplierId = p.supplierId ?? null;
      if (supplierId) {
        const [sp] = await tx.select({ status: supplier.status }).from(supplier).where(eq(supplier.id, supplierId));
        if (!sp || sp.status === "stopped" || sp.status === "rejected") supplierId = null;
      }
      const [sp] = supplierId ? await tx.select({ unitWon: supplierPrice.unitWon }).from(supplierPrice).where(and(eq(supplierPrice.itemId, itemId), eq(supplierPrice.supplierId, supplierId))) : [];
      rows.push({ p, itemId, supplierId, unitWon: sp?.unitWon || it?.unitWon || p.unitWon });
    }
    // 거래처별로 발주서를 나눈다(거래처 모르는 줄은 한 장에 모아 공장장이 업체를 고름)
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.supplierId ?? "", [...(groups.get(r.supplierId ?? "") ?? []), r]);
    const out: { id: string; docNo: string; n: number; supplierId: string | null }[] = [];
    for (const [sup, rs] of groups) {
      const docNo = await branchDocNo(tx, "PO", now, ro?.branchId);
      const [o] = await tx
        .insert(purchaseOrder)
        .values({ docNo, branchId: ro?.branchId, kind: "repair", repairOrderId: e.repairOrderId, estimateId, supplierId: sup || null, dueOn: dueDefault, note: `견적 ${e.docNo} 승인 부품`, createdBy: actorId, createdAt: now, updatedAt: now })
        .returning({ id: purchaseOrder.id, docNo: purchaseOrder.docNo });
      let seq = 0;
      for (const r of rs)
        await tx.insert(purchaseLine).values({ orderId: o.id, seq: ++seq, name: r.p.name, partNo: r.p.partNo, partCode: r.p.partCode, qty: r.p.qty, unitWon: r.unitWon, estimateLineId: r.p.id, stockItemId: r.itemId });
      out.push({ ...o, n: rs.length, supplierId: sup || null });
    }
    // 업체가 정해진 발주서가 먼저(돌려주는 id 는 첫 장)
    return out.sort((x, y) => Number(!x.supplierId) - Number(!y.supplierId));
  });
  for (const o of made) {
    await recalc(db, o.id);
    await writeAudit(db, { actorId, action: "purchase.auto", entityType: "purchase_order", entityId: o.docNo, after: { estimate: e.docNo, lines: o.n, supplier: o.supplierId } });
    await notifyRole(db, "plant_manager", `부품 발주 준비: ${o.docNo}(${ro?.docNo ?? ""}) ${o.n}개 품목 — ${o.supplierId ? "업체·단가를 확인해" : "업체를 고르고"} 승인 요청하세요`, `po-auto-${o.id}`, `/purchases/${o.id}`, { actorId });
  }
  return made[0]?.id ?? null;
}

export async function saveOrderHeader(db: Db, actor: Actor, id: string, input: OrderHeader, now = new Date()) {
  mustOrder(actor);
  const o = await poRow(db, id);
  mustDraft(o);
  if (input.dueOn && !DATE.test(input.dueOn)) throw new PurchaseError("요청 납기 날짜를 확인해 주세요");
  // 발주서의 업체는 필수(대표 2026-12-08). 저절로 만든 '업체 고를 발주서'도 사람이 저장할 때는 업체를 골라야 한다
  if (!input.supplierId) throw new PurchaseError("업체를 골라 주세요(발주서 업체는 필수)");
  if (input.supplierId) {
    const [s] = await db.select({ status: supplier.status, name: supplier.name }).from(supplier).where(eq(supplier.id, input.supplierId));
    if (!s) throw new PurchaseError("업체를 찾을 수 없습니다");
    if (s.status === "stopped" || s.status === "rejected") throw new PurchaseError(`${s.name}${josa(s.name, "은")} 거래할 수 없는 업체입니다`);
  }
  const term = input.payTerm || null;
  if (term && !isPayTerm(term)) throw new PurchaseError("결제 조건을 골라 주세요");
  if (term === "next_day" && (input.payDay == null || input.payDay < 1 || input.payDay > 31)) throw new PurchaseError("'익월 ○일'이면 결제일(1~31)을 적어 주세요");
  await db
    .update(purchaseOrder)
    .set({ supplierId: input.supplierId || null, dueOn: input.dueOn || null, note: clean(input.note), payTerm: term, payDay: term === "next_day" ? input.payDay! : null, updatedAt: now })
    .where(eq(purchaseOrder.id, id));
  // 수리 건 발주서 업체를 바꾸면 이 발주서 줄이 나온 견적 부품 줄의 주문 업체도 같이 바꾼다(대표 2026-12-10)
  if (o.kind === "repair" && input.supplierId !== o.supplierId) {
    const ids = (await db.select({ id: purchaseLine.estimateLineId }).from(purchaseLine).where(and(eq(purchaseLine.orderId, id), isNotNull(purchaseLine.estimateLineId)))).map((r) => r.id!);
    if (ids.length) await db.update(estimateLine).set({ supplierId: input.supplierId }).where(inArray(estimateLine.id, ids));
  }
}

/** newItem: 고를 품목이 없으면 이 줄 이름으로 간편 등록(수리 건 차종, 보완 필요) */
export type LineInput = {
  name: string;
  partNo?: string;
  spec?: string;
  partCode?: string | null;
  qty: number;
  unitWon: number;
  stockItemId?: string | null;
  note?: string;
  newItem?: boolean;
  /** 재고 발주의 새 품목 구분(도료·소모품·상비 부품). 품목 칸 하나로 합친 뒤 등록 안 된 이름이면 간편 등록할 때 씀(대표 2026-12-08) */
  newKind?: string;
};

function lineValues(l: LineInput) {
  if (!l.name.trim()) throw new PurchaseError("품명을 적어 주세요");
  if (!Number.isInteger(l.qty) || l.qty < 1) throw new PurchaseError("수량은 1 이상입니다");
  if (!Number.isInteger(l.unitWon) || l.unitWon < 0) throw new PurchaseError("단가를 확인해 주세요");
  if (l.partCode && !isPartCode(l.partCode)) throw new PurchaseError("부품 코드를 골라 주세요");
  return { name: l.name.trim(), partNo: clean(l.partNo), spec: clean(l.spec), partCode: l.partCode || null, qty: l.qty, unitWon: l.unitWon, stockItemId: l.stockItemId || null, note: clean(l.note) };
}

export async function saveOrderLine(db: Db, actor: Actor, orderId: string, lineId: string | null, input: LineInput) {
  mustOrder(actor);
  const o = await poRow(db, orderId);
  mustDraft(o);
  const v = lineValues(input);
  if (input.newItem && !v.stockItemId) v.stockItemId = (await quickPart(db, actor.id, { name: v.name, partNo: v.partNo, partCode: v.partCode, unitWon: v.unitWon, vatMode: "excluded", supplierId: o.supplierId, car: o.kind === "repair" ? await carOfRo(db, o.repairOrderId) : null })).id;
  let keepItem: string | null = null;
  if (lineId) {
    const [l0] = await db.select({ s: purchaseLine.stockItemId }).from(purchaseLine).where(and(eq(purchaseLine.id, lineId), eq(purchaseLine.orderId, orderId)));
    keepItem = l0?.s ?? null;
  }
  // 사용 중지·소진 후 중지 품목은 새로 발주하지 않는다(이미 있는 줄을 고치는 것은 괜찮다)
  if (v.stockItemId && v.stockItemId !== keepItem) {
    const [it] = await db.select().from(stockItem).where(eq(stockItem.id, v.stockItemId));
    if (!it) throw new PurchaseError("재고 품목을 찾을 수 없습니다");
    if (!it.active || it.windDown) {
      const [rep] = it.replacedById ? await db.select({ name: stockItem.name }).from(stockItem).where(eq(stockItem.id, it.replacedById)) : [];
      throw new PurchaseError(`${it.name}${josa(it.name, "은")} ${it.active ? "소진 후 중지" : "사용 중지"} 품목이라 발주하지 않습니다${rep ? `. 대신 ${rep.name}${josa(rep.name, "을")} 고르세요` : ""}`);
    }
  }
  if (lineId) {
    const [l] = await db.select().from(purchaseLine).where(and(eq(purchaseLine.id, lineId), eq(purchaseLine.orderId, orderId)));
    if (!l) throw new PurchaseError("줄을 찾을 수 없습니다");
    // 견적에서 온 부품은 고객이 고른 부품 코드를 바꿀 수 없다(바꾸려면 고객의 새 승인)
    if (l.estimateLineId && v.partCode !== l.partCode)
      throw new PurchaseError(`부품 코드는 견적에서 고객이 고른 '${PART_CODES[l.partCode as keyof typeof PART_CODES] ?? l.partCode}'${josa(PART_CODES[l.partCode as keyof typeof PART_CODES] ?? l.partCode, "과")} 같아야 합니다. 바꾸려면 추가 견적으로 고객 승인을 새로 받으세요`);
    if (l.estimateLineId && v.qty > l.qty) throw new PurchaseError("견적에서 승인한 수량보다 많이 발주할 수 없습니다");
    await db.update(purchaseLine).set(v).where(eq(purchaseLine.id, lineId));
  } else {
    const [{ n }] = await db.select({ n: purchaseLine.seq }).from(purchaseLine).where(eq(purchaseLine.orderId, orderId)).orderBy(desc(purchaseLine.seq)).limit(1).then((r) => (r.length ? r : [{ n: 0 }]));
    await db.insert(purchaseLine).values({ orderId, seq: n + 1, ...v });
  }
  await recalc(db, orderId);
}

/** 여러 줄 품목 확인. 품명이 빈 줄은 건너뛰고, 한 줄이라도 틀리면 몇 번째 줄인지 알려 주고 막는다. 사용 중지 품목도 막는다 */
async function prepareLines(db: Db, kind: string, inputs: LineInput[], ctx?: { actorId: string; supplierId: string | null; roId: string | null; now: Date }) {
  const rows = inputs.filter((l) => l.name.trim());
  if (!rows.length) throw new PurchaseError("넣을 품목이 없습니다. 품명을 한 줄 이상 적어 주세요");
  const vals = rows.map((l, i) => {
    try {
      return lineValues(l);
    } catch (e) {
      throw new PurchaseError(`${i + 1}번째 줄(${l.name.trim()}): ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  // 등록되지 않은 이름의 줄은 그 자리에서 간편 등록한다(대표 2026-12-08 '품목' 한 칸): 수리 건은 그 차종 부품, 재고 발주는 고른 구분(도료·소모품·상비 부품)
  if (ctx) {
    const car = kind === "repair" ? await carOfRo(db, ctx.roId) : null;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      const l = rows[i];
      if (v.stockItemId) continue;
      const k = l.newKind && isStockKind(l.newKind) && l.newKind !== "car_part" ? l.newKind : null;
      // 재고 발주에서 구분을 안 준 줄은 그대로 둔다(승인 요청 때 '등록 품목 없음'으로 막힘)
      if (kind !== "repair" && !k) continue;
      v.stockItemId = (await quickPart(db, ctx.actorId, { name: v.name, partNo: v.partNo, partCode: v.partCode, unitWon: v.unitWon, vatMode: "excluded", supplierId: ctx.supplierId, car, kind: k ?? undefined }, ctx.now)).id;
    }
  }
  const itemIds = [...new Set(vals.map((v) => v.stockItemId).filter((x): x is string => !!x))];
  if (itemIds.length) {
    const items = await db.select().from(stockItem).where(inArray(stockItem.id, itemIds));
    if (items.length !== itemIds.length) throw new PurchaseError("재고 품목을 찾을 수 없습니다");
    const off = items.filter((it) => !it.active || it.windDown);
    if (off.length) throw new PurchaseError(`사용 중지(예정) 품목은 발주하지 않습니다: ${off.map((it) => it.name).join(", ")}`);
  }
  // 수리 건 발주의 부품 줄은 부품 코드가 있어야 한다. 도료·소모품 줄(대표 2026-12-08 수리 건에도 넣음)은 부품 코드가 없다
  if (kind === "repair") {
    const kinds = new Map(itemIds.length ? (await db.select({ id: stockItem.id, kind: stockItem.kind }).from(stockItem).where(inArray(stockItem.id, itemIds))).map((x) => [x.id, x.kind]) : []);
    vals.forEach((v, i) => {
      const k = v.stockItemId ? kinds.get(v.stockItemId) : null;
      if (!v.partCode && (!k || k === "car_part" || k === "part")) throw new PurchaseError(`${i + 1}번째 줄(${v.name}): 부품 코드를 골라 주세요`);
      if (v.partCode && (k === "paint" || k === "consumable")) v.partCode = null;
    });
  }
  return vals;
}

/** 여러 줄을 한꺼번에 넣는다(대표 지시 2026-11-12 "항목 추가는 한꺼번에") */
export async function addOrderLines(db: Db, actor: Actor, orderId: string, inputs: LineInput[]) {
  mustOrder(actor);
  const o = await poRow(db, orderId);
  mustDraft(o);
  const vals = await prepareLines(db, o.kind, inputs, { actorId: actor.id, supplierId: o.supplierId, roId: o.repairOrderId, now: new Date() });
  await db.transaction(async (tx) => {
    const [{ n }] = await tx.select({ n: purchaseLine.seq }).from(purchaseLine).where(eq(purchaseLine.orderId, orderId)).orderBy(desc(purchaseLine.seq)).limit(1).then((r) => (r.length ? r : [{ n: 0 }]));
    let seq = n;
    for (const v of vals) await tx.insert(purchaseLine).values({ orderId, seq: ++seq, ...v });
  });
  await recalc(db, orderId);
  return vals.length;
}

export async function removeOrderLine(db: Db, actor: Actor, orderId: string, lineId: string) {
  mustOrder(actor);
  mustDraft(await poRow(db, orderId));
  await db.delete(purchaseLine).where(and(eq(purchaseLine.id, lineId), eq(purchaseLine.orderId, orderId)));
  await recalc(db, orderId);
}

/** 승인 요청(5.3~5.4): 승인자는 전결 규정 '발주·외주'로 금액에 따라 정한다 */
export async function submitOrder(db: Db, actor: Actor, id: string, emergency: boolean, now = new Date()) {
  mustOrder(actor);
  const o = await poRow(db, id);
  mustDraft(o);
  // 원칙(대표 2026-12-01): 등록되지 않은 부품은 쓰지 않는다. 승인 요청 전에 한 번 더 자동으로 잇고(수리 건 부품은 간편 등록), 남은 줄은 막는다
  await db.transaction((tx) => linkOrderLines(tx, id, actor.id, now));
  const lines = await db.select().from(purchaseLine).where(eq(purchaseLine.orderId, id)).orderBy(asc(purchaseLine.seq));
  const lineIds = [...new Set(lines.map((l) => l.stockItemId).filter((x): x is string => !!x))];
  const kindOf = new Map(lineIds.length ? (await db.select({ id: stockItem.id, kind: stockItem.kind }).from(stockItem).where(inArray(stockItem.id, lineIds))).map((x) => [x.id, x.kind]) : []);
  const issues = poIssues(o, lines.map((l) => ({ ...l, itemKind: l.stockItemId ? (kindOf.get(l.stockItemId) ?? null) : null })));
  if (issues.length) throw new PurchaseError(issues.join(" / "));
  const s = await usableSupplier(db, o.supplierId!, emergency, seoulDate(now));
  const t = await recalc(db, id);
  const role = await resolveApprover(db, "purchase", t.total, actor.roles, seoulDate(now));
  await db.update(purchaseOrder).set({ status: "review", approverRole: role, submittedAt: now, returnNote: null, note: emergency && s.status !== "registered" ? [o.note, "긴급 사용(미등록 업체 1회)"].filter(Boolean).join("\n") : o.note, updatedAt: now }).where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.submit", entityType: "purchase_order", entityId: o.docNo, after: { total: t.total, approver: role, supplier: s.name, emergency: s.status !== "registered" } });
  // 간소화 '결재권자 본인 건 바로 승인'(simple.self_approve): 승인자가 올린 사람 자신(대표)이면 올리는 순간 승인
  if ((await loadPolicy(db, seoulDate(now)))["simple.self_approve"] === 1 && actor.roles.includes("owner")) {
    await approveOrder(db, actor, id, true, "", now);
    return "self" as const;
  }
  // 간소화 '고객 승인 견적 부품 발주는 승인 생략'(simple.po_from_estimate): 줄마다 고객이 승인한 견적 줄 안(같은 부품 코드, 수량·단가 이하)이면 바로 승인
  if ((await loadPolicy(db, seoulDate(now)))["simple.po_from_estimate"] === 1 && (await withinEstimate(db, o, lines))) {
    await db.update(purchaseOrder).set({ status: "approved", approvedBy: null, approvedAt: now, updatedAt: now }).where(eq(purchaseOrder.id, id));
    await writeAudit(db, { actorId: actor.id, action: "purchase.estimate_approve", entityType: "purchase_order", entityId: o.docNo, after: { total: t.total, estimateId: o.estimateId } });
    return "estimate" as const;
  }
  await notifyRole(db, role, `발주 승인 요청: ${o.docNo} ${s.name} ${won(t.total)}`, `po-review-${id}-${now.getTime()}`, `/purchases/${id}`);
  return role;
}

/** 수리 발주의 모든 줄이 고객이 승인한 견적 부품 줄 안인가(같은 부품 코드, 수량·단가가 견적 이하) */
async function withinEstimate(db: Db, o: typeof purchaseOrder.$inferSelect, lines: (typeof purchaseLine.$inferSelect)[]) {
  if (o.kind !== "repair" || !o.estimateId || !lines.length) return false;
  const [e] = await db.select({ status: estimate.status }).from(estimate).where(eq(estimate.id, o.estimateId));
  if (!e || (e.status !== "accepted" && e.status !== "partial")) return false;
  const ids = lines.map((l) => l.estimateLineId).filter((x): x is string => !!x);
  if (ids.length !== lines.length) return false;
  const est = new Map((await db.select().from(estimateLine).where(inArray(estimateLine.id, ids))).map((x) => [x.id, x]));
  return lines.every((l) => {
    const x = est.get(l.estimateLineId!);
    return !!x && x.estimateId === o.estimateId && x.approved && x.category === "part" && (x.partCode ?? "") === (l.partCode ?? "") && l.qty <= x.qty && l.unitWon <= x.unitWon;
  });
}

async function mustApprover(db: Db, actor: Actor, role: Role, createdBy: string | null, what: string, total: number) {
  if (actor.roles.includes(role) || actor.roles.includes("owner")) {
    if (createdBy === actor.id && !actor.roles.includes("owner")) throw new PurchaseError(`본인이 요청한 ${what}${josa(what, "은")} ${ROLE_LABEL.owner}${josa(ROLE_LABEL.owner, "이")} 승인합니다`);
    return;
  }
  throw new PurchaseError(`이 ${what}(${won(total)})${josa(what, "은")} ${ROLE_LABEL[role]}${josa(ROLE_LABEL[role], "이")} 승인합니다(전결 규정)`);
}

export async function approveOrder(db: Db, actor: Actor, id: string, ok: boolean, note: string, now = new Date()) {
  const o = await poRow(db, id);
  if (o.status !== "review") throw new PurchaseError("승인 대기 중인 발주가 아닙니다");
  const role = (o.approverRole as Role) ?? (await resolveApprover(db, "purchase", o.totalWon, o.createdBy ? await rolesOf(db, o.createdBy) : [], seoulDate(now)));
  await mustApprover(db, actor, role, o.createdBy, "발주", o.totalWon);
  if (!ok && !note.trim()) throw new PurchaseError("되돌리는 이유를 적어 주세요");
  await db
    .update(purchaseOrder)
    .set(ok ? { status: "approved", approvedBy: actor.id, approvedAt: now, updatedAt: now } : { status: "draft", returnNote: note.trim(), updatedAt: now })
    .where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: ok ? "purchase.approve" : "purchase.return", entityType: "purchase_order", entityId: o.docNo, after: { note: clean(note) } });
  await notifyRole(db, "plant_manager", ok ? `발주 승인: ${o.docNo} — 발주서를 보내세요` : `발주 되돌림: ${o.docNo} — ${note.trim()}`, `po-decide-${id}-${now.getTime()}`, `/purchases/${id}`, { actorId: actor.id });
}

/** 발주서 보내기(5.5). 승인 전에는 못 보낸다. 미등록 업체 긴급 사용이면 그 업체의 1회를 쓴다 */
export async function sendOrder(db: Db, actor: Actor, id: string, input: { via: string; replyDueOn: string }, now = new Date()) {
  mustOrder(actor);
  const o = await poRow(db, id);
  if (o.status === "draft" || o.status === "review") throw new PurchaseError("승인 전에는 발주서를 보낼 수 없습니다");
  if (o.status !== "approved") throw new PurchaseError("이미 보낸 발주서입니다");
  if (!isSentVia(input.via)) throw new PurchaseError("보낸 방법을 골라 주세요");
  if (input.replyDueOn && !DATE.test(input.replyDueOn)) throw new PurchaseError("업체 회신 납기 날짜를 확인해 주세요");
  const today = seoulDate(now);
  const [s] = await db.select().from(supplier).where(eq(supplier.id, o.supplierId!));
  if (s && s.status !== "registered" && !s.emergencyOn) await markEmergency(db, s.id, today);
  await db.update(purchaseOrder).set({ status: "sent", sentAt: now, sentBy: actor.id, sentVia: input.via, replyDueOn: input.replyDueOn || null, updatedAt: now }).where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.send", entityType: "purchase_order", entityId: o.docNo, after: { via: SENT_VIA[input.via], replyDueOn: input.replyDueOn || null } });
  if (input.replyDueOn) await checkLate(db, o, input.replyDueOn, now);
  // 작업장 태블릿: 발주서를 보내면 그 부품 칸 시작(대표 2026-12-10, 설정 › 작업장 태블릿)
  const { startPartsOnSend } = await import("@/modules/repair/tablet");
  await startPartsOnSend(db, id, actor, now);
}

/** 5.6 납기가 출고 약속일보다 늦으면 상담원에게 고객 안내를 알린다 */
async function checkLate(db: Db, o: { id: string; docNo: string; repairOrderId: string | null }, replyDueOn: string, now: Date) {
  if (!o.repairOrderId) return false;
  const due = await roDueDate(db, o.repairOrderId);
  if (!lateForRepair(replyDueOn, due)) return false;
  const [ro] = await db.select({ docNo: repairOrder.docNo, plateNo: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, o.repairOrderId));
  for (const role of ["advisor", "plant_manager"] as const)
    await notifyRole(db, role, `부품 납기 지연: ${ro?.plateNo ?? ""} ${ro?.docNo ?? ""} — 부품 ${replyDueOn} 도착(출고 약속 ${due}). 수리 일정을 고치고 고객에게 알리세요`, `po-late-${o.id}-${replyDueOn}-${role}`, `/repairs/${o.repairOrderId}`);
  return true;
}

/** 업체 납기 회신 기록·변경 */
export async function recordReply(db: Db, actor: Actor, id: string, replyDueOn: string, now = new Date()) {
  mustOrder(actor);
  const o = await poRow(db, id);
  if (o.status !== "sent" && o.status !== "partial") throw new PurchaseError("보낸 발주서에만 납기 회신을 적습니다");
  if (!DATE.test(replyDueOn)) throw new PurchaseError("납기 날짜를 확인해 주세요");
  await db.update(purchaseOrder).set({ replyDueOn, updatedAt: now }).where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.reply", entityType: "purchase_order", entityId: o.docNo, before: { replyDueOn: o.replyDueOn }, after: { replyDueOn } });
  return checkLate(db, o, replyDueOn, now);
}

export type ReceiveInput = { lines: { lineId: string; ok: number; bad: number; lot?: string; expiresOn?: string; location?: string }[]; checks: string[]; badNote: string; needNc: boolean };

/** 입고 검수(6.1~6.4). 합격분은 재고 품목이면 재고에 더하고(유효기간 로트), 불합격분은 반품 대기로 둔다 */
export async function receiveOrder(db: Db, actor: Actor, id: string, input: ReceiveInput, now = new Date()) {
  if (!can(actor, "purchase.receive")) throw new PurchaseError("입고 검수는 기술자·공장장이 합니다");
  const o = await poRow(db, id);
  if (o.status !== "sent" && o.status !== "partial") throw new PurchaseError("보낸 발주서만 입고합니다");
  const lines = await db.select().from(purchaseLine).where(eq(purchaseLine.orderId, id));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const items = new Map((await db.select().from(stockItem).where(inArray(stockItem.id, lines.map((l) => l.stockItemId).filter((x): x is string => !!x).concat(["00000000-0000-0000-0000-000000000000"])))).map((i) => [i.id, i]));
  const got = input.lines.filter((l) => l.ok > 0 || l.bad > 0);
  if (!got.length) throw new PurchaseError("들어온 수량을 적어 주세요");
  const hasPaint = got.some((g) => items.get(byId.get(g.lineId)?.stockItemId ?? "")?.expiryTracked);
  // 검수 항목은 설정 › 돈·구매 기준(켜 둔 것만 묻는다)
  const receiptList = (await loadMoneyBasis(db)).receipt;
  const missing = receiptNeed(receiptList, hasPaint).filter((c) => !input.checks.includes(c.key));
  if (missing.length) throw new PurchaseError(`확인하지 않은 항목: ${missing.map((c) => c.label).join(", ")}`);
  for (const g of got) {
    const l = byId.get(g.lineId);
    if (!l) throw new PurchaseError("발주서에 없는 줄입니다");
    if (!Number.isInteger(g.ok) || !Number.isInteger(g.bad) || g.ok < 0 || g.bad < 0) throw new PurchaseError(`${l.name}: 수량을 확인해 주세요`);
    const left = l.qty - l.receivedQty;
    if (g.ok > left) throw new PurchaseError(`${l.name}: 합격 수량이 남은 수량(${left})보다 많습니다`);
    const it = l.stockItemId ? items.get(l.stockItemId) : null;
    if (it?.expiryTracked && g.ok > 0 && !(g.expiresOn && DATE.test(g.expiresOn))) throw new PurchaseError(`${l.name}: 유효기간을 적어 주세요`);
    if (it?.expiryTracked && g.ok > 0 && g.expiresOn! <= seoulDate(now)) throw new PurchaseError(`${l.name}: 유효기간이 지난 도료는 받지 말고 불합격으로 적으세요`);
  }
  const bad = got.filter((g) => g.bad > 0);
  if (bad.length && !input.badNote.trim()) throw new PurchaseError("불합격 이유(파손·변형·품번 다름 등)를 적어 주세요");
  const rises: string[] = [];
  const risePct = (await loadPolicy(db, seoulDate(now)))["stock.price_rise_pct"];
  const [roRow] = o.repairOrderId ? await db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, o.repairOrderId)) : [];
  const roDoc = roRow?.docNo ?? null;
  // '새 입고 때 다 씀' 품목(설정: 도료·소모품): 이 지점에 앞서 남은 양을 새 입고 직전에 다 쓴 것으로 뺀다(대표 2026-12-16)
  const restockIds = [...new Set(got.filter((g) => g.ok > 0).map((g) => byId.get(g.lineId)!.stockItemId).filter((x): x is string => !!x && items.get(x)?.trackMode === "restock"))];
  const restockHave = (await branchStock(db, restockIds)).by;
  const emptied = new Set<string>();
  const done = await db.transaction(async (tx) => {
    const [r] = await tx
      .insert(purchaseReceipt)
      .values({
        orderId: id,
        lines: got.map((g) => ({ lineId: g.lineId, ok: g.ok, bad: g.bad, lot: clean(g.lot), expiresOn: g.expiresOn || null, location: clean(g.location) })),
        checks: input.checks.filter((c) => receiptList.some((r) => r.key === c)),
        badNote: clean(input.badNote),
        receivedBy: actor.id,
        receivedAt: now,
      })
      .returning({ id: purchaseReceipt.id });
    for (const g of got) {
      const l = byId.get(g.lineId)!;
      await tx.update(purchaseLine).set({ receivedQty: l.receivedQty + g.ok, rejectedQty: l.rejectedQty + g.bad }).where(eq(purchaseLine.id, l.id));
      l.receivedQty += g.ok;
      const it = l.stockItemId ? items.get(l.stockItemId) : null;
      if (it && g.ok > 0) {
        // 품목의 업체가 비어 있으면 이 발주서 매입처로 채운다(대표 2026-12-17: 수리 건 발주로 들어온 품목의 업체 칸이 비던 빈틈)
        if (!it.supplierId && o.supplierId) {
          await tx.update(stockItem).set({ supplierId: o.supplierId }).where(and(eq(stockItem.id, it.id), isNull(stockItem.supplierId)));
          it.supplierId = o.supplierId;
        }
        // 업체 단가표·단가 이력: 발주 단가가 그 업체의 최근 단가가 된다(사는 단위 단가)
        if (l.unitWon > 0) {
          const r = await recordPrice(tx, { itemId: it.id, supplierId: o.supplierId, unitWon: l.unitWon, vatMode: "excluded", source: "receive", ref: o.docNo, before: it.unitWon, packQty: it.buyQty, by: actor.id, at: now });
          if (r.pct != null && r.pct >= risePct) rises.push(`${it.name} ${r.before!.toLocaleString("ko-KR")}→${l.unitWon.toLocaleString("ko-KR")}원(+${r.pct}%)`);
        }
      }
      if (it && g.ok > 0 && it.trackMode === "none") {
        // 관리 안 함: 수량은 세지 않고 단가만 남긴다(산 날 비용)
        await tx.update(stockItem).set({ unitWon: l.unitWon || it.unitWon, updatedAt: now }).where(eq(stockItem.id, it.id));
      } else if (it && g.ok > 0) {
        if (it.trackMode === "restock" && !emptied.has(it.id)) {
          emptied.add(it.id);
          const left = Math.min(it.qty, restockHave.get(it.id)?.get(o.branchId)?.qty ?? 0);
          if (left > 0) {
            const u = await postMove(tx, it, { branchId: o.branchId, qty: -left, reason: "use", ref: o.docNo, note: "새 입고 — 앞서 남은 양은 다 쓴 것으로 봄", by: actor.id, at: now });
            it.qty -= left;
            it.valueWon = u.balWon;
            await tx.update(stockItem).set({ qty: it.qty, updatedAt: now }).where(eq(stockItem.id, it.id));
          }
          // 유효기간 로트도 앞서 받은 것은 비운다(알림은 새 입고분으로 이어짐)
          if (it.expiryTracked) await tx.update(stockLot).set({ qty: 0 }).where(eq(stockLot.itemId, it.id));
        }
        // 묶음 품목: 발주·입고는 사는 단위(박스), 재고는 낱개(박스 × 입수). 낱개 원가 = 발주 단가 ÷ 입수
        const n = packOf(it);
        const base = g.ok * n;
        // 입고 금액 = 발주 단가(공급가) × 합격 수량. 평균 단가는 장부 금액 ÷ 수량으로 다시 나온다(이동평균)
        const c = await postMove(tx, it, { branchId: o.branchId, qty: base, reason: "receive", ref: o.docNo, lot: clean(g.lot), note: n > 1 ? `${g.ok}${buyUnitOf(it)} × ${n}` : null, by: actor.id, at: now }, (l.unitWon || it.unitWon) / n);
        await tx.update(stockItem).set({ qty: it.qty + base, unitWon: l.unitWon || it.unitWon, location: clean(g.location) ?? it.location, updatedAt: now }).where(eq(stockItem.id, it.id));
        it.qty += base;
        it.valueWon = c.balWon;
        if (it.expiryTracked) await tx.insert(stockLot).values({ itemId: it.id, lot: clean(g.lot), expiresOn: g.expiresOn!, qty: base });
        // 차량 부품(주문형): 수리 건 발주로 들어오면 같은 순간 그 수리 건 사용으로 나간다(수리 건별 부품 원가가 남고 재고는 0으로)
        if (it.kind === "car_part" && o.kind === "repair" && o.repairOrderId && !it.expiryTracked) {
          const u = await postMove(tx, it, { branchId: o.branchId, qty: -base, reason: "use", ref: roDoc, repairOrderId: o.repairOrderId, lot: clean(g.lot), note: `${o.docNo} 입고 즉시 사용`, by: actor.id, at: now });
          await tx.update(stockItem).set({ qty: it.qty - base, updatedAt: now }).where(eq(stockItem.id, it.id));
          it.qty -= base;
          it.valueWon = u.balWon;
        }
      }
    }
    const all = lines.every((l) => l.receivedQty >= l.qty);
    await tx.update(purchaseOrder).set({ status: all ? "received" : "partial", receivedAt: all ? now : null, updatedAt: now }).where(eq(purchaseOrder.id, id));
    return { receiptId: r.id, all };
  });
  if (rises.length) await notifyRole(db, "owner", `매입 단가 ${risePct}% 넘게 오름(${o.docNo}): ${rises.join(", ")}`, `price-rise-${done.receiptId}`, `/purchases/${id}`);
  await writeAudit(db, { actorId: actor.id, action: "purchase.receive", entityType: "purchase_order", entityId: o.docNo, after: { lines: got.length, bad: bad.length, all: done.all } });
  if (bad.length) {
    let nc: { id: string; docNo: string } | null = null;
    if (input.needNc) {
      nc = await issueNc(db, actor.id, { source: "receipt", refType: "purchase_order", refId: id, refLabel: o.docNo, content: `입고 불합격(${o.docNo}): ${bad.map((g) => `${byId.get(g.lineId)!.name} ${g.bad}개`).join(", ")} — ${input.badNote.trim()}` }, now);
      await db.update(purchaseReceipt).set({ ncId: nc.id }).where(eq(purchaseReceipt.id, done.receiptId));
    }
    await notifyRole(db, "plant_manager", `입고 불합격(반품 대기): ${o.docNo} ${bad.length}개 품목 — 업체에 반품·교환을 요청하세요`, `po-bad-${done.receiptId}`, `/purchases/${id}`);
  }
  if (o.repairOrderId && done.all) await notifyRole(db, "plant_manager", `부품 입고 끝: ${o.docNo} — 작업을 배정하세요`, `po-in-${id}`, `/repairs/${o.repairOrderId}`, { actorId: actor.id });
  return done;
}

/** 불합격분 반품·교환 요청을 마쳤다고 기록 */
export async function returnDone(db: Db, actor: Actor, receiptId: string, note: string, now = new Date()) {
  mustOrder(actor);
  const [r] = await db.select().from(purchaseReceipt).where(eq(purchaseReceipt.id, receiptId));
  if (!r) throw new PurchaseError("검수 기록을 찾을 수 없습니다");
  if (r.returnDoneAt) throw new PurchaseError("이미 처리했습니다");
  if (!note.trim()) throw new PurchaseError("어떻게 처리했는지 적어 주세요(반품·교환·재발송 날짜)");
  await db.update(purchaseReceipt).set({ returnDoneAt: now, returnNote: note.trim() }).where(eq(purchaseReceipt.id, receiptId));
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_done", entityType: "purchase_receipt", entityId: receiptId, after: { note: note.trim() } });
  return r.orderId;
}

export async function addReceiptPhoto(db: Db, actor: Actor, receiptId: string, bytes: Uint8Array) {
  if (!can(actor, "purchase.receive")) throw new PurchaseError("검수한 사람·공장장이 올립니다");
  const [r] = await db.select().from(purchaseReceipt).where(eq(purchaseReceipt.id, receiptId));
  if (!r) throw new PurchaseError("검수 기록을 찾을 수 없습니다");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new PurchaseError("사진이 비었거나 너무 큽니다(6MB까지)");
  const type = sniffImage(bytes);
  if (!type) throw new PurchaseError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
  if (r.photos.length >= 8) throw new PurchaseError("사진은 8장까지입니다");
  const path = await storeFile(`po/${r.orderId}`, bytes, IMAGE_TYPES[type]);
  await db.update(purchaseReceipt).set({ photos: [...r.photos, path] }).where(eq(purchaseReceipt.id, receiptId));
  return r.orderId;
}

export async function removeReceiptPhoto(db: Db, actor: Actor, receiptId: string, path: string) {
  if (!can(actor, "purchase.receive")) throw new PurchaseError("검수한 사람·공장장이 지웁니다");
  const [r] = await db.select().from(purchaseReceipt).where(eq(purchaseReceipt.id, receiptId));
  if (!r || !r.photos.includes(path)) return r?.orderId ?? null;
  await db.update(purchaseReceipt).set({ photos: r.photos.filter((p) => p !== path) }).where(eq(purchaseReceipt.id, receiptId));
  await removeStored(path);
  return r.orderId;
}

/** 6.5 세금계산서·거래명세서 연결(회계 담당) */
export async function linkInvoice(db: Db, actor: Actor, id: string, input: { invoiceNo: string; invoiceOn: string }, now = new Date()) {
  if (!can(actor, "purchase.invoice")) throw new PurchaseError("세금계산서 연결은 회계 담당이 합니다");
  const o = await poRow(db, id);
  if (o.status !== "partial" && o.status !== "received") throw new PurchaseError("입고한 발주에만 연결합니다");
  if (!input.invoiceNo.trim()) throw new PurchaseError("세금계산서(거래명세서) 번호를 적어 주세요");
  if (!DATE.test(input.invoiceOn)) throw new PurchaseError("발행일을 확인해 주세요");
  await db.update(purchaseOrder).set({ invoiceNo: input.invoiceNo.trim(), invoiceOn: input.invoiceOn, invoiceBy: actor.id, updatedAt: now }).where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.invoice", entityType: "purchase_order", entityId: o.docNo, after: { invoiceNo: input.invoiceNo.trim(), invoiceOn: input.invoiceOn } });
}

/** 취소: 들어온 것이 없을 때만 */
export async function cancelOrder(db: Db, actor: Actor, id: string, reason: string, now = new Date()) {
  mustOrder(actor);
  const o = await poRow(db, id);
  if (o.status === "partial" || o.status === "received") throw new PurchaseError("이미 입고한 발주는 취소할 수 없습니다. 반품으로 처리하세요");
  if (o.status === "cancelled") throw new PurchaseError("이미 취소했습니다");
  if (!reason.trim()) throw new PurchaseError("취소 이유를 적어 주세요");
  await db.update(purchaseOrder).set({ status: "cancelled", cancelReason: reason.trim(), updatedAt: now }).where(eq(purchaseOrder.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.cancel", entityType: "purchase_order", entityId: o.docNo, after: { reason: reason.trim(), wasSent: o.status === "sent" } });
}

/** 수리 건이 나간 날(정비명세서 인도 시각, 여러 장이면 마지막). 출고된 차의 보내지 않은 발주서 안내에 씀 */
const roOutAt = sql<string | null>`(select max(s.delivered_at) from repair_statement s where s.repair_order_id = ${repairOrder.id})`;

export type OrderFilter = "open" | "review" | "receiving" | "done" | "all";

export async function listOrders(db: Db, filter: OrderFilter = "open", max = 300) {
  const rows = await db
    .select({ o: purchaseOrder, supplierName: supplier.name, roDocNo: repairOrder.docNo, plateNo: vehicle.plateNo, roStatus: repairOrder.status, roOutAt })
    .from(purchaseOrder)
    .leftJoin(supplier, eq(supplier.id, purchaseOrder.supplierId))
    .leftJoin(repairOrder, eq(repairOrder.id, purchaseOrder.repairOrderId))
    .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .orderBy(desc(purchaseOrder.createdAt))
    .limit(max);
  const st = (s: string) =>
    filter === "all" ? true : filter === "open" ? !["received", "cancelled"].includes(s) : filter === "review" ? s === "draft" || s === "review" || s === "approved" : filter === "receiving" ? s === "sent" || s === "partial" : s === "received" || s === "cancelled";
  return rows.filter((r) => st(r.o.status));
}

export async function ordersOfRo(db: Db, roId: string) {
  return db.select({ id: purchaseOrder.id, docNo: purchaseOrder.docNo, status: purchaseOrder.status, totalWon: purchaseOrder.totalWon, replyDueOn: purchaseOrder.replyDueOn, dueOn: purchaseOrder.dueOn }).from(purchaseOrder).where(eq(purchaseOrder.repairOrderId, roId)).orderBy(purchaseOrder.createdAt);
}

export async function getOrder(db: Db, id: string) {
  const o = await poRow(db, id);
  const lines = await db.select().from(purchaseLine).where(eq(purchaseLine.orderId, id)).orderBy(asc(purchaseLine.seq));
  const receipts = await db.select().from(purchaseReceipt).where(eq(purchaseReceipt.orderId, id)).orderBy(asc(purchaseReceipt.receivedAt));
  const [sup] = o.supplierId ? await db.select().from(supplier).where(eq(supplier.id, o.supplierId)) : [];
  const ro = o.repairOrderId
    ? (
        await db
          .select({ id: repairOrder.id, docNo: repairOrder.docNo, plateNo: vehicle.plateNo, model: vehicle.model, customerName: customer.name, status: repairOrder.status, deliveredAt: roOutAt })
          .from(repairOrder)
          .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
          .innerJoin(customer, eq(customer.id, repairOrder.customerId))
          .where(eq(repairOrder.id, o.repairOrderId))
      )[0]
    : null;
  const roDue = o.repairOrderId ? await roDueDate(db, o.repairOrderId) : null;
  const [est] = o.estimateId ? await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(eq(estimate.id, o.estimateId)) : [];
  const itemIds = lines.map((l) => l.stockItemId).filter((x): x is string => !!x);
  const items = new Map((itemIds.length ? await db.select().from(stockItem).where(inArray(stockItem.id, itemIds)) : []).map((i) => [i.id, i]));
  const uids = [...new Set([o.createdBy, o.approvedBy, o.sentBy, o.invoiceBy, ...receipts.map((r) => r.receivedBy), ...lines.map((l) => l.arrivedBy)].filter((x): x is string => !!x))];
  const names = new Map((uids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, uids)) : []).map((u) => [u.id, u.name]));
  return { o, lines, receipts, supplier: sup ?? null, ro, roDue, estimate: est ?? null, items, names };
}

/** 내 할 일: 승인할 발주, 작성 중·승인된 발주(보내기), 입고 기다림(납기 지남), 반품 대기, 세금계산서 */
export async function orderTodos(db: Db, actor: Actor, today: string) {
  const out: { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string }[] = [];
  const rows = await db.select({ o: purchaseOrder, supplierName: supplier.name }).from(purchaseOrder).leftJoin(supplier, eq(supplier.id, purchaseOrder.supplierId)).where(notInArray(purchaseOrder.status, ["cancelled"]));
  for (const { o, supplierName } of rows) {
    const href = `/purchases/${o.id}`;
    const label = `${o.docNo}${supplierName ? ` ${supplierName}` : ""}`;
    if (o.status === "review" && o.approverRole && (actor.roles.includes(o.approverRole as Role) || actor.roles.includes("owner")) && o.createdBy !== actor.id)
      out.push({ key: `po-rv-${o.id}`, when: "today", what: `발주 승인: ${label} ${won(o.totalWon)}`, href, action: "승인하기" });
    if (can(actor, "purchase.order")) {
      if (o.status === "draft") out.push({ key: `po-dr-${o.id}`, when: o.dueOn && o.dueOn <= addDays(today, 1) ? "today" : "soon", what: `발주 작성 중: ${label}`, detail: o.returnNote ? `되돌림: ${o.returnNote}` : "업체·단가·납기를 채워 승인 요청", href, action: "이어 쓰기" });
      if (o.status === "approved") out.push({ key: `po-send-${o.id}`, when: "today", what: `발주서 보내기: ${label}`, detail: "승인됐습니다", href, action: "보내기" });
    }
    if ((o.status === "sent" || o.status === "partial") && can(actor, "purchase.receive")) {
      const due = o.replyDueOn ?? o.dueOn;
      if (due && due < today) out.push({ key: `po-late-${o.id}`, when: "late", what: `입고 늦음: ${label}`, detail: `납기 ${due} — 업체에 확인하세요`, href, action: "열기" });
      else if (due && due <= today) out.push({ key: `po-in-${o.id}`, when: "today", what: `입고 예정: ${label}`, detail: `납기 ${due}`, href, action: "입고 검수" });
    }
    if ((o.status === "received" || o.status === "partial") && !o.invoiceNo && can(actor, "purchase.invoice") && !actor.roles.includes("owner"))
      out.push({ key: `po-iv-${o.id}`, when: "soon", what: `세금계산서 연결: ${label}`, href, action: "연결하기" });
  }
  if (can(actor, "purchase.order")) {
    const pending = await db.select({ r: purchaseReceipt, docNo: purchaseOrder.docNo }).from(purchaseReceipt).innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseReceipt.orderId)).where(isNotNull(purchaseReceipt.badNote));
    for (const p of pending.filter((x) => !x.r.returnDoneAt)) out.push({ key: `po-ret-${p.r.id}`, when: "today", what: `반품 대기: ${p.docNo}`, detail: p.r.badNote ?? undefined, href: `/purchases/${p.r.orderId}`, action: "반품·교환 처리" });
  }
  return out;
}

/** 전에 발주한 품명(최근 것이 먼저, 이름마다 한 줄). 같은 업체에서 산 것이 앞에 온다 — 품목 넣기에서 직전 단가·품번을 불러온다 */
export async function pastLines(db: Db, supplierId: string | null, kind: string, limit = 300) {
  const rows = await db
    .select({ name: purchaseLine.name, partNo: purchaseLine.partNo, spec: purchaseLine.spec, unitWon: purchaseLine.unitWon, partCode: purchaseLine.partCode, supplierId: purchaseOrder.supplierId, at: purchaseOrder.createdAt })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(eq(purchaseOrder.kind, kind), ne(purchaseOrder.status, "cancelled")))
    .orderBy(desc(purchaseOrder.createdAt))
    .limit(limit * 3);
  const sorted = [...rows.filter((r) => supplierId && r.supplierId === supplierId), ...rows.filter((r) => !supplierId || r.supplierId !== supplierId)];
  const seen = new Map<string, { name: string; partNo: string | null; spec: string | null; unitWon: number; partCode: string | null; on: string }>();
  for (const r of sorted) if (!seen.has(r.name) && seen.size < limit) seen.set(r.name, { name: r.name, partNo: r.partNo, spec: r.spec, unitWon: r.unitWon, partCode: r.partCode, on: seoulDate(r.at) });
  return [...seen.values()];
}
