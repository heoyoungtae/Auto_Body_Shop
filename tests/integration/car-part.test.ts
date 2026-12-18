// 등록되지 않은 부품은 쓰지 않는다(대표 2026-12-01): 자동 발주 품목 연결·간편 등록·거래처별 발주서·입고 즉시 수리 건 사용·지난 줄 정리
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { myTodos } from "@/modules/dashboard/todo";
import { estimatePartList, freeStock, judgeScope, lastQuickDefaults, linkPastLines, normPartNo, quickPart, SOURCE_PART_CODE, unlinkedPast } from "@/modules/purchase/car-part";
import { createEstimate, getEstimate, saveLine } from "@/modules/repair/estimate";
import { estimateIssues } from "@/modules/repair/estimate-rules";
import { approveOrder, createOrder, getOrder, listOrders, receiveOrder, saveOrderHeader, sendOrder, submitOrder } from "@/modules/purchase/order";
import { createSupplier, decideSupplier, evaluateInitial } from "@/modules/purchase/supplier";
import { getItem, idleQuickItems, saveItem } from "@/modules/purchase/stock";
import { seedShop, testDb } from "./db";
import { approvedRepair, estimating } from "./flow";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-01T01:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const GOOD = { quality: 25, delivery: 20, price: 15, docs: 15, safety: 8 };

async function registered(name: string) {
  const id = await createSupplier(db, manager(), { name, bizNo: "", kinds: ["parts"], items: "", contactName: "", phone: "", email: "", leadDays: 2, returnTerms: "", docs: ["biz", "price"], note: "" }, now);
  await evaluateInitial(db, manager(), id, { scores: GOOD, note: "" }, now);
  await decideSupplier(db, owner(), id, true, "", now);
  return id;
}

describe("차량 부품 규칙", () => {
  it("적용 범위 판별·부품번호 비교·법정 부품 코드", () => {
    expect(judgeScope([])).toBe("universal");
    expect(judgeScope([{ model: "아반떼", generation: "CN7" }])).toBe("dedicated");
    expect(judgeScope([{ model: "아반떼", generation: "CN7" }, { model: "K3", generation: "BD" }])).toBe("shared");
    expect(judgeScope([{ model: "아반떼" }], "universal")).toBe("universal");
    expect(normPartNo("86511-aa 000")).toBe("86511AA000");
    expect(SOURCE_PART_CODE.vendor).toBe("A");
    expect(SOURCE_PART_CODE.cert).toBe("D");
  });
});

