// 견적이 바뀌면 수리 건 발주도 따라 바뀐다(대표 2026-12-17 "견적이 수정되어 부품이 변경되면 자동발주도 그에 따라 취소/변경/추가 등으로
// 함께 이루어져야 한다 … 입고에서도 빼야 맞는 것이다").
// 고객이 견적(변경 견적 포함)을 승인하면 승인한 부품 줄과 그 수리 건의 발주 줄을 맞춘다(order-match).
//  · 견적에 없거나 줄어든 부품(지운 줄, 다른 부품으로 바꾼 줄의 앞 부품, 승인 안 한 줄)
//    - 업체에서 아직 안 받은 수량: 발주서에서 빼거나 줄인다(작성 중·승인 대기·승인·보냄 모두). 줄이 하나도 안 남으면 발주서를 취소한다.
//      이미 업체에 보낸 발주서였으면 공장장에게 '업체에 취소 연락' 알림.
//    - 이미 받은 수량: 그 발주서의 반품 전표(작성 중)를 만든다. 공장장이 승인 요청 → 승인 → 업체에 보내면 수리 건 부품 원가·외상매입금에서 빠진다.
//  · 견적에 새로 생긴 부품·늘어난 수량: 자동 발주(draftFromEstimate)가 발주서(작성 중)를 만든다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { purchaseLine, purchaseOrder, purchaseReturn, repairOrder } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { draftFromEstimate } from "./order";
import { orderState } from "./order-match";
import { makeReturn } from "./return";
import { poTotals } from "./rules";

// 업체가 이미 아는 발주서(보냄·일부 입고): 줄을 뺀 뒤 업체에 취소 연락이 필요하다
const SENT = ["sent", "partial"];

export type OrderSyncResult = {
  /** 새로 만든 발주서(첫 장) */
  poId: string | null;
  /** 줄을 빼거나 줄인 발주서 번호 */
  trimmed: string[];
  /** 줄이 안 남아 취소한 발주서 번호 */
  cancelled: string[];
  /** 만든 반품 전표 번호 */
  returns: string[];
};

