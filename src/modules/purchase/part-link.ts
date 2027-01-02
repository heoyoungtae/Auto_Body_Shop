// 품목 부품번호가 정해지거나 바뀌면 이미 낸 발주도 그 번호로 잇는다(대표 2027-01-02 "기발주도 수정된 부품번호로 연결하여야 한다",
// "합치기, 나누기 둘다"). 청구서로 번호 넣기·품목 고치기·합치기·나누기 뒤에 부른다.
// ① 이 품목에 이어진 발주 줄·견적 줄의 부품번호를 품목 번호로 바꾼다(발주서·견적서에 바른 번호가 보이게)
// ② 품목 없이 남은 발주 줄 가운데 같은 번호(띄어쓰기·하이픈 무시)인 줄을 이 품목에 잇는다(그 줄의 견적 줄도)
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, purchaseLine, purchaseOrder } from "@/db/schema";

type Tx = Pick<Db, "select" | "update">;
const norm = (col: unknown) => sql`upper(regexp_replace(coalesce(${col}, ''), '[\\s-]', '', 'g'))`;

export async function relinkPartNo(tx: Tx, itemId: string, partNo: string | null | undefined): Promise<{ renamed: number; linked: number }> {
  const p = (partNo ?? "").trim();
  if (!p) return { renamed: 0, linked: 0 };
  const key = p.toUpperCase().replace(/[\s-]/g, "");
  const renamed = await tx
    .update(purchaseLine)
    .set({ partNo: p })
    .where(and(eq(purchaseLine.stockItemId, itemId), sql`coalesce(${purchaseLine.partNo}, '') <> ${p}`))
    .returning({ id: purchaseLine.id });
  await tx
    .update(estimateLine)
    .set({ partNo: p })
    .where(and(eq(estimateLine.stockItemId, itemId), sql`coalesce(${estimateLine.partNo}, '') <> ${p}`));
  const loose = await tx
    .select({ id: purchaseLine.id, est: purchaseLine.estimateLineId })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(isNull(purchaseLine.stockItemId), ne(purchaseOrder.status, "cancelled"), sql`${norm(purchaseLine.partNo)} = ${key}`));
  if (loose.length) {
    await tx.update(purchaseLine).set({ stockItemId: itemId, partNo: p }).where(inArray(purchaseLine.id, loose.map((l) => l.id)));
    const est = loose.map((l) => l.est).filter((x): x is string => !!x);
    if (est.length) await tx.update(estimateLine).set({ stockItemId: itemId }).where(and(inArray(estimateLine.id, est), isNull(estimateLine.stockItemId)));
  }
  return { renamed: renamed.length, linked: loose.length };
}
