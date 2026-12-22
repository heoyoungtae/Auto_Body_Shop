// 파츠×작업 공정(대표 2026-12-05): 칸 만들기·작업자 잡기·막지 않음·남은 것 모두 끝·검사 건너뛰기·소급·되돌리기·작업 보드
import { inspectorChoices, mayInspect, pendingQcTick, quickInspect } from "@/modules/repair/quick-inspect";
import { saveTablet } from "@/modules/repair/tablet";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import {
  estimateLine,
  policySetting,
  repairOrder,
  repairStatement,
  workOrder,
  workStep,
  workStepBackup,
  workDay,
  notification,
  inspection,
} from "@/db/schema";
import { loadPolicy, type PolicyKey } from "@/modules/platform/policy";
import {
  addStepPhoto,
  claimCells,
  createWorkOrder,
  finishCells,
  finishRest,
  getWorkOrder,
  moveCell,
  reopenCells,
  fixDetachCells,
  assignCells,
  startCells,
  startStep,
  workTodos,
  completeWorkIfDone,
} from "@/modules/repair/work";
import { convertAll, revertAll } from "@/modules/repair/parts-convert";
import { refreshCellStats } from "@/modules/repair/parts-task-store";
import { createWorkplace } from "@/modules/platform/branch";
import {
  chipAction,
  myStartedCells,
  partsBoard,
  pastBoard,
} from "@/modules/repair/parts-board";
import { PROCESSES } from "@/modules/repair/work-rules";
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
const turnOn = (key: PolicyKey) =>
  db
    .insert(policySetting)
    .values({
      key,
      value: 1,
      effectiveFrom: "2000-01-02",
      reason: "시험: 켬",
      changedBy: ids.owner,
    });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const tech2 = () => ({ id: ids.tech2, roles: ["technician" as const] });
const bumper = (names: string[]) => names.some((n) => n.includes("범퍼"));

