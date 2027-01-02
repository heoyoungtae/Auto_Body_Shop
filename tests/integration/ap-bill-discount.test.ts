// 청구서 대조·세금계산서 대조·매입할인(대표 2027-01-02). 스타파츠 12월 실제 숫자:
// 앱 398,797 → 단가 2줄 바로잡기(27,273→30,000, 38,300→36,300) → 399,597 → 할인 29,597 → 세금계산서 336,364 + 33,636 = 370,000
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { apBillBoard, cancelApBill, checkApBill } from "@/modules/money/ap-bill";
import { compareBillFile } from "@/modules/money/ap-bill-lines";
import { cancelExpense, createExpense } from "@/modules/money/expense";
import { listPayables, syncPayables } from "@/modules/money/payable";
import { fixReceivedPrice } from "@/modules/purchase/price-fix";
import { createSupplier } from "@/modules/purchase/supplier";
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
const now = new Date("2027-01-02T01:00:00Z");
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const pdf = { name: "청구서.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };

async function starparts() {
  const sid = await createSupplier(db, manager(), { name: "주식회사 스타파츠", bizNo: "422-87-03756", kinds: ["paint"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "next_day", payDay: 15 }, now);
  const [po] = await db
    .insert(schema.purchaseOrder)
    .values({ docNo: "PO-2612-0087", kind: "stock", supplierId: sid, status: "received", supplyWon: 362_543, totalWon: 398_797, receivedAt: new Date("2026-12-20T01:00:00Z"), createdBy: ids.manager })
    .returning();
  const [a, b] = await db
    .insert(schema.purchaseLine)
    .values([
      { orderId: po.id, seq: 1, name: "테슬라 모델 3 1세대 트렁크 테슬라 마크", qty: 1, unitWon: 27_273, receivedQty: 1 },
      { orderId: po.id, seq: 2, name: "뉴 시에나 트렁크 SIENNA 엠블럼", qty: 1, unitWon: 38_300, receivedQty: 1 },
      { orderId: po.id, seq: 3, name: "나머지 부품", qty: 1, unitWon: 296_970, receivedQty: 1 },
    ])
    .returning();
  await syncPayables(db, now);
  return { sid, po, a, b };
}
const openOf = async (sid: string) => (await listPayables(db, sid)).filter((p) => p.status === "open");
const sum = (xs: { amountWon: number }[]) => xs.reduce((s, x) => s + x.amountWon, 0);
const settleInput = (sid: string, payableIds: string[], over: Record<string, unknown> = {}) => ({ category: "", supplierId: "", payeeName: "", sourceKind: "settle", sourceId: sid, payableIds, purpose: "", supplyWon: 336_364, vatWon: 33_636, evidenceKind: "tax_invoice", evidenceNo: "20261231-10261231-84070161", evidenceOn: "2026-12-31", dueOn: "", payMethod: "transfer", files: [], ...over });

describe("입고 끝난 줄 단가 바로잡기", () => {
  it("청구서 단가로 바꾸면 발주서 합계와 외상이 새 금액이 되고, 청구서 대조에 묶이면 막는다", async () => {
    const { sid, po, a, b } = await starparts();
    expect(sum(await openOf(sid))).toBe(398_797);
    await expect(fixReceivedPrice(db, acct(), { lineId: a.id, unitWon: 30_000, reason: "" }, now)).rejects.toThrow(/까닭/);
    const r = await fixReceivedPrice(db, acct(), { lineId: a.id, unitWon: 30_000, reason: "견적서 단가" }, now);
    expect(r).toMatchObject({ before: 27_273, after: 30_000, diffSupply: 2_727 });
    await fixReceivedPrice(db, acct(), { lineId: b.id, unitWon: 36_300, reason: "견적서 단가" }, now);
    const [o] = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, po.id));
    expect([o.supplyWon, o.totalWon]).toEqual([363_270, 399_597]);
    const open = await openOf(sid);
    expect(sum(open)).toBe(399_597);
    expect(open.every((p) => p.dueOn === "2027-01-15")).toBe(true);
    const audits = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "purchase.fix_price"));
    expect(audits).toHaveLength(2);
    // 청구서 대조에 묶이면 못 바꿈
    await checkApBill(db, acct(), { supplierId: sid, payableIds: open.map((p) => p.id), billNo: "", billedOn: "2026-12-31", amountWon: 399_597, diffNote: "", files: [pdf] }, now);
    await expect(fixReceivedPrice(db, acct(), { lineId: a.id, unitWon: 31_000, reason: "다시" }, now)).rejects.toThrow(/청구서 대조/);
  });
});

