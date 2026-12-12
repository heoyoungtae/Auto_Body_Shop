// 관제·상품화 빠른 확인(대표 2026-12-12 "상호 부담이 없어야", "근무시간은 모두 퇴근한 시각까지"):
// 작업 보드 한 번 → 바뀐 차만 상세, 처음은 기준만, 경과 분은 바뀜 아님, 모두 퇴근하면 쉼, 모양 다르면 멈춤
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { notification, portalOrder, repairOrder, vehicle, workDay, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { rscSettings } from "@/modules/partner/rsc-service";
import { fastSyncState, fastSyncTick, resetFastSync } from "@/modules/partner/fast-sync";
import { punchedNow } from "@/modules/partner/sync-timing";
import { techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { approvedRepair } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
  resetFastSync();
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

const board = (plate: string, status: string, elapsed: number) => ({
  columns: [
    { id: "sheet", title: "판금", sections: [{ id: "s1", title: "작업", cards: [{ vehicle_id: 501, car_number: plate, part_id: 9, part_type_name: "앞범퍼", status, elapsed_minutes: elapsed, elapsed_business_minutes: elapsed }] }] },
    { id: "done", title: "완료", sections: [{ id: "s2", title: "끝", cards: [{ vehicle_id: 777, car_number: "99허9999", part_id: 1, status: "완료", elapsed_minutes: 1 }] }] },
  ],
});
const detail = (plate: string) => ({
  id: 501,
  car_number: plate,
  status: "작업중",
  created_at: "2026-11-08T23:00:00",
  parts: [{ id: 9, part_type: { name: "앞범퍼" }, assigned_tasks: [{ id: 100, task_type: { name: "탈착" }, status: "완료", started_at: "2026-11-09T01:00:00", work_started_at: "2026-11-09T01:00:00", completed_at: "2026-11-09T01:40:00", workspace_location: { name: "판금 1번" } }] }],
  task_events: [],
  movement_events: [],
});

async function setup() {
  const now = new Date("2026-11-09T01:00:00Z");
  const { roId } = await approvedRepair(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
  await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo });
  await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
  const wo = await createWorkOrder(db, boss(), roId, now);
  await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
  return { plate: v.plateNo, woId: wo.id };
}

describe("관제 빠른 확인", () => {
  it("작업 보드만 보고, 바뀐 차만 상세를 읽는다(처음은 기준만, 경과 분은 바뀜 아님)", async () => {
    const { plate, woId } = await setup();
    let b: unknown = board(plate, "대기", 5);
    const calls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      calls.push(`${init?.method ?? "GET"} ${u.split("?")[0]}`);
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/kanban")) return json(b);
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 501, car_number: plate } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/501")) return json(detail(plate));
      return json({}, 404);
    }) as unknown as typeof fetch;
    // 월요일 16시(서울): 출퇴근 기록이 없으면 설정 시각(08~19시)으로 근무 시간
    let t = new Date("2026-11-09T07:00:00Z").getTime();
    const tick = async (sec = 10) => {
      await fastSyncTick(db, new Date(t), f);
      t += sec * 1000;
    };
    await tick();
    expect(calls.filter((c) => c.includes("/api/kanban")).length).toBe(1);
    expect(calls.some((c) => c.includes("/api/vehicles"))).toBe(false); // 처음은 기준만
    // 너무 이르면 묻지 않음
    await fastSyncTick(db, new Date(t - 8000), f);
    expect(calls.filter((c) => c.includes("/api/kanban")).length).toBe(1);
    b = board(plate, "대기", 6); // 경과 분만 늘어남 → 바뀜 아님
    await tick();
    expect(calls.filter((c) => c.includes("/api/kanban")).length).toBe(2);
    expect(calls.some((c) => c.includes("/api/vehicles"))).toBe(false);
    b = board(plate, "작업중", 7); // 상태가 바뀜 → 이 차만 상세
    await tick();
    expect(calls.filter((c) => c.startsWith("GET /api/vehicles/501")).length).toBe(1);
    expect(calls.every((c) => c.startsWith("GET") || c === "POST /api/auth/login")).toBe(true); // 읽기만
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    expect(steps.some((s) => s.endedAt)).toBe(true);
    const st = fastSyncState().rsc;
    expect(st.hits).toBe(1);
    expect(st.hour.n).toBe(3);
  });

  it("모두 퇴근하면 쉬고, 한 사람이라도 남아 있으면 근무 시간", async () => {
    const { plate } = await setup();
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith("/api/auth/login")) return json({ token: "t1" });
      return json(board(plate, "대기", 1));
    }) as unknown as typeof fetch;
    const now = new Date("2026-11-09T07:00:00Z");
    expect(await punchedNow(db, now)).toBe(null);
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z"), outAt: new Date("2026-11-09T06:00:00Z") });
    expect(await punchedNow(db, now)).toBe(false);
    await fastSyncTick(db, now, f);
    expect(calls.length).toBe(0);
    expect(fastSyncState().rsc.why).toContain("쉬는 시간");
    // 밤 21시(서울)라도 아직 퇴근 안 한 사람이 있으면 근무 시간
    resetFastSync();
    await db.insert(workDay).values({ userId: ids.tech2, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z") });
    const night = new Date("2026-11-09T12:00:00Z");
    expect(await punchedNow(db, night)).toBe(true);
    await fastSyncTick(db, night, f);
    expect(calls.some((c) => c.includes("/api/kanban"))).toBe(true);
  });

  it("작업 보드 모양이 다르면 빠른 확인만 한 시간 쉬고 대표에게 알린다", async () => {
    await setup();
    const f = (async (url: string) => (String(url).endsWith("/api/auth/login") ? json({ token: "t1" }) : json({ items: [] }))) as unknown as typeof fetch;
    await fastSyncTick(db, new Date("2026-11-09T07:00:00Z"), f);
    const st = fastSyncState().rsc;
    expect(st.why).toContain("모양");
    expect(st.next - Date.parse("2026-11-09T07:00:00Z")).toBe(60 * 60_000);
    const n = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(n.some((x) => x.title.includes("작업 보드 모양"))).toBe(true);
  });
});