describe("파츠×작업 공정", () => {
  it("칸으로 만들고, 작업자가 잡고, 차례는 알림만, 같은 작업 여러 칸 한 번에 끝, 공장장 '남은 것 모두 끝'", async () => {
    // 출퇴근 기록이 있는 날만 작업 시간으로 센다(대표 2026-12-18)
    for (const u of [ids.tech1, ids.tech2]) await db.insert(workDay).values({ userId: u, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z"), outAt: new Date("2026-11-09T09:00:00Z") });
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    let w = await getWorkOrder(db, id);
    expect(w.mode).toBe("parts");
    expect(w.steps.every((s) => s.process !== "polish")).toBe(true);
    expect(w.steps.some((s) => s.part === "앞범퍼")).toBe(true);
    expect(w.steps.every((s) => !s.assignee)).toBe(true); // 자동 배정 없음, 작업자가 고름
    expect(
      (await workTodos(db, boss(), now)).filter((t) => t.kind === "assign"),
    ).toHaveLength(0);

    const detach = w.steps.find((s) => s.process === "detach")!;
    const paint = w.steps.find((s) => s.process === "paint")!;
    const r = await claimCells(db, tech(), id, [detach.id], now);
    expect(r.got).toHaveLength(1);
    expect(
      (await claimCells(db, tech2(), id, [detach.id], now)).taken,
    ).toHaveLength(1); // 먼저 잡은 사람이 가짐
    // 차례는 막지 않는다: 탈착이 남아 있어도 도장 시작
    const s = await startCells(db, tech2(), id, [paint.id], now);
    expect(s.started).toBe(1);
    expect(s.before.length).toBeGreaterThan(0);
    // 보드: 칩 동작
    const board = await partsBoard(db, now);
    const car = board.find((c) => c.id === id)!;
    expect(
      chipAction(tech(), car.cells.find((c) => c.id === detach.id)!, car.rsc),
    ).toBe("start");
    expect(
      chipAction(tech2(), car.cells.find((c) => c.id === detach.id)!, car.rsc),
    ).toBe("none");
    expect(
      chipAction(tech2(), car.cells.find((c) => c.id === paint.id)!, car.rsc),
    ).toBe("finish");
    expect(await myStartedCells(db, tech2(), now)).toEqual([
      { woId: id, process: "paint", ids: [paint.id] },
    ]);
    // 도장 끝(사진·자주 검사)
    if (PROCESSES.paint.photo || PROCESSES.color.photo)
      await addStepPhoto(db, tech2(), paint.id, WEBP);
    const checks = ["color", "mask", "paint", "dry"].flatMap((p) =>
      PROCESSES[p as "paint"].checks.map((c) => `${p}|${c}`),
    );
    await finishCells(
      db,
      tech2(),
      id,
      "paint",
      [paint.id],
      { checks, detail: {}, note: "" },
      new Date(now.getTime() + 60 * 60000),
    );
    w = await getWorkOrder(db, id);
    expect(w.steps.find((x) => x.id === paint.id)!.endedAt).toBeTruthy();
    expect(w.steps.find((x) => x.id === paint.id)!.actualMinutes).toBe(60);
    // 남은 것 모두 끝(공장장만)
    await expect(finishRest(db, tech(), id, now)).rejects.toThrow(/공장장/);
    const rest = await finishRest(db, boss(), id, now);
    expect(rest.done).toBe(true);
    const [ro] = await db
      .select({ status: repairOrder.status })
      .from(repairOrder)
      .where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("inspecting"); // 검사 건너뛰기 꺼짐
  });

  it("지난 차량 공정 찾기(대표 2026-12-13): 끝난 지시서만, 차량번호·작업자 낱말로, 보드에서는 빠짐", async () => {
    await turnOn("simple.parts_task");
    const { roId, estimateId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const plate = (await partsBoard(db, now)).find((c) => c.id === id)!.plateNo;
    expect((await pastBoard(db, plate, now)).cars).toHaveLength(0); // 아직 진행 중
    await db.update(workOrder).set({ status: "done", completedAt: now }).where(eq(workOrder.id, id));
    expect((await partsBoard(db, now)).some((c) => c.id === id)).toBe(false);
    const r = await pastBoard(db, plate.slice(-4), now);
    expect(r.cars.map((c) => c.id)).toEqual([id]);
    expect(r.cars[0].doneAt?.getTime()).toBe(now.getTime());
    expect((await pastBoard(db, `${plate.slice(-4)} 앞범퍼`, now)).cars).toHaveLength(1);
    expect((await pastBoard(db, `${plate.slice(-4)} 없는말`, now)).cars).toHaveLength(0);
    expect((await pastBoard(db, "  ", now)).cars).toHaveLength(0);
    // 전화번호: 끝 4자리(가린 번호) · 전체 번호(해시)
    expect((await pastBoard(db, "5678", now)).cars.map((c) => c.id)).toEqual([id]); // 차량번호 12가3456 이 아니라 전화 끝 4자리
    expect((await pastBoard(db, "010-1234-5678", now)).cars.map((c) => c.id)).toEqual([id]);
    expect((await pastBoard(db, "010-1234-0000", now)).cars).toHaveLength(0);
    // 출고일 거르기(대표 2026-12-20): 그날(한국 시각) 인도한 차만, 날짜만 넣어도 찾음
    expect((await pastBoard(db, "", now, null, { out: "2026-12-19" })).cars).toHaveLength(0); // 아직 출고 전
    await db.insert(repairStatement).values({ docNo: "RS-T-1", repairOrderId: roId, estimateId, issuedOn: "2026-12-19", deliveredAt: new Date("2026-12-18T16:30:00Z") }); // 한국 12-19 01:30
    expect((await pastBoard(db, "", now, null, { out: "2026-12-19" })).cars.map((c) => c.id)).toEqual([id]);
    expect((await pastBoard(db, plate.slice(-4), now, null, { out: "2026-12-19" })).cars.map((c) => c.id)).toEqual([id]);
    expect((await pastBoard(db, plate.slice(-4), now, null, { out: "2026-12-18" })).cars).toHaveLength(0);
    expect((await pastBoard(db, "없는말", now, null, { out: "2026-12-19" })).cars).toHaveLength(0);
  });

  it("칸이 다 끝나도 최종 검사·상품화 완료 합격 전(검사 대기)에는 보드에 남고, 공장장이 끝을 되돌릴 수 있다(대표 2026-12-13)", async () => {
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const plate = (await partsBoard(db, now)).find((c) => c.id === id)!.plateNo;
    const all = (await getWorkOrder(db, id)).steps.map((s) => s.id);
    await db.update(workStep).set({ startedAt: now, endedAt: now }).where(eq(workStep.workOrderId, id));
    await completeWorkIfDone(db, { id, docNo: (await getWorkOrder(db, id)).docNo, repairOrderId: roId }, now);
    const car = (await partsBoard(db, now)).find((c) => c.id === id);
    expect(car?.checkWait).toBe(true); // 검사 대기여도 보드에 남음
    expect((await pastBoard(db, plate, now)).cars).toHaveLength(0);
    // 끝낸 사람이 아니면 되돌리지 못함, 끝낸 작업자 본인은 됨(대표 2026-12-13 "끝낸 작업자도")
    await db.update(workStep).set({ endedBy: ids.tech1 }).where(eq(workStep.id, all[1]));
    await expect(reopenCells(db, tech2(), id, [all[1]], now)).rejects.toThrow(/본인/);
    await reopenCells(db, tech(), id, [all[1]], now);
    // 잘못 누른 마지막 끝 되돌리기 → 지시서·수리 건 다시 작업 중
    await reopenCells(db, boss(), id, [all[0]], now);
    const [ro] = await db.select({ s: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.s).toBe("working");
    expect((await partsBoard(db, now)).find((c) => c.id === id)?.checkWait).toBe(false);
    // 합격(출고 대기) 뒤에는 되돌리지 않음
    await db.update(workStep).set({ endedAt: now }).where(eq(workStep.workOrderId, id));
    await completeWorkIfDone(db, { id, docNo: (await getWorkOrder(db, id)).docNo, repairOrderId: roId }, now);
    await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
    expect((await partsBoard(db, now)).some((c) => c.id === id)).toBe(false);
    expect((await pastBoard(db, plate, now)).cars).toHaveLength(1);
    await expect(reopenCells(db, boss(), id, [all[0]], now)).rejects.toThrow(/합격/);
  });

  it("시작하면 작업장이 저절로 정해지고, 담당·공장장은 같은 종류의 다른 작업장으로 바꾼다", async () => {
    await turnOn("simple.parts_task");
    await createWorkplace(db, owner(), { name: "도장룸 #1", kind: "paint", bays: 1, managerId: null, note: "", sortOrder: 1 });
    await createWorkplace(db, owner(), { name: "도장룸 #2", kind: "paint", bays: 1, managerId: null, note: "", sortOrder: 2 });
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    let w = await getWorkOrder(db, id);
    const paint = w.steps.find((s) => s.process === "paint")!;
    await startCells(db, tech2(), id, [paint.id], now);
    w = await getWorkOrder(db, id);
    const cell = w.steps.find((s) => s.id === paint.id)!;
    expect(cell.workplaceId).toBeTruthy();
    expect(cell.wpChoices.length).toBeGreaterThan(1);
    const other = cell.wpChoices.find((x) => x.id !== cell.workplaceId)!;
    await expect(moveCell(db, tech(), id, paint.id, other.id, now)).rejects.toThrow(/담당이나 공장장/);
    expect((await moveCell(db, tech2(), id, paint.id, other.id, now)).changed).toBe(true);
    w = await getWorkOrder(db, id);
    expect(w.steps.find((s) => s.id === paint.id)!.workplaceName).toBe(other.name);
  });

  it("끝은 시작한 칸만, 공장장은 끝을 되돌리고 시작 전 칸 담당을 미정으로 비운다", async () => {
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    let w = await getWorkOrder(db, id);
    const detach = w.steps.filter((s) => s.process === "detach");
    const c = detach[0];
    await expect(
      finishCells(db, tech(), id, "detach", [c.id], { checks: [], detail: {}, note: "" }, now),
    ).rejects.toThrow(/시작하지 않은 칸/);
    await startCells(db, tech(), id, [c.id], now);
    const checks = PROCESSES.detach.checks.map((x) => `detach|${x}`);
    if (PROCESSES.detach.photo) await addStepPhoto(db, tech(), c.id, WEBP);
    await finishCells(db, tech(), id, "detach", [c.id], { checks, detail: {}, note: "" }, new Date(now.getTime() + 30 * 60000));
    await expect(reopenCells(db, tech2(), id, [c.id], now)).rejects.toThrow(/본인/); // 끝낸 사람(tech)·공장장만(대표 2026-12-13)
    expect(await reopenCells(db, boss(), id, [c.id], now)).toHaveLength(1);
    w = await getWorkOrder(db, id);
    const back = w.steps.find((s) => s.id === c.id)!;
    expect(back.endedAt).toBeNull();
    expect(back.startedAt).toBeTruthy();
    // 미정으로: 시작 전 칸만
    const other = w.steps.find((s) => !s.startedAt)!;
    await assignCells(db, boss(), id, [other.id], ids.tech2, now);
    expect(await assignCells(db, boss(), id, [other.id, c.id], "__none", now)).toBe(1);
    w = await getWorkOrder(db, id);
    expect(w.steps.find((s) => s.id === other.id)!.assignee).toBeNull();
    expect(w.steps.find((s) => s.id === c.id)!.assignee).toBe(ids.tech1);
  });

  it("작업 시간은 작업한 사람의 출근~퇴근 안만 잰다(대표 2026-12-06)", async () => {
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const c = w.steps.find((s) => s.process === "detach")!;
    // 11-09 09:00 출근·10:20 퇴근(조퇴), 11-10 09:30 출근(아직 퇴근 전)
    await db.insert(workDay).values([
      { userId: ids.tech1, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z"), outAt: new Date("2026-11-09T01:20:00Z") },
      { userId: ids.tech1, day: "2026-11-10", inAt: new Date("2026-11-10T00:30:00Z") },
    ]);
    await startCells(db, tech(), id, [c.id], now); // 11-09 10:00
    if (PROCESSES.detach.photo) await addStepPhoto(db, tech(), c.id, WEBP);
    const checks = PROCESSES.detach.checks.map((x) => `detach|${x}`);
    await finishCells(db, tech(), id, "detach", [c.id], { checks, detail: {}, note: "" }, new Date("2026-11-10T01:00:00Z"));
    const after = (await getWorkOrder(db, id)).steps.find((s) => s.id === c.id)!;
    expect(after.actualMinutes).toBe(20 + 30);
  });

  it("통계·평가 구분: 파츠 2개 이상이면 차체 탈착·부착은 자동(대표 2026-12-22), 관제만 칸은 공장장이 '실제로 뗌'(대표 2026-12-07)", async () => {
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    let w = await getWorkOrder(db, id);
    const bodyDetach = w.steps.find((s) => s.part === "차체" && s.process === "detach");
    expect(bodyDetach?.stat ?? null).toBe("follow");
    // 관제가 붙인 탈착인데 그 칸 견적 줄에 탈부착이 없다고 꾸밈
    const c = w.steps.find((s) => s.part !== "차체" && s.process === "detach")!;
    await db.update(estimateLine).set({ approved: false }).where(inArray(estimateLine.id, c.lineIds));
    const paintLine = w.steps.find((s) => s.process === "paint" && s.part === c.part)!.lineIds.filter((x) => !c.lineIds.includes(x));
    await db.update(workStep).set({ rscTaskId: 9, lineIds: paintLine.length ? paintLine : [] }).where(eq(workStep.id, c.id));
    expect(await refreshCellStats(db, id)).toBeGreaterThan(0);
    w = await getWorkOrder(db, id);
    expect(w.steps.find((s) => s.id === c.id)!.stat).toBe("rsc_only");
    await expect(fixDetachCells(db, tech(), id, [c.id], true, now)).rejects.toThrow(/공장장/);
    expect(await fixDetachCells(db, boss(), id, [c.id], true, now)).toHaveLength(1);
    w = await getWorkOrder(db, id);
    const fixed = w.steps.find((s) => s.id === c.id)!;
    expect(fixed.stat).toBeNull();
    expect(fixed.statFixed).toBe(true);
    const ns = await db.select().from(notification);
    expect(ns.some((n) => n.title.includes("견적에 탈부착이 빠졌습니다"))).toBe(true);
  });

  it("차체 탈거·장착 자동(대표 2026-12-22): 누르지 못하고, 다른 파츠 탈거 시작·끝·되돌리기를 따라감", async () => {
    await turnOn("simple.parts_task");
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    const w = await getWorkOrder(db, id);
    const body = w.steps.find((s) => s.part === "차체" && s.process === "detach")!;
    const others = w.steps.filter((s) => s.part !== "차체" && s.part && s.process === "detach");
    expect(body.stat).toBe("follow");
    expect(others.length).toBeGreaterThan(0);
    await expect(startCells(db, tech(), id, [body.id], now)).rejects.toThrow(/저절로 채웁니다/);
    const t1 = new Date(now.getTime() + 60_000);
    await startCells(db, tech(), id, others.map((c) => c.id), t1);
    const get = async () => (await db.select().from(workStep).where(eq(workStep.id, body.id)))[0];
    let b = await get();
    expect(b.startedAt?.getTime()).toBe(t1.getTime());
    expect(b.startedBy).toBe(ids.tech1);
    expect(b.endedAt).toBeNull();
    const checks = PROCESSES.detach.checks.map((x) => `detach|${x}`);
    if (PROCESSES.detach.photo) for (const c of others) await addStepPhoto(db, tech(), c.id, WEBP);
    const t2 = new Date(now.getTime() + 30 * 60_000);
    await finishCells(db, tech(), id, "detach", others.map((c) => c.id), { checks, detail: {}, note: "" }, t2);
    b = await get();
    expect(b.endedAt?.getTime()).toBe(t2.getTime());
    expect(b.endedBy).toBe(ids.tech1);
    await expect(reopenCells(db, boss(), id, [body.id], t2)).rejects.toThrow(/자동 칸은 되돌리지 않습니다/);
    // 근거 칸 끝 되돌리기 → 차체 칸도 다시 작업 중
    await reopenCells(db, boss(), id, [others[0].id], t2);
    b = await get();
    expect(b.endedAt).toBeNull();
    expect(b.startedAt?.getTime()).toBe(t1.getTime());
  });

  it("최종 검사(대표 2026-12-11): 작업이 끝나면 검사 대기, 고른 검사자로 한 번에 합격 · 칸이 남았으면 맡겨 두었다가 끝날 때 합격", async () => {
    await turnOn("simple.parts_task");
    const st = async (roId: string) => (await db.select({ status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId)))[0].status;
    // 1) 작업 다 끝 → 검사 대기 → 최종 검사 합격 → 출고 대기
    const a = await approvedRepair(db, ids, now, bumper);
    const wa = await createWorkOrder(db, boss(), a.roId, now);
    await finishRest(db, boss(), wa.id, now);
    expect(await st(a.roId)).toBe("inspecting");
    expect(await quickInspect(db, boss(), a.roId, ids.manager, "report", now)).toBe("passed");
    expect(await st(a.roId)).toBe("ready");
    const [ins] = await db.select().from(inspection).where(eq(inspection.repairOrderId, a.roId));
    expect(ins.result).toBe("pass");
    expect(ins.inspector).toBe(ids.manager);
    // 2) 칸이 남았으면 맡겨 두고, 마지막 칸이 끝나는 때 합격
    const b = await approvedRepair(db, ids, now, bumper);
    const wb = await createWorkOrder(db, boss(), b.roId, now);
    expect(await quickInspect(db, boss(), b.roId, ids.manager, "sp", now)).toBe("pending");
    expect(await st(b.roId)).toBe("working");
    await finishRest(db, boss(), wb.id, now);
    expect(await st(b.roId)).toBe("ready");
    // 3) 기술자는 못 누름, 보험 차는 정식 검사로
    const c = await approvedRepair(db, ids, now, bumper);
    await expect(quickInspect(db, tech(), c.roId, ids.manager, "report", now)).rejects.toThrow(/품질 담당·공장장·대표/);
    // 3-1) '상품화 완료 누르기'에 ＋로 더한 기술자는 최종 검사자 목록에도 오르고 누를 수 있다(대표 2026-12-12)
    expect((await inspectorChoices(db)).some((u) => u.id === ids.tech1)).toBe(false);
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spCompleteUsers: [ids.tech1] });
    expect((await inspectorChoices(db)).some((u) => u.id === ids.tech1)).toBe(true);
    expect(await mayInspect(db, tech())).toBe(true);
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spCompleteUsers: [] });
    await db.update(repairOrder).set({ insurance: "own" }).where(eq(repairOrder.id, c.roId));
    await expect(quickInspect(db, boss(), c.roId, ids.manager, "report", now)).rejects.toThrow(/정식 최종 검사/);
    // 4) 맡긴 뒤 남은 칸을 관제가 저절로(출고 자동 완료, 작업자 없음) 닫아도 바로 합격(대표 2026-12-22 관제 먼저 출고 원칙, 예전 점검 ⑭ 보류 없앰)
    const d = await approvedRepair(db, ids, now, bumper);
    const wd = await createWorkOrder(db, boss(), d.roId, now);
    expect(await quickInspect(db, boss(), d.roId, ids.manager, "sp", now)).toBe("pending");
    const later = new Date(now.getTime() + 60_000);
    await db.update(workStep).set({ startedAt: later, endedAt: later, rscAuto: true }).where(eq(workStep.workOrderId, wd.id));
    await completeWorkIfDone(db, { id: wd.id, docNo: (await db.select({ n: workOrder.docNo }).from(workOrder).where(eq(workOrder.id, wd.id)))[0].n, repairOrderId: d.roId }, later);
    expect(await st(d.roId)).toBe("ready");
    expect((await db.select().from(notification)).some((n) => n.userId === ids.manager && n.title.includes("관제가 작업자 없이 닫았습니다"))).toBe(false);
    // 5) 맡겨 둔 검사가 정한 시간(처음 2시간) 넘게 기다리면 검사자·공장장에게 한 번 알림(점검 ⑮)
    const e = await approvedRepair(db, ids, now, bumper);
    await createWorkOrder(db, boss(), e.roId, now);
    expect(await quickInspect(db, boss(), e.roId, ids.manager, "sp", now)).toBe("pending");
    expect(await pendingQcTick(db, new Date(now.getTime() + 60 * 60_000))).toBe(0);
    expect(await pendingQcTick(db, new Date(now.getTime() + 3 * 3600_000))).toBe(1);
    expect((await db.select().from(notification)).some((n) => n.userId === ids.manager && n.title.includes("최종 검사 대기 2시간 넘음"))).toBe(true);
  });

  it("예전 방식 지시서를 소급하면 진행 중 기록은 새 칸으로 옮기고 백업, 되돌리면 그대로 돌아온다", async () => {
    const { roId } = await approvedRepair(db, ids, now, bumper);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    let w = await getWorkOrder(db, id);
    expect(w.mode).toBe("steps");
    const before = await db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, id));
    const detach = w.steps.find((s) => s.process === "detach")!;
    await db
      .update(workStep)
      .set({ assignee: ids.tech1 })
      .where(eq(workStep.workOrderId, id));
    await startStep(db, tech(), detach.id, now);
    await expect(convertAll(db, tech())).rejects.toThrow(/대표/);
    expect((await convertAll(db, owner(), 1000, now)).n).toBe(1);
    w = await getWorkOrder(db, id);
    expect(w.mode).toBe("parts");
    const cells = w.steps.filter((s) => s.process === "detach");
    expect(cells.length).toBeGreaterThan(0);
    expect(
      cells.every((c) => c.startedAt && !c.endedAt && c.assignee === ids.tech1),
    ).toBe(true); // 진행 중 기록 그대로
    expect(w.steps.every((s) => s.process !== "polish")).toBe(true);
    expect(await db.select().from(workStepBackup)).toHaveLength(1);
    // 두 번 소급해도 그대로
    expect((await convertAll(db, owner(), 1000, now)).n).toBe(0);
    // 되돌리기: 옛 공정 줄 그대로, 파츠×작업 끔
    expect(await revertAll(db, owner(), now)).toBe(1);
    const back = await db
      .select()
      .from(workStep)
      .where(eq(workStep.workOrderId, id));
    expect(back.map((x) => x.id).sort()).toEqual(
      before.map((x) => x.id).sort(),
    );
    expect(back.find((x) => x.id === detach.id)!.startedAt).toBeTruthy();
    const [wo] = await db
      .select({ mode: workOrder.mode })
      .from(workOrder)
      .where(eq(workOrder.id, id));
    expect(wo.mode).toBe("steps");
    expect((await loadPolicy(db))["simple.parts_task"]).toBe(0);
    expect(await db.select().from(workStepBackup)).toHaveLength(0);
  });
});
