// 변경 견적 잇기 = 공정 칸 확인과 같은 계획(대표 2026-12-22 07구0708 "이어 붙이려면 근거가 있어야"):
// 이름만 같은 다른 기타 부품 관제 칸에 새 부품 줄을 붙이지 않고, 우리 파츠 기타 부품에 탈거·부품·장착 앱에만 칸을 만든다.
// 관제 기타 부품 작업이 새로 생겨도 요청이 다르면 앱에만 칸과 짝짓지 않는다(대표 "같은 요청이면 합치고 다르면 새로")
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, policySetting, portalOrder, repairOrder, roDamage, vehicle, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { getEstimate, issueEstimate, removeLine, reviewEstimate, reviseEstimate, saveLine, submitEstimate } from "@/modules/repair/estimate";
import { approveInStore } from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { rscSettings } from "@/modules/partner/rsc-service";
import { rscSyncRo } from "@/modules/partner/rsc-follow";
import { takeRscSync } from "@/modules/partner/rsc-sync-queue";
import { approvedRepair, PNG } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

const task = (id: number, name: string) => ({ id, task_type: { name }, status: "대기", started_at: null, work_started_at: null, completed_at: null, workspace_location: null });
type Part = { id: number; part_type: { name: string }; assigned_tasks: ReturnType<typeof task>[] };
const base: Part[] = [
  { id: 9, part_type: { name: "앞범퍼" }, assigned_tasks: [task(100, "탈착"), task(101, "부품"), task(102, "조색/도장"), task(103, "부착")] },
  { id: 10, part_type: { name: "차체" }, assigned_tasks: [task(110, "탈착"), task(111, "판금"), task(112, "샌딩"), task(113, "조색/도장"), task(114, "부착")] },
  { id: 11, part_type: { name: "기타 부품" }, assigned_tasks: [task(120, "탈착"), task(121, "부착")] },
];
const detail = (plate: string, extra: Part[] = []) => ({
  id: 501,
  car_number: plate,
  status: "작업중",
  created_at: "2026-11-08T23:00:00",
  parts: [...base, ...extra],
  // 관제는 작업마다 기록이 있다(운영 열린 지시서 관제 칸 128개 모두 기록 있음 확인) → 우리 rsc_log 가 관제 파츠를 안다
  task_events: [...base, ...extra].flatMap((p) => p.assigned_tasks.map((t) => ({ id: t.id, assigned_task_id: t.id, task_name: t.task_type.name, event_type: "created", recorded_by: "auto:system", recorded_at: "2026-11-09T00:30:00" }))),
  movement_events: [],
});

async function setup() {
  await db.insert(policySetting).values({ key: "simple.parts_task", value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
  const { roId, estimateId } = await approvedRepair(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
  await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo });
  await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
  const wo = await createWorkOrder(db, boss(), roId, now);
  await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
  takeRscSync();
  let d = detail(v.plateNo);
  const f = (async (url: string) => {
    const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
    if (u === "/api/auth/login") return json({ token: "t1" });
    if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 501, car_number: v.plateNo } }], next_cursor: null });
    if (u.startsWith("/api/vehicles/501")) return json(d);
    return json({}, 404);
  }) as unknown as typeof fetch;
  await rscSyncRo(db, roId, now, f, true);
  return { roId, estimateId, woId: wo.id, f, setDetail: (x: ReturnType<typeof detail>) => (d = x), plate: v.plateNo };
}

/** 변경 견적: 운전석 앞도어(진단 2번)에 엠블럼 부품 줄만 더해 승인 */
async function addEmblem(roId: string, estimateId: string) {
  const [door] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).then((r) => r.filter((x) => x.part === "l_f_door"));
  const r = await reviseEstimate(db, advisor(), estimateId, now);
  await saveLine(db, advisor(), r.id, { payer: "general", category: "part", name: "운전석 앞도어 엠블럼", partCode: "A", partNo: "", qty: 1, unitWon: 7_500, laborMinutes: null, laborWon: null, note: "", autoItem: true, damageId: door.id }, now);
  await submitEstimate(db, advisor(), r.id, now);
  await reviewEstimate(db, boss(), r.id, true, "", now);
  await issueEstimate(db, advisor(), r.id, now);
  const e = await getEstimate(db, r.id);
  await approveInStore(db, advisor(), r.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
  return e.lines.find((l) => l.name === "운전석 앞도어 엠블럼")!.id;
}

