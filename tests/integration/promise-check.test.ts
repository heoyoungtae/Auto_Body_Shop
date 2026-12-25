// 약속 점검(대표 2026-12-25): 늘 지켜져야 할 약속에 어긋난 것을 모으고, 새로 생긴 것만 개발자 Q&A 로 자동으로 묻는다(묻는 직원 없음).
// 같은 어긋남은 두 번 묻지 않고, 바로잡히면 닫힌다
import { eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, estimateLine, jobRun, policySetting, promiseFinding, repairOrder, rscLog, staffQuestion, vehicle, workOrder, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { DEFAULT_PROMISE_CFG, loadPromiseCfg, promiseCheckTick, runPromiseCheck, savePromiseCfg, promiseView } from "@/modules/platform/promise-check";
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
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, off: ["wo_open_done"], ask: false }, now);
    expect(await runPromiseCheck(db, now)).toContain("어긋남 0건");
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, ask: false }, now);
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

  it("기다릴 시간·끝난 차 기간은 설정값을 따른다(대표 2026-12-25)", async () => {
    const woId = await setup();
    const t = new Date(now.getTime() - 20 * 60_000);
    await db.update(workStep).set({ startedAt: t, endedAt: t }).where(eq(workStep.workOrderId, woId));
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, openMin: 30, ask: false }, now);
    expect(await runPromiseCheck(db, now)).toContain("어긋남 0건");
    // 끝난 차의 같은 앱 칸 둘: 기간 안이면 나오고, 기간 밖이면 안 나온다
    const [s] = (await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).filter((x) => x.part);
    const { id: _id, ...copy } = s;
    await db.insert(workStep).values({ ...copy, seq: 99 });
    await db.update(workOrder).set({ status: "done", completedAt: new Date(now.getTime() - 10 * 86_400_000) }).where(eq(workOrder.id, woId));
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, days: 9, ask: false }, now);
    expect(await runPromiseCheck(db, now)).toContain("어긋남 0건");
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, ask: false }, now);
    await runPromiseCheck(db, now);
    expect((await promiseView(db)).open.map((f) => f.check)).toContain("app_dup");
  });

  it("관제의 모든 칸은 우리 보드에: 기록에 있는데 보드에 없는 칸만", async () => {
    const woId = await setup();
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    const s = steps.find((x) => x.part && x.process === "paint")!;
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
    const log = (rscId: number, rscTaskId: number, task: string) => ({ kind: "task", rscId, rscVehicleId: 1, plate: "시험", repairOrderId: w.repairOrderId, partId: 7, partName: s.part, rscTaskId, task, event: "assigned", at: now });
    // 관제 번호를 적기 전 지시서: 이름과 작업으로 짝
    await db.insert(rscLog).values(log(1, 101, "조색/도장"));
    const rsc = async () => {
      await runPromiseCheck(db, now, { ask: false });
      return (await promiseView(db)).open.filter((f) => f.check === "rsc_cells");
    };
    expect(await rsc()).toHaveLength(0);
    // 관제 번호로 이은 지시서: 번호가 없는 관제 칸은 어긋남
    await db.update(workStep).set({ rscTaskId: 101 }).where(eq(workStep.id, s.id));
    expect(await rsc()).toHaveLength(0);
    await db.insert(rscLog).values(log(2, 102, "판금"));
    expect((await rsc())[0].detail).toBe(`우리 보드에 없는 관제 칸: ${s.part} 판금`);
  });

  it("도어캐치는 관제에 있는 개수까지 정상(대표 2026-12-25)", async () => {
    const woId = await setup();
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
    const cell = (seq: number) => ({ workOrderId: woId, seq, process: "detach", part: "도어캐치", lineIds: [] });
    await db.insert(workStep).values([cell(91), cell(92)]);
    const dup = async () => {
      await runPromiseCheck(db, now, { ask: false });
      return (await promiseView(db)).open.filter((f) => f.check === "app_dup").length;
    };
    expect(await dup()).toBe(1);
    const log = (partId: number) => ({ kind: "task", rscId: partId, rscVehicleId: 1, plate: "시험", repairOrderId: w.repairOrderId, partId, partName: "도어캐치", rscTaskId: null, task: "탈거", event: "assigned", at: now });
    await db.insert(rscLog).values([log(11), log(12)]);
    expect(await dup()).toBe(0);
    await db.insert(workStep).values(cell(93));
    expect(await dup()).toBe(1);
  });

  it("견적 한 줄은 한 파츠: 차체·세트 줄·지금 칸 그대로 둘 차·끝난 차는 뺀다(대표 2026-12-25)", async () => {
    const woId = await setup();
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, w.estimateId!));
    const cell = (seq: number, part: string) => ({ workOrderId: woId, seq, process: "detach", part, lineIds: [l.id], rscLocal: true });
    const bad = async () => {
      await runPromiseCheck(db, now, { ask: false });
      return (await promiseView(db)).open.filter((f) => f.check === "line_part").map((f) => f.detail);
    };
    await db.delete(workStep).where(eq(workStep.workOrderId, woId));
    await db.insert(workStep).values([cell(91, "차체"), cell(92, "앞범퍼")]);
    expect(await bad()).toEqual([]);
    await db.insert(workStep).values(cell(93, "가니시"));
    expect(await bad()).toEqual([`한 줄이 여러 파츠에 붙음: '${l.name}' → 가니시·앞범퍼`]);
    await db.update(estimateLine).set({ name: "뒷범퍼,리어램프 탈부착" }).where(eq(estimateLine.id, l.id));
    expect(await bad()).toEqual([]);
    await db.update(estimateLine).set({ name: l.name }).where(eq(estimateLine.id, l.id));
    const { loadPartsTask } = await import("@/modules/repair/parts-task-store");
    const cfg = await loadPartsTask(db);
    const [car] = await db.select({ plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, w.repairOrderId));
    const keep = async (list: string[]) => {
      const data = { ...cfg, cellCheck: { ...cfg.cellCheck, keep: list } };
      await db.insert(appConfig).values({ key: "work.parts_task", data }).onConflictDoUpdate({ target: appConfig.key, set: { data } });
    };
    await keep([car.plate!.replace(/\s+/g, "")]);
    expect(await bad()).toEqual([]);
    await keep([]);
    expect(await bad()).toHaveLength(1);
    await db.update(workOrder).set({ status: "done", completedAt: now }).where(eq(workOrder.id, woId));
    expect(await bad()).toEqual([]);
  });

  it("관제 파츠 이름: 화면 이름이 관제 기록과 다르면 화면마다 나오고, 차량전체는 차체와 같게 본다", async () => {
    const woId = await setup();
    const s = (await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).find((x) => x.part)!;
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, woId));
    await db.update(workStep).set({ rscTaskId: 201 }).where(eq(workStep.id, s.id));
    const put = async (step: string, rsc: string) => {
      await db.update(workStep).set({ part: step }).where(eq(workStep.id, s.id));
      await db.delete(rscLog);
      await db.insert(rscLog).values({ kind: "task", rscId: 1, rscVehicleId: 1, plate: "시험", repairOrderId: w.repairOrderId, partId: 7, partName: rsc, rscTaskId: 201, task: "탈거", event: "assigned", at: now });
      await runPromiseCheck(db, now, { ask: false });
      return (await promiseView(db)).open.filter((f) => f.check === "rsc_name").map((f) => f.detail);
    };
    expect(await put("가니시", "가니시")).toEqual([]);
    expect(await put("차량전체", "차량전체")).toEqual([]);
    const bad = await put("앞범퍼", "가니시");
    expect(bad).toHaveLength(1);
    for (const x of ["작업 패널", "보드·태블릿", "인쇄"]) expect(bad[0]).toContain(`관제 '가니시' → ${x} '앞범퍼`);
  });

  it("정한 시각이 지나면 하루 한 번만 돈다", async () => {
    await savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, at: "09:30" }, now);
    const at = (hm: string) => new Date(`2026-11-09T${hm}:00+09:00`);
    expect(await promiseCheckTick(db, at("09:29"))).toBeNull();
    expect((await promiseCheckTick(db, at("09:30")))?.status).toBe("done");
    expect(await promiseCheckTick(db, at("09:31"))).toBeNull();
    expect(await db.select().from(jobRun).where(eq(jobRun.job, "promise_check"))).toHaveLength(1);
  });

  it("잘못된 값은 저장하지 않는다", async () => {
    await expect(savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, at: "" }, now)).rejects.toThrow("시각");
    await expect(savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, days: 0 }, now)).rejects.toThrow("1일");
    await expect(savePromiseCfg(db, owner(), { ...DEFAULT_PROMISE_CFG, openMin: NaN }, now)).rejects.toThrow("1분");
    expect(await loadPromiseCfg(db)).toEqual(DEFAULT_PROMISE_CFG);
  });

  it("대표가 아니면 설정을 못 바꾼다", async () => {
    await expect(savePromiseCfg(db, boss(), DEFAULT_PROMISE_CFG, now)).rejects.toThrow("대표만");
  });
});
