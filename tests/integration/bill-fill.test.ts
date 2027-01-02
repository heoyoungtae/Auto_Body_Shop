// 청구서로 품목 부품번호·업체 품명 넣기, 같은 부품번호 품목 합치기(대표 2027-01-02 "부품번호는 없으면 채우고, 다르면 확인요구,
// 부품명은 업체부품명으로 별도 저장", "이 때 어떤 품명으로 합칠 지를 묻는다")
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { applyBillFills, mergeByPartNo } from "@/modules/purchase/bill-fill";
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
    expect(r).toEqual({ parts: 2, names: 2, skipped: ["코나 뒷도어 가니쉬(번호 87731J9000 그대로)"] });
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
