// 청구서로 품목 부품번호·업체 품명 넣기, 같은 부품번호 품목 합치기(대표 2027-01-02 "부품번호는 없으면 채우고, 다르면 확인요구,
// 부품명은 업체부품명으로 별도 저장", "이 때 어떤 품명으로 합칠 지를 묻는다")
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { applyBillFills, mergeByPartNo, setSupName } from "@/modules/purchase/bill-fill";
import { splitItem } from "@/modules/purchase/item-split";
import { createSupplier } from "@/modules/purchase/supplier";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2027-01-02T01:00:00Z");
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const supplierOf = () => createSupplier(db, manager(), { name: "태양상사", bizNo: "", kinds: ["paint"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "next_day", payDay: 15 }, now);
const item = async (name: string, partNo: string | null = null) => (await db.insert(schema.stockItem).values({ name, kind: "car_part", qty: 1, valueWon: 1_818, unitWon: 1_818, partNo }).returning())[0];
const itemOf = async (id: string) => (await db.select().from(schema.stockItem).where(eq(schema.stockItem.id, id)))[0];

describe("청구서로 부품번호·업체 품명 넣기", () => {
  it("빈 번호는 넣고, 다른 번호는 '바꾸기'를 고른 것만 바꾸며, 업체 품명은 업체 단가표에 둔다(우리 품명 그대로)", async () => {
    const sid = await supplierOf();
    const a = await item("캐스퍼 운전석 앞펜더 가니시");
    const b = await item("코나 뒷도어 가니쉬", "87731J9000");
    const c = await item("스포일러", "87210J9000");
    await db.insert(schema.supplierPrice).values({ itemId: b.id, supplierId: sid, unitWon: 9_400, supName: null, source: "manual" });
    const r = await applyBillFills(
      db,
      acct(),
      sid,
      [
        { itemId: a.id, unitWon: 7_000, partNo: "87711O6000CA", supName: "가니쉬 어셈불리-펜더사이드,좌측" },
        { itemId: b.id, unitWon: 9_400, partNo: "87731J9001", supName: "가니쉬 어셈블리－리어도어 사이드 좌측" },
        { itemId: c.id, unitWon: 135_000, partNo: "87210J9001", replace: true },
      ],
      "12월 청구서",
      now,
    );
    expect(r).toEqual({ parts: 2, names: 2, linked: 0, skipped: ["코나 뒷도어 가니쉬(번호 87731J9000 그대로)"] });
    expect([(await itemOf(a.id)).partNo, (await itemOf(b.id)).partNo, (await itemOf(c.id)).partNo]).toEqual(["87711O6000CA", "87731J9000", "87210J9001"]);
    expect((await itemOf(a.id)).name).toBe("캐스퍼 운전석 앞펜더 가니시");
    const sp = await db.select().from(schema.supplierPrice).where(eq(schema.supplierPrice.supplierId, sid));
    expect(Object.fromEntries(sp.map((p) => [p.itemId, [p.supName, p.unitWon, p.source]]))).toEqual({
      [a.id]: ["가니쉬 어셈불리-펜더사이드,좌측", 7_000, "bill"],
      [b.id]: ["가니쉬 어셈블리－리어도어 사이드 좌측", 9_400, "manual"],
    });
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "stock.part_no_bill"));
    expect(logs).toHaveLength(2);
    // 같은 번호가 이미 다른 품목에 있으면 넣지 않음
    const d = await item("캐스퍼 운전석 가니시(겹침)");
    const r2 = await applyBillFills(db, acct(), sid, [{ itemId: d.id, unitWon: 7_000, partNo: "87711-O6000CA" }], "12월 청구서", now);
    expect(r2.skipped).toEqual(["캐스퍼 운전석 가니시(겹침)(번호 87711-O6000CA는 이미 캐스퍼 운전석 앞펜더 가니시에 있음)"]);
    await expect(applyBillFills(db, { id: ids.manager, roles: ["technician" as never] }, sid, [{ itemId: a.id, unitWon: 1, partNo: "X" }], "x", now)).rejects.toThrow(/대조하는 사람/);
  });
});

