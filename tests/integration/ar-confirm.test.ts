// 업체 확인 링크(대표 2026-12-05): 거래명세서·청구서를 업체가 링크로 확인·이의, 답하면 링크 폐기, 링크 보냄(일시)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { arConfirm, customer, notification, repairOrder, repairStatement, tradeDoc } from "@/db/schema";
import { updateBusiness, type BusinessInput } from "@/modules/customer/service";
import { answerConfirm, confirmRuleOf, confirmStatus, confirmView, makeConfirmLink, sendConfirmRequest } from "@/modules/money/ar-confirm";
import { createBill } from "@/modules/money/credit";
import { saveCustomerLedger, saveLedgerBasis } from "@/modules/money/ledger-basis-store";
import { tradeDocList } from "@/modules/money/trade-doc";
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

async function tradeDocOf(total: number) {
  const { roId, estimateId } = await approvedRepair(db, ids, new Date("2026-12-01T01:00:00Z"));
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  await updateBusiness(db, ids.advisor, ro.customerId, "business", biz);
  await db.insert(repairStatement).values({ docNo: `IV-${roId.slice(0, 6)}`, repairOrderId: roId, estimateId, partsWon: 0, laborWon: total - Math.floor(total / 11), vatWon: Math.floor(total / 11), totalWon: total, issuedOn: "2026-12-01" });
  await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
  await deliver(db, advisor(), roId, handover(), new Date("2026-12-02T02:00:00Z"));
  const [d] = await tradeDocList(db, ro.customerId);
  return { customerId: ro.customerId, docId: d.id, roId };
}