describe("변경 견적 잇기 = 공정 칸 확인과 같은 계획(07구0708)", () => {
  it("이름만 같은 관제 기타 부품 칸에 붙이지 않고 우리 기타 부품 탈거·장착을 앱에만으로 만든다", async () => {
    const { roId, estimateId, woId } = await setup();
    const before = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    expect(before.filter((s) => s.part === "기타 부품" && s.rscTaskId != null).length).toBe(2);
    const emblem = await addEmblem(roId, estimateId);
    const cells = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    // 우리 기타 부품(앰블럼): 탈거·부품·장착 모두 앱에만 칸. 예전 잇기는 이름이 같은 관제 기타 부품 칸에 붙여 부품 칸만 생겼다
    const own = cells.filter((s) => s.lineIds.includes(emblem) && s.part === "기타 부품" && s.rscTaskId == null);
    expect(own.map((s) => s.process).sort()).toEqual(["assemble", "detach", "parts"]);
    expect(own.every((s) => s.rscLocal)).toBe(true);
    // 이 칸들로 공정 칸 확인의 '견적엔 있는데 칸이 없음'이 없다
    const { missingRuleCells } = await import("@/modules/repair/parts-task-store");
    const car = (await missingRuleCells(db, now)).find((c) => c.woId === woId);
    expect((car?.cells ?? []).map((c) => `${c.part} ${c.process}`)).toEqual([]);
  });

  it("지금 칸 그대로 둘 차는 공정 칸 확인이 보지 않는다(대표 2026-12-24 88어1294)", async () => {
    const { roId, estimateId, woId, plate } = await setup();
    const emblem = await addEmblem(roId, estimateId);
    await db.delete(workStep).where(eq(workStep.workOrderId, woId)).execute();
    const { missingRuleCells, loadPartsTask } = await import("@/modules/repair/parts-task-store");
    expect((await missingRuleCells(db, now)).find((c) => c.woId === woId)?.cells.some((c) => c.lineIds.includes(emblem))).toBe(true);
    const cfg = await loadPartsTask(db);
    const data = { ...cfg, cellCheck: { ...cfg.cellCheck, keep: [plate.replace(/\s+/g, "")] } };
    await db.insert(appConfig).values({ key: "work.parts_task", data }).onConflictDoUpdate({ target: appConfig.key, set: { data } });
    expect((await missingRuleCells(db, now)).find((c) => c.woId === woId)).toBeUndefined();
  });

  it("관제에 기타 부품 작업이 새로 생겨도 요청이 다르면 앱에만 칸과 짝짓지 않는다", async () => {
    const { roId, estimateId, woId, f, setDetail, plate } = await setup();
    const emblem = await addEmblem(roId, estimateId);
    takeRscSync();
    await rscSyncRo(db, roId, now, f, true);
    // 관제가 다른 기타 부품(요청 없음)에 탈착·부착을 새로 만듦
    setDetail(detail(plate, [{ id: 12, part_type: { name: "기타 부품" }, assigned_tasks: [task(130, "탈착"), task(131, "부착")] }]));
    await rscSyncRo(db, roId, new Date(now.getTime() + 60_000), f, true);
    const cells = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    const own = cells.filter((s) => s.lineIds.includes(emblem) && s.part === "기타 부품" && s.process !== "parts" && s.rscTaskId == null);
    expect(own.map((s) => [s.process, s.rscTaskId, s.rscLocal]).sort()).toEqual([["assemble", null, true], ["detach", null, true]]);
    // 새 관제 작업은 따로 칸이 생김
    expect(cells.filter((s) => s.rscTaskId === 130 || s.rscTaskId === 131).length).toBe(2);
  });

  it("견적에서 빠진 앱에만 칸은 시작·끝났어도 지우고 관제 칸은 둔다(대표 2026-12-24 335부1065)", async () => {
    const { roId, estimateId, woId } = await setup();
    const emblem = await addEmblem(roId, estimateId);
    const own = (await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).filter((s) => s.lineIds.includes(emblem) && s.rscTaskId == null);
    const det = own.find((s) => s.process === "detach")!;
    await db.update(workStep).set({ startedAt: now, endedAt: now, actualMinutes: 0 }).where(eq(workStep.id, det.id));
    const rscBefore = (await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).filter((s) => s.rscTaskId != null).length;
    // 변경 견적에서 엠블럼 줄을 뺌
    const [cur] = await db.select({ id: workStep.workOrderId }).from(workStep).where(eq(workStep.id, det.id));
    expect(cur).toBeTruthy();
    const prev = (await getEstimate(db, (await db.query.workOrder.findFirst({ where: (w, { eq: e }) => e(w.id, woId) }))!.estimateId!));
    const r = await reviseEstimate(db, advisor(), prev.id, now);
    const e0 = await getEstimate(db, r.id);
    await removeLine(db, advisor(), r.id, e0.lines.find((l) => l.name === "운전석 앞도어 엠블럼")!.id);
    await submitEstimate(db, advisor(), r.id, now);
    await reviewEstimate(db, boss(), r.id, true, "", now);
    await issueEstimate(db, advisor(), r.id, now);
    const e = await getEstimate(db, r.id);
    await approveInStore(db, advisor(), r.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    const after = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    expect(after.some((s) => s.id === det.id)).toBe(false);
    expect(after.filter((s) => s.rscTaskId != null).length).toBe(rscBefore);
  });
});
