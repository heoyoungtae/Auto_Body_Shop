// 끝난 칸 작업 시간 다시 재기(대표 2026-12-18): 출퇴근 안만, 기록 없는 날 0, 동시에 한 칸은 겹친 동안을 나눔 → 합이 근무시간을 넘지 않음
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { workDay, workStep } from "@/db/schema";
import { recalcAll, recalcAllTick, recalcState, revertRecalc } from "@/modules/repair/cell-recalc";
import { stdSyncTick } from "@/modules/repair/std-time";
import { createWorkOrder } from "@/modules/repair/work";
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
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 9, h - 9, m)); // 서울 시각

describe("끝난 칸 작업 시간 다시 재기", () => {
  it("겹친 칸은 나누고 출퇴근 기록 없는 날은 0, 되돌리기", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const steps = (await db.select().from(workStep).where(eq(workStep.workOrderId, id))).filter((s) => s.process !== "parts");
    expect(steps.length).toBeGreaterThanOrEqual(3);
    const [a, b, c] = steps;
    // tech1: 10:00~12:00 a, 11:00~12:00 b(겹침 1시간), 둘 다 표준 60분. 예전 값은 달력 시간 그대로
    await db.update(workStep).set({ startedAt: at(10), endedAt: at(12), startedBy: ids.tech1, assignee: ids.tech1, stdMinutes: 60, actualMinutes: 120 }).where(eq(workStep.id, a.id));
    await db.update(workStep).set({ startedAt: at(11), endedAt: at(12), startedBy: ids.tech1, assignee: ids.tech1, stdMinutes: 60, actualMinutes: 60 }).where(eq(workStep.id, b.id));
    // tech2: 출퇴근 기록 없는 날 → 0
    await db.update(workStep).set({ startedAt: at(10), endedAt: at(11), startedBy: ids.tech2, assignee: ids.tech2, stdMinutes: 60, actualMinutes: 60 }).where(eq(workStep.id, c.id));
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-09", inAt: at(9), outAt: at(18) });

    expect(await recalcAllTick(db)).toBe(0); // 표준 시간 채우기 전에는 돌지 않음
    await stdSyncTick(db, now);
    // 표준 시간 맞추기가 칸 표준 시간을 기준표로 바꿨으니 이 시험에선 다시 같게
    await db.update(workStep).set({ stdMinutes: 60 }).where(inArray(workStep.id, [a.id, b.id]));
    expect(await recalcAllTick(db)).toBe(3);
    const get = async (sid: string) => (await db.select().from(workStep).where(eq(workStep.id, sid)))[0].actualMinutes;
    // a: 10~11 혼자 60분 + 11~12 반 30분, b: 30분 → 합 120분 = 실제 일한 2시간
    expect(await get(a.id)).toBe(90);
    expect(await get(b.id)).toBe(30);
    expect(await get(c.id)).toBe(0);
    expect(await recalcAllTick(db)).toBe(0); // 한 번만
    expect(Object.keys((await recalcState(db)).backup ?? {}).length).toBe(3);

    await expect(recalcAll(db, { id: ids.tech1, roles: ["technician"] })).rejects.toThrow(/권한/);
    expect(await revertRecalc(db, owner())).toBe(3);
    expect(await get(a.id)).toBe(120);
    expect(await get(c.id)).toBe(60);
  });
});
