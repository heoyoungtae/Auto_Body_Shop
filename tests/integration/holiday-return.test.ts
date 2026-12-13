// 테크베이 휴일 반납 위치(대표 2026-12-14): 메모에 안내가 있는 차만, 오늘 달력으로 먼저 고름, 빠지면 경고만
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder, repairOrder, vehicle } from "@/db/schema";
import { addReturnPhoto, loadReturn, removeReturnPhoto, saveReturn } from "@/modules/repair/holiday-return";
import { saveTablet } from "@/modules/repair/tablet";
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
const MEMO = "12/02 (수) 까지 필히 반납 부탁드립니다. <휴일 반납 시> ‘A구역’과 ‘D구역’ 중 빈 주차구역에 주차해주시고, 공업사 앱 결과보고서에서 반납 위치를 반드시 변경해주세요.";
// 2026-12-13 은 일요일, 12-14 는 월요일(서울)
const sunday = new Date("2026-12-13T03:00:00Z");
const monday = new Date("2026-12-14T03:00:00Z");
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });

async function order(memo: string) {
  const { roId } = await approvedRepair(db, ids, sunday);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
  await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo, payload: { memo } });
  return roId;
}

describe("휴일 반납 위치", () => {
  it("메모에 안내가 없는 차는 줄을 안 보이고 경고도 없음", async () => {
    const roId = await order("12/02 까지 반납");
    const v = await loadReturn(db, roId, sunday);
    expect(v.asked).toBe(false);
    expect(v.gaps).toEqual([]);
  });

  it("휴일엔 휴일 반납이 먼저 골라지고, 빠진 것은 경고, 다 넣으면 경고 없음", async () => {
    const roId = await order(MEMO);
    const v0 = await loadReturn(db, roId, sunday);
    expect(v0).toMatchObject({ asked: true, kind: "holiday" });
    expect(v0.closedToday).toBeTruthy();
    expect(v0.gaps[0]).toMatch(/구역.*상세 위치.*사진/);
    // 영업일엔 영업일 반납 → 경고 없음
    expect((await loadReturn(db, roId, monday)).gaps).toEqual([]);
    await saveReturn(db, tech(), ids.tech1, roId, { kind: "holiday", zone: "A구역", spot: " a 30 " }, sunday);
    const v1 = await loadReturn(db, roId, sunday);
    expect(v1.ret).toMatchObject({ zone: "A구역", spot: "A30" });
    expect(v1.gaps[0]).toMatch(/사진/);
    expect(v1.gaps[0]).not.toMatch(/구역|상세 위치/);
    const { path } = await addReturnPhoto(db, tech(), ids.tech1, roId, WEBP, sunday);
    expect((await loadReturn(db, roId, sunday)).gaps).toEqual([]);
    // 휴일 반납으로 고른 값은 영업일에도 그대로
    expect((await loadReturn(db, roId, monday)).kind).toBe("holiday");
    await removeReturnPhoto(db, tech(), ids.tech1, roId, path);
    expect((await loadReturn(db, roId, sunday)).gaps[0]).toMatch(/사진/);
  });

  it("칸 모양·구역 밖은 경고, 설정으로 끔·바꿈", async () => {
    const roId = await order(MEMO);
    await saveReturn(db, tech(), ids.tech1, roId, { kind: "holiday", zone: "B구역", spot: "삼십" }, sunday);
    const g = (await loadReturn(db, roId, sunday)).gaps[0];
    expect(g).toMatch(/B구역.*아님/);
    expect(g).toMatch(/영문\+숫자/);
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { ret: { on: true, keyword: "휴일 반납", zones: ["A구역", "B구역"], spotCheck: false, minPhotos: 0 } });
    expect((await loadReturn(db, roId, sunday)).gaps).toEqual([]);
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { ret: { on: false, keyword: "휴일 반납", zones: ["A구역"], spotCheck: true, minPhotos: 1 } });
    expect((await loadReturn(db, roId, sunday)).asked).toBe(false);
  });
});
