// 일자별 거래명세서(TS)·거래처 청구 기준(대표 2026-12-04 거래처 원장 재설계)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customer, repairOrder, repairStatement, tradeDoc } from "@/db/schema";
import { updateBusiness, type BusinessInput } from "@/modules/customer/service";
import { createBill } from "@/modules/money/credit";
import { arBill, notification } from "@/db/schema";
import { billDailyJob, billDrafts, billTodos, deferBillLine, issueDraft, undeferBillLine } from "@/modules/money/bill-draft";
import { ledgerCustomers, loadLedgerBasis, revertLedgerBasis, saveCustomerLedger, saveLedgerBasis, ledgerBasisHistory } from "@/modules/money/ledger-basis-store";
import { arLedger, normLedgerQuery } from "@/modules/money/ar-ledger";
import { recordBillPayment } from "@/modules/money/credit";
import { syncTradeDocs, tradeDocHead, tradeDocList } from "@/modules/money/trade-doc";
import { tradeStatement } from "@/modules/money/trade-statement";
import { docFind } from "@/modules/platform/doc-find";
import { deliver } from "@/modules/repair/inspect";
import { DELIVERY_NOTICES } from "@/modules/repair/inspect-rules";
import { approvedRepair, PNG } from "./flow";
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
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const biz: BusinessInput = { bizNo: "220-81-62517", contactName: "김과장", taxEmail: "", payTerm: "next_day", payDay: 10, creditLimitWon: null, invoiceMode: "monthly", portal: "none", portalUrl: "", portalNote: "" };
const handover = () => ({ payMethod: "credit", notices: Object.keys(DELIVERY_NOTICES), receiverName: "김과장", proxy: false, proxyNote: "", signaturePng: PNG, creditOk: true });

/** 같은 업체 고객의 출고 대기 수리 건 */
async function readyBiz(total: number, customerId?: string) {
  const { roId, estimateId } = await approvedRepair(db, ids, new Date("2026-12-01T01:00:00Z"));
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (customerId) await db.update(repairOrder).set({ customerId }).where(eq(repairOrder.id, roId));
  const cid = customerId ?? ro.customerId;
  const [c] = await db.select().from(customer).where(eq(customer.id, cid));
  if (c.kind !== "business") await updateBusiness(db, ids.advisor, c.id, "business", biz);
  await db.insert(repairStatement).values({ docNo: `IV-${roId.slice(0, 6)}`, repairOrderId: roId, estimateId, partsWon: 0, laborWon: total - Math.floor(total / 11), vatWon: Math.floor(total / 11), totalWon: total, issuedOn: "2026-12-01" });
  await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
  return { roId, customerId: cid };
}

describe("일자별 거래명세서", () => {
  it("외상 출고하면 업체·출고일마다 한 장(TS), 같은 날은 같은 장, 다른 날은 새 장", async () => {
    const a = await readyBiz(198_000);
    const b = await readyBiz(275_000, a.customerId);
    const c = await readyBiz(110_000, a.customerId);
    const d2 = new Date("2026-12-02T02:00:00Z");
    await deliver(db, advisor(), a.roId, handover(), d2);
    await deliver(db, advisor(), b.roId, handover(), new Date("2026-12-02T08:00:00Z"));
    await deliver(db, advisor(), c.roId, handover(), new Date("2026-12-03T02:00:00Z"));
    const docs = await tradeDocList(db, a.customerId);
    expect(docs).toHaveLength(2);
    expect(docs[1]).toMatchObject({ tradeOn: "2026-12-02", count: 2, totalWon: 473_000, locked: false });
    expect(docs[1].docNo).toMatch(/^TS-2612-\d{4}$/);
    expect(docs[0]).toMatchObject({ tradeOn: "2026-12-03", count: 1 });
    // 양식: 처음 값은 우리 앱 양식, 거래명세서 화면은 그 장의 차만
    const h = await tradeDocHead(db, docs[1].id);
    expect(h.form).toBe("app");
    const v = await tradeStatement(db, a.customerId, { tradeDocId: docs[1].id });
    expect(v.rows).toHaveLength(2);
    expect(v.head.date).toBe("2026.12.02");
    // 전표 번호 바로 가기
    const found = await docFind(db, docs[1].docNo, acct());
    expect(found[0]?.href).toBe(`/money/accounts/trade-docs/${docs[1].id}`);
    // 청구서에 묶이면 잠김
    const sts = (await db.select().from(repairStatement).where(eq(repairStatement.tradeDocId, docs[1].id))).map((s) => s.id);
    const bill = await createBill(db, acct(), a.customerId, sts, "", new Date("2027-01-02T01:00:00Z"));
    const after = await tradeDocList(db, a.customerId);
    expect(after[1]).toMatchObject({ locked: true, billNo: bill.docNo });
  });

  it("지난 외상 출고(거래명세서 없음)도 열 때 출고한 달 번호로 채운다", async () => {
    const a = await readyBiz(110_000);
    await deliver(db, advisor(), a.roId, handover(), new Date("2026-11-20T02:00:00Z"));
    await db.update(repairStatement).set({ tradeDocId: null }).where(eq(repairStatement.repairOrderId, a.roId));
    await db.delete(tradeDoc);
    expect(await syncTradeDocs(db)).toBe(1);
    const [d] = await tradeDocList(db, a.customerId);
    expect(d.docNo).toMatch(/^TS-2611-/);
    expect(await syncTradeDocs(db)).toBe(0);
  });
});

