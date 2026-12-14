// 결과보고서 사진 공정 딱지(대표 2026-12-14): 수리 사진 기록과 같은 공정, 확실한 것(찍는 순간 공정)과 찍은 시각으로 맞춘 것을 나눈다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { photoMeta, portalOrder, repairOrder, workOrder, workReport, workStep } from "@/db/schema";
import { storeFile } from "@/modules/platform/storage";
import { loadWorkReport } from "@/modules/repair/work-report";
import { approvedRepair, WEBP } from "./flow";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});

describe("결과보고서 사진 딱지", () => {
  it("테크베이 차: 찍는 순간 공정은 확실, 상품화 앱 사진은 찍은 시각으로, 시각 없으면 딱지 없음", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    const T = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 13, h, m));
    const { roId, estimateId } = await approvedRepair(db, ids, T(0));
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: "232오2175", checked: { at: T(0).toISOString(), by: ids.owner, lines: [{ no: 1, text: "운전석 뒤 도어 - 한판도색" }] } });
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-B-0001", repairOrderId: roId, estimateId, status: "working" }).returning();
    await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "sheet", part: "차체", startedAt: T(1), endedAt: T(2, 30), assignee: ids.tech1 },
      { workOrderId: wo.id, seq: 2, process: "paint", part: "차체", startedAt: T(4), endedAt: T(6), assignee: ids.tech1 },
    ]);
    const items = (await loadWorkReport(db, roId)).items;
    const p = await Promise.all([0, 1, 2, 3].map(() => storeFile(`report/${roId}`, WEBP, "webp")));
    const media = [
      { path: p[0], kind: "photo" as const, at: T(8).toISOString(), by: "", src: "sp" as const, spId: "a", takenAt: T(0, 30).toISOString() },
      { path: p[1], kind: "photo" as const, at: T(1, 20).toISOString(), by: ids.tech1, takenAt: T(1, 20).toISOString(), stage: "sheet" },
      { path: p[2], kind: "photo" as const, at: T(8).toISOString(), by: "", src: "sp" as const, spId: "c", takenAt: T(5).toISOString() },
      { path: p[3], kind: "photo" as const, at: T(8).toISOString(), by: "", src: "sp" as const, spId: "d", takenAt: null },
    ];
    await db.insert(photoMeta).values([
      { path: p[0], takenAt: T(0, 30), src: "techbay", roId },
      { path: p[1], takenAt: T(1, 20), src: "app", roId },
      { path: p[2], takenAt: T(5), src: "techbay", roId },
    ]);
    await db.insert(workReport).values({ repairOrderId: roId, items: [{ ...items[0], result: "done", media }] as never, updatedBy: ids.tech1 });
    const v = await loadWorkReport(db, roId);
    expect(v.tags[p[0]]).toEqual({ stage: "close", how: "time" });
    expect(v.tags[p[1]]).toEqual({ stage: "sheet", how: "shot" });
    expect(v.tags[p[2]]).toEqual({ stage: "paint", how: "time" });
    expect(v.tags[p[3]]?.how ?? "none").toBe("none");
  }, 60_000);
});
