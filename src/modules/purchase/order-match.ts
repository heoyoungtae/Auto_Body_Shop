// 승인 견적의 부품 줄과 그 수리 건 발주 줄의 지금 형편(대표 2026-12-17). 자동 발주·견적 바뀜 맞추기·기다리는 부품이 같은 잣대를 쓴다
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, purchaseLine, purchaseOrder, purchaseReturn } from "@/db/schema";
import { matchOrders, returnable, type OrderHave, type OrderNeed } from "./rules";

/** 견적(승인·일부 승인)의 승인한 부품 줄과 수리 건의 살아 있는 발주 줄(취소 안 된 발주서, 견적에서 온 줄) */
export async function orderState(db: Db, estimateId: string) {
  const [e] = await db.select({ id: estimate.id, docNo: estimate.docNo, repairOrderId: estimate.repairOrderId, status: estimate.status }).from(estimate).where(eq(estimate.id, estimateId));
  if (!e) return null;
  const parts = await db
    .select()
    .from(estimateLine)
    .where(and(eq(estimateLine.estimateId, estimateId), eq(estimateLine.category, "part"), eq(estimateLine.approved, true)))
    .orderBy(asc(estimateLine.seq));
  const lines = await db
    .select({ pl: purchaseLine, po: { id: purchaseOrder.id, docNo: purchaseOrder.docNo, status: purchaseOrder.status }, root: estimateLine.fromLineId, elId: estimateLine.id })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .innerJoin(estimateLine, eq(estimateLine.id, purchaseLine.estimateLineId))
    .where(and(eq(purchaseOrder.repairOrderId, e.repairOrderId), ne(purchaseOrder.status, "cancelled")))
    .orderBy(asc(purchaseOrder.createdAt), asc(purchaseLine.seq));
  const poIds = [...new Set(lines.map((l) => l.po.id))];
  const rts = poIds.length ? await db.select({ status: purchaseReturn.status, lines: purchaseReturn.lines }).from(purchaseReturn).where(inArray(purchaseReturn.orderId, poIds)) : [];
  const ret = returnable(
    lines.map((l) => l.pl),
    rts,
  );
  const needs: OrderNeed[] = parts.map((p) => ({ lineId: p.id, root: p.fromLineId ?? p.id, itemId: p.stockItemId, name: p.name, qty: p.qty }));
  // 맡은 수량 = 발주 수량 − 받은 뒤 반품 전표로 돌려보낸 수량
  const haves: (OrderHave & { line: (typeof lines)[number] })[] = lines.map((l) => ({ poLineId: l.pl.id, root: l.root ?? l.elId, itemId: l.pl.stockItemId, name: l.pl.name, live: l.pl.qty - (ret.get(l.pl.id)?.okTook ?? 0), line: l }));
  return { e, parts, haves, ret, ...matchOrders(needs, haves) };
}

/** 수리 건의 마지막 승인 견적과 발주가 어긋났는지(대표 2026-12-17 157다6745: 고친 견적의 새 부품이 발주 안 됨).
 *  견적 승인 때는 앱이 저절로 맞춘다. 그 전에 승인한 견적처럼 어긋난 채 남은 건만 수리 건 화면에서 '견적대로 발주 맞추기'로 맞춘다 */
export async function orderGapOf(db: Db, repairOrderId: string) {
  const [e] = await db
    .select({ id: estimate.id, docNo: estimate.docNo })
    .from(estimate)
    .where(and(eq(estimate.repairOrderId, repairOrderId), inArray(estimate.status, ["accepted", "partial"])))
    .orderBy(desc(estimate.rev))
    .limit(1);
  if (!e) return null;
  const st = await orderState(db, e.id);
  if (!st) return null;
  const add = st.parts.filter((p) => st.short.has(p.id)).map((p) => `${p.name} ${st.short.get(p.id)}`);
  const drop = st.haves.filter((h) => (st.excess.get(h.poLineId) ?? 0) > 0).map((h) => `${h.name} ${st.excess.get(h.poLineId)}`);
  if (!add.length && !drop.length) return null;
  return { estimateId: e.id, docNo: e.docNo, add, drop };
}
