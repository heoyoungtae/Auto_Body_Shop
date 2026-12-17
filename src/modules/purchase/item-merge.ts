// 겹친 품목 합치기(대표 2026-12-18 빈틈 2-②): 같은 부품이 이름만 달리 여러 번 등록된 것을 하나로.
// 근거는 업체 거래명세서·거래보고: 한 업체 품명이 우리 발주 줄(같은 수량·단가, 명세서 날짜가 발주일 이후)과 짝이 되는데
// 그 줄들의 품목이 서로 다르면 같은 부품이다(trade-report.ts 짝 맞추기). 합치기는 사람이 남길 품목을 고르고 누른다.
// 옮기는 것: 발주 줄·견적 줄·재고 이동·로트·단가 이력·품목 문서·차종(겹치지 않는 것)·업체 단가(같은 업체면 남길 품목 것을 둠).
// 수량·재고 금액은 더하고, 남길 품목의 빈 칸(품번·주 거래 업체·부품 코드)은 채운다.
// 합친 품목은 지운다(대표 2026-12-18 "사용 중지가 아니라 말 그대로 합치는 것, 변경 이력만 남기도록"): 지우기 전 품목 값을 변경 이력에 남긴다.
import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, priceHistory, priceQuote, purchaseLine, purchaseReturn, stockCount, stockItem, stockItemDoc, stockItemFit, stockLot, stockMove, stockTransfer, supplierPrice } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { kindGroup } from "./car-part";

export class MergeError extends UserError {}
type Actor = { id: string; roles: Role[] };

const fitKey = (f: { maker: string | null; model: string | null; generation: string | null; position: string | null }) => [f.maker, f.model, f.generation, f.position].map((x) => (x ?? "").trim()).join("|");