describe("거래처 청구 기준(설정)", () => {
  it("기본값·업체별 값·이력 되돌리기, 회계·대표만", async () => {
    const a = await readyBiz(110_000);
    await expect(saveLedgerBasis(db, tech(), { period: "half" })).rejects.toThrow(/회계 담당·대표/);
    await saveLedgerBasis(db, acct(), { period: "half", remindDays: 5 });
    expect(await loadLedgerBasis(db)).toMatchObject({ period: "half", remindDays: 5, form: "app", autoIssue: false });
    await expect(saveLedgerBasis(db, acct(), { period: "half" })).rejects.toThrow(/바뀐 것이 없습니다/);
    await expect(saveLedgerBasis(db, acct(), { period: "month_day:30" })).rejects.toThrow(/1~28일/);
    await saveCustomerLedger(db, acct(), a.customerId, { billPeriod: "week:5", tradeForm: "techbay" });
    let row = (await ledgerCustomers(db)).find((c) => c.id === a.customerId)!;
    expect(row.rule).toMatchObject({ period: { kind: "week", day: 5 }, form: "techbay" });
    const hs = await ledgerBasisHistory(db);
    expect(hs[0].what).toMatch(/매주 금요일 마감/);
    await revertLedgerBasis(db, acct(), hs[0].at);
    row = (await ledgerCustomers(db)).find((c) => c.id === a.customerId)!;
    expect(row.rule).toMatchObject({ period: { kind: "half" }, periodOwn: false, form: "app" });
    const hs2 = await ledgerBasisHistory(db);
    await revertLedgerBasis(db, acct(), hs2.find((h) => h.what.startsWith("기본값"))!.at);
    expect((await loadLedgerBasis(db)).period).toBe("month_end");
  });
});