/** 견적 승인 뒤 발주 맞추기: 빠진 부품은 발주에서 빼고(받은 것은 반품 전표), 새 부품은 발주서를 만든다 */
export async function syncOrdersToEstimate(db: Db, estimateId: string, actorId: string | null, now = new Date()): Promise<OrderSyncResult> {
  const out: OrderSyncResult = { poId: null, trimmed: [], cancelled: [], returns: [] };
  const st = await orderState(db, estimateId);
  if (!st || (st.e.status !== "accepted" && st.e.status !== "partial")) return out;
  const why = `견적 ${st.e.docNo}에서 빠진 부품`;
  // 발주서마다: 안 받은 수량은 줄에서 빼고, 받은 수량은 반품 전표로
  type Cut = { poLineId: string; name: string; cut: number; back: number };
  const byPo = new Map<string, { po: (typeof st.haves)[number]["line"]["po"]; cuts: Cut[] }>();
  for (const h of st.haves) {
    const extra = st.excess.get(h.poLineId) ?? 0;
    if (!extra) continue;
    const pl = h.line.pl;
    const unreceived = Math.max(0, pl.qty - pl.receivedQty - pl.rejectedQty);
    const cut = Math.min(extra, unreceived);
    const back = Math.min(extra - cut, st.ret.get(pl.id)?.ok ?? 0);
    if (!cut && !back) continue;
    const g = byPo.get(h.line.po.id) ?? { po: h.line.po, cuts: [] };
    g.cuts.push({ poLineId: pl.id, name: pl.name, cut, back });
    byPo.set(h.line.po.id, g);
  }
  const [ro] = await db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, st.e.repairOrderId));
  const sentNotes: string[] = [];
  for (const { po, cuts } of byPo.values()) {
    const trims = cuts.filter((c) => c.cut > 0);
    if (trims.length) {
      const left = await db.transaction(async (tx) => {
        for (const c of trims) {
          const [pl] = await tx.select().from(purchaseLine).where(eq(purchaseLine.id, c.poLineId));
          const q = pl.qty - c.cut;
          if (q <= 0) await tx.delete(purchaseLine).where(eq(purchaseLine.id, pl.id));
          else await tx.update(purchaseLine).set({ qty: q }).where(eq(purchaseLine.id, pl.id));
        }
        const rest = await tx.select({ qty: purchaseLine.qty, unitWon: purchaseLine.unitWon, got: purchaseLine.receivedQty }).from(purchaseLine).where(eq(purchaseLine.orderId, po.id));
        const t = poTotals(rest);
        const [o] = await tx.select({ note: purchaseOrder.note }).from(purchaseOrder).where(eq(purchaseOrder.id, po.id));
        const memo = `${why}: ${trims.map((c) => `${c.name} ${c.cut}개`).join(", ")} 뺌`;
        const note = [o?.note, memo].filter(Boolean).join(" / ");
        // 받은 것도 없이 줄이 다 빠지면 발주서 취소
        const empty = !rest.length;
        // 일부 입고였는데 안 받은 줄이 빠져 남은 줄을 다 받았으면 입고 끝
        const done = po.status === "partial" && rest.every((x) => x.got >= x.qty);
        await tx
          .update(purchaseOrder)
          .set({ supplyWon: t.supply, totalWon: t.total, note, updatedAt: now, ...(empty ? { status: "cancelled", cancelReason: why } : done ? { status: "received", receivedAt: now } : {}) })
          .where(eq(purchaseOrder.id, po.id));
        return rest.length;
      });
      (left ? out.trimmed : out.cancelled).push(po.docNo);
      if (SENT.includes(po.status)) sentNotes.push(`${po.docNo}(${trims.map((c) => c.name).join(", ")})`);
      await writeAudit(db, { actorId, action: left ? "purchase.trim_by_estimate" : "purchase.cancel", entityType: "purchase_order", entityId: po.docNo, after: { estimate: st.e.docNo, lines: trims.map((c) => `${c.name} -${c.cut}`), reason: why, wasSent: SENT.includes(po.status) } });
    }
    const backs = cuts.filter((c) => c.back > 0);
    if (backs.length) {
      const id = await makeReturn(db, actorId, po.id, { lines: backs.map((c) => ({ poLineId: c.poLineId, ok: c.back, bad: 0 })), reason: `${why}(앱이 저절로 만듦)` }, now);
      const [r] = await db.select({ docNo: purchaseReturn.docNo }).from(purchaseReturn).where(eq(purchaseReturn.id, id));
      out.returns.push(r.docNo);
      await notifyRole(
        db,
        "plant_manager",
        `반품 전표 ${r.docNo}(${ro?.docNo ?? ""}): ${why} — ${backs.map((c) => `${c.name} ${c.back}개`).join(", ")}. 이미 받은 부품이라 반품 전표를 만들었습니다. 승인 요청해 업체에 돌려보내세요(남겨 쓸 거면 전표를 취소)`,
        `pr-auto-${id}`,
        `/purchases/returns/${id}`,
        { actorId },
      );
    }
  }
  if (sentNotes.length) await notifyRole(db, "plant_manager", `업체에 취소 연락(${ro?.docNo ?? ""}): ${why} — ${sentNotes.join(" · ")}. 이미 보낸 발주서에서 뺐습니다`, `po-trim-${estimateId}`, `/purchases`, { actorId });
  else if (out.trimmed.length || out.cancelled.length)
    await notifyRole(db, "plant_manager", `발주 정리(${ro?.docNo ?? ""}): ${why} — ${[...out.trimmed.map((d) => `${d} 줄 뺌`), ...out.cancelled.map((d) => `${d} 취소`)].join(" · ")}`, `po-trim-${estimateId}`, `/purchases`, { actorId });
  out.poId = await draftFromEstimate(db, estimateId, actorId, now);
  return out;
}