describe("상품화 빠른 확인", () => {
  it("단계별 건수만 보고, 응답이 달라졌을 때만 주문 상태를 바로 읽는다", async () => {
    let counts: unknown = { requested: 1, reception_completed: 2 };
    const calls: string[] = [];
    const f = (async (url: string) => {
      const u = String(url);
      calls.push(u.replace("https://car-purchase-api.prnd.co.kr/reconditioning", ""));
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return new Response(JSON.stringify({ reconditioning_shop_name: "외관수리" }), { status: 200, headers: { "Content-Type": "application/json", "Set-Cookie": "sessionid=abc; Path=/" } });
      if (u.includes("/reconditioning_orders_counts/")) return json(counts);
      if (u.includes("/reconditioning_orders/?")) return json({ results: [], next: null });
      return json({}, 404);
    }) as unknown as typeof fetch;
    const adv = { id: ids.advisor, roles: ["advisor" as const] };
    const t0 = new Date("2026-11-09T07:00:00Z");
    await techbayRequestCode(db, adv, "010-1234-5678", f);
    await techbayLogin(db, adv, "123456", f, t0);
    // 끝나지 않은 주문이 하나 있음
    await setup();
    calls.length = 0;
    let t = t0.getTime();
    const tick = async () => {
      await fastSyncTick(db, new Date(t), f);
      t += 30_000;
    };
    await tick();
    await tick();
    expect(calls.filter((x) => x.includes("_counts/")).length).toBe(2);
    expect(calls.some((x) => x.includes("/reconditioning_orders/?"))).toBe(false);
    counts = { requested: 2, reception_completed: 2 };
    await tick();
    expect(calls.some((x) => x.includes("/reconditioning_orders/?"))).toBe(true);
    expect(fastSyncState().sp.hits).toBe(1);
  });
});
