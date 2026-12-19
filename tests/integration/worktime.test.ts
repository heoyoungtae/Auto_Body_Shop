// 28. 작업시간 분석(대표 2026-12-17): 묶음별 통계·분포·견적 대비, 인력 판단·예측
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { estimateLine, workDay, workOrder, workStep } from "@/db/schema";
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

  it("작업자 기준 작업 시간: 같은 사람이 같이 연 칸은 겹친 시간을 한 번만, 근무시간 대비는 100%를 넘지 않는다(대표 2026-12-20)", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    const { roId, estimateId } = await approvedRepair(db, ids, at("2026-11-02T09:00:00"));
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-0002", repairOrderId: roId, estimateId, status: "working", createdAt: at("2026-11-02T09:00:00") }).returning();
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-10", inAt: at("2026-11-10T08:50:00"), outAt: at("2026-11-10T18:00:00") });
    // 탈거 4칸을 10:00~11:00에 같이 엶(칸마다 60분), 11:00~11:30 한 칸
    const cell = (seq: number, part: string, a: string, b: string, m: number) => ({ workOrderId: wo.id, seq, process: "detach", part, lineIds: [], assignee: ids.tech1, stdMinutes: 0, startedAt: at(`2026-11-10T${a}:00`), endedAt: at(`2026-11-10T${b}:00`), actualMinutes: m });
    await db.insert(workStep).values([cell(1, "차체", "10:00", "11:00", 60), cell(2, "앞범퍼", "10:00", "11:00", 60), cell(3, "뒷범퍼", "10:00", "11:00", 60), cell(4, "가니시", "10:00", "11:00", 60), cell(5, "차체", "11:00", "11:30", 30)]);
    const owner = { id: ids.owner, roles: ["owner" as const] };
    const r = await runReport(db, owner, "worktime", customPeriod("2026-11-10", "2026-11-10"), "prev", at("2026-11-10T20:00:00"));
    const k = (key: string) => r.body.kpis.find((x) => x.key === key)!.value as number;
    expect(k("cells")).toBe(5);
    expect(k("hours")).toBeCloseTo(1.5, 5); // 칸 합 270분이 아니라 90분
    expect(k("attRatio")).toBeCloseTo((90 / 480) * 100, 1); // 09:00~18:00 − 점심 60분 = 480분
  });
});
