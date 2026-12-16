// 도료·소모품 '새 입고 때 다 씀'(대표 2026-12-16): 새로 입고되는 날 앞서 남은 양을 다 쓴 것으로 본다. 사용 기록·실사 없음
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting } from "@/db/schema";
import { approveOrder, createOrder, getOrder, receiveOrder, saveOrderHeader, sendOrder, submitOrder } from "@/modules/purchase/order";
import { createSupplier, decideSupplier, evaluateInitial } from "@/modules/purchase/supplier";
import { getItem, recordCount, saveItem, trackReview, useStock } from "@/modules/purchase/stock";
import { guessTradeUse } from "@/modules/purchase/trade-rules";
import { DEFAULT_MONEY_BASIS } from "@/modules/purchase/money-basis";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const at = (d: string) => new Date(`${d}T01:00:00Z`);

async function supplierOk() {
  const sup = await createSupplier(db, manager(), { name: "한빛도료", bizNo: "", kinds: ["paint"], items: "", contactName: "", phone: "", email: "", leadDays: 2, returnTerms: "", docs: ["biz", "price", "tds", "msds"], note: "" }, at("2026-10-01"));
  await evaluateInitial(db, manager(), sup, { scores: { quality: 25, delivery: 20, price: 15, docs: 15, safety: 8 }, note: "" }, at("2026-10-01"));
  await decideSupplier(db, owner(), sup, true, "", at("2026-10-01"));
  return sup;
}
async function buy(sup: string, item: string, qty: number, unitWon: number, day: string) {
  const poId = await createOrder(db, manager(), { kind: "stock", supplierId: sup, lines: [{ name: "x", qty, unitWon, stockItemId: item }] }, at(day));
  await saveOrderHeader(db, manager(), poId, { supplierId: sup, dueOn: day, note: "" }, at(day));
  await submitOrder(db, manager(), poId, false, at(day));
  await approveOrder(db, owner(), poId, true, "", at(day));
  await sendOrder(db, manager(), poId, { via: "message", replyDueOn: day }, at(day));
  const lineId = (await getOrder(db, poId)).lines[0].id;
  await receiveOrder(db, tech(), poId, { lines: [{ lineId, ok: qty, bad: 0 }], checks: ["match", "look", "pack", "expiry"], badNote: "", needNc: false }, at(day));
}

describe("새 입고 때 다 씀", () => {
  it("도료·소모품은 처음부터 이 방식이고, 새 입고 때 앞서 남은 양이 사용으로 빠진다", async () => {
    const sup = await supplierOk();
    const paint = await saveItem(db, manager(), null, { name: "클리어", kind: "paint", spec: "4L", unit: "캔", location: "", safetyQty: 0, unitWon: 80_000, expiryTracked: false, supplierId: sup, openingQty: 0 }, at("2026-10-01"));
    const sand = await saveItem(db, manager(), null, { name: "사포 P320", kind: "consumable", spec: "", unit: "장", location: "", safetyQty: 0, unitWon: 500, expiryTracked: false, supplierId: sup, openingQty: 0 }, at("2026-10-01"));
    expect((await getItem(db, paint)).i.trackMode).toBe("restock");
    expect((await getItem(db, sand)).i.trackMode).toBe("restock");

    // 처음 2캔 → 다음에 1캔 사면 그날 앞의 2캔은 다 쓴 것
    await buy(sup, paint, 2, 80_000, "2026-10-05");
    expect((await getItem(db, paint)).i).toMatchObject({ qty: 2, valueWon: 160_000 });
    await buy(sup, paint, 1, 82_000, "2026-10-20");
    const it = await getItem(db, paint);
    expect(it.i).toMatchObject({ qty: 1, valueWon: 82_000 });
    const use = it.moves.map((x) => x.m).find((m) => m.reason === "use");
    expect(use).toMatchObject({ qty: -2, amountWon: -160_000 });

    // 쓸 때 적지 않고, 실사에서도 빠진다
    await expect(useStock(db, tech(), { itemId: paint, qty: 1 }, at("2026-10-21"))).rejects.toThrow(/새 입고 때 다 씀/);
    await recordCount(db, manager(), { kind: "monthly", lines: [{ itemId: paint, actual: 0 }], note: "" }, at("2026-10-31"));
    expect((await getItem(db, paint)).i.qty).toBe(1);
  });

  it("설정에서 끄면 예전처럼 추천하고, 추천 목록이 '새 입고 때 다 씀'으로 바꾸라고 알려 준다", async () => {
    await db.insert(policySetting).values({ key: "stock.restock_paint", value: 0, effectiveFrom: "2020-01-01", reason: "시험", changedBy: ids.owner });
    const paint = await saveItem(db, manager(), null, { name: "클리어", kind: "paint", spec: "", unit: "캔", location: "", safetyQty: 0, unitWon: 80_000, expiryTracked: false, supplierId: "", openingQty: 0 }, at("2026-10-01"));
    expect((await getItem(db, paint)).i.trackMode).toBe("qty");
    await db.delete(policySetting);
    expect((await trackReview(db, at("2026-10-02"))).find((t) => t.id === paint)).toMatchObject({ current: "qty", suggest: "restock" });
  });

  it("닳아서 갈아 끼우는 것·테이프·비닐은 소모품, 아니면 공구", () => {
    const w = DEFAULT_MONEY_BASIS.tradeWords;
    expect(guessTradeUse("육각 비트 세트", w)).toBe("consumable");
    expect(guessTradeUse("그라인더 날 4인치", w)).toBe("consumable");
    expect(guessTradeUse("마스킹 비닐 4M", w)).toBe("consumable");
    expect(guessTradeUse("종이 테잎 24mm", w)).toBe("consumable");
    expect(guessTradeUse("우레탄 클리어 4L", w)).toBe("paint");
    expect(guessTradeUse("충전 임팩 드라이버", w)).toBe("tool");
  });
});