describe("같은 부품번호 품목 합치기", () => {
  it("고른 품명(업체 품명도 됨)으로 하나만 남기고 발주 줄을 옮기며 부품번호를 넣는다", async () => {
    const sid = await supplierOf();
    const a = await item("캐스퍼 AX1 운전석 펜더 브라켓");
    const b = await item("현대 더 뉴 캐스퍼 AX1 운전석 앞범퍼 브라켓");
    const [po] = await db.insert(schema.purchaseOrder).values({ docNo: "PO-2612-0127", kind: "stock", supplierId: sid, status: "received", supplyWon: 1_818, totalWon: 2_000, createdBy: ids.manager }).returning();
    await db.insert(schema.purchaseLine).values({ orderId: po.id, seq: 1, name: b.name, qty: 1, unitWon: 1_818, receivedQty: 1, stockItemId: b.id });
    await expect(mergeByPartNo(db, acct(), { itemIds: [a.id, b.id], name: b.name, partNo: "86551O6000" }, now)).rejects.toThrow(/공장장·대표/);
    const r = await mergeByPartNo(db, manager(), { itemIds: [a.id, b.id], name: "브라켓-프론트 범퍼 사이드,좌측", partNo: "86551O6000" }, now);
    expect(r.msg).toMatch(/'브라켓-프론트 범퍼 사이드,좌측'으로 합쳤습니다/);
    const left = await db.select().from(schema.stockItem);
    expect(left.map((x) => [x.id, x.name, x.partNo, x.qty])).toEqual([[a.id, "브라켓-프론트 범퍼 사이드,좌측", "86551O6000", 2]]);
    const [l] = await db.select().from(schema.purchaseLine).where(and(eq(schema.purchaseLine.orderId, po.id)));
    expect(l.stockItemId).toBe(a.id);
  });
  it("우리 품명을 고르면 그 품목을 남긴다", async () => {
    const a = await item("캐스퍼 AX1 운전석 펜더 브라켓");
    const b = await item("현대 더 뉴 캐스퍼 AX1 운전석 앞범퍼 브라켓");
    await mergeByPartNo(db, manager(), { itemIds: [a.id, b.id], name: b.name, partNo: "86551O6000" }, now);
    const left = await db.select().from(schema.stockItem);
    expect(left.map((x) => [x.id, x.name, x.partNo])).toEqual([[b.id, b.name, "86551O6000"]]);
  });
});

const po = async (sid: string, docNo: string, lines: { name: string; partNo?: string | null; itemId?: string | null; unitWon?: number }[], status = "received") => {
  const [o] = await db.insert(schema.purchaseOrder).values({ docNo, kind: "stock", supplierId: sid, status, supplyWon: 0, totalWon: 0, createdBy: ids.manager }).returning();
  const ls = await db
    .insert(schema.purchaseLine)
    .values(lines.map((l, k) => ({ orderId: o.id, seq: k + 1, name: l.name, partNo: l.partNo ?? null, qty: 1, unitWon: l.unitWon ?? 87_900, receivedQty: status === "received" ? 1 : 0, stockItemId: l.itemId ?? null })))
    .returning();
  return { o, ls };
};

