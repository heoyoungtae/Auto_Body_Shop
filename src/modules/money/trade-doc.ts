// 일자별 거래명세서(TS, 대표 2026-12-04 "거래명세서는 일자별로 자동 생성").
// 업체 고객을 외상으로 출고하면 그 업체·그 출고일 거래명세서에 저절로 들어간다(없으면 새로 만들고 번호를 매김).
// 금액은 묶인 정비명세서에서 계산한다. 청구서가 발행되면(묶인 정비명세서에 billId) 그 거래명세서는 잠긴 것으로 본다.
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, repairOrder, repairStatement, tradeDoc } from "@/db/schema";
import { nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { seoulDate } from "@/modules/platform/time";
import { loadLedgerBasis } from "./ledger-basis-store";
import { customerLedgerRule, tradeDocNoText, tradeDocState, type TradeDocState } from "./ledger-rules";

/** 출고일 낮 12시(서울) — 번호의 연월을 출고한 달로 매기려고 */
const noonOf = (iso: string) => new Date(`${iso}T03:00:00Z`);

/** 정비명세서 하나를 그 업체·출고일 거래명세서에 넣는다. 외상 출고가 아니거나 이미 들어 있으면 그대로 */
export async function assignTradeDoc(db: Db, statementId: string): Promise<string | null> {
  const [r] = await db
    .select({ st: repairStatement, customerId: repairOrder.customerId, status: repairOrder.status })
    .from(repairStatement)
    .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
    .where(eq(repairStatement.id, statementId));
  if (!r || r.st.tradeDocId || r.st.payMethod !== "credit" || !r.st.deliveredAt || r.status === "cancelled") return r?.st.tradeDocId ?? null;
  const tradeOn = seoulDate(r.st.deliveredAt);
  const id = await tradeDocFor(db, r.customerId, tradeOn);
  await db.update(repairStatement).set({ tradeDocId: id }).where(and(eq(repairStatement.id, statementId), isNull(repairStatement.tradeDocId)));
  return id;
}

async function tradeDocFor(db: Db, customerId: string, tradeOn: string): Promise<string> {
  const find = async () => (await db.select({ id: tradeDoc.id }).from(tradeDoc).where(and(eq(tradeDoc.customerId, customerId), eq(tradeDoc.tradeOn, tradeOn))))[0]?.id;
  const have = await find();
  if (have) return have;
  const docNo = await nextDocNo(db, "TS", noonOf(tradeOn));
  const [made] = await db.insert(tradeDoc).values({ docNo, customerId, tradeOn }).onConflictDoNothing().returning({ id: tradeDoc.id });
  return made?.id ?? (await find())!;
}

/** 거래명세서가 아직 없는 외상 출고(지난 자료 포함)를 모두 넣는다. 화면을 열 때·매일 작업에서 부른다 */
export async function syncTradeDocs(db: Db, customerId?: string, now = new Date()) {
  const conds = [eq(repairStatement.payMethod, "credit"), isNull(repairStatement.tradeDocId), isNotNull(repairStatement.deliveredAt)];
  if (customerId) conds.push(eq(repairOrder.customerId, customerId));
  const rows = await db
    .select({ id: repairStatement.id })
    .from(repairStatement)
    .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
    .where(and(...conds))
    .orderBy(asc(repairStatement.deliveredAt));
  for (const r of rows) await assignTradeDoc(db, r.id);
  // 출고일이 지난 것은 확정(작업내용 굳힘). trade-statement 를 쓰므로 늦게 불러 순환을 피한다
  const { confirmTradeDocs } = await import("./trade-doc-confirm");
  await confirmTradeDocs(db, customerId, now);
  return rows.length;
}

export type TradeDocRow = {
  id: string;
  docNo: string;
  tradeOn: string;
  count: number;
  supplyWon: number;
  /** 부품비·공임(공임 = 공급가액 - 부품비) */
  partsWon: number;
  laborWon: number;
  vatWon: number;
  totalWon: number;
  /** 묶인 청구서(발행된 것). 여러 장이면 처음 것 */
  billId: string | null;
  billNo: string | null;
  locked: boolean;
  /** 번호(고친 판이면 -1, -2) */
  noText: string;
  state: TradeDocState;
  rev: number;
  revNote: string | null;
  sentOn: string | null;
  /** 업체에 준 뒤에 고쳐서 다시 줘야 함 */
  resend: boolean;
};

/** 업체 하나의 거래명세서 목록(최근 것 먼저). from·to 로 출고일 범위 */
export async function tradeDocList(db: Db, customerId: string, range: { from?: string; to?: string } = {}, now = new Date()): Promise<TradeDocRow[]> {
  await syncTradeDocs(db, customerId, now);
  const today = seoulDate(now);
  const docs = (await db.select().from(tradeDoc).where(eq(tradeDoc.customerId, customerId)).orderBy(desc(tradeDoc.tradeOn))).filter((d) => (!range.from || d.tradeOn >= range.from) && (!range.to || d.tradeOn <= range.to));
  if (!docs.length) return [];
  const sts = await db
    .select({ doc: repairStatement.tradeDocId, total: repairStatement.totalWon, vat: repairStatement.vatWon, parts: repairStatement.partsWon, billId: repairStatement.billId, billNo: arBill.docNo, cancelled: arBill.cancelledAt, status: repairOrder.status })
    .from(repairStatement)
    .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
    .leftJoin(arBill, eq(arBill.id, repairStatement.billId))
    .where(inArray(repairStatement.tradeDocId, docs.map((d) => d.id)));
  return docs.map((d) => {
    const mine = sts.filter((s) => s.doc === d.id && s.status !== "cancelled");
    const billed = mine.find((s) => s.billId && !s.cancelled);
    const total = mine.reduce((a, s) => a + s.total, 0);
    const vat = mine.reduce((a, s) => a + s.vat, 0);
    const parts = mine.reduce((a, s) => a + s.parts, 0);
    return { id: d.id, docNo: d.docNo, tradeOn: d.tradeOn, count: mine.length, supplyWon: total - vat, partsWon: parts, laborWon: total - vat - parts, vatWon: vat, totalWon: total, billId: billed?.billId ?? null, billNo: billed?.billNo ?? null, locked: !!billed, ...docMeta(d, !!billed, today) };
  });
}

/** 번호·상태·고침·준 날 */
export function docMeta(d: typeof tradeDoc.$inferSelect, billed: boolean, today: string) {
  return { noText: tradeDocNoText(d), state: tradeDocState(d, billed, today), rev: d.rev, revNote: d.revNote, sentOn: d.sentOn, resend: d.sentRev != null && d.sentRev < d.rev };
}

/** 거래명세서 한 장: 업체·양식·번호 */
export async function tradeDocHead(db: Db, docId: string, now = new Date()) {
  const [d0] = await db.select({ c: tradeDoc.customerId }).from(tradeDoc).where(eq(tradeDoc.id, docId));
  if (!d0) throw new UserError("없는 거래명세서입니다");
  await syncTradeDocs(db, d0.c, now);
  const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, docId));
  const [c] = await db.select().from(customer).where(eq(customer.id, d.customerId));
  const rule = customerLedgerRule(c, await loadLedgerBasis(db));
  return { doc: d, customer: c, form: rule.form };
}