describe("자동 발주는 등록 품목과 연결", () => {
  it("견적 승인 → 부품 줄마다 간편 등록 품목(차종·보완 필요) → 입고 즉시 그 수리 건 사용 → 단가 이력", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [po] = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.repairOrderId, roId));
    let g = await getOrder(db, po.id);
    expect(g.lines.length).toBeGreaterThan(0);
    expect(g.lines.every((l) => l.stockItemId)).toBe(true);
    const it = (await getItem(db, g.lines[0].stockItemId!)).i;
    expect(it.kind).toBe("car_part");
    expect(it.needsReview).toBe(true);
    expect(it.source).toBe("cert");
    expect(it.fitScope).toBe("dedicated");
    const fits = await db.select().from(schema.stockItemFit).where(eq(schema.stockItemFit.itemId, it.id));
    expect(fits[0]).toMatchObject({ model: "아반떼", yearFrom: 2021, yearTo: 2021, position: "앞범퍼" });
    // 견적 줄에도 품목이 적힌다
    const [el] = await db.select().from(schema.estimateLine).where(eq(schema.estimateLine.id, g.lines[0].estimateLineId!));
    expect(el.stockItemId).toBe(it.id);
    // 보완 필요 할 일
    expect((await myTodos(db, manager(), now)).some((t) => t.key === "stock-review")).toBe(true);

    const sup = await registered("대한부품");
    await saveOrderHeader(db, manager(), po.id, { supplierId: sup, dueOn: "2026-12-03", note: "" }, now);
    await submitOrder(db, manager(), po.id, false, now);
    await approveOrder(db, owner(), po.id, true, "", now);
    await sendOrder(db, manager(), po.id, { via: "phone", replyDueOn: "2026-12-03" }, now);
    g = await getOrder(db, po.id);
    await receiveOrder(db, tech(), po.id, { lines: g.lines.map((l) => ({ lineId: l.id, ok: l.qty, bad: 0 })), checks: ["match", "look", "pack"], badNote: "", needNc: false }, now);
    const after = (await getItem(db, it.id)).i;
    expect(after.qty).toBe(0);
    const moves = await db.select().from(schema.stockMove).where(eq(schema.stockMove.itemId, it.id));
    expect(moves.map((m) => m.reason).sort()).toEqual(["receive", "use"]);
    expect(moves.find((m) => m.reason === "use")!.repairOrderId).toBe(roId);
    const hist = await db.select().from(schema.priceHistory).where(eq(schema.priceHistory.itemId, it.id));
    expect(hist.some((h) => h.supplierId === sup)).toBe(true);
  });

  it("견적 줄에서 고른 주문 업체별로 발주서가 나뉘고 업체 단가가 미리 채워진다(안 고르면 품목 거래처로 채우지 않음)", async () => {
    const sup = await registered("대한부품");
    // 견적 전에 이 차의 앞범퍼를 거래처·매입가와 함께 간편 등록해 둔다(견적 줄 이름과 같은 이름)
    const { roId: ro0 } = await approvedRepair(db, ids, now);
    const [po0] = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.repairOrderId, ro0));
    const l0 = (await getOrder(db, po0.id)).lines[0];
    const it0 = (await getItem(db, l0.stockItemId!)).i;
    await saveItem(db, manager(), it0.id, { name: it0.name, kind: "car_part", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 165_000, vatMode: "included", expiryTracked: false, supplierId: sup, source: "cert", fitScope: "" }, now);
    expect((await getItem(db, it0.id)).i).toMatchObject({ needsReview: false, unitWon: 150_000 });
    // 주문 업체를 고르지 않은 견적: 품목에 거래처가 있어도 '업체 고를 발주서'로(거래처가 그때그때 달라 잘못 주문되지 않게, 대표 2026-12-08)
    await db.update(schema.vehicle).set({ plateNo: "88나8888" });
    const { roId: ro1 } = await approvedRepair(db, ids, new Date("2026-12-02T01:00:00Z"));
    const pos1 = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.repairOrderId, ro1));
    expect(pos1.length).toBeGreaterThan(0);
    expect(pos1.every((p) => p.supplierId === null)).toBe(true);
    // 견적 줄에서 대한부품을 고른 견적: 대한부품 발주서로, 단가는 업체 단가표(공급가 150,000)
    await db.update(schema.vehicle).set({ plateNo: "99나9999" }).where(ne(schema.vehicle.plateNo, "88나8888"));
    const { roId, estimateId } = await approvedRepair(db, ids, new Date("2026-12-02T01:00:00Z"), undefined, sup);
    expect((await getEstimate(db, estimateId)).lines.filter((l) => l.category === "part").every((l) => l.supplierId === sup)).toBe(true);
    // 재고가 모자란 부품 줄은 업체 칸을 비우면 넣을 수 없다(대표 2026-12-08), 재고가 넉넉하면 비워도 된다
    const advisor = { id: ids.advisor, roles: ["advisor" as const] };
    const ro2 = await estimating(db, ids, new Date("2026-12-03T01:00:00Z"));
    {
      const { id: e2 } = await createEstimate(db, advisor, ro2, now);
      const base = { payer: "general", category: "part", name: "", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: null, note: "", stockItemId: it0.id };
      await expect(saveLine(db, advisor, e2, { ...base, supplierId: null }, now)).rejects.toThrow(/주문 업체를 골라/);
      await saveLine(db, advisor, e2, { ...base, supplierId: sup }, now);
      await db.update(schema.stockItem).set({ qty: 5 }).where(eq(schema.stockItem.id, it0.id));
      await saveLine(db, advisor, e2, { ...base, supplierId: null }, now);
      // 이 견적이 잡아 둔 2개는 다른 수리 건에서 볼 때 쓸 수 있는 재고에서 빠진다(대표 2026-12-08)
      const fs = (await freeStock(db, [it0.id], null)).get(it0.id)!;
      expect(fs.held).toBeGreaterThanOrEqual(2);
      expect(fs.free).toBe(5 - fs.held);
      expect((await freeStock(db, [it0.id], ro2)).get(it0.id)!.held).toBe(fs.held - 2);
    }
    // 찾기 목록에 주문 업체 후보(단가표·지난번 주문)가 나온다
    const opt = (await estimatePartList(db, roId, 0)).find((x) => x.id === it0.id)!;
    expect(opt.sups.map((x) => x.id)).toContain(sup);
    const pos = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.repairOrderId, roId));
    const withSup = pos.find((p) => p.supplierId === sup)!;
    expect(withSup).toBeTruthy();
    const lines = (await getOrder(db, withSup.id)).lines;
    expect(lines.every((l) => l.stockItemId === it0.id && l.unitWon === 150_000)).toBe(true);
  });
});

