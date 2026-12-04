// 외상매입금·미지급금(대표 결정 2026-11-11): 결제 조건·지급 기한(은행 쉬는 날 앞당김), 입고하면 채무, 업체별 지급 결의,
// 마감한 달 보호, 발생 기준 월 마감 계정·말일 잔액, 카드 미지급금, 내 할 일
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { act } from "@/modules/approval/service";
import { myTodos } from "@/modules/dashboard/todo";
import { monthSummary } from "@/modules/money/close";
import { createExpense, payExpense, type ExpenseInput } from "@/modules/money/expense";
import { accruedIn, balancesAt, bankCalendar, listPayables, payableGroups, payDueOn, prepaidBalances, syncPayables } from "@/modules/money/payable";
import { backToBusinessDay, cardDueOn, payableKind, termDate } from "@/modules/money/rules";
import { saveOrderHeader } from "@/modules/purchase/order";
import { createSupplier, getSupplier } from "@/modules/purchase/supplier";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-10T01:00:00Z"); // 서울 2026-11-10(화)
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });

const sup = (over: { payTerm?: string; payDay?: number | null } = {}) =>
  createSupplier(db, manager(), { name: "한빛도료", bizNo: "", kinds: ["paint"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", ...over }, now);
async function receivedPo(supplierId: string, docNo: string, at: Date, over: Partial<typeof schema.purchaseOrder.$inferInsert> = {}) {
  const [po] = await db.insert(schema.purchaseOrder).values({ docNo, kind: "stock", supplierId, status: "received", supplyWon: 100_000, totalWon: 110_000, receivedAt: at, createdBy: ids.manager, ...over }).returning();
  return po;
}

describe("규칙", () => {
  it("결제 조건 날짜, 은행 쉬는 날 앞당김, 계정 구분, 카드 결제일", async () => {
    expect(termDate("2026-11-10", "now", null)).toBe("2026-11-10");
    expect(termDate("2026-11-10", "month_end", null)).toBe("2026-11-30");
    expect(termDate("2026-11-10", "next_end", null)).toBe("2026-12-31");
    expect(termDate("2026-01-20", "next_day", 31)).toBe("2026-02-28");
    expect(termDate("2026-12-05", "next_day", 10)).toBe("2027-01-10");
    expect(backToBusinessDay("2026-11-15", (d) => !["2026-11-14", "2026-11-15"].includes(d))).toBe("2026-11-13");
    const cal = await bankCalendar(db);
    // 2027-01-31(일) → 01-29(금), 2027-01-01(신정) → 2026-12-31(목)
    expect(payDueOn(cal, "2026-12-10", "next_end", null)).toBe("2027-01-29");
    expect(payDueOn(cal, "2026-12-10", "next_day", 1)).toBe("2026-12-31");
    expect(payableKind("paint", true)).toBe("trade");
    expect(payableKind("outsource", true)).toBe("trade");
    expect(payableKind("outsource", false)).toBe("other");
    expect(payableKind("equipment", true)).toBe("other");
    expect(cardDueOn("2026-11-28", 14)).toBe("2026-12-14");
  });
});

describe("채무", () => {
  it("업체 결제 조건을 따르고 발주서에서 바꿀 수 있으며, 일부 입고는 들어온 만큼씩 생긴다", async () => {
    await expect(sup({ payTerm: "next_day" })).rejects.toThrow(/결제일/);
    const sid = await sup({ payTerm: "next_day", payDay: 10 });
    expect((await getSupplier(db, sid, now)).s).toMatchObject({ payTerm: "next_day", payDay: 10 });
    const [po] = await db.insert(schema.purchaseOrder).values({ docNo: "PO-2611-0001", kind: "stock", supplierId: sid, status: "draft", createdBy: ids.manager }).returning();
    await saveOrderHeader(db, manager(), po.id, { supplierId: sid, dueOn: "", note: "", payTerm: "now" }, now);
    await db.insert(schema.purchaseLine).values({ orderId: po.id, seq: 1, name: "베이스", qty: 4, unitWon: 50_000, receivedQty: 1 });
    await db.update(schema.purchaseOrder).set({ status: "partial", supplyWon: 200_000, totalWon: 220_000, receivedAt: now }).where(eq(schema.purchaseOrder.id, po.id));
    await syncPayables(db, now);
    await syncPayables(db, now); // 두 번 돌려도 한 번만
    let ps = await listPayables(db, sid);
    expect(ps.map((p) => [p.amountWon, p.accruedOn, p.dueOn, p.payTerm])).toEqual([[55_000, "2026-11-10", "2026-11-10", "now"]]);
    await db.update(schema.purchaseLine).set({ receivedQty: 4 }).where(eq(schema.purchaseLine.orderId, po.id));
    await db.update(schema.purchaseOrder).set({ status: "received" }).where(eq(schema.purchaseOrder.id, po.id));
    await syncPayables(db, now);
    ps = await listPayables(db, sid);
    expect(ps.reduce((a, p) => a + p.amountWon, 0)).toBe(220_000);
    // 다른 발주서는 업체 조건(익월 10일)
    await receivedPo(sid, "PO-2611-0002", now);
    await syncPayables(db, now);
    expect((await listPayables(db, sid)).find((p) => p.sourceNo === "PO-2611-0002")?.dueOn).toBe("2026-12-10");
  });

  it("마감한 달에 입고된 것은 마감 숫자가 바뀌지 않게 오늘 날짜로 잡는다", async () => {
    const sid = await sup();
    await db.insert(schema.monthClose).values({ ym: "2026-10", status: "approved", snapshot: {}, preparedBy: ids.account, preparedAt: now });
    await receivedPo(sid, "PO-2610-0009", new Date("2026-10-20T01:00:00Z"));
    await syncPayables(db, now);
    expect((await listPayables(db, sid))[0].accruedOn).toBe("2026-11-10");
  });
});

describe("지급·마감", () => {
  const exp = (over: Partial<ExpenseInput>): ExpenseInput => ({ category: "equipment", supplierId: "", payeeName: "공구상", sourceKind: "none", sourceId: "", purpose: "판금 공구", supplyWon: 100_000, vatWon: 10_000, evidenceKind: "card", evidenceNo: "1234", evidenceOn: "2026-11-09", dueOn: "", payMethod: "card", files: [], ...over });
  async function approve(approvalDocId: string) {
    const [doc] = await db.select().from(schema.approvalDoc).where(eq(schema.approvalDoc.id, approvalDocId));
    const who = (doc.steps as { kind: string; candidates: string[] }[]).find((s) => s.kind === "approve")!.candidates[0];
    await act(db, approvalDocId, who, "approve", null, now);
  }

  it("업체별 잔액·기한·할 일, 카드 미지급금, 월 마감은 입고·증빙 날짜로 계정을 잡고 말일 잔액을 남긴다", async () => {
    const sid = await sup();
    await receivedPo(sid, "PO-2611-0003", now, { payTerm: "now" });
    await receivedPo(sid, "PO-2611-0004", now);
    const g = await payableGroups(db, now);
    expect(g.totals).toMatchObject({ trade: 220_000, overdue: 0, dueThisMonth: 110_000, dueNextMonth: 110_000 });
    expect(g.groups[0]).toMatchObject({ supplierId: sid, toSettle: 220_000 });
    const todo = (await myTodos(db, acct(), now)).find((t) => t.key.startsWith(`pay-due-${sid}`));
    expect(todo).toMatchObject({ when: "today", href: `/money/payables/ledger?s=${sid}` });
    expect(todo!.what).toMatch(/110,000원\(1건\)/);

    // 결의서로 승인한 카드 지출 → 지급(사용)하면 카드 결제일(12-14)까지 미지급금(카드)
    const c = await createExpense(db, acct(), exp({}), now);
    await approve(c.approvalDocId);
    expect((await payableGroups(db, now)).totals.other).toBe(110_000);
    await payExpense(db, acct(), c.id, { paidOn: "2026-11-10", note: "" }, now);
    expect((await payableGroups(db, now)).totals).toMatchObject({ other: 0, card: 110_000 });

    // 외상 하나를 지급 결의 → 결재
    const [first] = (await listPayables(db, sid)).filter((p) => p.sourceNo === "PO-2611-0003");
    const s = await createExpense(db, acct(), exp({ category: "", payeeName: "", sourceKind: "settle", sourceId: sid, payableIds: [first.id], purpose: "", evidenceKind: "tax_invoice", evidenceNo: "TI-9", payMethod: "transfer" }), now);
    expect((await payableGroups(db, now)).groups[0]).toMatchObject({ toSettle: 110_000, inSettle: 110_000 });
    await approve(s.approvalDocId);

    const m = await monthSummary(db, "2026-11");
    const cat = Object.fromEntries(m.expenses.byCategory.map((x) => [x.category, x.won]));
    // 외상 22만(소모품: 재고 발주 기본) + 카드 장비 11만. 지급 결의는 다시 세지 않는다
    expect(cat).toEqual({ consumable: 220_000, equipment: 110_000 });
    expect(m.payables.balance).toMatchObject({ trade: 220_000, other: 0, card: 110_000 });
    expect(m.payables.balance!.bySupplier).toEqual([{ name: "한빛도료", trade: 220_000, other: 0 }]);
    // 12-14 이후에는 카드 대금이 빠진 것으로 본다
    expect((await balancesAt(db, "2026-12-15", now)).card).toBe(0);
  });
});

describe("선입금(대표 결정 2026-11-12)", () => {
  it("발주 승인 때 낼 돈이 생기고, 입고 때는 채무를 새로 만들지 않으며, 매입은 입고 날짜로 잡는다", async () => {
    expect(termDate("2026-11-10", "prepay", null)).toBe("2026-11-10");
    const sid = await sup({ payTerm: "prepay" });
    const [po] = await db.insert(schema.purchaseOrder).values({ docNo: "PO-2611-0101", kind: "stock", supplierId: sid, status: "approved", supplyWon: 100_000, totalWon: 110_000, approvedAt: now, createdBy: ids.manager }).returning();
    await syncPayables(db, now);
    let ps = await listPayables(db, sid);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ kind: "prepay", amountWon: 110_000, accruedOn: "2026-11-10", dueOn: "2026-11-10", status: "open" });
    // 물건을 받기 전이라 채무 잔액(외상·미지급)에는 없다
    expect(await balancesAt(db, "2026-11-30", now)).toMatchObject({ trade: 0, other: 0, prepaid: 0 });
    expect((await payableGroups(db, now)).totals).toMatchObject({ prepay: 110_000, trade: 0 });

    // 12월에 입고 끝 → 외상매입금을 새로 만들지 않고, 매입은 12월로 잡힌다
    const dec = new Date("2026-12-03T01:00:00Z");
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: dec }).where(eq(schema.purchaseOrder.id, po.id));
    await syncPayables(db, dec);
    ps = await listPayables(db, sid);
    expect(ps).toHaveLength(1);
    expect((await accruedIn(db, "2026-11-01", "2026-11-30")).reduce((a, x) => a + x.amountWon, 0)).toBe(0);
    expect((await accruedIn(db, "2026-12-01", "2026-12-31")).reduce((a, x) => a + x.amountWon, 0)).toBe(110_000);
    expect(await prepaidBalances(db, "2026-12-31")).toEqual([]);
  });

  it("내기 전에 발주를 취소하면 낼 돈도 없어진다", async () => {
    const sid = await sup({ payTerm: "prepay" });
    const [po] = await db.insert(schema.purchaseOrder).values({ docNo: "PO-2611-0102", kind: "stock", supplierId: sid, status: "sent", supplyWon: 100_000, totalWon: 110_000, approvedAt: now, createdBy: ids.manager }).returning();
    await syncPayables(db, now);
    expect(await listPayables(db, sid)).toHaveLength(1);
    await db.update(schema.purchaseOrder).set({ status: "cancelled" }).where(eq(schema.purchaseOrder.id, po.id));
    await syncPayables(db, now);
    expect(await listPayables(db, sid)).toHaveLength(0);
  });

  it("낸 돈은 물건이 들어올 때까지 선급금 잔액으로 남는다", async () => {
    const sid = await sup({ payTerm: "prepay" });
    const [po] = await db.insert(schema.purchaseOrder).values({ docNo: "PO-2611-0103", kind: "stock", supplierId: sid, status: "sent", supplyWon: 100_000, totalWon: 110_000, approvedAt: now, createdBy: ids.manager }).returning();
    await syncPayables(db, now);
    const [p] = await listPayables(db, sid);
    const s = await createExpense(db, acct(), { category: "", supplierId: "", payeeName: "", sourceKind: "settle", sourceId: sid, payableIds: [p.id], purpose: "", supplyWon: 100_000, vatWon: 10_000, evidenceKind: "tax_invoice", evidenceNo: "TI-1", evidenceOn: "2026-11-10", dueOn: "", payMethod: "transfer", files: [] }, now);
    const [doc] = await db.select().from(schema.approvalDoc).where(eq(schema.approvalDoc.id, s.approvalDocId));
    const who = (doc.steps as { kind: string; candidates: string[] }[]).find((x) => x.kind === "approve")!.candidates[0];
    await act(db, s.approvalDocId, who, "approve", null, now);
    await db.update(schema.expense).set({ paidAt: now, paidOn: "2026-11-10", paidBy: ids.account }).where(eq(schema.expense.id, s.id));
    expect(await prepaidBalances(db, "2026-11-30")).toMatchObject([{ poNo: "PO-2611-0103", paid: 110_000, received: 0, balance: 110_000 }]);
    expect((await balancesAt(db, "2026-11-30", now)).prepaid).toBe(110_000);
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: new Date("2026-11-12T01:00:00Z") }).where(eq(schema.purchaseOrder.id, po.id));
    expect(await prepaidBalances(db, "2026-11-30")).toEqual([]);
  });
});

