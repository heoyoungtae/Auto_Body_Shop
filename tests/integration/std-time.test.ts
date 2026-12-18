// 공정 칸 표준 시간 = 지금 공임 기준표(대표 2026-12-18): 견적 줄 시간이 아니라 공임 코드로 기준표를 읽고, 기준표를 고치면 모든 칸이 새 값
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimateLine, workOrder, workStep } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import { changeLabor, laborCatalog, loadLabor } from "@/modules/repair/labor-store";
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
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

describe("공정 칸 표준 시간 = 지금 공임 기준표", () => {
  it("견적 줄 시간과 상관없이 기준표 값, 기준표를 고치면 끝난 칸까지 새 값", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, id));
    const lineIds = [...new Set(steps.flatMap((s) => s.lineIds))];
    const lines = await db.select().from(estimateLine).where(inArray(estimateLine.id, lineIds));
    const hours = new Set((await laborCatalog(db)).filter((d) => d.kind === "hours").map((d) => d.code));
    const l = lines.find((x) => x.category !== "part" && hours.has((x.laborCode ?? "").split(":")[0]));
    expect(l).toBeTruthy();
    const code = l!.laborCode!.split(":")[0];
    const t = await loadLabor(db);
    const cell = steps.find((s) => s.lineIds.includes(l!.id) && s.stdMinutes > 0)!;
    expect(cell).toBeTruthy();
    // 견적 줄 시간을 엉뚱하게 바꿔도 칸은 기준표를 따른다
    await db.update(estimateLine).set({ laborMinutes: 999 }).where(eq(estimateLine.id, l!.id));
    await stdSyncTick(db, now);
    const std = async () => (await db.select().from(workStep).where(eq(workStep.id, cell.id)))[0].stdMinutes;
    const first = await std();
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(t[code] * 2);
    // 지시서가 끝나도(지난 칸) 기준표를 고치면 새 값
    await db.update(workOrder).set({ status: "done" }).where(eq(workOrder.id, id));
    await changeLabor(db, ids.owner, { code, value: t[code] * 3, effectiveFrom: seoulDate(), reason: "시험" });
    expect(await stdSyncTick(db, now)).toBeGreaterThan(0);
    expect(await std()).toBeGreaterThan(first);
    expect(await stdSyncTick(db, now)).toBe(0); // 바뀐 것 없으면 그대로
  });
});