describe("견적 부품 줄 최근 단가·매입처(대표 2026-12-17)", () => {
  it("이 차종 품목을 발주한 적이 있으면 새 견적 부품 줄에 품목·최근 발주 단가·그 매입처가 들어간다", async () => {
    const sup = await registered("대한부품");
    const { roId: ro0 } = await approvedRepair(db, ids, now, undefined, sup);
    const [po] = await db.select().from(schema.purchaseOrder).where(and(eq(schema.purchaseOrder.repairOrderId, ro0), eq(schema.purchaseOrder.supplierId, sup)));
    const pl = (await getOrder(db, po.id)).lines.find((l) => l.name.includes("앞범퍼"))!;
    expect(pl.stockItemId).toBeTruthy();
    const advisor = { id: ids.advisor, roles: ["advisor" as const] };
    // 작성 중 발주서는 거래가 아니다
    await db.update(schema.vehicle).set({ plateNo: "77나7777" });
    {
      const ro = await estimating(db, ids, new Date("2026-12-02T01:00:00Z"));
      const e = await getEstimate(db, (await createEstimate(db, advisor, ro, now)).id);
      expect(e.lines.filter((l) => l.category === "part").every((l) => !l.stockItemId && !l.supplierId && l.unitWon === 0)).toBe(true);
    }
    await submitOrder(db, manager(), po.id, false, now);
    await approveOrder(db, owner(), po.id, true, "", now);
    await sendOrder(db, manager(), po.id, { via: "phone", replyDueOn: "2026-12-03" }, now);
    await db.update(schema.vehicle).set({ plateNo: "66나6666" }).where(ne(schema.vehicle.plateNo, "77나7777"));
    const ro = await estimating(db, ids, new Date("2026-12-03T01:00:00Z"));
    const e = await getEstimate(db, (await createEstimate(db, advisor, ro, now)).id);
    const dm = await db.select().from(schema.roDamage).where(and(eq(schema.roDamage.repairOrderId, ro), eq(schema.roDamage.part, "f_bumper")));
    const line = e.lines.find((l) => l.category === "part" && l.damageId === dm[0].id)!;
    expect(line).toMatchObject({ stockItemId: pl.stockItemId, supplierId: sup, unitWon: pl.unitWon });
    expect(pl.unitWon).toBeGreaterThan(0);
  });
});