describe("매입처 원장 조회(대표 2026-12-04)", () => {
  it("이월·매입·지급·잔액, 건별·지급별, 찾기, 매출처와 사업자번호로 잇기", async () => {
    const { apLedger, normApQuery, counterpartOf } = await import("@/modules/money/ap-ledger");
    const sid = await sup({ payTerm: "now" });
    await receivedPo(sid, "PO-2610-0001", new Date("2026-10-20T01:00:00Z"));
    await receivedPo(sid, "PO-2611-0001", now);
    await syncPayables(db, now);
    const ps = await listPayables(db, sid);
    const oct = ps.find((p) => p.sourceNo === "PO-2610-0001")!;
    const s = await createExpense(db, acct(), { category: "", supplierId: "", payeeName: "", sourceKind: "settle", sourceId: sid, payableIds: [oct.id], purpose: "", supplyWon: 100_000, vatWon: 10_000, evidenceKind: "tax_invoice", evidenceNo: "TI-1", evidenceOn: "2026-11-10", dueOn: "", payMethod: "transfer", files: [] }, now);
    const [doc] = await db.select().from(schema.approvalDoc).where(eq(schema.approvalDoc.id, s.approvalDocId));
    const who = (doc.steps as { kind: string; candidates: string[] }[]).find((x) => x.kind === "approve")!.candidates[0];
    await act(db, s.approvalDocId, who, "approve", null, now);
    await db.update(schema.expense).set({ paidAt: now, paidOn: "2026-11-10", paidBy: ids.account }).where(eq(schema.expense.id, s.id));

    const q = normApQuery({ s: sid, from: "2026-11-01", to: "2026-11-30" }, "2026-11-10");
    const r = await apLedger(db, q, now);
    expect(r.blocks).toHaveLength(1);
    const b = r.blocks[0];
    expect(b.carry).toBe(110_000);
    expect(b.entries.map((e) => [e.kind, e.buy, e.pay, e.balance])).toEqual([
      ["carry", 0, 0, 110_000],
      ["buy", 110_000, 0, 220_000],
      ["pay", 0, 110_000, 110_000],
    ]);
    expect(b.balance).toBe(110_000);
    const items = await apLedger(db, { ...q, from: "2026-10-01", view: "items", state: "paid" }, now);
    expect(items.items.map((x) => x.sourceNo)).toEqual(["PO-2610-0001"]);
    const pays = await apLedger(db, { ...q, view: "pays", q: s.docNo.slice(-4) }, now);
    expect(pays.pays).toMatchObject([{ docNo: s.docNo, paid: true, amountWon: 110_000, count: 1 }]);
    // 사업자번호가 같은 업체 고객이 있으면 서로 잇는다
    await db.update(schema.supplier).set({ bizNo: "2208162517" }).where(eq(schema.supplier.id, sid));
    expect(await counterpartOf(db, "supplier", "220-81-62517")).toBeNull();
    const [c] = await db.insert(schema.customer).values({ name: "한빛상사", kind: "business", bizNo: "220-81-62517" }).returning();
    expect(await counterpartOf(db, "supplier", "2208162517")).toMatchObject({ href: `/money/accounts/${c.id}` });
    expect(await counterpartOf(db, "customer", "220-81-62517")).toMatchObject({ href: `/money/payables/${sid}` });
  });
});

