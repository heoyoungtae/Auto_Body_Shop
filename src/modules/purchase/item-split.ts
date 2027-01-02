// 품목 나누기(대표 2027-01-02 "품목 나누기도 당연히 두어야 한다"): 한 품목에 서로 다른 부품이 섞여 등록된 것
// (예: '아반떼 AD 앞범퍼'에 86510F2000·86510F2020)을 고른 발주 줄만 새 품목으로 옮겨 둘로 나눈다. 품목 합치기(item-merge.ts)의 반대.
// 옮기는 것: 고른 발주 줄, 그 발주서로 들어온 입고·입고 즉시 사용 재고 기록(수량·금액은 그만큼 새 품목으로),
// 그 발주서의 반품 줄, 그 수리 건 견적 줄, 그 업체 단가(새 품목에 복사), 맞는 차종(복사).
// 원래 품목의 이름·다른 칸은 그대로. 변경 이력을 남긴다.
import { and, eq, inArray, like, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, purchaseLine, purchaseOrder, purchaseReturn, stockItem, stockItemFit, stockMove, supplierPrice } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { relinkPartNo } from "./part-link";

type Actor = { id: string; roles: readonly Role[] };

export async function splitItem(db: Db, actor: Actor, input: { itemId: string; lineIds: string[]; name: string; partNo: string; /** 원래 품목에 넣을 번호(비었을 때만) */ keepPartNo?: string | null }, now = new Date()) {
  if (!can(actor, "stock.manage")) throw new UserError("품목 나누기는 공장장·대표가 합니다");
  const name = input.name.trim().slice(0, 200);
  if (!name) throw new UserError("새 품목 이름을 적으세요");
  const partNo = input.partNo.trim().slice(0, 60) || null;
  const lineIds = [...new Set(input.lineIds)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!lineIds.length) throw new UserError("새 품목으로 옮길 발주 줄을 고르세요");
  const [it] = await db.select().from(stockItem).where(eq(stockItem.id, input.itemId));
  if (!it) throw new UserError("없는 품목입니다. 화면을 새로 열어 주세요");
  if (name === it.name) throw new UserError("새 품목 이름이 원래 품목과 같습니다. 구분되는 이름(예: 부품번호·사양)을 적으세요");
  const lines = await db.select().from(purchaseLine).where(inArray(purchaseLine.id, lineIds));
  if (lines.length !== lineIds.length || lines.some((l) => l.stockItemId !== it.id)) throw new UserError("고른 발주 줄 중 이 품목이 아닌 것이 있습니다. 화면을 새로 열어 주세요");
  const orders = await db.select().from(purchaseOrder).where(inArray(purchaseOrder.id, [...new Set(lines.map((l) => l.orderId))]));
  // 한 발주서에 이 품목 줄이 여럿인데 일부만 고르면 재고 기록(발주서 번호로 묶임)을 나눌 수 없다
  const same = await db.select({ id: purchaseLine.id, orderId: purchaseLine.orderId }).from(purchaseLine).where(and(inArray(purchaseLine.orderId, orders.map((o) => o.id)), eq(purchaseLine.stockItemId, it.id)));
  const half = orders.find((o) => same.some((s) => s.orderId === o.id && !lineIds.includes(s.id)));
  if (half) throw new UserError(`${half.docNo}에 이 품목 줄이 여럿입니다. 그 발주서의 이 품목 줄을 모두 고르세요`);
  const all = await db.select({ id: purchaseLine.id }).from(purchaseLine).where(eq(purchaseLine.stockItemId, it.id));
  if (all.length === lineIds.length) throw new UserError("모든 발주 줄을 옮기면 나누는 것이 아닙니다. 품목 고치기에서 이름·부품번호를 바꾸세요");

  return db.transaction(async (tx) => {
    const { id: _id, createdAt: _c, updatedAt: _u, qty: _q, valueWon: _v, replacedById: _r, ...rest } = it;
    const [fresh] = await tx
      .insert(stockItem)
      .values({ ...rest, name, partNo, qty: 0, valueWon: 0, replacedById: null, needsReview: false, updatedAt: now })
      .returning();
    await tx.update(purchaseLine).set({ stockItemId: fresh.id }).where(inArray(purchaseLine.id, lineIds));
    // 재고 기록: 그 발주서 입고, 입고 즉시 사용
    const docNos = orders.map((o) => o.docNo);
    const moves = await tx
      .select()
      .from(stockMove)
      .where(and(eq(stockMove.itemId, it.id), or(and(eq(stockMove.reason, "receive"), inArray(stockMove.ref, docNos)), ...docNos.map((d) => and(eq(stockMove.reason, "use"), like(stockMove.note, `${d} 입고 즉시 사용%`))))));
    if (moves.length) await tx.update(stockMove).set({ itemId: fresh.id }).where(inArray(stockMove.id, moves.map((m) => m.id)));
    const qty = moves.reduce((a, m) => a + m.qty, 0);
    const value = moves.reduce((a, m) => a + (m.amountWon ?? 0), 0);
    await tx.update(stockItem).set({ qty: Math.max(0, qty), valueWon: Math.max(0, value) }).where(eq(stockItem.id, fresh.id));
    await tx
      .update(stockItem)
      .set({ qty: Math.max(0, it.qty - qty), valueWon: Math.max(0, it.valueWon - value), ...(input.keepPartNo?.trim() && !it.partNo ? { partNo: input.keepPartNo.trim().slice(0, 60) } : {}), updatedAt: now })
      .where(eq(stockItem.id, it.id));
    // 그 발주서의 반품 줄
    for (const r of await tx.select({ id: purchaseReturn.id, lines: purchaseReturn.lines }).from(purchaseReturn).where(inArray(purchaseReturn.orderId, orders.map((o) => o.id))))
      if (r.lines.some((l) => l.itemId === it.id)) await tx.update(purchaseReturn).set({ lines: r.lines.map((l) => (l.itemId === it.id ? { ...l, itemId: fresh.id } : l)) }).where(eq(purchaseReturn.id, r.id));
    // 그 수리 건 견적 줄(발주 줄이 가리키는 견적 줄, 그리고 그 수리 건 견적의 이 품목 줄)
    const estIds = lines.map((l) => l.estimateLineId).filter((x): x is string => !!x);
    if (estIds.length) await tx.update(estimateLine).set({ stockItemId: fresh.id }).where(and(inArray(estimateLine.id, estIds), eq(estimateLine.stockItemId, it.id)));
    const roIds = orders.map((o) => o.repairOrderId).filter((x): x is string => !!x);
    if (roIds.length) {
      const ests = await tx.select({ id: estimate.id }).from(estimate).where(inArray(estimate.repairOrderId, roIds));
      if (ests.length) await tx.update(estimateLine).set({ stockItemId: fresh.id }).where(and(eq(estimateLine.stockItemId, it.id), inArray(estimateLine.estimateId, ests.map((e) => e.id))));
    }
    // 업체 단가: 그 발주서 업체 것을 복사(단가는 고른 줄 단가)
    for (const o of orders) {
      if (!o.supplierId) continue;
      const [sp] = await tx.select().from(supplierPrice).where(and(eq(supplierPrice.itemId, it.id), eq(supplierPrice.supplierId, o.supplierId)));
      const [have] = await tx.select({ id: supplierPrice.id }).from(supplierPrice).where(and(eq(supplierPrice.itemId, fresh.id), eq(supplierPrice.supplierId, o.supplierId)));
      if (have) continue;
      const unit = lines.find((l) => l.orderId === o.id)?.unitWon ?? sp?.unitWon ?? 0;
      await tx.insert(supplierPrice).values({ itemId: fresh.id, supplierId: o.supplierId, unitWon: unit, vatMode: sp?.vatMode ?? "excluded", supName: sp?.supName ?? null, supUnit: sp?.supUnit ?? null, packQty: sp?.packQty ?? null, source: "split", ref: o.docNo, updatedBy: actor.id, updatedAt: now });
    }
    // 맞는 차종 복사
    const fits = await tx.select().from(stockItemFit).where(eq(stockItemFit.itemId, it.id));
    for (const { id: _f, itemId: _i, ...f } of fits) await tx.insert(stockItemFit).values({ ...f, itemId: fresh.id });
    // 이미 낸 발주도 새 번호로(나눈 품목 줄의 번호, 원래 품목 줄의 번호)
    const rl = await relinkPartNo(tx, fresh.id, partNo);
    await relinkPartNo(tx, it.id, (!it.partNo && input.keepPartNo?.trim()) || it.partNo);
    await writeAudit(tx as unknown as Db, { actorId: actor.id, action: "stock.item_split", entityType: "stock_item", entityId: it.id, before: { name: it.name, partNo: it.partNo, qty: it.qty, valueWon: it.valueWon }, after: { newItem: { id: fresh.id, name, partNo }, lines: lines.map((l) => l.name), orders: docNos, movedQty: qty, movedWon: value } });
    return { id: fresh.id, msg: `${it.name}에서 ${docNos.join(", ")} 줄을 새 품목 '${name}'${josa(name, "으로")} 나눴습니다${partNo ? `(부품번호 ${partNo}${rl.linked ? `, 품목 없던 발주 줄 ${rl.linked}개도 이음` : ""})` : ""}` };
  });
}
