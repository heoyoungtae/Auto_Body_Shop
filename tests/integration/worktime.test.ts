// 28. 작업시간 분석(대표 2026-12-17): 묶음별 통계·분포·견적 대비, 인력 판단·예측
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { estimateLine, workOrder, workStep } from "@/db/schema";
import { eq } from "drizzle-orm";
import { customPeriod } from "@/modules/report/period";
import { runReport } from "@/modules/report/run";
import { seedShop, testDb } from "./db";
import { approvedRepair } from "./flow";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
const at = (d: string) => new Date(`${d}+09:00`);

describe("작업시간 분석", () => {
  it("파츠×공정 통계·분포·공임, 인력 판단·예측이 계산된다", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    const { roId, estimateId } = await approvedRepair(db, ids, at("2026-11-02T09:00:00"));
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId));
    const labor = lines.find((l) => l.category !== "part" && l.laborWon > 0);
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-0001", repairOrderId: roId, estimateId, status: "working", createdAt: at("2026-11-02T09:00:00") }).returning();
    const mins = [30, 35, 40, 32, 120];
    await db.insert(workStep).values(
      mins.map((m, i) => ({
        workOrderId: wo.id,
        seq: i + 1,
        process: "sheet",
        part: "앞범퍼",
        lineIds: labor && i === 0 ? [labor.id] : [],
        assignee: ids.tech1,
        stdMinutes: 30,
        startedAt: at(`2026-11-1${i}T10:00:00`),
        endedAt: at(`2026-11-1${i}T12:00:00`),
        actualMinutes: m,
      })),
    );
    await db.insert(workStep).values({ workOrderId: wo.id, seq: 9, process: "paint", part: "앞범퍼", stdMinutes: 60 });
    const owner = { id: ids.owner, roles: ["owner" as const] };
    const p = customPeriod("2026-11-01", "2026-11-30");
    const r = await runReport(db, owner, "worktime", p, "prev", at("2026-11-30T12:00:00"));
    expect(r.body.views!.value).toBe("part.process");
    expect(r.body.kpis.find((k) => k.key === "cells")!.value).toBe(5);
    const g = r.body.tables.find((t) => t.key === "groups")!;
    expect(g.rows[0].cells.slice(0, 3)).toEqual(["앞범퍼", expect.any(String), 5]);
    expect(g.rows[0].cells[5]).toBe(35); // 중앙값
    for (const t of r.body.tables) for (const row of t.rows) expect(row.cells.length, t.key).toBe(t.cols.length);
    const dist = r.body.charts!.find((c) => c.key === "dist")!;
    expect(dist.series[0].values.reduce((a, b) => a! + b!, 0)).toBe(5);
    expect(dist.curve!.length).toBe(dist.cats.length);
    expect(r.body.tables.find((t) => t.key === "outliers")!.rows).toHaveLength(1);
    if (labor) expect(r.body.charts!.find((c) => c.key === "labor")!.points!.length).toBe(1);
    // 조합 바꾸기·묶음 고르기
    const w = await runReport(db, owner, "worktime", p, "prev", at("2026-11-30T12:00:00"), { b: "worker.process", g: "없는 묶음" });
    expect(w.body.tables.find((t) => t.key === "groups")!.cols[0].label).toBe("작업자");
    // 인력 판단·예측
    const s = await runReport(db, owner, "worktime", p, "prev", at("2026-11-30T12:00:00"), { b: "staff" });
    const keys = s.body.tables.map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(["decision", "process", "sim", "forecastTbl", "procFc", "workers"]));
    for (const t of s.body.tables) for (const row of t.rows) expect(row.cells.length, t.key).toBe(t.cols.length);
    const sim = s.body.tables.find((t) => t.key === "sim")!;
    expect(sim.rows.some((x) => String(x.cells[0]).includes("지금"))).toBe(true);
    const proc = s.body.tables.find((t) => t.key === "process")!;
    expect(proc.rows.map((x) => x.cells[0])).toEqual(expect.arrayContaining(["판금"]));
    const fc = s.body.charts!.find((c) => c.key === "forecast")!;
    expect(fc.cats.length).toBe(16);
  });
});
