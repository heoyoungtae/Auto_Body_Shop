// 약속 점검(대표 2026-12-25): 늘 지켜져야 할 약속에 어긋난 것을 모으고, 새로 생긴 것만 개발자 Q&A 로 자동으로 묻는다(묻는 직원 없음).
// 같은 어긋남은 두 번 묻지 않고, 바로잡히면 닫힌다
import { eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting, promiseFinding, staffQuestion, workOrder, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { runPromiseCheck, savePromiseCfg, promiseView } from "@/modules/platform/promise-check";
import { claudeInbox, listQuestions } from "@/modules/staff/qna";
import { approvedRepair } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

async function setup() {
  await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
  const { roId } = await approvedRepair(db, ids, now);
  const wo = await createWorkOrder(db, boss(), roId, now);
  return wo.id as string;
}

describe("약속 점검", () => {
  it("어긋남이 없으면 묻지 않는다", async () => {
    await setup();
    const msg = await runPromiseCheck(db, now);
    expect(msg).toContain("어긋남 0건");
    expect(await db.select().from(staffQuestion)).toHaveLength(0);
  });

  it("같은 앱 칸 둘·다 끝났는데 열린 지시서 → 개발자 Q&A 한 번, 바로잡히면 닫힘", async () => {
    const woId = await setup();
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    const s = steps.find((x) => x.part && x.rscTaskId == null)!;
    expect(s).toBeTruthy();
    const { id: _id, ...copy } = s;
    const [dup] = await db.insert(workStep).values({ ...copy, seq: 99 }).returning();
    const ended = new Date(now.getTime() - 3 * 3_600_000);
    await db.update(workStep).set({ startedAt: ended, endedAt: ended }).where(eq(workStep.workOrderId, woId));

    const msg = await runPromiseCheck(db, now);
    expect(msg).toMatch(/새로 2/);
    const qs = await db.select().from(staffQuestion);
    expect(qs).toHaveLength(1);
    expect(qs[0].askerId).toBeNull();
    expect(qs[0].topic).toBe("자동 점검");
    expect(qs[0].body).toContain("같은 파츠·같은 작업");
    expect(qs[0].body).toContain("칸이 다 끝난 작업 지시서");
    // 직원 목록에는 안 보이고 Claude 창구에만
    expect(await listQuestions(db, owner(), "mine")).toHaveLength(0);
    const inbox = await claudeInbox(db, { label: "시험" }, now);
    expect(inbox.waiting.map((q) => q.auto)).toEqual([true]);
    expect(inbox.waiting[0].asker.name).toBe("앱 자동 점검");

    // 같은 것은 다시 묻지 않는다
    await runPromiseCheck(db, new Date(now.getTime() + 86_400_000));
    expect(await db.select().from(staffQuestion)).toHaveLength(1);

    // 바로잡으면 닫힌다
    await db.delete(workStep).where(eq(workStep.id, dup.id));
    await db.update(workOrder).set({ status: "done", completedAt: now }).where(eq(workOrder.id, woId));
    const msg2 = await runPromiseCheck(db, new Date(now.getTime() + 2 * 86_400_000));
    expect(msg2).toMatch(/닫힘 2/);
    expect(await db.select().from(promiseFinding).where(isNull(promiseFinding.resolvedAt))).toHaveLength(0);
  });

  it("끈 약속은 보지 않고, 묻기를 끄면 모으기만 한다", async () => {
    const woId = await setup();
    const ended = new Date(now.getTime() - 3 * 3_600_000);
    await db.update(workStep).set({ startedAt: ended, endedAt: ended }).where(eq(workStep.workOrderId, woId));
    await savePromiseCfg(db, owner(), { off: ["wo_open_done"], ask: false }, now);
    expect(await runPromiseCheck(db, now)).toContain("어긋남 0건");
    await savePromiseCfg(db, owner(), { off: [], ask: false }, now);
    expect(await runPromiseCheck(db, now)).toMatch(/새로 1/);
    expect(await db.select().from(staffQuestion)).toHaveLength(0);
    const v = await promiseView(db);
    expect(v.open).toHaveLength(1);
    expect(v.promises.find((p) => p.key === "wo_open_done")?.open).toBe(1);
  });

  it("칸이 다 끝난 지시서는 10분이 지나도 열려 있으면 어긋남(대표 2026-12-25)", async () => {
    const woId = await setup();
    const endAt = async (min: number) => {
      const t = new Date(now.getTime() - min * 60_000);
      await db.update(workStep).set({ startedAt: t, endedAt: t }).where(eq(workStep.workOrderId, woId));
    };
    await endAt(9);
    expect(await runPromiseCheck(db, now)).toContain("어긋남 0건");
    await endAt(10);
    expect(await runPromiseCheck(db, now)).toMatch(/새로 1/);
    expect((await promiseView(db)).open[0].check).toBe("wo_open_done");
  });

  it("대표가 아니면 설정을 못 바꾼다", async () => {
    await expect(savePromiseCfg(db, boss(), { off: [], ask: true }, now)).rejects.toThrow("대표만");
  });
});