describe("품목 없는 줄 막기·정리", () => {
  it("재고 발주의 품목 없는 줄은 승인 요청을 막고, 지난 줄은 정리 화면에서 잇는다", async () => {
    const sup = await registered("한빛");
    const poId = await createOrder(db, manager(), { kind: "stock", supplierId: sup, dueOn: "2026-12-03", lines: [{ name: "마스킹 테이프 48mm", qty: 2, unitWon: 3000 }] }, now);
    await expect(submitOrder(db, manager(), poId, false, now)).rejects.toThrow(/등록 품목에 연결되지/);
    // 지난 기록(보낸 발주서)처럼 만들어 정리한다
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: now }).where(eq(schema.purchaseOrder.id, poId));
    await db.update(schema.purchaseLine).set({ receivedQty: 2 }).where(eq(schema.purchaseLine.orderId, poId));
    const groups = await unlinkedPast(db);
    expect(groups).toHaveLength(1);
    const item = await saveItem(db, manager(), null, { name: "마스킹 테이프 48mm", kind: "consumable", spec: "", unit: "롤", location: "", safetyQty: 0, unitWon: 2800, expiryTracked: false, supplierId: sup, trackMode: "qty" }, now);
    const r = await linkPastLines(db, manager(), groups[0].rows.map((x) => x.l.id), item, now);
    expect(r).toMatchObject({ lines: 1, prices: 1 });
    expect(await db.select().from(schema.purchaseLine).where(isNull(schema.purchaseLine.stockItemId))).toHaveLength(0);
    const [h] = await db.select().from(schema.priceHistory).where(and(eq(schema.priceHistory.itemId, item), eq(schema.priceHistory.source, "backfill")));
    expect(h.afterWon).toBe(3000);
  });

  it("품목에 잇기로 새로 만든 품목은 발주서 매입처를 업체로 받는다(대표 2026-12-17 트렁크 마크)", async () => {
    const sup = await registered("한빛");
    const poId = await createOrder(db, manager(), { kind: "stock", supplierId: sup, dueOn: "2026-12-03", lines: [{ name: "트렁크 마크", qty: 1, unitWon: 14000 }] }, now);
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: now }).where(eq(schema.purchaseOrder.id, poId));
    await db.update(schema.purchaseLine).set({ receivedQty: 1 }).where(eq(schema.purchaseLine.orderId, poId));
    const groups = await unlinkedPast(db);
    const r = await linkPastLines(db, manager(), groups[0].rows.map((x) => x.l.id), null, now);
    expect((await getItem(db, r.itemId)).i.supplierId).toBe(sup);
    // 업체가 빈 기존 품목에 이어도 채운다(이미 있는 업체는 그대로)
    const other = await registered("두리");
    const blank = await quickPart(db, ids.manager, { name: "뒤범퍼 그릴", unitWon: 59100 }, now);
    const po2 = await createOrder(db, manager(), { kind: "stock", supplierId: other, dueOn: "2026-12-03", lines: [{ name: "뒤범퍼 그릴 하단", qty: 1, unitWon: 59100 }] }, now);
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: now }).where(eq(schema.purchaseOrder.id, po2));
    const lines = await db.select().from(schema.purchaseLine).where(eq(schema.purchaseLine.orderId, po2));
    await linkPastLines(db, manager(), lines.map((l) => l.id), blank.id, now);
    expect((await getItem(db, blank.id)).i.supplierId).toBe(other);
    const po3 = await createOrder(db, manager(), { kind: "stock", supplierId: sup, dueOn: "2026-12-03", lines: [{ name: "뒤범퍼 그릴 상단", qty: 1, unitWon: 1000 }] }, now);
    await db.update(schema.purchaseOrder).set({ status: "received", receivedAt: now }).where(eq(schema.purchaseOrder.id, po3));
    const l3 = await db.select().from(schema.purchaseLine).where(eq(schema.purchaseLine.orderId, po3));
    await linkPastLines(db, manager(), l3.map((l) => l.id), blank.id, now);
    expect((await getItem(db, blank.id)).i.supplierId).toBe(other);
  });

  it("간편 등록 품목: 취소된 발주에만 쓰였으면 할 일 '보완'에서 뺀다(대표 2026-12-18)", async () => {
    const sup = await registered("동아");
    const a = await quickPart(db, ids.manager, { name: "운전석 뒷도어 아쎄이", unitWon: 2_791_580 }, now);
    const b = await quickPart(db, ids.manager, { name: "운전석 앞도어 아쎄이", unitWon: 2_000_000 }, now);
    const c = await quickPart(db, ids.manager, { name: "쓰인 곳 없는 품목", unitWon: 1_000 }, now);
    const po = await createOrder(db, manager(), { kind: "stock", supplierId: sup, dueOn: "2026-12-15", lines: [{ name: "운전석 뒷도어 아쎄이", qty: 1, unitWon: 2_791_580 }] }, now);
    const po2 = await createOrder(db, manager(), { kind: "stock", supplierId: sup, dueOn: "2026-12-15", lines: [{ name: "운전석 앞도어 아쎄이", qty: 1, unitWon: 2_000_000 }] }, now);
    await db.update(schema.purchaseLine).set({ stockItemId: a.id }).where(eq(schema.purchaseLine.orderId, po));
    await db.update(schema.purchaseLine).set({ stockItemId: b.id }).where(eq(schema.purchaseLine.orderId, po2));
    expect([...(await idleQuickItems(db, [a.id, b.id, c.id]))]).toEqual([]);
    await db.update(schema.purchaseOrder).set({ status: "cancelled", cancelReason: "수리 없이 출고: 부품비 과다" }).where(eq(schema.purchaseOrder.id, po));
    // a 는 취소된 발주에만 → 뺌, b 는 살아 있는 발주, c 는 쓰인 곳 없음 → 그대로
    expect([...(await idleQuickItems(db, [a.id, b.id, c.id]))]).toEqual([a.id]);
    const todo = (await myTodos(db, manager(), now)).find((t) => t.key === "stock-review");
    expect(todo?.detail ?? "").not.toContain("운전석 뒷도어 아쎄이");
    expect(todo?.detail ?? "").toContain("운전석 앞도어 아쎄이");
  });

  it("표준 이름으로 고친 품목은 예전 말(가니쉬·휀더·띄어쓰기)로 들어와도 같은 품목, 재고 '표준 이름 아님' 거르기", async () => {
    const a = await quickPart(db, ids.manager, { name: "티볼리 X100 조수석 앞펜더 가니시", unitWon: 39000 }, now);
    const b = await quickPart(db, ids.manager, { name: "티볼리 X100 조수석 앞휀더 가니쉬", unitWon: 39000 }, now);
    expect(b).toEqual({ id: a.id, created: false });
    const c = await quickPart(db, ids.manager, { name: "티볼리X100 조수석 앞펜더가니시", unitWon: 39000 }, now);
    expect(c.id).toBe(a.id);
    // 거르기: 차량 부품만 보고, 도료·소모품 상품명은 보지 않음
    const odd = await quickPart(db, ids.manager, { name: "코나 OS 조수석 뒷도어 하단 가니쉬 X", unitWon: 9400 }, now);
    await quickPart(db, ids.manager, { name: "노루 코나 하단가니쉬", kind: "consumable", unit: "개", unitWon: 69000 }, now);
    const { listStock } = await import("@/modules/purchase/stock");
    const ns = await listStock(db, "nonstd");
    expect(ns.map((r) => r.id)).toEqual([odd.id]);
    expect(ns[0].standardName).toBe("코나 OS 조수석 뒷도어 하단 가니시 X");
  });

  it("간편 등록: 같은 부품번호면 새로 만들지 않고 차종을 더해 공용으로", async () => {
    const a = await quickPart(db, ids.manager, { name: "앞범퍼 커버", partNo: "86511-AA000", partCode: "A", car: { maker: "현대", model: "아반떼", generation: "CN7", year: 2021 } }, now);
    expect(a.created).toBe(true);
    const b = await quickPart(db, ids.manager, { name: "프론트 범퍼", partNo: "86511AA000", car: { maker: "기아", model: "K3", generation: "BD", year: 2020 } }, now);
    expect(b).toEqual({ id: a.id, created: false });
    expect((await getItem(db, a.id)).i).toMatchObject({ fitScope: "shared", source: "maker" });
  });

  it("새 품목 등록 하나로(대표 2026-12-08): 구분 묶음별 같은 이름 확인·재고 품목 등록도 같은 확인·수리 건 발주의 소모품 줄은 부품 코드 없음", async () => {
    const sup = await registered("한빛");
    // 도료 '클리어'와 상비 부품 '클리어'는 다른 묶음이라 따로, 같은 묶음 같은 이름은 기존 품목
    const p1 = await quickPart(db, ids.manager, { name: "클리어", kind: "paint", unit: "L", unitWon: 30_000, supplierId: sup }, now);
    const p2 = await quickPart(db, ids.manager, { name: "클리어", kind: "part", source: "vendor", unitWon: 5_000, supplierId: sup }, now);
    expect(p2.id).not.toBe(p1.id);
    expect(await quickPart(db, ids.manager, { name: "클리어", kind: "paint", unitWon: 31_000 }, now)).toEqual({ id: p1.id, created: false });
    expect((await getItem(db, p1.id)).i).toMatchObject({ kind: "paint", unit: "L", source: null, fitScope: "universal" });
    // 재고 품목 등록 화면도 같은 확인
    await expect(saveItem(db, manager(), null, { name: "클리어", kind: "paint", spec: "", unit: "L", location: "", safetyQty: 0, unitWon: 1, expiryTracked: false, supplierId: sup, trackMode: "qty" }, now)).rejects.toThrow(/이미 등록된 품목/);
    // 수리 건 발주: 소모품 줄은 부품 코드 없이 넣고 승인 요청까지 간다
    const { roId } = await approvedRepair(db, ids, now, () => false, sup);
    const tape = await quickPart(db, ids.manager, { name: "마스킹 테이프", kind: "consumable", unit: "롤", unitWon: 3_000, supplierId: sup }, now);
    const poId = await createOrder(db, manager(), { kind: "repair", repairOrderId: roId, supplierId: sup, dueOn: "2026-12-03", lines: [{ name: "마스킹 테이프", qty: 2, unitWon: 3000, stockItemId: tape.id, partCode: "A" }] }, now);
    const o = await getOrder(db, poId);
    expect(o.lines[0]).toMatchObject({ stockItemId: tape.id, partCode: null });
    await submitOrder(db, manager(), poId, false, now);
    // 부품 줄은 여전히 부품 코드가 있어야 한다
    await expect(createOrder(db, manager(), { kind: "repair", repairOrderId: roId, supplierId: sup, dueOn: "2026-12-03", lines: [{ name: "클리어", qty: 1, unitWon: 5000, stockItemId: p2.id }] }, now)).rejects.toThrow(/부품 코드/);
    // 출고된 차의 보내지 않은 발주서(대표 2026-12-18): 목록·발주서 화면 안내에 쓰는 수리 건 상태
    expect((await listOrders(db, "all")).find((r) => r.o.id === poId)?.roStatus).not.toBe("delivered");
    await db.update(schema.repairOrder).set({ status: "delivered" }).where(eq(schema.repairOrder.id, roId));
    expect((await listOrders(db, "all")).find((r) => r.o.id === poId)).toMatchObject({ roStatus: "delivered", roOutAt: null });
    expect((await getOrder(db, poId)).ro).toMatchObject({ status: "delivered" });
  });
});

