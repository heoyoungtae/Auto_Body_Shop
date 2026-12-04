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
import { ledgerCustomers, loadLedgerBasis, revertLedgerBasis, saveCustomerLedger, saveLedgerBasis, ledgerBasisHistory } from "@/modules/money/ledger-basis-store";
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
