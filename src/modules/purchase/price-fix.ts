// 입고가 끝난 발주서 줄의 단가 바로잡기(대표 2027-01-02 스타파츠 "단가 2줄 바로잡고 할인", 태양상사 청구서 단가 차이).
// 업체 청구서·세금계산서의 단가가 맞는데 앱에 잘못 적힌 것을 고친다. 고치면 함께 따라 바뀐다:
// - 발주서 줄 단가·발주서 공급가·합계
// - 외상매입금(아직 청구서 대조·지급 결의 전인 것만): 그 발주서의 채무를 새 금액으로 다시 만든다
// - 재고 장부: 이 발주서로 들어온 입고 금액(그리고 수리 건에 바로 쓴 부품이면 그 수리 건 부품 원가)
// - 업체 단가표·단가 이력(출처 '청구서로 바로잡음')
// 청구서 대조·지급 결의에 이미 묶였거나 마감한 달이면 고치지 않는다(먼저 대조 확인·결의를 취소).
import { and, eq, inArray, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { payable, purchaseLine, purchaseOrder, stockItem, stockMove } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { monthLocked } from "@/modules/money/lock";
import { listPayables, syncPayables } from "@/modules/money/payable";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { recordPrice } from "./price";
import { packOf, poTotals } from "./rules";

type Actor = { id: string; roles: readonly Role[] };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 단가 바로잡기. unitWon = 새 단가(공급가, 부가세 별도) */
export async function fixReceivedPrice(db: Db, actor: Actor, input: { lineId: string; unitWon: number; reason: string }, now = new Date()) {
  if (!can(actor, "expense.draft")) throw new UserError("입고한 줄의 단가는 지급 결의를 쓰는 사람(공장장·회계 담당·대표)이 바로잡습니다");
  const unit = Math.round(input.unitWon);
  if (!Number.isFinite(unit) || unit < 0) throw new UserError("새 단가(공급가)를 확인해 주세요");
  const reason = input.reason.trim();
  if (!reason) throw new UserError("바로잡는 까닭(예: 청구서 단가)을 적어 주세요");
  const [l] = await db.select().from(purchaseLine).where(eq(purchaseLine.id, input.lineId));
  if (!l) throw new UserError("없는 발주서 줄입니다");
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, l.orderId));
  if (!o || (o.status !== "received" && o.status !== "partial")) throw new UserError("입고가 끝난(또는 일부 입고한) 발주서 줄만 여기서 바로잡습니다. 작성 중이면 발주서에서 고치세요");
  if (l.unitWon === unit) throw new UserError("지금 단가와 같습니다");
  await syncPayables(db, now);
  const mine = (await listPayables(db, o.supplierId ?? undefined)).filter((x) => x.sourceKind === "po" && x.sourceId === o.id);
  if (mine.some((x) => x.kind === "prepay")) throw new UserError(`${o.docNo}${josa(o.docNo, "은")} 선급금(선입금) 발주서라 여기서 바로잡지 않습니다. 업체와 차액을 정리하세요`);
  const tied = mine.find((x) => x.status !== "open" || x.apBillId);
  if (tied) throw new UserError(`${o.docNo}의 외상이 ${tied.apBillId && tied.status === "open" ? "청구서 대조 확인에" : `지급 결의 ${tied.settleNo ?? ""}에`} 묶여 있습니다. 먼저 그것을 취소한 뒤에 바로잡으세요`);
  for (const x of mine) if (await monthLocked(db, x.accruedOn.slice(0, 7))) throw new UserError(`${x.accruedOn.slice(0, 7)}은 마감한 달이라 ${o.docNo}의 외상을 바꿀 수 없습니다`);

  const got = Math.max(0, l.receivedQty - l.rejectedQty);
  const before = l.unitWon;
  const out = await db.transaction(async (tx) => {
    await tx.update(purchaseLine).set({ unitWon: unit }).where(eq(purchaseLine.id, l.id));
    const lines = await tx.select({ qty: purchaseLine.qty, unitWon: purchaseLine.unitWon }).from(purchaseLine).where(eq(purchaseLine.orderId, o.id));
    const t = poTotals(lines);
    await tx.update(purchaseOrder).set({ supplyWon: t.supply, totalWon: t.total, updatedAt: now }).where(eq(purchaseOrder.id, o.id));
    // 외상은 지우고 아래 syncPayables 가 새 금액으로 다시 만든다(입고일·결제 조건은 그대로 다시 계산)
    if (mine.length) await tx.delete(payable).where(inArray(payable.id, mine.map((x) => x.id)));
    // 재고 장부: 이 발주서로 들어온 입고(그리고 입고 즉시 수리 건 사용) 금액을 단가 차이만큼
    if (l.stockItemId && got > 0) {
      const [it] = await tx.select().from(stockItem).where(eq(stockItem.id, l.stockItemId));
      if (it) {
        const n = packOf(it);
        const moves = await tx.select().from(stockMove).where(and(eq(stockMove.itemId, it.id), eq(stockMove.ref, o.docNo), eq(stockMove.reason, "receive")));
        let inDelta = 0;
        for (const m of moves) {
          const d = Math.round(((unit - before) / n) * m.qty);
          inDelta += d;
          const amount = (m.amountWon ?? 0) + d;
          await tx.update(stockMove).set({ amountWon: amount, unitWon: m.qty ? Math.round(amount / m.qty) : m.unitWon }).where(eq(stockMove.id, m.id));
        }
        // 수리 건 부품: 입고 즉시 사용으로 나간 금액도 같이(수리 건 부품 원가)
        const used = await tx.select().from(stockMove).where(and(eq(stockMove.itemId, it.id), eq(stockMove.reason, "use"), like(stockMove.note, `${o.docNo} 입고 즉시 사용%`)));
        let outDelta = 0;
        for (const m of used) {
          const d = -Math.round(((unit - before) / n) * -m.qty);
          outDelta += d;
          const amount = (m.amountWon ?? 0) + d;
          await tx.update(stockMove).set({ amountWon: amount, unitWon: m.qty ? Math.round(Math.abs(amount / m.qty)) : m.unitWon }).where(eq(stockMove.id, m.id));
        }
        const left = inDelta + outDelta;
        const patch: Partial<typeof stockItem.$inferInsert> = { updatedAt: now };
        if (left && it.qty > 0) patch.valueWon = Math.max(0, it.valueWon + left);
        if (it.unitWon === before) patch.unitWon = unit;
        await tx.update(stockItem).set(patch).where(eq(stockItem.id, it.id));
        if (unit > 0) await recordPrice(tx, { itemId: it.id, supplierId: o.supplierId, unitWon: unit, vatMode: "excluded", source: "bill", ref: o.docNo, before, packQty: it.buyQty, by: actor.id, at: now });
      }
    }
    await writeAudit(tx, { actorId: actor.id, action: "purchase.fix_price", entityType: "purchase_order", entityId: o.docNo, before: { line: l.name, unitWon: before, supply: o.supplyWon }, after: { unitWon: unit, supply: t.supply, reason } });
    return t;
  });
  await syncPayables(db, now);
  const diff = (unit - before) * got;
  return { orderId: o.id, docNo: o.docNo, name: l.name, before, after: unit, supplyWon: out.supply, diffSupply: diff, msg: `${o.docNo} ${l.name} 단가 ${won(before)} → ${won(unit)}(공급가 ${diff >= 0 ? "+" : "−"}${won(Math.abs(diff))})` };
}