describe("청구서 대조 때 매입할인", () => {
  it("할인 뺀 청구서(370,000)로 대조하면 할인 줄이 생기고 외상이 370,000, 세금계산서 금액으로 결의된다", async () => {
    const { sid, a, b } = await starparts();
    await fixReceivedPrice(db, acct(), { lineId: a.id, unitWon: 30_000, reason: "견적서 단가" }, now);
    await fixReceivedPrice(db, acct(), { lineId: b.id, unitWon: 36_300, reason: "견적서 단가" }, now);
    const picked = (await openOf(sid)).map((p) => p.id);
    const base = { supplierId: sid, payableIds: picked, billNo: "12월", billedOn: "2026-12-31", amountWon: 370_000, diffNote: "", files: [pdf] };
    await expect(checkApBill(db, acct(), { ...base, discountWon: 29_597 }, now)).rejects.toThrow(/까닭/);
    const c = await checkApBill(db, acct(), { ...base, discountWon: 29_597, diffNote: "12월 거래 할인" }, now);
    const open = await openOf(sid);
    expect(sum(open)).toBe(370_000);
    const disc = open.find((p) => p.sourceKind === "discount")!;
    expect([disc.supplyWon, disc.vatWon, disc.amountWon]).toEqual([-26_906, -2_691, -29_597]);
    expect((await apBillBoard(db, sid, now)).bills[0]).toMatchObject({ amountWon: 370_000, discountWon: 29_597 });
    // 세금계산서가 할인 뒤 금액과 같으면 할인 없이 결의
    const e = await createExpense(db, acct(), settleInput(sid, open.map((p) => p.id)) as never, now);
    expect(e.docNo).toBeTruthy();
    expect((await openOf(sid)).length).toBe(0);
    // 결의를 취소하면 다시 외상, 청구서 확인 취소하면 할인 줄이 사라진다
    await cancelExpense(db, acct(), e.id, "잘못 적음", now);
    expect(sum(await openOf(sid))).toBe(370_000);
    await cancelApBill(db, acct(), c.id, "다시 대조", now);
    const back = await openOf(sid);
    expect(back.some((p) => p.sourceKind === "discount")).toBe(false);
    expect(sum(back)).toBe(399_597);
  });

  it("할인 전 청구서(399,597)를 대조한 뒤 지급 결의에서 세금계산서와 견주어 할인을 적는다", async () => {
    const { sid, a, b } = await starparts();
    await fixReceivedPrice(db, acct(), { lineId: a.id, unitWon: 30_000, reason: "견적서 단가" }, now);
    await fixReceivedPrice(db, acct(), { lineId: b.id, unitWon: 36_300, reason: "견적서 단가" }, now);
    const picked = (await openOf(sid)).map((p) => p.id);
    await checkApBill(db, acct(), { supplierId: sid, payableIds: picked, billNo: "", billedOn: "2026-12-31", amountWon: 399_597, diffNote: "", files: [pdf] }, now);
    // 할인 없이 세금계산서가 적으면 막고, 할인·까닭을 적으면 올라간다
    await expect(createExpense(db, acct(), settleInput(sid, picked) as never, now)).rejects.toThrow(/매입할인/);
    await expect(createExpense(db, acct(), settleInput(sid, picked, { discountWon: 29_597 }) as never, now)).rejects.toThrow(/까닭/);
    await expect(createExpense(db, acct(), settleInput(sid, picked, { discountWon: 20_000, discountNote: "할인" }) as never, now)).rejects.toThrow(/다릅니다/);
    await expect(createExpense(db, acct(), settleInput(sid, picked, { supplyWon: 400_000, vatWon: 40_000 }) as never, now)).rejects.toThrow(/많습니다/);
    const e = await createExpense(db, acct(), settleInput(sid, picked, { discountWon: 29_597, discountNote: "12월 거래 할인" }) as never, now);
    const all = await listPayables(db, sid);
    const disc = all.find((p) => p.sourceKind === "discount")!;
    expect(disc).toMatchObject({ amountWon: -29_597, supplyWon: -26_906, vatWon: -2_691, invoiceNo: "20261231-10261231-84070161" });
    expect((await openOf(sid)).length).toBe(0);
    const [x] = await db.select().from(schema.expense).where(eq(schema.expense.id, e.id));
    expect(x.supplyWon + x.vatWon).toBe(370_000);
    // 결의 취소하면 할인 줄도 사라짐
    await cancelExpense(db, acct(), e.id, "다시", now);
    expect((await listPayables(db, sid)).some((p) => p.sourceKind === "discount")).toBe(false);
  });
});

describe("청구서 파일로 줄마다 맞춰 보기", () => {
  it("같음·금액 다름·앱에만·청구서에만을 가른다", async () => {
    const { sid } = await starparts();
    const picked = (await openOf(sid)).map((p) => p.id);
    const csv = ["일자,품명,수량,단가,금액,세액", "2026-12-20,테슬라 모델 3 1세대 트렁크 테슬라 마크,1,30000,30000,3000", "2026-12-20,뉴 시에나 트렁크 SIENNA 엠블럼,1,38300,38300,3830", "2026-12-21,안개등 그릴 우,1,10000,10000,1000"].join("\n");
    const r = await compareBillFile(db, acct(), { supplierId: sid, payableIds: picked, bytes: new TextEncoder().encode(csv), fileName: "bill.csv" });
    const st = Object.fromEntries(r.rows.map((x) => [x.app?.name ?? x.bill?.name, x.state]));
    expect(st).toEqual({ "테슬라 모델 3 1세대 트렁크 테슬라 마크": "price", "뉴 시에나 트렁크 SIENNA 엠블럼": "same", "나머지 부품": "app_only", "안개등 그릴 우": "bill_only" });
    await expect(compareBillFile(db, acct(), { supplierId: sid, payableIds: picked, bytes: pdf.bytes, fileName: "a.pdf" })).rejects.toThrow(/PDF/);
  });
});
