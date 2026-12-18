// 청구·수납 한 화면(대표 2026-12-18 "모든 청구와 수납이 이곳에서"): 명세서 발급 → 업체 청구서(임시·발행·입금) → 고객 미수 → 보험 청구.
// 새로 계산하지 않고 이미 있는 기능(정비명세서 발급·거래명세서·임시 청구서·청구서 입금·고객 미수·보험 청구)을 업체·고객 전체로 모아 읽는다.
import { and, asc, eq, inArray, ne, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, insuranceClaim, repairOrder, repairStatement, vehicle } from "@/db/schema";
import { addDays, seoulDate } from "@/modules/platform/time";
import { billDrafts, type BillDraft } from "./bill-draft";
import { creditLines, openBills } from "./credit";
import { confirmStatuses, isConfirmed, type ConfirmState } from "./ar-confirm";
import { loadLedgerBasis } from "./ledger-basis-store";
import { customerLedgerRule } from "./ledger-rules";
import { customerReceivables, type ArRow } from "./receipts";
import { tradeDocList } from "./trade-doc";
import { claimView } from "@/modules/repair/claims";

/** 정비점검명세서: 검사 합격했는데 아직 발급 안 한 차(issue), 발급하고 아직 출고 안 한 차(out) */
export type StatementTodo = {
  roId: string;
  roNo: string;
  plateNo: string;
  customerName: string;
  business: boolean;
  insurance: boolean;
  kind: "issue" | "out";
  stNo: string | null;
  totalWon: number | null;
  issuedOn: string | null;
  /** 입고 때 주행거리(발급 칸 처음 값) */
  mileage: number | null;
};

export async function statementTodos(db: Db): Promise<StatementTodo[]> {
  const rows = await db
    .select({ ro: repairOrder, plateNo: vehicle.plateNo, name: customer.name, kind: customer.kind, st: repairStatement })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .leftJoin(repairStatement, eq(repairStatement.repairOrderId, repairOrder.id))
    .where(eq(repairOrder.status, "ready"))
    .orderBy(asc(repairOrder.docNo));
  return rows
    .filter((r) => !r.st?.deliveredAt)
    .map((r) => ({
      roId: r.ro.id,
      roNo: r.ro.docNo,
      plateNo: r.plateNo,
      customerName: r.name,
      business: r.kind === "business",
      insurance: r.ro.insurance !== "self",
      kind: r.st ? "out" : "issue",
      stNo: r.st?.docNo ?? null,
      totalWon: r.st?.totalWon ?? null,
      issuedOn: r.st?.issuedOn ?? null,
      mileage: r.ro.mileage ?? null,
    }));
}

/** 업체 하나의 거래명세서·청구서 할 일 */
export type BizDesk = {
  customerId: string;
  name: string;
  payByBill: boolean;
  /** 최근 거래명세서(오늘 것 먼저) */
  trade: { id: string; noText: string; tradeOn: string; count: number; totalWon: number; sentOn: string | null; resend: boolean; confirm: ConfirmState }[];
  /** 아직 업체에 안 준(또는 고쳐서 다시 줄) 확정 거래명세서 수 */
  unsent: number;
  /** 업체 확인을 기다리는 거래명세서 수 */
  waiting: number;
  drafts: BillDraft[];
  bills: { id: string; docNo: string; from: string | null; to: string | null; count: number; totalWon: number; remain: number; dueOn: string | null; overdue: boolean }[];
};

