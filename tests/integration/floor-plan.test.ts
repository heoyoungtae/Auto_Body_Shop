// 공장 배치도(대표 2026-12-05): 설정 저장 권한, 현황에 배치도 싣기, 빈 도장룸 알림(영업일·시각·한 번만)
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { DEFAULT_PLAN } from "@/modules/dashboard/floor-plan";
import { floorTick, loadPlan, moveCar, resetPlan, savePlan } from "@/modules/dashboard/floor-store";
import { shopSheet } from "@/modules/dashboard/shop-sheet";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });

describe("공장 배치도", () => {
  it("저장 전에는 관제 모양 처음 배치, 공장장이 고치고 기술자는 못 고침", async () => {
    expect((await loadPlan(db)).saved).toBe(false);
    const plan = { ...DEFAULT_PLAN, zones: DEFAULT_PLAN.zones.map((q) => (q.id === "a" ? { ...q, ours: false } : q)) };
    await expect(savePlan(db, tech(), plan)).rejects.toThrow("공장장·대표");
    await savePlan(db, manager(), plan);
    const r = await loadPlan(db);
    expect(r.saved).toBe(true);
    expect(r.plan.zones.find((q) => q.id === "a")!.ours).toBe(false);
    await resetPlan(db, owner());
    expect((await loadPlan(db)).plan.zones.find((q) => q.id === "a")!.ours).toBe(true);
    // 원진 판금 구역은 다른 회사 구역(차 안 놓음, 대표 2026-12-06)
    await expect(moveCar(db, manager(), "00000000-0000-4000-8000-000000000999", "wonjin")).rejects.toThrow("우리 차를 놓지 않게");
    await expect(moveCar(db, manager(), "00000000-0000-4000-8000-000000000999", "paint1")).rejects.toThrow("수리 건");
  });

  it("현황에 배치도가 실리고, 빈 도장룸은 정한 시간 넘으면 공장장에게 한 번만 알림", async () => {
    const s = await shopSheet(db, new Date("2026-12-04T00:00:00Z"));
    expect(s.floor?.zones.map((q) => q.name)).toContain("A구역");
    // 금요일 09:00(서울) 처음 살펴봄: 빈 때만 적음
    expect(await floorTick(db, new Date("2026-12-04T00:00:00Z"))).toMatchObject({ ran: true, sent: 0 });
    // 3분 뒤엔 간격(5분) 전이라 안 살펴봄
    expect(await floorTick(db, new Date("2026-12-04T00:03:00Z"))).toEqual({ ran: false });
    // 35분 뒤: 도장룸 두 곳이 30분 넘게 빔
    expect(await floorTick(db, new Date("2026-12-04T00:35:00Z"))).toMatchObject({ ran: true, sent: 2 });
    await floorTick(db, new Date("2026-12-04T00:45:00Z"));
    const ns = await db.select().from(notification).where(eq(notification.userId, ids.manager));
    expect(ns.filter((n) => n.title.includes("비어 있음")).map((n) => n.title).sort()).toEqual(["도장룸#1: 35분째 비어 있음", "도장룸#2: 35분째 비어 있음"]);
    // 저녁(19:00 서울)은 알림 시각 밖
    expect(await floorTick(db, new Date("2026-12-04T10:00:00Z"))).toEqual({ ran: false });
  });
});
