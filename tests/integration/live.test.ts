// 화면 실시간 반영(대표 2026-12-12): 작업 칸이 바뀌면 DB 가 'live' 로 그 수리 건 번호를 알린다(마이그레이션 0126)
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { appConfig, customer, workOrder, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { approvedRepair } from "./flow";
import { seedShop, testDb } from "./db";

it("작업 칸·출고 처리를 바꾸면 그 수리 건 번호로 알림", async () => {
  const db = await testDb();
  const ids = await seedShop(db);
  const now = new Date("2026-11-09T01:00:00Z");
  const { roId } = await approvedRepair(db, ids, now);
  const [wo0] = await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.repairOrderId, roId));
  const woId = wo0?.id ?? (await createWorkOrder(db, { id: ids.manager, roles: ["plant_manager"] }, roId, now)).id;
  const got: string[] = [];
  const client = (db as unknown as { $client: { listen: (c: string, f: (p: string) => void) => Promise<unknown> } }).$client;
  await client.listen("live", (p) => got.push(p));
  const [s] = await db.select({ id: workStep.id }).from(workStep).where(eq(workStep.workOrderId, woId)).limit(1);
  await db.update(workStep).set({ startedAt: now }).where(eq(workStep.id, s.id));
  await new Promise((r) => setTimeout(r, 50));
  expect(got.map((p) => JSON.parse(p))).toContainEqual({ t: "work_step", ro: roId });
});

it("다른 업무 표는 표 이름·줄 번호로 알리고, 시스템 표(app_config)는 알리지 않음", async () => {
  const db = await testDb();
  await seedShop(db);
  const got: string[] = [];
  const client = (db as unknown as { $client: { listen: (c: string, f: (p: string) => void) => Promise<unknown> } }).$client;
  await client.listen("live", (p) => got.push(p));
  const [c] = await db.insert(customer).values({ name: "실시간", phone: "01000000000" } as never).returning({ id: customer.id });
  await db.insert(appConfig).values({ key: "live.test", data: {} });
  await new Promise((r) => setTimeout(r, 50));
  const msgs = got.map((p) => JSON.parse(p));
  expect(msgs.find((m) => m.t === "customer")?.ids).toContain(c.id);
  expect(msgs.some((m) => m.t === "app_config")).toBe(false);
});