export async function bizDesk(db: Db, now = new Date()): Promise<BizDesk[]> {
  const today = seoulDate(now);
  const lines = await creditLines(db);
  const bills = await openBills(db);
  const ids = [...new Set(lines.filter((l) => l.remain > 0 || !l.billId).map((l) => l.customerId))];
  const billCs = new Set(bills.map((b) => b.customerId));
  const cs = await db.select().from(customer).where(eq(customer.kind, "business")).orderBy(asc(customer.name));
  const basis = await loadLedgerBasis(db);
  const out: BizDesk[] = [];
  for (const c of cs) {
    if (!ids.includes(c.id) && !billCs.has(c.id)) continue;
    const rule = customerLedgerRule(c, basis);
    const { drafts } = await billDrafts(db, c.id, now);
    const docs = await tradeDocList(db, c.id, { from: addDays(today, -40) }, now);
    const st = await confirmStatuses(db, "trade", docs.map((d) => d.id), now);
    const trade = docs.map((d) => ({ id: d.id, noText: d.noText, tradeOn: d.tradeOn, count: d.count, totalWon: d.totalWon, sentOn: d.sentOn, resend: d.resend, confirm: st.get(d.id)?.state ?? "none" }));
    const mine = bills.filter((b) => b.customerId === c.id);
    out.push({
      customerId: c.id,
      name: c.name,
      payByBill: rule.payBy === "bill",
      trade,
      unsent: trade.filter((d) => d.tradeOn < today && (!d.sentOn || d.resend)).length,
      waiting: trade.filter((d) => d.sentOn && !isConfirmed(d.confirm) && d.confirm !== "dispute").length,
      drafts,
      bills: mine.map((b) => ({ id: b.id, docNo: b.docNo, from: b.periodFrom, to: b.periodTo, count: lines.filter((l) => l.billId === b.id).length, totalWon: b.totalWon, remain: b.remain, dueOn: b.dueOn, overdue: !!b.dueOn && b.dueOn < today })),
    });
  }
  return out;
}

/**
 * 고객 미수(건별로 받는 것만): 개인 고객·보험 건 고객 몫·건별로 받는 업체. 청구서별로 받는 업체 외상(테크베이 등)은
 * 업체 청구서에서 받으므로 뺀다(대표 2026-12-04 "청구서별 수납")
 */
export async function perRoReceivables(db: Db, now = new Date()): Promise<ArRow[]> {
  const rows = await customerReceivables(db, now);
  const credit = rows.filter((r) => r.credit);
  if (!credit.length) return rows;
  const ros = await db.select({ id: repairOrder.id, c: customer }).from(repairOrder).innerJoin(customer, eq(customer.id, repairOrder.customerId)).where(inArray(repairOrder.id, credit.map((r) => r.roId)));
  const basis = await loadLedgerBasis(db);
  const billOnly = new Set(ros.filter((r) => r.c.kind === "business" && customerLedgerRule(r.c, basis).payBy === "bill").map((r) => r.id));
  return rows.filter((r) => !(r.credit && billOnly.has(r.roId)));
}

/** 보험 청구 전: 보험 수리 건인데 아직 청구(claimed)하지 않은 것 */
export async function claimTodos(db: Db) {
  const rows = await db
    .select({ c: insuranceClaim, roNo: repairOrder.docNo, status: repairOrder.status, plateNo: vehicle.plateNo })
    .from(insuranceClaim)
    .innerJoin(repairOrder, eq(repairOrder.id, insuranceClaim.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(notInArray(insuranceClaim.status, ["claimed", "paid"]), ne(repairOrder.status, "cancelled")))
    .orderBy(asc(repairOrder.docNo));
  const out = [];
  for (const r of rows) {
    // 청구할 수 있는 건(승인 범위 확인·출고함)은 보험사 몫을 미리 계산해 청구 칸 처음 값으로 쓴다
    const ready = r.c.status === "scoped" && r.status === "delivered" && r.c.dispute !== "disputed";
    const due = ready ? (await claimView(db, r.c.repairOrderId, r.c.seq)).amounts.insurerDue : null;
    out.push({ roId: r.c.repairOrderId, seq: r.c.seq, docNo: r.c.docNo, insurer: r.c.insurer, status: r.c.status, roNo: r.roNo, plateNo: r.plateNo, delivered: r.status === "delivered", ready, insurerDue: due });
  }
  return out;
}