describe("기간별 자동 청구서", () => {
  it("작성 중 → 발행 대기 → 발행(번호·기간), 빼기는 다음 기간, 할 일", async () => {
    const a = await readyBiz(198_000);
    const b = await readyBiz(275_000, a.customerId);
    await deliver(db, advisor(), a.roId, handover(), new Date("2026-12-02T02:00:00Z"));
    await deliver(db, advisor(), b.roId, handover(), new Date("2026-12-03T02:00:00Z"));
    const dec10 = new Date("2026-12-10T01:00:00Z");
    let r = await billDrafts(db, a.customerId, dec10);
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0]).toMatchObject({ from: "2026-12-01", to: "2026-12-31", state: "open", totalWon: 473_000 });
    expect(r.drafts[0].docs).toHaveLength(2);
    await expect(issueDraft(db, acct(), a.customerId, "2026-12-01", "2026-12-31", "", dec10)).resolves.toBeTruthy(); // 기간 중 발행도 막지는 않음(화면에는 대기만 단추)
    expect((await billDrafts(db, a.customerId, dec10)).drafts).toHaveLength(0);
  });

  it("빼기·되돌리기, 발행 대기 할 일, 대표 알림, 자동 발행", async () => {
    const a = await readyBiz(198_000);
    const b = await readyBiz(275_000, a.customerId);
    await deliver(db, advisor(), a.roId, handover(), new Date("2026-12-02T02:00:00Z"));
    await deliver(db, advisor(), b.roId, handover(), new Date("2026-12-03T02:00:00Z"));
    // 발행할 날 = 기간 끝 다음 첫 영업일(1/1 공휴일·1/2~3 주말 → 1/4, 대표 2026-12-09). 그 전엔 임시(open)
    const [d0] = (await billDrafts(db, a.customerId, new Date("2027-01-02T01:00:00Z"))).drafts;
    expect(d0).toMatchObject({ state: "open", issueOn: "2027-01-04" });
    const jan2 = new Date("2027-01-04T01:00:00Z");
    const [d] = (await billDrafts(db, a.customerId, jan2)).drafts;
    expect(d).toMatchObject({ state: "ready", waitDays: 0 });
    const bSt = d.lines.find((l) => l.totalWon === 275_000)!.statementId;
    await expect(deferBillLine(db, tech(), a.customerId, bSt, "다툼", jan2)).rejects.toThrow(/회계 담당/);
    await expect(deferBillLine(db, acct(), a.customerId, bSt, " ", jan2)).rejects.toThrow(/까닭/);
    await deferBillLine(db, acct(), a.customerId, bSt, "금액 다툼", jan2);
    let ds = (await billDrafts(db, a.customerId, jan2)).drafts;
    expect(ds.map((x) => [x.from, x.state, x.lines.length])).toEqual([["2026-12-01", "ready", 1], ["2027-01-01", "open", 1]]);
    await undeferBillLine(db, acct(), bSt);
    ds = (await billDrafts(db, a.customerId, jan2)).drafts;
    expect(ds).toHaveLength(1);
    expect((await billTodos(db, acct(), "2027-01-04")).some((t) => t.key === `bill-make-${a.customerId}-2026-12-31`)).toBe(true);
    // 발행할 날 전엔 아무 알림 없음, 그날 '발행할 날' 알림, 3일 지나면 대표 다시 알림
    expect(await billDailyJob(db, new Date("2027-01-02T01:00:00Z"))).toMatch(/발행할 날 0건 · 발행 대기 알림 0건/);
    expect(await billDailyJob(db, new Date("2027-01-04T01:00:00Z"))).toMatch(/발행할 날 1건 · 발행 대기 알림 0건/);
    expect((await db.select().from(notification)).some((n) => n.title.startsWith("청구서 발행할 날"))).toBe(true);
    expect(await billDailyJob(db, new Date("2027-01-07T01:00:00Z"))).toMatch(/발행 대기 알림 1건/);
    expect((await db.select().from(notification)).some((n) => n.title.includes("발행 대기"))).toBe(true);
    // 자동 발행 켜면 매일 작업이 발행
    await saveLedgerBasis(db, acct(), { autoIssue: true });
    expect(await billDailyJob(db, new Date("2027-01-08T01:00:00Z"))).toMatch(/자동 발행 1건/);
    const [bill] = await db.select().from(arBill);
    expect(bill).toMatchObject({ periodFrom: "2026-12-01", periodTo: "2026-12-31", ym: "2026-12", totalWon: 473_000, dueOn: "2027-01-11" });
  });
});

