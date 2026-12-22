// 작업장 태블릿(대표 2026-12-10): 처음 끔, 이름 고르고 칸 누르기(시작·끝·대기로 되돌리기), 설정 저장
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimate, policySetting, workStep } from "@/db/schema";
import { createWorkOrder, getWorkOrder } from "@/modules/repair/work";
import { createWorkplace } from "@/modules/platform/branch";
import { loadPartsTask, savePartsTask } from "@/modules/repair/parts-task-store";
import { aheadOf, DEFAULT_AHEAD } from "@/modules/repair/parts-task";
import { aheadCells, loadTablet, saveTablet, tabletAllowed, tabletBoard, tabletContinue, tabletFinish, tabletFinishFor, tabletStart, tabletUnstart, tabletWorkers } from "@/modules/repair/tablet";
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
// 앞 공정 기준 끄기(앞 공정과 상관없는 시험용)
const aheadOff = async () => {
  const c = await loadPartsTask(db);
  await savePartsTask(db, owner(), { parts: c.parts, tasks: c.tasks, minSamples: c.minSamples, taskShare: c.taskShare, claimAlertHours: c.claimAlertHours, ahead: { ...c.ahead, on: false } });
};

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
    await aheadOff();
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id, workplaceId: wp }, now);
    let [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.startedAt).not.toBeNull();
    expect(c.workplaceId).toBe(wp);
    const board = await tabletBoard(db, now);
    expect(board.flatMap((b) => b.cells).find((x) => x.id === cell.id)?.workplace).toBe("도장룸 #2");
    // 작업자 되돌리기를 끄면 작업자는 막히고 공장장은 됨(대표 2026-12-14 "허용 여부 설정에")
    await saveTablet(db, owner(), { undoWorker: false });
    await expect(tabletUnstart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id }, now)).rejects.toThrow(/공장장·대표만/);
    await saveTablet(db, owner(), { undoWorker: true });
    await tabletUnstart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id }, now);
    [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.startedAt).toBeNull();
    expect(c.assignee).toBeNull();
  });

  it("관제만 칸 건너뛰고 다음 칸 시작: 앞의 관제만 칸을 시작한 작업자·시각(시작=끝)·장소로 채움(대표 2026-12-18 30너3763)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const wp = await createWorkplace(db, owner(), { name: "A구역", kind: "paint", bays: 1, managerId: null, note: "" });
    const w = await getWorkOrder(db, id);
    const cell = w.steps.find((s) => s.process === "paint")!;
    await db.delete(workStep).where(and(eq(workStep.workOrderId, id), eq(workStep.part, cell.part!), eq(workStep.process, "putty")));
    const [skip] = await db.insert(workStep).values({ workOrderId: id, seq: 99, process: "putty", part: cell.part, lineIds: [], stat: "rsc_only" }).returning();
    await aheadOff();
    const at = new Date("2026-11-09T06:01:00Z");
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id, workplaceId: wp }, at);
    const [s] = await db.select().from(workStep).where(eq(workStep.id, skip.id));
    expect(s).toMatchObject({ assignee: ids.tech1, startedBy: ids.tech1, endedBy: ids.tech1, actualMinutes: 0, workplaceId: wp, stat: "rsc_only" });
    expect(s.startedAt?.toISOString()).toBe(at.toISOString());
    expect(s.endedAt?.toISOString()).toBe(at.toISOString());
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
    const [a, b] = w.steps.filter((s) => s.process !== "parts" && s.stat !== "follow");
    expect(b).toBeTruthy();
    await aheadOff();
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

  it("부품 칸: 견적 승인 때 시작, 역량과 상관없이 누구나 끝·되돌리기(대표 2026-12-10·19)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const [e] = await db.select({ at: estimate.approvedAt }).from(estimate).where(eq(estimate.repairOrderId, roId));
    const later = new Date(now.getTime() + 60 * 60_000);
    const { id } = await createWorkOrder(db, boss(), roId, later);
    const w = await getWorkOrder(db, id);
    const parts = w.steps.find((s) => s.process === "parts" && s.lineIds.length);
    expect(parts).toBeTruthy();
    if (!parts) return;
    const [c] = await db.select().from(workStep).where(eq(workStep.id, parts.id));
    // 지시서를 나중에 만들어도 시작은 견적 승인 시각
    expect(c.startedAt?.getTime()).toBe((e.at ?? later).getTime());
    expect(c.assignee).toBeNull();
    // 다른 칸은 시작 전 그대로
    expect(w.steps.filter((s) => s.process !== "parts").every((s) => !s.startedAt)).toBe(true);
    await tabletUnstart(db, { tablet: boss(), worker: { id: ids.tech2, roles: ["technician"] }, woId: id, cellId: parts.id }, later);
  });
  it("앞 공정 기준: 시작 전이면 막고, 작업 중이면 '대신 끝내고 시작'만(대표 2026-12-14)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    await db.insert(policySetting).values({ key: "simple.check_all", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const paint = w.steps.find((s) => s.process === "paint" && s.part)!;
    const [pc] = await db.select().from(workStep).where(eq(workStep.id, paint.id));
    const before = await aheadCells(db, id, pc);
    expect(before.length).toBeGreaterThan(0);
    // 부품 칸은 견적 승인 때 시작(대표 2026-12-19) → 도착 전이면 작업 중, 나머지 앞 공정은 시작 전
    expect(before.filter((x) => x.cell.process !== "parts").every((x) => !x.started && x.block)).toBe(true);
    expect(before.filter((x) => x.cell.process === "parts").every((x) => x.started)).toBe(true);
    // 앞 공정이 시작 전 → 막음
    await expect(tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: paint.id, workplaceId: null }, now)).rejects.toThrow(/시작 전/);
    // 앞 공정을 tech1 이 작업 중으로
    const ids0 = before.map((x) => x.cell.id);
    await db.update(workStep).set({ startedAt: now, startedBy: ids.tech1, assignee: ids.tech1, photos: ["report/x.jpg"] }).where(inArray(workStep.id, ids0));
    const tech2 = { id: ids.tech2, roles: ["technician" as const] };
    const later = new Date(now.getTime() + 30 * 60_000);
    // 고르지 않고 누르면 막음(확인 창을 거쳐야 함)
    await expect(tabletStart(db, { tablet: boss(), worker: tech2, woId: id, cellId: paint.id, workplaceId: null }, later)).rejects.toThrow(/작업 중/);
    // 대신 끝냄 허락 없음(처음 값 공장장·대표만) → 막음
    await expect(tabletStart(db, { tablet: boss(), worker: tech2, woId: id, cellId: paint.id, workplaceId: null, before: ids0 }, later)).rejects.toThrow(/허락/);
    await saveTablet(db, owner(), { takeover: "all" });
    const r = await tabletStart(db, { tablet: boss(), worker: tech2, woId: id, cellId: paint.id, workplaceId: null, before: ids0 }, later);
    expect(r.finished.length).toBe(ids0.length);
    const rows = await db.select().from(workStep).where(inArray(workStep.id, [...ids0, paint.id]));
    for (const c of rows.filter((x) => x.id !== paint.id)) {
      expect(c.endedAt?.getTime()).toBe(later.getTime());
      expect(c.assignee).toBe(ids.tech1); // 대신 끝냄 = 작업자 이름 그대로
    }
    const p2 = rows.find((x) => x.id === paint.id)!;
    expect(p2.startedAt?.getTime()).toBe(later.getTime());
    expect(p2.assignee).toBe(ids.tech2);
  });

  it("앞 공정 기준: 칸에 있는 공정만, 부품은 탈착과 함께(앞 공정 없음), 알림 기준이면 막지 않음", () => {
    const row = [
      { id: "d", process: "detach", state: "wait" },
      { id: "p", process: "parts", state: "wait" },
      { id: "s", process: "putty", state: "now" },
      { id: "c", process: "paint", state: "wait" },
    ];
    expect(aheadOf(DEFAULT_AHEAD, row, row[1])).toEqual([]);
    const a = aheadOf(DEFAULT_AHEAD, row, row[3]);
    expect(a.map((x) => x.cell.id)).toEqual(["d", "p", "s"]);
    expect(a.map((x) => x.block)).toEqual([true, true, false]);
    expect(aheadOf({ ...DEFAULT_AHEAD, unstarted: "warn" }, row, row[3]).some((x) => x.block)).toBe(false);
    expect(aheadOf({ ...DEFAULT_AHEAD, on: false }, row, row[3])).toEqual([]);
    // 차량전체(샌딩·도장만): 도장 때 샌딩 하나만 봄
    expect(aheadOf(DEFAULT_AHEAD, [row[2], row[3]], row[3]).map((x) => x.cell.id)).toEqual(["s"]);
  });

  it("대신 끝냄: 대표는 설정과 역량에 상관없이(대표 2026-12-14)", async () => {
    await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    await db.insert(policySetting).values({ key: "simple.check_all", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
    const { roId } = await approvedRepair(db, ids, now, (n) => n.some((x) => x.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const cell = w.steps.find((s) => s.process === "detach") ?? w.steps.find((s) => s.process !== "parts")!;
    await aheadOff();
    await tabletStart(db, { tablet: boss(), worker: tech(), woId: id, cellId: cell.id, workplaceId: null }, now);
    await db.update(workStep).set({ photos: ["report/x.jpg"] }).where(eq(workStep.id, cell.id));
    await saveTablet(db, owner(), { takeover: "off" });
    const tech2 = { id: ids.tech2, roles: ["technician" as const] };
    await expect(tabletFinishFor(db, { tablet: boss(), worker: tech2, woId: id, cellId: cell.id }, now)).rejects.toThrow(/허락/);
    await tabletFinishFor(db, { tablet: boss(), worker: owner(), woId: id, cellId: cell.id }, now);
    const [c] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(c.endedAt).not.toBeNull();
    expect(c.assignee).toBe(ids.tech1);
  });
});