describe("업체 확인 링크", () => {
  it("링크 보냄 → 업체가 이름 적고 확인 → 링크 폐기, 알림", async () => {
    const t = await tradeDocOf(198_000);
    const now = new Date("2026-12-03T01:00:00Z");
    expect((await confirmStatus(db, "trade", t.docId, now)).state).toBe("none");
    await expect(makeConfirmLink(db, tech(), "trade", t.docId)).rejects.toThrow(/상담원·공장장·회계 담당·대표/);
    const a = await makeConfirmLink(db, advisor(), "trade", t.docId, "share", now);
    const b = await makeConfirmLink(db, advisor(), "trade", t.docId, "share", new Date(now.getTime() + 1000));
    expect(a.url).toMatch(/\/confirm\//);
    const st = await confirmStatus(db, "trade", t.docId, now);
    expect(st.state).toBe("waiting");
    expect(st.sentAt).not.toBeNull();
    // 링크 보낸 것 = 업체에 준 것
    const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, t.docId));
    expect(d.sentOn).toBe("2026-12-03");
    // 열기: 문서만
    const v = await confirmView(db, a.token, now);
    expect(v).toMatchObject({ state: "open", kind: "trade", docId: t.docId });
    await expect(answerConfirm(db, a.token, { answer: "ok", name: " ", note: "" }, {}, now)).rejects.toThrow(/이름/);
    await expect(answerConfirm(db, a.token, { answer: "dispute", name: "김과장", note: "" }, {}, now)).rejects.toThrow(/이의 내용/);
    await answerConfirm(db, a.token, { answer: "ok", name: "김과장", note: "" }, { ip: "1.2.3.4" }, now);
    const ok = await confirmStatus(db, "trade", t.docId, now);
    expect(ok).toMatchObject({ state: "ok", name: "김과장" });
    // 답한 링크는 폐기: 문서를 보여 주지 않고, 같은 문서의 다른 링크도 막힘
    expect((await confirmView(db, a.token, now)).state).toBe("answered");
    expect((await confirmView(db, b.token, new Date(now.getTime() + 2000))).state).toBe("expired");
    await expect(answerConfirm(db, a.token, { answer: "ok", name: "김과장", note: "" }, {}, now)).rejects.toThrow(/이미 답한/);
    const ns = await db.select().from(notification);
    expect(ns.some((n) => n.title.includes("업체 확인"))).toBe(true);
  });

  it("이의는 회계·대표 알림, 고침본이면 예전 확인은 '고치기 전 판만 확인'", async () => {
    const t = await tradeDocOf(198_000);
    const now = new Date("2026-12-03T01:00:00Z");
    const a = await makeConfirmLink(db, acct(), "trade", t.docId, "share", now);
    await answerConfirm(db, a.token, { answer: "dispute", name: "김과장", note: "금액 다름" }, {}, now);
    expect(await confirmStatus(db, "trade", t.docId, now)).toMatchObject({ state: "dispute", note: "금액 다름" });
    const ns = await db.select().from(notification);
    expect(ns.filter((n) => n.title.startsWith("업체 이의")).length).toBeGreaterThanOrEqual(1);
    await db.update(tradeDoc).set({ rev: 1 }).where(eq(tradeDoc.id, t.docId));
    expect((await confirmStatus(db, "trade", t.docId, now)).state).toBe("stale");
    const b = await makeConfirmLink(db, acct(), "trade", t.docId, "share", now);
    expect((await confirmStatus(db, "trade", t.docId, now)).state).toBe("waiting");
    // 고친 뒤 예전 판 링크는 열리지 않음
    await db.update(tradeDoc).set({ rev: 2 }).where(eq(tradeDoc.id, t.docId));
    expect((await confirmView(db, b.token, now)).state).toBe("replaced");
  });

  it("답 없으면 설정 날수 뒤 '확인으로 봄', 링크 기간 지나면 열리지 않음, 업체별 단위", async () => {
    const t = await tradeDocOf(198_000);
    const now = new Date("2026-12-03T01:00:00Z");
    const a = await makeConfirmLink(db, acct(), "trade", t.docId, "share", now);
    expect((await confirmStatus(db, "trade", t.docId, new Date(now.getTime() + 6 * 864e5))).state).toBe("waiting");
    expect((await confirmStatus(db, "trade", t.docId, new Date(now.getTime() + 7 * 864e5))).state).toBe("deemed");
    await saveLedgerBasis(db, acct(), { confirmDays: 0 });
    expect((await confirmStatus(db, "trade", t.docId, new Date(now.getTime() + 40 * 864e5))).state).toBe("waiting");
    expect((await confirmView(db, a.token, new Date(now.getTime() + 31 * 864e5))).state).toBe("expired");
    await saveCustomerLedger(db, acct(), t.customerId, { billPeriod: "", tradeForm: "", confirmBy: "bill" });
    expect((await confirmRuleOf(db, t.customerId)).by).toBe("bill");
    const [c] = await db.select().from(customer).where(eq(customer.id, t.customerId));
    expect(c.confirmBy).toBe("bill");
  });

  it("청구서 확인 링크와 문자 보내기(휴대폰만)", async () => {
    const t = await tradeDocOf(198_000);
    const sts = (await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, t.roId))).map((s) => s.id);
    const bill = await createBill(db, acct(), t.customerId, sts, "", new Date("2027-01-02T01:00:00Z"));
    await expect(sendConfirmRequest(db, acct(), "bill", bill.id, "02-000-0000", 198_000)).rejects.toThrow(/휴대폰/);
    const r = await sendConfirmRequest(db, acct(), "bill", bill.id, "010-1234-5678", 198_000, new Date("2027-01-03T01:00:00Z"));
    expect(r.no).toBe(bill.docNo);
    const [row] = await db.select().from(arConfirm).where(eq(arConfirm.docId, bill.id));
    expect(row).toMatchObject({ via: "sms", sentOk: true, kind: "bill" });
    await answerConfirm(db, r.token, { answer: "ok", name: "박대리", note: "" }, {}, new Date("2027-01-03T02:00:00Z"));
    expect((await confirmStatus(db, "bill", bill.id)).state).toBe("ok");
  });
});
