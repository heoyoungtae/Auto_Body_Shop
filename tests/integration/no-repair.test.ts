// 수리 없이 출고(대표 2026-12-10 "부품비가 너무 높아 수리하지 않고 출고"): 견적·작업 지시서·발주·재고를 한 번에 정리하고
// 정비명세서 없이(거래명세서·청구서에 안 올라감) 수리 건을 닫는다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimate, estimateLine, purchaseOrder, repairOrder, repairStatement, stockItem, stockMove, workOrder } from "@/db/schema";
import { useStock } from "@/modules/purchase/stock";
import { createWorkOrder, workBoard } from "@/modules/repair/work";
import { loadNoRepairConfig, noRepairPreview, saveNoRepairConfig, sendOutNoRepair } from "@/modules/repair/no-repair";
import { createEstimate } from "@/modules/repair/estimate";
import { approvedRepair, estimating } from "./flow";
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
const now = new Date("2026-11-10T01:00:00Z");
const later = (d: number) => new Date(now.getTime() + d * 86400_000);
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

describe("수리 없이 출고", () => {
  it("견적 작성 중이면 견적을 '승인 안 함'으로 닫고 수리 건을 닫는다(명세서 없음)", async () => {
    const roId = await estimating(db, ids, now);
    const { id: estId } = await createEstimate(db, advisor(), roId, now);
    await expect(sendOutNoRepair(db, advisor(), roId, { reason: "", confirmName: "", confirmVia: "" }, later(1))).rejects.toThrow(/까닭/);
    const r = await sendOutNoRepair(db, advisor(), roId, { reason: "부품비 과다", confirmName: "테크베이 김과장", confirmVia: "phone" }, later(1));
    expect(r.estimates).toBe(1);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("cancelled");
    expect(ro.noRepair?.reason).toBe("부품비 과다");
    expect(ro.noRepair?.confirmVia).toBe("phone");
    const [e] = await db.select().from(estimate).where(eq(estimate.id, estId));
    expect(e.status).toBe("declined");
    // 견적 줄은 지우지 않고 남는다(모두 승인 안 됨)
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estId));
    expect(lines.every((l) => l.approved === false)).toBe(true);
    expect(await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId))).toHaveLength(0);
    await expect(sendOutNoRepair(db, advisor(), roId, { reason: "기타", confirmName: "", confirmVia: "" }, later(2))).rejects.toThrow(/이미/);
  });

  it("승인 뒤에도: 승인한 견적은 그대로, 작업 지시서는 닫아 보드에서 빼고, 작성 중 발주는 취소, 쓴 차량 부품은 재고로 되돌린다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const { id: woId } = await createWorkOrder(db, boss(), roId, now);
    expect((await workBoard(db, now)).board.some((b) => b.id === woId)).toBe(true);
    const [item] = await db.insert(stockItem).values({ name: "뒷범퍼", kind: "car_part", qty: 3, valueWon: 300_000, unitWon: 100_000 }).returning();
    const [paint] = await db.insert(stockItem).values({ name: "클리어", kind: "paint", qty: 5, valueWon: 50_000, unitWon: 10_000 }).returning();
    await useStock(db, boss(), { itemId: item.id, qty: 1, repairOrderId: roId }, now);
    await useStock(db, boss(), { itemId: paint.id, qty: 1, repairOrderId: roId }, now);
    const before = await db.select().from(purchaseOrder).where(eq(purchaseOrder.repairOrderId, roId));
    const pre = await noRepairPreview(db, roId);
    expect(pre?.block).toBeNull();
    const r = await sendOutNoRepair(db, advisor(), roId, { reason: "부품비 과다", confirmName: "", confirmVia: "" }, later(1));
    expect(r.estimates).toBe(0);
    const [e] = await db.select().from(estimate).where(eq(estimate.id, estimateId));
    expect(e.status).toBe("accepted");
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
    expect(w.status).toBe("cancelled");
    expect((await workBoard(db, later(1))).board.some((b) => b.id === woId)).toBe(false);
    const after = await db.select().from(purchaseOrder).where(eq(purchaseOrder.repairOrderId, roId));
    expect(after.filter((p) => ["draft", "review", "approved"].includes(p.status))).toHaveLength(0);
    expect(r.cancelledPos).toBe(before.filter((p) => ["draft", "review", "approved"].includes(p.status)).length);
    // 차량 부품은 되돌리고, 도료는 그대로(작업에 썼을 수 있음)
    const [i2] = await db.select().from(stockItem).where(eq(stockItem.id, item.id));
    expect(i2.qty).toBe(3);
    expect(i2.valueWon).toBe(300_000);
    const [p2] = await db.select().from(stockItem).where(eq(stockItem.id, paint.id));
    expect(p2.qty).toBe(4);
    const mv = await db.select().from(stockMove).where(eq(stockMove.itemId, item.id));
    expect(mv.reduce((s, m) => s + m.qty, 0)).toBe(0);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.noRepair?.returned).toEqual([{ item: "뒷범퍼", qty: 1 }]);
  });

  it("출고 대기·출고한 차는 안 되고, 설정 까닭 목록은 공장장·대표만 고친다", async () => {
    await expect(saveNoRepairConfig(db, advisor(), { reasons: ["부품비 과다"], recentDays: 10 })).rejects.toThrow(/공장장/);
    await saveNoRepairConfig(db, boss(), { reasons: ["부품비 과다", " ", "부품비 과다", "단종"], recentDays: 10 });
    expect(await loadNoRepairConfig(db)).toEqual({ reasons: ["부품비 과다", "단종"], recentDays: 10 });
    const roId = await estimating(db, ids, now);
    await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
    await expect(sendOutNoRepair(db, advisor(), roId, { reason: "단종", confirmName: "", confirmVia: "" }, later(1))).rejects.toThrow(/출고 화면/);
  });
});