describe("매입처 청구서 대조 뒤 지급 결의(대표 2026-12-04)", () => {
  it("월 결제 업체는 청구서 증빙을 붙이고 금액을 맞춰 확인한 건만 결의하고, 결의 전이면 확인을 취소한다", async () => {
    const { apBillBoard, checkApBill, cancelApBill } = await import("@/modules/money/ap-bill");
    const sid = await sup({ payTerm: "next_end" });
    await receivedPo(sid, "PO-2610-0007", new Date("2026-10-20T01:00:00Z"));
    await receivedPo(sid, "PO-2610-0008", new Date("2026-10-25T01:00:00Z"));
    await syncPayables(db, now);
    const b = await apBillBoard(db, sid, now);
    expect(b.groups.map((g) => [g.ym, g.items.length, g.sum])).toEqual([["2026-10", 2, 220_000]]);
    const [p1, p2] = b.groups[0].items;
    const settle = (payableIds: string[]) =>
      createExpense(db, acct(), { category: "", supplierId: "", payeeName: "", sourceKind: "settle", sourceId: sid, payableIds, purpose: "", supplyWon: 100_000, vatWon: 10_000, evidenceKind: "tax_invoice", evidenceNo: "TI-1", evidenceOn: "2026-11-10", dueOn: "", payMethod: "transfer", files: [] }, now);
    // 대조 전에는 결의 못 함
    await expect(settle([p1.id])).rejects.toThrow(/청구서를 대조/);
    const pdf = { name: "청구서.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
    const base = { supplierId: sid, payableIds: [p1.id], billNo: "B-10", billedOn: "2026-10-31", amountWon: 110_000, diffNote: "", files: [pdf] };
    // 증빙 없으면, 금액이 다른데 까닭이 없으면 안 됨
    await expect(checkApBill(db, acct(), { ...base, files: [] }, now)).rejects.toThrow(/증빙/);
    await expect(checkApBill(db, acct(), { ...base, amountWon: 100_000 }, now)).rejects.toThrow(/까닭/);
    const c = await checkApBill(db, acct(), { ...base, amountWon: 100_000, diffNote: "단가 할인 1만" }, now);
    expect(c).toMatchObject({ count: 1, ourWon: 110_000, diff: -10_000 });
    const b2 = await apBillBoard(db, sid, now);
    expect(b2.groups[0].items.map((x) => x.id)).toEqual([p2.id]);
    expect(b2.bills[0]).toMatchObject({ billNo: "B-10", amountWon: 100_000, ourWon: 110_000, settled: false });
    expect(b2.bills[0].files).toHaveLength(1);
    // 같은 건을 두 번 대조할 수 없음
    await expect(checkApBill(db, acct(), base, now)).rejects.toThrow(/이미 대조/);
    // 확인한 것은 결의되고, 결의 뒤엔 확인 취소 못 함
    await settle([p1.id]);
    await expect(cancelApBill(db, acct(), c.id, "잘못 적음", now)).rejects.toThrow(/결의를 취소/);
    // 다른 것은 확인 → 취소하면 다시 대조 전
    const c2 = await checkApBill(db, acct(), { ...base, payableIds: [p2.id], billNo: "B-11", amountWon: 110_000 }, now);
    await cancelApBill(db, acct(), c2.id, "번호 잘못", now);
    expect((await apBillBoard(db, sid, now)).groups[0].items.map((x) => x.id)).toEqual([p2.id]);
    // 설정에서 대조를 끄면 바로 결의된다
    const { saveLedgerBasis } = await import("@/modules/money/ledger-basis-store");
    await saveLedgerBasis(db, { id: ids.owner, roles: ["owner"] }, { apCheck: [] }, now);
    await settle([p2.id]);
  });
});