/** 남길 품목 keepId 에 dropIds 를 합친다 → 남길 품목 이름·합친 품목 이름들 */
export async function mergeItems(db: Db, actor: Actor, keepId: string, dropIds: string[], now = new Date()) {
  if (!can(actor, "stock.manage")) throw new MergeError("품목 합치기는 공장장·대표가 합니다");
  const drops = [...new Set(dropIds)].filter((id) => id && id !== keepId);
  if (!drops.length) throw new MergeError("합칠 품목을 하나 이상 고르세요");
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(stockItem).where(inArray(stockItem.id, [keepId, ...drops]));
    const keep = rows.find((r) => r.id === keepId);
    if (!keep) throw new MergeError("남길 품목을 찾을 수 없습니다");
    if (!keep.active || keep.windDown) throw new MergeError(`남길 품목 ${keep.name}${josa(keep.name, "은")} 사용 중지(예정) 품목입니다. 쓰는 품목을 남기세요`);
    const others = drops.map((id) => rows.find((r) => r.id === id));
    if (others.some((o) => !o)) throw new MergeError("합칠 품목을 찾을 수 없습니다. 화면을 새로 열어 주세요");
    for (const o of others as (typeof keep)[]) {
      if (!kindGroup(keep.kind).includes(o.kind)) throw new MergeError(`${o.name}${josa(o.name, "은")} 구분이 달라 합칠 수 없습니다`);
      if (o.unit !== keep.unit) throw new MergeError(`${o.name}${josa(o.name, "은")} 단위(${o.unit})가 ${keep.unit}${josa(keep.unit, "과")} 달라 합칠 수 없습니다`);
    }
    const ids = drops;
    await tx.update(purchaseLine).set({ stockItemId: keepId }).where(inArray(purchaseLine.stockItemId, ids));
    await tx.update(estimateLine).set({ stockItemId: keepId }).where(inArray(estimateLine.stockItemId, ids));
    await tx.update(stockMove).set({ itemId: keepId }).where(inArray(stockMove.itemId, ids));
    await tx.update(stockLot).set({ itemId: keepId }).where(inArray(stockLot.itemId, ids));
    await tx.update(priceHistory).set({ itemId: keepId }).where(inArray(priceHistory.itemId, ids));
    await tx.update(stockItemDoc).set({ itemId: keepId }).where(inArray(stockItemDoc.itemId, ids));
    // 차종: 남길 품목에 없는 것만 옮김
    const fits = await tx.select().from(stockItemFit).where(inArray(stockItemFit.itemId, [keepId, ...ids]));
    const have = new Set(fits.filter((f) => f.itemId === keepId).map(fitKey));
    for (const f of fits.filter((x) => x.itemId !== keepId)) {
      if (have.has(fitKey(f))) await tx.delete(stockItemFit).where(eq(stockItemFit.id, f.id));
      else {
        have.add(fitKey(f));
        await tx.update(stockItemFit).set({ itemId: keepId }).where(eq(stockItemFit.id, f.id));
      }
    }
    // 업체 단가: 같은 업체면 남길 품목 값을 두고 비어 있는 업체 품명만 채움, 없는 업체면 옮김
    const prices = await tx.select().from(supplierPrice).where(inArray(supplierPrice.itemId, [keepId, ...ids]));
    const keepBy = new Map(prices.filter((p) => p.itemId === keepId).map((p) => [p.supplierId, p]));
    for (const p of prices.filter((x) => x.itemId !== keepId)) {
      const k = keepBy.get(p.supplierId);
      if (k) {
        if (!k.supName && p.supName) {
          await tx.update(supplierPrice).set({ supName: p.supName }).where(eq(supplierPrice.id, k.id));
          k.supName = p.supName;
        }
        await tx.delete(supplierPrice).where(eq(supplierPrice.id, p.id));
      } else {
        keepBy.set(p.supplierId, p);
        await tx.update(supplierPrice).set({ itemId: keepId }).where(eq(supplierPrice.id, p.id));
      }
    }
    // 줄 묶음(jsonb)에 적힌 품목: 반품·재고 조사·지점 이동·업체 견적서
    const drop = new Set(ids);
    const swap = <T extends { itemId: string | null }>(lines: T[]) => lines.map((l) => (l.itemId && drop.has(l.itemId) ? { ...l, itemId: keepId } : l));
    const has = (col: unknown) => sql`(${col})::text ~ ${ids.join("|")}`;
    for (const r of await tx.select({ id: purchaseReturn.id, lines: purchaseReturn.lines }).from(purchaseReturn).where(has(purchaseReturn.lines))) await tx.update(purchaseReturn).set({ lines: swap(r.lines) }).where(eq(purchaseReturn.id, r.id));
    for (const r of await tx.select({ id: stockCount.id, lines: stockCount.lines }).from(stockCount).where(has(stockCount.lines))) await tx.update(stockCount).set({ lines: swap(r.lines) }).where(eq(stockCount.id, r.id));
    for (const r of await tx.select({ id: stockTransfer.id, lines: stockTransfer.lines }).from(stockTransfer).where(has(stockTransfer.lines))) await tx.update(stockTransfer).set({ lines: swap(r.lines) }).where(eq(stockTransfer.id, r.id));
    for (const r of await tx.select({ id: priceQuote.id, lines: priceQuote.lines }).from(priceQuote).where(has(priceQuote.lines))) await tx.update(priceQuote).set({ lines: swap(r.lines).map((l) => ({ ...l, candidates: l.candidates.filter((c) => !drop.has(c.id)) })) }).where(eq(priceQuote.id, r.id));
    const o = others as (typeof keep)[];
    await tx
      .update(stockItem)
      .set({
        qty: keep.qty + o.reduce((a, x) => a + x.qty, 0),
        valueWon: keep.valueWon + o.reduce((a, x) => a + x.valueWon, 0),
        partNo: keep.partNo || o.find((x) => x.partNo)?.partNo || null,
        supplierId: keep.supplierId || o.find((x) => x.supplierId)?.supplierId || null,
        source: keep.source || o.find((x) => x.source)?.source || null,
        unitWon: keep.unitWon || o.find((x) => x.unitWon)?.unitWon || 0,
        updatedAt: now,
      })
      .where(eq(stockItem.id, keepId));
    // 다른 품목이 합친 품목을 대체품으로 가리키고 있었으면 남길 품목으로
    await tx.update(stockItem).set({ replacedById: keepId }).where(inArray(stockItem.replacedById, ids));
    // 변경 이력만 남기고 합친 품목은 지운다
    await writeAudit(tx as unknown as Db, { actorId: actor.id, action: "stock.item_merge", entityType: "stock_item", entityId: keepId, before: { merged: o.map((x) => ({ id: x.id, name: x.name, partNo: x.partNo, qty: x.qty, valueWon: x.valueWon, unitWon: x.unitWon, supplierId: x.supplierId, createdAt: x.createdAt })) }, after: { keep: keep.name, merged: o.map((x) => x.name) } });
    await tx.delete(stockItem).where(inArray(stockItem.id, ids));
    return { keep: keep.name, merged: o.map((x) => x.name) };
  });
}
