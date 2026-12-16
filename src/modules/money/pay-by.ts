// 외상 업체 수납 단위(대표 2026-12-04 "테크베이는 정비명세서별 수납을 하지 않고 청구서별 수납을 한다").
// 설정 › 돈·구매 기준 › 거래처 청구의 '외상 수납'(처음: 청구서별로만), 업체마다 덮어쓸 수 있다.
// 청구서별이면 수리 건 수납 화면에서 입금을 적지 않고, 그 차가 묶인 청구서에서 적는다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, repairOrder, repairStatement } from "@/db/schema";
import { loadLedgerBasis } from "./ledger-basis-store";
import { customerLedgerRule } from "./ledger-rules";
import { josa } from "@/modules/platform/josa";

/** 이 수리 건이 청구서로만 받는 외상 건이면 업체·청구서, 아니면 null */
export async function billOnlyOf(db: Db, roId: string) {
  const [r] = await db
    .select({ pay: repairStatement.payMethod, billId: repairStatement.billId, billNo: arBill.docNo, c: customer })
    .from(repairStatement)
    .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .leftJoin(arBill, eq(arBill.id, repairStatement.billId))
    .where(eq(repairStatement.repairOrderId, roId));
  if (!r || r.pay !== "credit" || r.c.kind !== "business") return null;
  if (customerLedgerRule(r.c, await loadLedgerBasis(db)).payBy !== "bill") return null;
  return { customerId: r.c.id, customerName: r.c.name, billId: r.billId, billNo: r.billNo };
}

/** 수리 건 수납을 막을 때의 안내 글 */
export const billOnlyMessage = (b: NonNullable<Awaited<ReturnType<typeof billOnlyOf>>>) =>
  b.billNo ? `${b.customerName}${josa(b.customerName, "은")} 청구서별로 받습니다. 청구서 ${b.billNo} 화면에서 입금을 적어 주세요` : `${b.customerName}${josa(b.customerName, "은")} 청구서별로 받습니다. 청구서를 발행한 뒤 청구서 화면에서 입금을 적어 주세요`;