describe("매출처 원장 조회", () => {
  it("이월·매출(거래명세서)·청구·입금·잔액, 차량별·청구서별, 찾기", async () => {
    const a = await readyBiz(198_000);
    const b = await readyBiz(275_000, a.customerId);
    await deliver(db, advisor(), a.roId, handover(), new Date("2026-11-20T02:00:00Z"));
    await deliver(db, advisor(), b.roId, handover(), new Date("2026-12-03T02:00:00Z"));
    const dec2 = new Date("2026-12-02T01:00:00Z");
    const bill = await issueDraft(db, acct(), a.customerId, "2026-11-01", "2026-11-30", "", dec2);
    await recordBillPayment(db, acct(), bill.id, { amountWon: 100_000, receivedOn: "2026-12-05", method: "transfer", payerName: "", note: "" }, new Date("2026-12-05T03:00:00Z"));
    const now = new Date("2026-12-10T01:00:00Z");
    const q = normLedgerQuery({ c: a.customerId, from: "2026-12-01", to: "2026-12-31" }, "2026-12-10");
    const r = await arLedger(db, q, now);
    const blk = r.blocks[0];
    expect(blk.carry).toBe(198_000);
    expect(blk.entries.map((e) => [e.kind, e.sale, e.pay, e.balance])).toEqual([
      ["carry", 0, 0, 198_000],
      ["bill", 0, 0, 198_000],
      ["sale", 275_000, 0, 473_000],
      ["pay", 0, 100_000, 373_000],
    ]);
    expect(blk.entries[2].no).toMatch(/^TS-2612-/);
    // 공급가액·부가세 열(사용자 2026-12-09): 매출 줄만, 합 = 매출
    expect([blk.entries[2].supply, blk.entries[2].vat]).toEqual([250_000, 25_000]);
    expect(blk.supply + blk.vat).toBe(blk.sale);
    // 부품비 + 공임 = 공급가액(대표 2026-12-21 "부품비와 공임을 공급가액 앞에")
    expect(blk.parts + blk.labor).toBe(blk.supply);
    expect(blk.entries[2].parts + blk.entries[2].labor).toBe(blk.entries[2].supply);
    // 기간 합계 대수(대표 2026-12-15): 기간 안 거래명세서 차 1대, 0원 없음
    expect([blk.cars, blk.freeCars]).toEqual([1, 0]);
    const cars = await arLedger(db, { ...q, from: "2026-11-01", view: "cars", state: "unbilled" }, now);
    expect(cars.cars.map((l) => l.totalWon)).toEqual([275_000]);
    const late = await arLedger(db, { ...q, from: "2026-11-01", view: "cars", q: "IV-" + a.roId.slice(0, 3) }, now);
    expect(late.cars).toHaveLength(1);
    const bills = await arLedger(db, { ...q, view: "bills", state: "open" }, now);
    expect(bills.bills[0]).toMatchObject({ docNo: bill.docNo, remain: 98_000, periodFrom: "2026-11-01" });
    expect(bills.drafts).toEqual([]);
    // 발행 전 임시 청구서(대표 2026-12-09): 12월 작성 중이 맨 위 줄로, '청구 전'이면 임시만, 기간이 안 겹치면 없음
    const withDraft = await arLedger(db, { ...q, from: "2026-12-01", to: "2026-12-09", view: "bills" }, now);
    expect(withDraft.drafts).toEqual([expect.objectContaining({ from: "2026-12-01", to: "2026-12-31", state: "open", issueOn: "2027-01-04", count: 1, totalWon: 275_000 })]);
    expect(withDraft.bills).toHaveLength(1);
    const unbilled = await arLedger(db, { ...q, view: "bills", state: "unbilled" }, now);
    expect([unbilled.bills.length, unbilled.drafts.length]).toEqual([0, 1]);
    expect((await arLedger(db, { ...q, from: "2026-11-01", to: "2026-11-30", view: "bills" }, now)).drafts).toEqual([]);
    expect((await arLedger(db, { ...q, view: "bills", q: "없는차" }, now)).drafts).toEqual([]);
    // 업체 전체: 거래 있는 업체만
    const all = await arLedger(db, normLedgerQuery({ from: "2026-12-01", to: "2026-12-31" }, "2026-12-10"), now);
    expect(all.blocks.map((x) => x.customerId)).toEqual([a.customerId]);
  });
});

