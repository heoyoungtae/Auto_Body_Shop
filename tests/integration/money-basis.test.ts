// 설정 › 돈·구매 기준(3묶음): 통장 자동 분류 낱말, 입고 검수 항목, 업체 평가 이름·배점을 설정에서 고치고 앱이 그 값을 쓴다.
// 앱 안에 박혀 있던 숫자(등록 기준 70점 등)는 정책값으로 옮겼다.
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { autoClass } from "@/modules/bank/rules";
import { changePolicy, defaultPolicy } from "@/modules/platform/policy";
import { DEFAULT_MONEY_BASIS, normMoneyBasis } from "@/modules/purchase/money-basis";
import { loadMoneyBasis, moneyBasisHistory, removeReceiptItem, resetMoneyBasis, revertMoneyBasis, saveBankWords, saveEvalItems, saveReceiptItem, toggleReceiptItem } from "@/modules/purchase/money-basis-store";
import { evalTotal, receiptNeed, suggestScores } from "@/modules/purchase/rules";
import { coveredByRegistration } from "@/modules/money/recurring";
import { createSupplier, evaluateInitial, getSupplier, markEmergency } from "@/modules/purchase/supplier";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const later = (m: number) => new Date(now.getTime() + m * 1000);
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

describe("돈·구매 기준", () => {
  it("처음 값은 지금까지 앱에 있던 값", async () => {
    const mb = await loadMoneyBasis(db);
    expect(mb).toEqual(DEFAULT_MONEY_BASIS);
    expect(mb.evalItems.reduce((s, i) => s + i.max, 0)).toBe(100);
    expect(receiptNeed(mb.receipt, false).map((c) => c.key)).toEqual(["match", "look", "pack"]);
    expect(receiptNeed(mb.receipt, true).map((c) => c.key)).toContain("expiry");
    expect(autoClass("out", "국민연금공단", null, mb.bankWords)).toBe("social");
    const p = defaultPolicy();
    expect([p["supplier.register_min"], p["supplier.emergency_days"], p["stock.expiry_alert_days"], p["stock.price_rise_pct"], p["money.ar_dun_days"], p["money.recur_diff_pct"]]).toEqual([70, 7, 30, 10, 30, 20]);
  });

  it("통장 자동 분류 낱말을 바꾸면 그 낱말로 나눈다", async () => {
    await expect(saveBankWords(db, manager(), "fee", "x")).rejects.toThrow(/대표/);
    await expect(saveBankWords(db, owner(), "self", "x")).rejects.toThrow(/자동 분류가 없는/);
    await saveBankWords(db, owner(), "fee", "수수료, 송금 수수료, 수수료", now);
    const mb = await loadMoneyBasis(db);
    expect(mb.bankWords.fee).toEqual(["수수료", "송금 수수료"]);
    expect(autoClass("out", "송금수수료", null, mb.bankWords)).toBe("fee");
    await saveBankWords(db, owner(), "social", "", later(1));
    expect(autoClass("out", "국민연금공단", null, (await loadMoneyBasis(db)).bankWords)).toBeNull();
    await expect(saveBankWords(db, owner(), "social", "", later(2))).rejects.toThrow(/바뀐 것이 없습니다/);
  });

  it("입고 검수 항목: 끄기·더하기·지우기, 처음 항목은 지우지 못함", async () => {
    await toggleReceiptItem(db, owner(), "pack", now);
    await saveReceiptItem(db, owner(), { label: "수량 라벨 확인", paint: false }, later(1));
    let mb = await loadMoneyBasis(db);
    const added = mb.receipt.find((r) => r.label === "수량 라벨 확인")!;
    expect(receiptNeed(mb.receipt, false).map((c) => c.label)).toEqual(["발주서와 품번·수량 대조", "외관(파손·변형·도장면 흠)", "수량 라벨 확인"]);
    await expect(removeReceiptItem(db, owner(), "match", later(2))).rejects.toThrow(/끕니다/);
    await saveReceiptItem(db, owner(), { key: added.key, label: "수량 라벨", paint: true }, later(3));
    mb = await loadMoneyBasis(db);
    expect(receiptNeed(mb.receipt, false).some((c) => c.key === added.key)).toBe(false);
    await removeReceiptItem(db, owner(), added.key, later(4));
    expect((await loadMoneyBasis(db)).receipt.some((r) => r.key === added.key)).toBe(false);
    // 되돌리기는 그 바꿈이 바꾼 것만
    const hs = await moneyBasisHistory(db);
    expect(hs[0].what).toMatch(/지움/);
    await revertMoneyBasis(db, owner(), hs[0].at, later(5));
    expect((await loadMoneyBasis(db)).receipt.some((r) => r.key === added.key)).toBe(true);
    await resetMoneyBasis(db, owner(), "receipt", later(6));
    expect((await loadMoneyBasis(db)).receipt).toEqual(DEFAULT_MONEY_BASIS.receipt);
  });

  it("업체 평가 배점: 합 100점, 바꾼 배점으로 합계·실적 제안", async () => {
    const base = Object.fromEntries(DEFAULT_MONEY_BASIS.evalItems.map((i) => [i.key, { label: i.label, max: i.max }]));
    await expect(saveEvalItems(db, owner(), { ...base, quality: { label: "품질", max: 40 } }, now)).rejects.toThrow(/100점/);
    await saveEvalItems(db, owner(), { ...base, quality: { label: "품질·마감", max: 40 }, price: { label: "가격", max: 10 } }, now);
    const { evalItems } = await loadMoneyBasis(db);
    expect(evalItems.find((i) => i.key === "quality")).toEqual({ key: "quality", label: "품질·마감", max: 40 });
    expect(evalTotal({ quality: 99, price: 99 }, evalItems)).toBe(50);
    expect(suggestScores({ onTimePct: 100, badLines: 0, lines: 4, claims: 0 }, evalItems)).toEqual({ delivery: 25, quality: 40 });
    // 저장된 값이 깨지면(합이 100이 아님) 처음 값으로 읽는다
    expect(normMoneyBasis({ evalItems: [{ key: "quality", max: 90 }] }).evalItems).toEqual(DEFAULT_MONEY_BASIS.evalItems);
  });

  it("숫자 기준은 정책값: 등록 기준 점수·긴급 평가 기한·정기 결의 차이", async () => {
    await changePolicy(db, ids.owner, { key: "supplier.register_min", value: 85, effectiveFrom: "2026-11-01", reason: "기준 올림" }, "2026-11-01");
    await changePolicy(db, ids.owner, { key: "supplier.emergency_days", value: 14, effectiveFrom: "2026-11-01", reason: "기한 늘림" }, "2026-11-01");
    const id = await createSupplier(db, manager(), { name: "새부품", bizNo: "", kinds: ["parts"], items: "", contactName: "", phone: "", email: "", leadDays: 2, returnTerms: "", docs: ["biz", "price"], note: "" }, now);
    const r = await evaluateInitial(db, manager(), id, { scores: { quality: 25, delivery: 20, price: 15, docs: 15, safety: 8 }, note: "" }, now);
    expect(r).toEqual({ total: 83, pass: false });
    expect((await getSupplier(db, id, now)).registerMin).toBe(85);
    await markEmergency(db, id, "2026-11-09");
    const [s] = await db.select().from(schema.supplier).where(eq(schema.supplier.id, id));
    expect(s.emergencyDue).toBe("2026-11-23");
    const x = { approvedOn: "2026-11-01", lastWon: 100_000, supplyWon: 100_000, vatWon: 0 } as Parameters<typeof coveredByRegistration>[0];
    expect(coveredByRegistration(x, 125_000, "2026-11-09").ok).toBe(false);
    expect(coveredByRegistration(x, 125_000, "2026-11-09", 30).ok).toBe(true);
  });
});
