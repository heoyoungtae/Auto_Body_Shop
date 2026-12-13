// 다른 차 사진 찾기(대표 2026-12-13): 사진 정보 기록·묶음 판정·확인 창(옮기기·맞음)·상품화 완료 때 막을 글
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { photoMeta, repairOrder, vehicle, workReport } from "@/db/schema";
import { addReportMedia, loadWorkReport } from "@/modules/repair/work-report";
import { judgeRo, plateBlocker, plateSuspects, resolvePlate } from "@/modules/repair/plate-check";
import { PLATE_DEFAULTS } from "@/modules/repair/plate-rules";
import { approvedRepair, WEBP } from "./flow";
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
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });

async function twoCars() {
  const a = await approvedRepair(db, ids, now);
  const b = await approvedRepair(db, ids, now);
  const [rb] = await db.select({ v: repairOrder.vehicleId }).from(repairOrder).where(eq(repairOrder.id, b.roId));
  // 두 번째 차는 다른 차(셀토스)로
  const [v] = await db.select().from(vehicle).where(eq(vehicle.id, rb.v));
  const { id: _id, ...rest } = v;
  void _id;
  const [nv] = await db.insert(vehicle).values({ ...rest, plateNo: "180두8049", model: "셀토스" }).returning();
  await db.update(repairOrder).set({ vehicleId: nv.id }).where(eq(repairOrder.id, b.roId));
  // 두 차 모두 사진 찍기 전에 입고
  for (const id of [a.roId, b.roId]) await db.update(repairOrder).set({ inAt: new Date(now.getTime() - 3600_000) }).where(eq(repairOrder.id, id));
  return { a: a.roId, b: b.roId };
}
const later = (m: number) => new Date(now.getTime() + m * 60_000);

describe("다른 차 사진 찾기", () => {
  it("올린 사진 정보(누가·찍은 시각·방법·기기·지문)를 남기고, 한 장이 다른 차 번호면 이어 찍은 묶음 전체를 의심 → 그 차로 옮김", async () => {
    const { a, b } = await twoCars();
    const key = (await loadWorkReport(db, a)).items[0].key;
    const paths: string[] = [];
    for (const m of [0, 1, 2]) paths.push((await addReportMedia(db, tech(), ids.tech1, a, key, WEBP, later(m), later(30), { how: "gallery", device: "phone" })).path);
    const [m0] = await db.select().from(photoMeta).where(eq(photoMeta.path, paths[0]));
    expect(m0).toMatchObject({ roId: a, upBy: ids.tech1, how: "gallery", device: "phone", src: "app" });
    expect(m0.takenAt?.toISOString()).toBe(later(0).toISOString());
    expect(m0.dhash).toMatch(/^[0-9a-f]{16}$/);
    // 판독 결과(모델 대신): 첫 장에 셀토스 번호판, 나머지는 번호판 없음
    await db.update(photoMeta).set({ readAt: later(31), plate: "" }).where(eq(photoMeta.roId, a));
    await db.update(photoMeta).set({ plate: "1808049", plateDet: 0.84, plateOcr: 0.83, plateW: 0.13 }).where(eq(photoMeta.path, paths[0]));
    expect(await judgeRo(db, a, PLATE_DEFAULTS, later(31))).toBe(3);
    const g = await plateSuspects(db, a);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ roId: b, plate: "180두8049", model: "셀토스", sp: false });
    expect(g[0].paths.sort()).toEqual([...paths].sort());
    expect(g[0].targetItems.length).toBeGreaterThan(0);
    expect(await plateBlocker(db, a)).toMatch(/3장\(180두8049\)/);
    // 옮기기: 이 차에서 빠지고 그 차 항목에 들어감, 의심 풀림
    await resolvePlate(db, tech(), ids.tech1, a, g[0].paths, "move", b, g[0].targetItems[0].key, later(32));
    const [ra] = await db.select().from(workReport).where(eq(workReport.repairOrderId, a));
    const [rb] = await db.select().from(workReport).where(eq(workReport.repairOrderId, b));
    expect(ra.items.flatMap((i) => i.media)).toHaveLength(0);
    expect(rb.items.flatMap((i) => i.media.map((m) => m.path)).sort()).toEqual([...paths].sort());
    expect(await plateSuspects(db, a)).toEqual([]);
    expect(await plateBlocker(db, a)).toBeNull();
    const [moved] = await db.select().from(photoMeta).where(eq(photoMeta.path, paths[1]));
    expect(moved.roId).toBe(b);
    // 옮긴 차에서는 자기 번호판이라 의심하지 않음
    expect(await judgeRo(db, b, PLATE_DEFAULTS, later(33))).toBe(0);
  });

  it("'이 차가 맞음'을 누르면 다시 의심하지 않고, 이 차 번호도 읽힌 섞인 묶음은 다른 차 번호 사진만", async () => {
    const { a } = await twoCars();
    const key = (await loadWorkReport(db, a)).items[0].key;
    const p: string[] = [];
    for (const m of [0, 1, 2]) p.push((await addReportMedia(db, tech(), ids.tech1, a, key, WEBP, later(m), later(30), { how: "camera", device: "tablet" })).path);
    await db.update(photoMeta).set({ readAt: later(31), plate: "" }).where(eq(photoMeta.roId, a));
    await db.update(photoMeta).set({ plate: "1808049", plateDet: 0.9, plateOcr: 0.9, plateW: 0.2 }).where(eq(photoMeta.path, p[0]));
    await db.update(photoMeta).set({ plate: "123456", plateDet: 0.9, plateOcr: 0.9, plateW: 0.2 }).where(eq(photoMeta.path, p[2]));
    expect(await judgeRo(db, a, PLATE_DEFAULTS, later(31))).toBe(1);
    const g = await plateSuspects(db, a);
    expect(g[0].paths).toEqual([p[0]]);
    await resolvePlate(db, tech(), ids.tech1, a, g[0].paths, "ok", undefined, undefined, later(32));
    expect(await plateSuspects(db, a)).toEqual([]);
    expect(await judgeRo(db, a, PLATE_DEFAULTS, later(33))).toBe(0);
  });
});
