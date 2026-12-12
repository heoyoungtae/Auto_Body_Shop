// 작업장 태블릿(대표 2026-12-10): 처음 끔, 이름 고르고 칸 누르기(시작·끝·대기로 되돌리기), 설정 저장
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting, purchaseLine, purchaseOrder, workStep } from "@/db/schema";
import { createWorkOrder, getWorkOrder } from "@/modules/repair/work";
import { createWorkplace } from "@/modules/platform/branch";
import { loadTablet, saveTablet, startPartsOnSend, tabletAllowed, tabletBoard, tabletContinue, tabletFinish, tabletFinishFor, tabletStart, tabletUnstart, tabletWorkers } from "@/modules/repair/tablet";
import { approvedRepair } from "./flow";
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
const now = new Date("2026-11-09T01:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });

describe("작업장 태블릿", () => {
  it("처음엔 꺼져 있고, 대표가 켜면 대표·공장장·태블릿 계정만 쓴다", async () => {
    const c0 = await loadTablet(db);
    expect(c0.on).toBe(false);
    expect(tabletAllowed(c0, owner())).toBe(false);
    await expect(saveTablet(db, tech(), { on: true })).rejects.toThrow();
    const c1 = await saveTablet(db, owner(), { on: true, accounts: [ids.tech2] });
    expect(tabletAllowed(c1, boss())).toBe(true);
    expect(tabletAllowed(c1, { id: ids.tech2, roles: ["technician"] })).toBe(true);
    expect(tabletAllowed(c1, tech())).toBe(false);
    expect((await tabletWorkers(db, now)).some((w) => w.id === ids.tech1)).toBe(true);
  });

  it("작업자 이름으로 시작(고른 장소) → 길게 눌러 대기로 되돌림", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const wp = await createWorkplace(db, owner(), { name: "도장룸 #2", kind: "paint", bays: 1, managerId: null, note: "" });
    const w = await getWorkOrder(db, id);
    const cell = w.steps.find((s) => s.process === "paint")!;
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id, workplaceId: wp }, now);
    let [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.startedAt).not.toBeNull();
    expect(c.workplaceId).toBe(wp);
    const board = await tabletBoard(db, now);
    expect(board.flatMap((b) => b.cells).find((x) => x.id === cell.id)?.workplace).toBe("도장룸 #2");
    await tabletUnstart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id }, now);
    [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.startedAt).toBeNull();
    expect(c.assignee).toBeNull();
  });

  it("이어 받아 끝내기: 설정한 사람만, 시작한 사람·시각은 그대로(대표 2026-12-11)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    await db.insert(policySetting).values({ key: "simple.check_all", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const cell = w.steps.find((s) => s.process === "detach") ?? w.steps.find((s) => s.process !== "parts")!;
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id, workplaceId: null }, now);
    await db.update(workStep).set({ photos: ["report/x.jpg"] }).where(eq(workStep.id, cell.id));
    const tech2 = { id: ids.tech2, roles: ["technician" as const] };
    // 처음 값 = 공장장·대표만
    await expect(tabletFinish(db, { tablet: boss(), worker: tech2, woId: id, cellId: cell.id, takeover: true }, now)).rejects.toThrow(/이어 받아/);
    await saveTablet(db, owner(), { takeover: "all" });
    const later = new Date(now.getTime() + 30 * 60_000);
    await tabletFinish(db, { tablet: boss(), worker: tech2, woId: id, cellId: cell.id, takeover: true }, later);
    const [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.endedAt).not.toBeNull();
    expect(c.assignee).toBe(ids.tech2);
    expect(c.startedBy).toBe(ids.tech1);
    expect(c.startedAt?.getTime()).toBe(now.getTime());
  });

  it("남의 작업 중 칸: 이어서 작업(작업자만 나로, 시각 그대로)·대신 끝냄(작업자 이름 그대로) — 설정한 사람만(대표 2026-12-12)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    await db.insert(policySetting).values({ key: "simple.check_all", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const [a, b] = w.steps.filter((s) => s.process !== "parts");
    expect(b).toBeTruthy();
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: a.id, workplaceId: null }, now);
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: b.id, workplaceId: null }, now);
    await db.update(workStep).set({ photos: ["report/x.jpg"] }).where(inArray(workStep.id, [a.id, b.id]));
    const tech2 = { id: ids.tech2, roles: ["technician" as const] };
    await expect(tabletContinue(db, { tablet: boss(), worker: tech2, woId: id, cellId: a.id }, now)).rejects.toThrow(/허락/);
    await saveTablet(db, owner(), { takeover: "all" });
    // 이어서 작업: 작업 중 그대로, 담당만 나
    await tabletContinue(db, { tablet: boss(), worker: tech2, woId: id, cellId: a.id }, now);
    let [c] = await db.select().from(workStep).where(eq(workStep.id, a.id));
    expect(c.endedAt).toBeNull();
    expect(c.assignee).toBe(ids.tech2);
    expect(c.startedAt?.getTime()).toBe(now.getTime());
    // 대신 끝냄: 끝, 담당·끝낸 사람은 원래 사람
    const later = new Date(now.getTime() + 30 * 60_000);
    await tabletFinishFor(db, { tablet: boss(), worker: tech2, woId: id, cellId: b.id }, later);
    [c] = await db.select().from(workStep).where(eq(workStep.id, b.id));
    expect(c.endedAt?.getTime()).toBe(later.getTime());
    expect(c.assignee).toBe(ids.tech1);
    expect(c.endedBy).toBe(ids.tech1);
    // 내 칸은 이 두 단추 대상이 아님
    await expect(tabletFinishFor(db, { tablet: boss(), worker: tech2, woId: id, cellId: a.id }, later)).rejects.toThrow(/작업 중인 칸이 아닙니다/);
  });

  it("부품 칸: 발주서 보내면 시작, 역량과 상관없이 누구나 끝·되돌리기(대표 2026-12-10)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const parts = w.steps.find((s) => s.process === "parts" && s.lineIds.length);
    expect(parts).toBeTruthy();
    if (!parts) return;
    const [po] = await db.insert(purchaseOrder).values({ docNo: "PO-T-1", kind: "part", repairOrderId: roId, status: "sent" }).returning({ id: purchaseOrder.id });
    await db.insert(purchaseLine).values({ orderId: po.id, seq: 1, name: "부품", estimateLineId: parts.lineIds[0] });
    expect(await startPartsOnSend(db, po.id, boss(), now)).toBe(0); // 태블릿 꺼짐
    await saveTablet(db, owner(), { on: true });
    expect(await startPartsOnSend(db, po.id, boss(), now)).toBe(1);
    const [c] = await db.select().from(workStep).where(eq(workStep.id, parts.id));
    expect(c.startedAt).not.toBeNull();
    expect(c.assignee).toBeNull();
    await tabletUnstart(db, { tablet: boss(), worker: { id: ids.tech2, roles: ["technician"] }, woId: id, cellId: parts.id }, now);
  });
});