describe("견적 부품 줄은 등록 품목", () => {
  it("품목 없으면 저장 막음 → 줄 안 간편 등록(거래처·매입가·부가세·구분) → 차종 맞춤 목록·단가 기본값·직전 값", async () => {
    const advisor = { id: ids.advisor, roles: ["advisor" as const] };
    const roId = await estimating(db, ids, now);
    const { id } = await createEstimate(db, advisor, roId, now);
    const base = { payer: "general", category: "part", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: null, note: "" };
    // 진단에서 만든 부품 줄은 아직 품목이 없어 검토 요청 전 빠진 것으로 나온다
    let g = await getEstimate(db, id);
    expect(estimateIssues(g.lines, { registeredOn: null, mileage: 1 }).some((i) => /등록 품목/.test(i.msg))).toBe(true);
    await expect(saveLine(db, advisor, id, { ...base, name: "후드" }, now)).rejects.toThrow(/등록 품목에서 고르세요/);
    const sup = await registered("대한부품");
    await expect(saveLine(db, advisor, id, { ...base, name: "후드", newItem: { supplierId: "", unitWon: 330_000, vatMode: "included", source: "vendor" } }, now)).rejects.toThrow(/거래처/);
    await saveLine(db, advisor, id, { ...base, name: "후드", partNo: "66400-AA000", newItem: { supplierId: sup, unitWon: 330_000, vatMode: "included", source: "vendor" } }, now);
    g = await getEstimate(db, id);
    const hood = g.lines.find((l) => l.name === "후드")!;
    // 공급가 300,000(부품 이윤율 0%), 부품 코드는 구분에서(A)
    expect(hood).toMatchObject({ partCode: "A", unitWon: 300_000, partNo: "66400-AA000" });
    const item = (await getItem(db, hood.stockItemId!)).i;
    expect(item).toMatchObject({ kind: "car_part", source: "vendor", supplierId: sup, vatMode: "included", unitWon: 300_000, needsReview: true, fitScope: "dedicated" });
    // 직전 값: 거래처·부가세 방식
    expect(await lastQuickDefaults(db, ids.advisor)).toEqual({ supplierId: sup, vatMode: "included" });
    // 찾기 목록: 이 차종 품목이 먼저, 다른 차종 전용은 뒤, 범용은 가운데
    await quickPart(db, ids.manager, { name: "K3 후드", car: { maker: "기아", model: "K3", generation: "BD", year: 2020 } }, now);
    await quickPart(db, ids.manager, { name: "클립 세트", universal: true }, now);
    const list = await estimatePartList(db, roId, 0);
    expect(list.map((x) => [x.name, x.tag])).toEqual([["후드", "fit"], ["클립 세트", "any"], ["K3 후드", "other"]]);
    expect(list[0]).toMatchObject({ code: "A", unitWon: 300_000, supplier: "대한부품" });
    expect((await estimatePartList(db, roId, 10))[0].unitWon).toBe(330_000);
    // 고른 품목: 이름·단가 비워도 품목에서
    await saveLine(db, advisor, id, { ...base, name: "", stockItemId: hood.stockItemId, qty: 2 }, now);
    g = await getEstimate(db, id);
    expect(g.lines.filter((l) => l.stockItemId === hood.stockItemId).map((l) => [l.name, l.qty, l.unitWon])).toContainEqual(["후드", 2, 300_000]);
  });
});