describe("거래명세서 확정(출고일이 지나면 저절로)", () => {
  it("당일은 작성 중, 다음 날 확정·작업 글 굳힘, 확정 뒤 고치면 까닭 필수·고침본 -1, 준 뒤 고치면 다시 줄 것", async () => {
    const { saveTradeWork } = await import("@/modules/money/trade-statement");
    const { markTradeDocSent } = await import("@/modules/money/trade-doc-confirm");
    const a = await readyBiz(198_000);
    const day = new Date("2026-12-02T02:00:00Z");
    await deliver(db, advisor(), a.roId, handover(), day);
    let [d] = await tradeDocList(db, a.customerId, {}, new Date("2026-12-02T09:00:00Z"));
    expect(d).toMatchObject({ state: "open", rev: 0 });
    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, a.roId));
    // 당일에는 까닭 없이 고침, 고침본 아님
    const r0 = await saveTradeWork(db, advisor(), a.customerId, [{ statementId: st.id, text: "앞범퍼 도색" }], "", new Date("2026-12-02T09:00:00Z"));
    expect(r0).toMatchObject({ changed: 1, revised: [] });
    // 다음 날: 확정, 글 굳힘
    const next = new Date("2026-12-03T01:00:00Z");
    [d] = await tradeDocList(db, a.customerId, {}, next);
    expect(d).toMatchObject({ state: "confirmed", noText: d.docNo });
    const [doc] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, d.id));
    expect(doc.confirmedAt).not.toBeNull();
    // 업체에 줌 → 그 뒤 고치기는 까닭 필수
    await markTradeDocSent(db, advisor(), d.id, next);
    await expect(saveTradeWork(db, advisor(), a.customerId, [{ statementId: st.id, text: "앞범퍼 판금·도색" }], "", next)).rejects.toThrow(/까닭/);
    const r1 = await saveTradeWork(db, advisor(), a.customerId, [{ statementId: st.id, text: "앞범퍼 판금·도색" }], "업체 요청", next);
    expect(r1.revised).toEqual([`${d.docNo}-1`]);
    [d] = await tradeDocList(db, a.customerId, {}, next);
    expect(d).toMatchObject({ rev: 1, noText: `${d.docNo}-1`, revNote: "업체 요청", resend: true });
    // 확정 뒤 자동 글과 같아도 비우지 않고 굳힌 글로 둔다
    const v = await tradeStatement(db, a.customerId, { tradeDocId: d.id }, next);
    expect(v.rows[0].work).toEqual(["앞범퍼 판금·도색"]);
    expect(v.rows[0].confirmed).toBe(true);
    // 청구서가 발행되면 못 고친다
    await createBill(db, acct(), a.customerId, [st.id], "", next);
    await expect(saveTradeWork(db, advisor(), a.customerId, [{ statementId: st.id, text: "뒤범퍼" }], "또 고침", next)).rejects.toThrow(/청구서/);
  });
});

describe("청구서별 수납·전달 기한(대표 2026-12-04)", () => {
  it("외상 업체는 수리 건별 수납을 막고 청구서에서 받는다, 업체별로 풀 수 있다, 전달 안 한 청구서는 할 일", async () => {
    const { recordPayment } = await import("@/modules/money/receipts");
    const { setBillSent } = await import("@/modules/money/credit");
    const { billSendDeadline } = await import("@/modules/money/ledger-rules");
    const a = await readyBiz(198_000);
    await deliver(db, advisor(), a.roId, handover(), new Date("2026-11-20T02:00:00Z"));
    const pay = { method: "transfer", amountWon: 10_000, receivedOn: "2026-12-01", receiptKind: "tax_invoice", receiptNo: "", payerName: "", note: "" };
    const at = new Date("2026-12-01T03:00:00Z");
    await expect(recordPayment(db, acct(), a.roId, pay as never, at)).rejects.toThrow(/청구서별로 받습니다/);
    // 업체별로 '수리 건별도 받음'이면 풀린다(검사는 수납 단위 막기만 본다)
    await saveCustomerLedger(db, { id: ids.owner, roles: ["owner"] }, a.customerId, { billPeriod: "", tradeForm: "", payBy: "ro" }, at);
    await expect(recordPayment(db, acct(), a.roId, pay as never, at)).rejects.not.toThrow(/청구서별로 받습니다/);
    await saveCustomerLedger(db, { id: ids.owner, roles: ["owner"] }, a.customerId, { billPeriod: "", tradeForm: "", payBy: "" }, at);
    // 11월분 청구서 → 전달 기한 12-05
    expect(billSendDeadline("2026-11-30", 5)).toBe("2026-12-05");
    expect(billSendDeadline("2026-12-15", 5)).toBe("2026-12-20");
    const b = await issueDraft(db, acct(), a.customerId, "2026-11-01", "2026-11-30", "", at);
    let t = await billTodos(db, acct(), "2026-12-06");
    expect(t.find((x) => x.key === `bill-send-${b.id}`)).toMatchObject({ when: "late" });
    await setBillSent(db, acct(), b.id, "2026-12-03", new Date("2026-12-06T03:00:00Z"));
    t = await billTodos(db, acct(), "2026-12-06");
    expect(t.find((x) => x.key === `bill-send-${b.id}`)).toBeUndefined();
  });
});