describe("이미 낸 발주도 바뀐 부품번호로 잇기", () => {
  it("합치면 남은 품목 줄의 번호를 바꾸고, 품목 없이 남은 같은 번호(하이픈 무시) 발주 줄도 잇는다", async () => {
    const sid = await supplierOf();
    const a = await item("캐스퍼 AX1 운전석 펜더 브라켓");
    const b = await item("현대 더 뉴 캐스퍼 AX1 운전석 앞범퍼 브라켓");
    const p1 = await po(sid, "PO-1", [{ name: a.name, itemId: a.id }]);
    const p2 = await po(sid, "PO-2", [{ name: "브라켓 좌", partNo: "86551-O6000" }], "ordered");
    const p3 = await po(sid, "PO-3", [{ name: "다른 브라켓", partNo: "86552O6000" }], "ordered");
    const r = await mergeByPartNo(db, manager(), { itemIds: [a.id, b.id], name: a.name, partNo: "86551O6000" }, now);
    expect(r.msg).toMatch(/품목 없던 발주 줄 1개도 이음/);
    const line = async (id: string) => (await db.select().from(schema.purchaseLine).where(eq(schema.purchaseLine.id, id)))[0];
    expect([(await line(p1.ls[0].id)).partNo, (await line(p2.ls[0].id)).stockItemId, (await line(p3.ls[0].id)).stockItemId]).toEqual(["86551O6000", a.id, null]);
  });
  it("나누면 고른 줄·재고 기록이 새 품목으로 가고, 두 품목 줄 번호가 각자 번호가 된다", async () => {
    const sid = await supplierOf();
    const a = await item("아반떼 AD AD 앞범퍼");
    await db.update(schema.stockItem).set({ qty: 0, valueWon: 0 }).where(eq(schema.stockItem.id, a.id));
    const p1 = await po(sid, "PO-2612-0037", [{ name: a.name, itemId: a.id }]);
    const p2 = await po(sid, "PO-2612-0029", [{ name: a.name, itemId: a.id }]);
    await db.insert(schema.stockMove).values([
      { itemId: a.id, qty: 1, reason: "receive", ref: "PO-2612-0037", unitWon: 87_900, amountWon: 87_900 },
      { itemId: a.id, qty: 1, reason: "receive", ref: "PO-2612-0029", unitWon: 87_900, amountWon: 87_900 },
      { itemId: a.id, qty: -1, reason: "use", note: "PO-2612-0029 입고 즉시 사용", unitWon: 87_900, amountWon: -87_900 },
    ]);
    await db.update(schema.stockItem).set({ qty: 1, valueWon: 87_900 }).where(eq(schema.stockItem.id, a.id));
    await db.insert(schema.supplierPrice).values({ itemId: a.id, supplierId: sid, unitWon: 87_900, supName: "커버 어셈블리-프론트범퍼", source: "receive" });
    await expect(splitItem(db, acct(), { itemId: a.id, lineIds: [p2.ls[0].id], name: "x", partNo: "" }, now)).rejects.toThrow(/공장장·대표/);
    await expect(splitItem(db, manager(), { itemId: a.id, lineIds: [p2.ls[0].id], name: a.name, partNo: "" }, now)).rejects.toThrow(/같습니다/);
    await expect(splitItem(db, manager(), { itemId: a.id, lineIds: [p1.ls[0].id, p2.ls[0].id], name: "y", partNo: "" }, now)).rejects.toThrow(/나누는 것이 아닙니다/);
    const r = await splitItem(db, manager(), { itemId: a.id, lineIds: [p2.ls[0].id], name: "아반떼 AD 앞범퍼(86510F2020)", partNo: "86510F2020", keepPartNo: "86510F2000" }, now);
    const fresh = await itemOf(r.id);
    const old = await itemOf(a.id);
    expect([fresh.name, fresh.partNo, fresh.qty, fresh.valueWon, fresh.kind]).toEqual(["아반떼 AD 앞범퍼(86510F2020)", "86510F2020", 0, 0, "car_part"]);
    expect([old.partNo, old.qty, old.valueWon]).toEqual(["86510F2000", 1, 87_900]);
    const lines = await db.select().from(schema.purchaseLine);
    expect(Object.fromEntries(lines.map((l) => [l.id, [l.stockItemId, l.partNo]]))).toEqual({ [p1.ls[0].id]: [a.id, "86510F2000"], [p2.ls[0].id]: [r.id, "86510F2020"] });
    const moves = await db.select().from(schema.stockMove).where(eq(schema.stockMove.itemId, r.id));
    expect(moves).toHaveLength(2);
    const sp = await db.select().from(schema.supplierPrice).where(eq(schema.supplierPrice.itemId, r.id));
    expect(sp.map((p) => [p.supName, p.source, p.ref])).toEqual([["커버 어셈블리-프론트범퍼", "split", "PO-2612-0029"]]);
  });
});

describe("업체 품명 확인·고치기", () => {
  it("업체 단가 줄의 업체 품명을 고치고 비울 수 있다(우리 품명 그대로)", async () => {
    const sid = await supplierOf();
    const a = await item("그랜저 IG 앞범퍼 조수석 가니시");
    const [sp] = await db.insert(schema.supplierPrice).values({ itemId: a.id, supplierId: sid, unitWon: 20_900, source: "manual" }).returning();
    expect(await setSupName(db, acct(), sp.id, " 몰딩-프론트 범퍼,우측 ", now)).toEqual({ itemId: a.id, changed: true });
    expect((await db.select().from(schema.supplierPrice).where(eq(schema.supplierPrice.id, sp.id)))[0].supName).toBe("몰딩-프론트 범퍼,우측");
    expect((await setSupName(db, acct(), sp.id, "몰딩-프론트 범퍼,우측", now)).changed).toBe(false);
    await setSupName(db, acct(), sp.id, "", now);
    expect((await db.select().from(schema.supplierPrice).where(eq(schema.supplierPrice.id, sp.id)))[0].supName).toBeNull();
    expect((await itemOf(a.id)).name).toBe("그랜저 IG 앞범퍼 조수석 가니시");
  });
});
