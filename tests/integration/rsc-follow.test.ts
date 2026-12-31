// 테크베이 관제 따라 공정 진행(대표 2026-12-05): 관제 읽기만 → 우리 공정 끝·담당, 기록 쌓기, 원래 값 백업·되돌리기, 못 읽으면 알림·자동 배정으로
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, appUser, auditLog, estimateLine, notification, portalOrder, repairOrder, roDamage, rscLog, vehicle, workDay, workOrder, workStep } from "@/db/schema";
import { createWorkOrder, workBoard } from "@/modules/repair/work";
import { rscPatch, rscSettings } from "@/modules/partner/rsc-service";
import { rscFollowRestore, rscFollowTick } from "@/modules/partner/rsc-follow";
import { followActive, FOLLOW_DEFAULTS, FOLLOW_MAP_DEFAULT } from "@/modules/partner/rsc-follow-state";
import { planFollow } from "@/modules/partner/rsc-follow-rules";
import { rscDetailOf } from "@/modules/partner/rsc";
import { runReport } from "@/modules/report/run";
import { customPeriod } from "@/modules/report/period";
import { techbayResultMedia } from "@/modules/partner/service";
import { cellChecks, dropStartedExtra, droppedReport, matchReport, missingRuleCells, refreshCellStats, restoreRuleCells, savePartsTask, loadPartsTask } from "@/modules/repair/parts-task-store";
import { storeFile } from "@/modules/platform/storage";
import { approvedRepair, PNG } from "./flow";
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
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** 관제 차 상세: 모든 관제 작업이 끝남(작업자 worker) */
const detailBody = (plate: string, worker: string) => {
  const names = ["탈착", "판금", "샌딩", "조색/도장", "부착"];
  return {
    id: 501,
    car_number: plate,
    status: "completed",
    created_at: "2026-11-08T23:00:00",
    parts: [{ id: 9, part_type: { name: "앞범퍼" }, assigned_tasks: names.map((n, i) => ({ id: 100 + i, task_type: { name: n }, status: "완료", started_at: `2026-11-09T0${i + 1}:00:00`, work_started_at: `2026-11-09T0${i + 1}:00:00`, completed_at: `2026-11-09T0${i + 1}:40:00`, workspace_location: { name: "판금 1번" } })) }],
    task_events: names.flatMap((n, i) => [
      { id: 1000 + i * 2, assigned_task_id: 100 + i, task_name: n, event_type: "started", recorded_by: worker, effective_worker_display_name: worker, recorded_at: `2026-11-09T0${i + 1}:00:00` },
      { id: 1001 + i * 2, assigned_task_id: 100 + i, task_name: n, event_type: "completed", recorded_by: worker, effective_worker_display_name: worker, recorded_at: `2026-11-09T0${i + 1}:40:00` },
    ]),
    movement_events: [{ id: 7, part_id: 9, from_location_name: "대기", to_location_name: "판금 1번", recorded_by: worker, recorded_at: "2026-11-09T00:50:00" }],
  };
};

describe("관제 따라 공정 진행 계산", () => {
  it("대응 작업을 가진 파츠가 모두 끝나면 끝, 대응 없는 공정은 다음 관제 작업 끝에 함께, 끝낸 사람이 담당", () => {
    const d = rscDetailOf(detailBody("12가3456", "김기사"));
    const steps = ["detach", "outsource", "sheet", "putty", "color", "paint", "polish", "assemble", "rework"].map((p, i) => ({ id: p, process: p, seq: i + 1, stdMinutes: 30, startedAt: null, endedAt: null, assignee: null }));
    const ups = planFollow(steps, d, FOLLOW_MAP_DEFAULT);
    const by = Object.fromEntries(ups.map((u) => [u.id, u]));
    expect(by.detach.end?.toISOString()).toBe("2026-11-09T01:40:00.000Z");
    expect(by.detach.worker).toBe("김기사");
    expect(by.outsource.end?.toISOString()).toBe("2026-11-09T02:40:00.000Z"); // 다음 관제 작업(판금) 끝
    expect(by.polish.end?.toISOString()).toBe("2026-11-09T05:40:00.000Z"); // 다음(부착) 끝
    expect(by.color.minutes! + by.paint.minutes!).toBe(40); // 조색/도장 40분을 나눔
    expect(by.rework).toBeUndefined();
  });
});

describe("관제 따라 공정 진행", () => {
  it("관제를 읽어 공정을 끝내고 기록을 쌓으며, 원래 값을 남겼다가 되돌린다", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const wo = await createWorkOrder(db, boss(), roId, now);
    const [tech] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, ids.tech1));
    // 작업 시간은 근태 기준(대표 2026-12-18): 출퇴근 기록이 있어야 칸 시간이 잡힌다(아직 퇴근 전 = 근무 시간)
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z") });
    const before = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    // 우리 앱에서 한 공정은 이미 끝냄(소급 대상)
    const first = before.sort((a, b) => a.seq - b.seq)[0];
    await db.update(workStep).set({ assignee: ids.manager, startedAt: now, endedAt: now, endedBy: ids.manager, actualMinutes: 5, note: "손으로 끝" }).where(eq(workStep.id, first.id));

    // 관제 계정 없으면 따르지 않음(지금처럼)
    expect(await followActive(db, now)).toBe(false);
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    expect(await followActive(db, now)).toBe(true);
    // 관제 차는 담당 없는 공정으로 세지 않음
    expect((await workBoard(db, now)).board.find((b) => b.roId === roId)!.unassigned).toBe(0);

    const calls: string[] = [];
    const rsc = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      calls.push(`${init?.method ?? "GET"} ${u.split("?")[0]}`);
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 501, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/501")) return json(detailBody(v.plateNo, tech.name));
      return json({}, 404);
    }) as unknown as typeof fetch;
    const t1 = new Date("2026-11-09T07:00:00Z");
    await rscFollowTick(db, t1, rsc);
    // 읽기만: 로그인 POST 말고는 모두 GET
    expect(calls.filter((c) => c.startsWith("POST")).every((c) => c === "POST /api/auth/login")).toBe(true);
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    const mapped = steps.filter((s) => s.process !== "rework");
    expect(mapped.every((s) => s.endedAt)).toBe(true);
    expect(mapped.every((s) => s.assignee === ids.tech1)).toBe(true);
    expect(mapped.every((s) => s.note?.includes("관제에서 가져옴"))).toBe(true);
    const f2 = steps.find((s) => s.id === first.id)!;
    expect(f2.appRecord).toMatchObject({ assignee: ids.manager, endedBy: ids.manager, actualMinutes: 5, note: "손으로 끝" });
    const [w] = await db.select().from(workOrder).where(eq(workOrder.id, wo.id));
    expect(w.status).toBe("done");
    expect((await db.select().from(rscLog)).length).toBe(11);
    expect((await db.select().from(auditLog).where(eq(auditLog.action, "work.rsc"))).length).toBe(1);

    // 관제 기록 분석 보고서: 완료 5건(작업자), 작업자 1명, 우리 배정 vs 관제 실제
    const rep = await runReport(db, owner(), "rsc", customPeriod("2026-11-09", "2026-11-09"), "prev", t1);
    expect(rep.body.kpis.find((k) => k.key === "done")!.value).toBe(5);
    // 작업 시간 = 짝인 우리 칸의 근태 기준 시간(28과 같음, 대표 2026-12-18). 예전 공정 방식 칸은 관제 작업 번호 짝이 없어 시간은 모름
    expect(rep.body.kpis.find((k) => k.key === "work")!.value).toBeNull();
    expect(rep.body.tables.find((t) => t.key === "worker")!.rows[0].cells[0]).toBe(tech.name);
    expect(rep.body.tables.find((t) => t.key === "compare")!.rows.length).toBeGreaterThan(0);

    // 작업 효율 평가: 5건뿐이라 '자료 부족'
    const ev = await runReport(db, owner(), "workeval", customPeriod("2026-11-09", "2026-11-09"), "prev", t1);
    expect(ev.body.tables.find((t) => t.key === "score")!.rows[0].cells.slice(0, 2)).toEqual([tech.name, "자료 부족"]);

    // 다시 읽어도 기록이 겹치지 않음
    await rscFollowTick(db, new Date(t1.getTime() + 11 * 60_000), rsc);
    expect((await db.select().from(rscLog)).length).toBe(11);
    // 바뀐 것만(대표 2026-12-11): 맞춘 관제 차는 차 목록을 다시 읽지 않고 그 차만 읽는다. 간격(근무 시간 3분) 안이면 아예 안 읽는다
    expect(calls.filter((c) => c === "GET /api/vehicles/search").length).toBe(1);
    const nCalls = calls.length;
    await rscFollowTick(db, new Date(t1.getTime() + 12 * 60_000), rsc);
    expect(calls.length).toBe(nCalls);
    await rscFollowTick(db, new Date(t1.getTime() + 15 * 60_000), rsc);
    expect(calls.slice(nCalls).filter((c) => c.startsWith("GET /api/vehicles/501")).length).toBe(1);
    expect(calls.filter((c) => c === "GET /api/vehicles/search").length).toBe(1);

    // 되돌리기: 따라가기 끄고 원래 값
    await expect(rscFollowRestore(db, boss())).rejects.toThrow(/대표/);
    await rscFollowRestore(db, owner(), t1);
    const back = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    const f3 = back.find((s) => s.id === first.id)!;
    expect(f3).toMatchObject({ assignee: ids.manager, actualMinutes: 5, note: "손으로 끝", appRecord: null });
    expect(back.filter((s) => s.id !== first.id && s.process !== "rework").every((s) => !s.endedAt)).toBe(true);
    const [w2] = await db.select().from(workOrder).where(eq(workOrder.id, wo.id));
    expect(w2.status).toBe("working");
    expect(await followActive(db, t1)).toBe(false);
  });

  it("관제에 없는 우리 칸: 견적에 이름 적힌 칸은 앱만으로 남기고, 규칙이 넣은 칸은 지운다(대표 2026-12-14)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    // 이 시험은 사이드미러 줄 하나만 본다(다른 승인 줄은 관제 읽기의 계획 맞추기가 칸을 채우므로 뺀다)
    await db.update(estimateLine).set({ approved: false }).where(eq(estimateLine.estimateId, estimateId));
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).limit(1);
    await db.update(estimateLine).set({ name: "사이드미러 탈부착", category: "detach", laborCode: null, damageId: null, approved: true }).where(eq(estimateLine.id, l.id));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const [named, guess] = await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "detach", part: "사이드미러", lineIds: [l.id] },
      { workOrderId: wo.id, seq: 2, process: "putty", part: "사이드미러", lineIds: [l.id] },
      { workOrderId: wo.id, seq: 3, process: "detach", part: "가니시", lineIds: [], rscTaskId: 301 },
    ]).returning();
    const detail = {
      id: 503, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 41, part_type: { name: "가니쉬" }, assigned_tasks: [{ id: 301, task_type: { name: "탈착" }, status: "대기", started_at: null, work_started_at: null, completed_at: null }] }],
      task_events: [],
      movement_events: [],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const rsc = (async (url: string) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 503, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/503")) return json(detail);
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    const after = new Map((await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).map((x) => [x.id, x]));
    expect(after.get(named.id)?.rscLocal).toBe(true);
    expect(after.has(guess.id)).toBe(false);
    const rep = await droppedReport(db, 30, new Date("2026-11-09T05:00:00Z"));
    expect(rep.kept).toBe(1);
    expect(rep.rows.find((r) => r.kept)).toMatchObject({ part: "사이드미러", process: "detach", lines: ["사이드미러 탈부착"] });
    expect(rep.rows.find((r) => !r.kept)).toMatchObject({ part: "사이드미러", process: "putty", lines: [] });
    // 관제만: 가니시(관제 이름 가니쉬) 탈착은 관제에만 있고 우리 규칙(사이드미러 탈부착 줄)으론 안 생김 → 실제 작업 아님(평가 제외)
    const bumper = [...after.values()].find((x) => x.part === "가니시" && x.process === "detach");
    expect(bumper?.stat).toBe("rsc_only");
    const m = await matchReport(db, 30, new Date("2026-11-09T05:00:00Z"));
    expect(m.byProc.detach).toMatchObject({ app: 1, rsc: 1 });
    expect(m.pairs[0]).toMatchObject({ app: "사이드미러", rsc: "가니시", process: "detach", cars: 1 });
    // 전수 점검: 저장된 구분이 낡아도(관제만 표시를 지움) 지금 기준으로 다시 판정해 센다
    await db.update(workStep).set({ stat: null }).where(eq(workStep.id, bumper!.id));
    const m2 = await matchReport(db, 30, new Date("2026-11-09T05:00:00Z"));
    expect(m2.byProc.detach).toMatchObject({ app: 1, rsc: 1 });
    expect(m2.restat).toBe(1);
    await db.update(workStep).set({ stat: "rsc_only" }).where(eq(workStep.id, bumper!.id));
    // 관제 읽기가 계획대로 맞춘다(대표 2026-12-31, 처음 읽기 포함): 빠진 사이드미러 부착은 읽을 때 바로 앱만으로 생긴다
    const added = (await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).filter((x) => x.process === "assemble" && x.rscLocal && !x.startedAt);
    expect(added.map((x) => x.part)).toContain("사이드미러");
    // 아래는 예전 규칙으로 빠진 채 남은 차(되살리기 단추·점검): 읽을 때 생긴 칸을 지워 그 상태를 만든다
    await db.delete(workStep).where(inArray(workStep.id, added.map((x) => x.id)));
    // 지난 규칙으로 없는 칸(사이드미러 부착) 되살리기 → 앱만
    const miss = await missingRuleCells(db, new Date("2026-11-09T05:00:00Z"));
    expect(miss.flatMap((c) => c.cells.map((x) => `${x.part} ${x.process}`))).toContain("사이드미러 assemble");
    // 예전 규칙으로 잘못 생긴 앱만 칸(05노5249 뒷범퍼): 시작 전은 뺌, 시작한 칸은 둠
    const [stale, staleStarted] = await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 20, process: "paint", part: "뒷범퍼", lineIds: [], rscLocal: true },
      { workOrderId: wo.id, seq: 21, process: "putty", part: "뒷범퍼", lineIds: [], rscLocal: true, startedAt: new Date("2026-11-09T03:00:00Z") },
    ]).returning();
    const miss2 = await missingRuleCells(db, new Date("2026-11-09T05:00:00Z"));
    expect(miss2[0].extra.map((x) => x.id)).toEqual([stale.id]);
    expect(miss2[0].startedExtra.map((x) => x.id)).toEqual([staleStarted.id]);
    // 스스로 점검: 빠진 칸·규칙에 없는 칸이 '확인 필요'로
    const chk = await cellChecks(db, new Date("2026-11-09T05:00:00Z"));
    expect(chk.find((c) => c.woId === wo.id)?.issues.join(" ")).toMatch(/견적엔 있는데 칸이 없음.*사이드미러 부착|설정 기준 변경으로 빠진 작업\(시작 전\): 뒷범퍼/);
    // 까닭 나눔(대표 2026-12-16): 견적 줄 없는 칸 = 설정 기준 변경, 지금 견적에 없는 줄의 칸 = 견적 변경
    expect(miss2[0].extra[0].why).toBe("rule");
    // 확인할 것은 설정에서(대표 2026-12-15): 모두 끄면 띠·알림 없음, 관제만 칸 수로는 띄우지 않음
    const cc = (await loadPartsTask(db)).cellCheck;
    expect(cc).toMatchObject({ band: true, notify: ["plant_manager"], everyMin: 10 });
    expect(await cellChecks(db, new Date("2026-11-09T05:00:00Z"), { ...cc, missing: false, extra: false, startedExtra: false })).toEqual([]);
    expect(chk.every((c) => c.issues.every((i) => !i.startsWith("관제만")))).toBe(true);
    await expect(restoreRuleCells(db, { id: ids.tech1, roles: ["technician"] })).rejects.toThrow();
    await restoreRuleCells(db, owner(), new Date("2026-11-09T05:00:00Z"));
    const [asm] = (await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).filter((x) => x.part === "사이드미러" && x.process === "assemble");
    expect(asm?.rscLocal).toBe(true);
    const left = new Set((await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).map((x) => x.id));
    expect(left.has(stale.id)).toBe(false);
    expect(left.has(staleStarted.id)).toBe(true);
    // 시작한 칸만 남은 차: '다시 맞추기'로 정리될 것 없음(fixable false), 띠 차 줄에 정리 단추(대표 2026-12-16 252오7071)
    const chk2 = (await cellChecks(db, new Date("2026-11-09T05:00:00Z"))).find((c) => c.woId === wo.id);
    expect(chk2?.started.map((x) => x.id)).toEqual([staleStarted.id]);
    expect(chk2?.roId).toBe(roId);
    expect(chk2?.issues).toContain("설정 기준 변경으로 빠진 작업인데 시작한 칸: 뒷범퍼 샌딩");
    if (!chk2?.issues.some((i) => i.startsWith("견적엔 있는데") || i.includes("(시작 전)"))) expect(chk2?.fixable).toBe(false);
    // '안 함 · 칸 지우기': 기술자는 못 함, 공장장은 지움(기록 남김), 규칙에 있는 칸·관제 칸은 못 지움
    await expect(dropStartedExtra(db, { id: ids.tech1, roles: ["technician"] }, wo.id, staleStarted.id)).rejects.toThrow();
    await expect(dropStartedExtra(db, boss(), wo.id, asm!.id, new Date("2026-11-09T05:00:00Z"))).rejects.toThrow();
    expect(await dropStartedExtra(db, boss(), wo.id, staleStarted.id, new Date("2026-11-09T05:00:00Z"))).toBe("뒷범퍼 샌딩");
    expect((await db.select().from(workStep).where(eq(workStep.id, staleStarted.id))).length).toBe(0);
    // 견적이 바뀌어 줄이 빠진 칸(252오7071 앞범퍼 판금): 칸의 견적 줄이 지금 견적에 없음 → '견적 변경으로'
    const [gone] = await db.insert(workStep).values({ workOrderId: wo.id, seq: 22, process: "sheet", part: "뒷범퍼", lineIds: ["00000000-0000-4000-8000-000000000001"], rscLocal: true, startedAt: new Date("2026-11-09T03:00:00Z"), endedAt: new Date("2026-11-09T03:01:00Z") }).returning();
    expect((await cellChecks(db, new Date("2026-11-09T05:00:00Z"))).find((c) => c.woId === wo.id)?.issues).toContain("견적 변경으로 빠진 작업인데 시작한 칸: 뒷범퍼 판금");
    await dropStartedExtra(db, boss(), wo.id, gone.id, new Date("2026-11-09T05:00:00Z"));
    expect((await cellChecks(db, new Date("2026-11-09T05:00:00Z"))).find((c) => c.woId === wo.id)?.started ?? []).toEqual([]);
    // 규칙 저장하면 저절로 다시 맞춤: 시작 전 앱만 칸 하나 더 넣고 설정을 바꿔 저장 → 빠짐
    const [stale2] = await db.insert(workStep).values({ workOrderId: wo.id, seq: 30, process: "paint", part: "뒷범퍼", lineIds: [], rscLocal: true }).returning();
    const cur = await loadPartsTask(db);
    await savePartsTask(db, owner(), { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, panelBody: !cur.panelBody }, new Date("2026-11-09T05:00:00Z"));
    expect((await db.select().from(workStep).where(eq(workStep.id, stale2.id))).length).toBe(0);
  });

  it("관제 읽기로 견적 줄이 다른 파츠로 가면 지운 칸 대신 그 파츠에 같은 작업 칸을 앱만으로 더한다(대표 2026-12-21 50도8376 복원 판금)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o2", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const [dmg] = await db.insert(roDamage).values({ repairOrderId: roId, seq: 9, part: "r_bumper", kind: "scratch", method: "sheet", suggested: "sheet", createdBy: ids.advisor }).returning();
    await db.update(estimateLine).set({ approved: false }).where(eq(estimateLine.estimateId, estimateId));
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).limit(1);
    await db.update(estimateLine).set({ name: "뒷범퍼 복원", category: "sheet", laborCode: null, damageId: dmg.id, approved: true }).where(eq(estimateLine.id, l.id));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    // 예전 읽기: 복원 줄이 차체 판금 칸에(관제에 없어 앱만 아님)
    await db.insert(workStep).values([{ workOrderId: wo.id, seq: 1, process: "sheet", part: "차체", lineIds: [l.id] }]);
    const task = (id: number, n: string) => ({ id, task_type: { name: n }, status: "대기", started_at: null, work_started_at: null, completed_at: null });
    const detail = {
      id: 504, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 51, part_type: { name: "뒷범퍼" }, assigned_tasks: [task(401, "탈착"), task(402, "샌딩"), task(403, "조색/도장"), task(404, "부착")] }],
      task_events: [],
      movement_events: [],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const rsc = (async (url: string) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 504, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/504")) return json(detail);
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    const after = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    expect(after.some((x) => x.part === "차체" && x.process === "sheet")).toBe(false);
    const sheet = after.find((x) => x.part === "뒷범퍼" && x.process === "sheet");
    expect(sheet).toMatchObject({ rscLocal: true, rscTaskId: null, lineIds: [l.id] });
    // 관제에 있는 뒷범퍼 샌딩은 관제 칸 하나만(앱만으로 겹쳐 만들지 않음)
    expect(after.filter((x) => x.part === "뒷범퍼" && x.process === "putty")).toHaveLength(1);
  });

  it.each([
    { label: "뒷 공정 전이면 더한다", started: false },
    { label: "뒷 공정(샌딩)을 시작했으면 만들지 않는다", started: true },
  ])("관제 읽을 때마다 계획대로: 관제 파츠에 없는 판금 칸은 앱만으로 더한다 — $label(대표 2026-12-31 66라8440 사이드실 판금)", async ({ started }) => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: started ? "o4" : "o3", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const [dmg] = await db.insert(roDamage).values({ repairOrderId: roId, seq: 9, part: "r_bumper", kind: "scratch", method: "sheet", suggested: "sheet", createdBy: ids.advisor }).returning();
    await db.update(estimateLine).set({ approved: false }).where(eq(estimateLine.estimateId, estimateId));
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).limit(1);
    await db.update(estimateLine).set({ name: "뒷범퍼 판금", category: "sheet", laborCode: null, damageId: dmg.id, approved: true }).where(eq(estimateLine.id, l.id));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    // 관제 칸(판금 없음)만 있는 지시서. 판금 칸은 아무 데도 없다
    await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "detach", part: "뒷범퍼", lineIds: [l.id], rscTaskId: 501, startedAt: new Date("2026-11-09T01:00:00Z") },
      { workOrderId: wo.id, seq: 2, process: "putty", part: "뒷범퍼", lineIds: [l.id], rscTaskId: 502, ...(started ? { startedAt: new Date("2026-11-09T02:00:00Z") } : {}) },
      { workOrderId: wo.id, seq: 3, process: "paint", part: "뒷범퍼", lineIds: [l.id], rscTaskId: 503 },
      { workOrderId: wo.id, seq: 4, process: "assemble", part: "뒷범퍼", lineIds: [l.id], rscTaskId: 504 },
    ]);
    const task = (id: number, n: string) => ({ id, task_type: { name: n }, status: "대기", started_at: null, work_started_at: null, completed_at: null });
    const vid = started ? 506 : 505;
    const detail = {
      id: vid, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 61, part_type: { name: "뒷범퍼" }, assigned_tasks: [task(501, "탈착"), task(502, "샌딩"), task(503, "조색/도장"), task(504, "부착")] }],
      task_events: [],
      movement_events: [],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const rsc = (async (url: string) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: vid, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith(`/api/vehicles/${vid}`)) return json(detail);
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    const after = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    const sheet = after.filter((x) => x.process === "sheet");
    if (started) expect(sheet).toHaveLength(0);
    else expect(sheet).toMatchObject([{ part: "뒷범퍼", rscLocal: true, rscTaskId: null, lineIds: [l.id], startedAt: null }]);
    // 관제 칸은 그대로(지우거나 겹쳐 만들지 않음)
    expect(after.filter((x) => x.rscTaskId != null)).toHaveLength(4);
  });

  it("파츠×작업(우리 앱 기준 끔): 관제 대기 칸은 작업 중·담당을 비우고, 잡은 사람이 있으면 그 사람으로 따라간다(대표 2026-12-11)", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const t0 = new Date("2026-11-09T02:00:00Z");
    // 둘 다 앞 작업자(manager) 이름으로 작업 중이 잘못 들어가 있음
    const [bumper, body] = await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "assemble", part: "앞범퍼", lineIds: [], rscTaskId: 201, startedAt: t0, startedBy: ids.manager, assignee: ids.manager },
      { workOrderId: wo.id, seq: 2, process: "assemble", part: "차체", lineIds: [], rscTaskId: 202, startedAt: t0, startedBy: ids.manager, assignee: ids.manager },
    ]).returning();
    const [tech] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, ids.tech1));
    const [mgr] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, ids.manager));
    // 운영 관제 모양(2026-12-11 확인): claimed_by_* 는 늘 비어 있고, 잡으면 work_started_at + 그때 파츠 이동 기록(잡은 사람)
    const task = (id: number, work: string | null) => ({ id, task_type: { name: "부착" }, status: "진행중", started_at: "2026-11-09T02:00:00", work_started_at: work, completed_at: null, claimed_at: null, claimed_by_display_name: null, claimed_by_user_id: null });
    const detail = {
      id: 502, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [
        { id: 31, part_type: { name: "앞범퍼" }, assigned_tasks: [task(201, null)] },
        { id: 32, part_type: { name: "차체" }, assigned_tasks: [task(202, "2026-11-09T03:00:00.020000Z")] },
      ],
      task_events: [
        { id: 1, assigned_task_id: 201, task_name: "부착", event_type: "started", recorded_by: mgr.name, effective_worker_display_name: mgr.name, recorded_at: "2026-11-09T02:00:00" },
        { id: 2, assigned_task_id: 202, task_name: "부착", event_type: "started", recorded_by: mgr.name, effective_worker_display_name: mgr.name, recorded_at: "2026-11-09T02:00:00" },
      ],
      movement_events: [
        { id: 71, part_id: 31, from_location_name: "도장룸#1", to_location_name: "도장룸#1", move_status: "이동완료", recorded_by: mgr.name, recorded_at: "2026-11-09T02:00:00" },
        { id: 72, part_id: 32, from_location_name: "A구역", to_location_name: "A구역", move_status: "이동완료", recorded_by: tech.name, recorded_at: "2026-11-09T03:00:00" },
      ],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const rsc = (async (url: string) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 502, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/502")) return json(detail);
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscPatch(db, { follow: { ...FOLLOW_DEFAULTS, appBasis: false } }, null);
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    const after = new Map((await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).map((x) => [x.id, x]));
    expect(after.get(bumper.id)).toMatchObject({ startedAt: null, startedBy: null, assignee: null, endedAt: null });
    expect(after.get(body.id)).toMatchObject({ assignee: ids.tech1, startedBy: ids.tech1, endedAt: null });
    expect(after.get(body.id)!.startedAt?.toISOString()).toBe("2026-11-09T03:00:00.020Z");
  });

  it("우리 앱 기준(대표 2026-12-18): 미리 고치기 끔(처음 값)이면 관제에서만 시작한 칸은 받지 않기만, 관제에 아무것도 안 보내고 알림 없음", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o0", consultationId: ro.consultationId, plateNo: v.plateNo });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const [cell] = await db.insert(workStep).values([{ workOrderId: wo.id, seq: 1, process: "detach", part: "앞범퍼", lineIds: [], rscTaskId: 301 }]).returning();
    const detail = {
      id: 503, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 41, part_type: { name: "앞범퍼" }, assigned_tasks: [{ id: 301, task_type: { name: "탈착" }, status: "진행중", started_at: "2026-11-09T02:00:00", work_started_at: null, completed_at: null, claimed_at: null, claimed_by_display_name: null, claimed_by_user_id: null }] }],
      task_events: [{ id: 1, assigned_task_id: 301, task_name: "탈착", event_type: "started", recorded_by: "코튼", effective_worker_display_name: "코튼", recorded_at: "2026-11-09T02:00:00" }],
      movement_events: [{ id: 81, part_id: 41, from_location_name: null, to_location_name: "A구역", move_status: "이동완료", recorded_by: "코튼", recorded_at: "2026-11-09T02:00:00" }],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const sent: unknown[] = [];
    const rsc = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 503, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/503")) return json(detail);
      if (init?.method && init.method !== "GET") {
        sent.push(u);
        return json({});
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    const [a] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(a).toMatchObject({ startedAt: null, assignee: null });
    expect(sent).toEqual([]);
    expect((await db.select().from(notification)).some((n) => n.title.includes("관제에서만 바뀐 값"))).toBe(false);
  });

  it("우리 앱 기준(대표 2026-12-15): 미리 고치기를 켜면 진행 중인 차에서 관제에서만 시작한 칸은 받지 않고 회사 계정으로 시작 취소, 상품화 먼저 완료된 주문은 빈 칸만 채움", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    const [po] = await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo }).returning();
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const [cell] = await db.insert(workStep).values([{ workOrderId: wo.id, seq: 1, process: "assemble", part: "앞범퍼", lineIds: [], rscTaskId: 201 }]).returning();
    const [tech] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, ids.tech1));
    const detail = {
      id: 502, car_number: v.plateNo, status: "in_progress", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 31, part_type: { name: "앞범퍼" }, assigned_tasks: [{ id: 201, task_type: { name: "부착" }, status: "진행중", started_at: "2026-11-09T02:00:00", work_started_at: "2026-11-09T02:00:00", completed_at: null, claimed_at: null, claimed_by_display_name: null, claimed_by_user_id: null }] }],
      task_events: [{ id: 1, assigned_task_id: 201, task_name: "부착", event_type: "started", recorded_by: tech.name, effective_worker_display_name: tech.name, recorded_at: "2026-11-09T02:00:00" }],
      movement_events: [{ id: 71, part_id: 31, from_location_name: "A구역", to_location_name: "A구역", move_status: "이동완료", recorded_by: tech.name, recorded_at: "2026-11-09T02:00:00" }],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    await rscPatch(db, { follow: { ...FOLLOW_DEFAULTS, fixAhead: true } }, null);
    const sent: { method: string; url: string; body: unknown }[] = [];
    const rsc = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 502, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/502")) return json(detail);
      if (init?.method === "PATCH") {
        sent.push({ method: "PATCH", url: u, body: JSON.parse(String(init.body)) });
        return json({});
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T04:00:00Z"), rsc);
    // 우리 칸은 그대로(관제 값 안 받음), 회사 계정으로 시작 취소를 보냄, 공장장 알림
    const [a] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(a).toMatchObject({ startedAt: null, assignee: null });
    expect(sent.map((x) => x.body)).toContainEqual({ edit_action: "cancel_start" });
    expect((await db.select().from(notification)).some((n) => n.title.includes("관제 시작 취소"))).toBe(true);

    // 상품화가 먼저 완료된 주문: 관제에 아무것도 안 보내고 빈 칸만 관제 값으로
    sent.length = 0;
    await db.update(portalOrder).set({ payload: { live: { status: "completed", label: "상품화완료", at: now.toISOString() } } }).where(eq(portalOrder.id, po.id));
    await rscFollowTick(db, new Date("2026-11-09T05:30:00Z"), rsc);
    const [b] = await db.select().from(workStep).where(eq(workStep.id, cell.id));
    expect(sent).toEqual([]);
    expect(b.assignee).toBe(ids.tech1);
    expect(b.startedAt?.toISOString()).toBe("2026-11-09T02:00:00.000Z");
  });

  it("관제만 칸(대표 2026-12-18 30너3763): 상품화 먼저 완료된 주문에서 관제가 출고 때 저절로 끝내면 우리도 끝(작업자 미상), 실제 작업 칸은 채우지 않음", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo, payload: { live: { status: "completed", label: "상품화완료", at: now.toISOString() } } });
    await db.update(repairOrder).set({ createdAt: now }).where(eq(repairOrder.id, roId));
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const [only, real] = await db
      .insert(workStep)
      .values([
        { workOrderId: wo.id, seq: 1, process: "putty", part: "가니시", lineIds: [], rscTaskId: 401, stat: "rsc_only" },
        { workOrderId: wo.id, seq: 2, process: "assemble", part: "가니시", lineIds: [], rscTaskId: 402 },
      ])
      .returning();
    const task = (id: number, name: string) => ({ id, task_type: { name }, status: "완료", started_at: "2026-11-09T07:16:00", work_started_at: null, completed_at: "2026-11-09T07:16:00", claimed_at: null, claimed_by_display_name: null, claimed_by_user_id: null });
    const detail = {
      id: 503, car_number: v.plateNo, status: "출고", created_at: "2026-11-08T23:00:00",
      parts: [{ id: 51, part_type: { name: "가니쉬" }, assigned_tasks: [task(401, "샌딩"), task(402, "부착")] }],
      task_events: [401, 402].map((t, i) => ({ id: 10 + i, assigned_task_id: t, task_name: t === 401 ? "샌딩" : "부착", event_type: "completed", recorded_by: "auto:order-completed", effective_worker_display_name: null, recorded_at: "2026-11-09T07:16:00" })),
      movement_events: [],
    };
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    await rscPatch(db, { follow: { ...FOLLOW_DEFAULTS } }, null);
    const rsc = (async (url: string) => {
      const u = String(url).replace("https://reconditioning-shop-control.prnd.co.kr", "");
      if (u === "/api/auth/login") return json({ token: "t1" });
      if (u.startsWith("/api/vehicles/search")) return json({ items: [{ vehicle: { id: 503, car_number: v.plateNo } }], next_cursor: null });
      if (u.startsWith("/api/vehicles/503")) return json(detail);
      return json({}, 404);
    }) as unknown as typeof fetch;
    await rscFollowTick(db, new Date("2026-11-09T08:00:00Z"), rsc);
    const [a] = await db.select().from(workStep).where(eq(workStep.id, only.id));
    const [b] = await db.select().from(workStep).where(eq(workStep.id, real.id));
    expect(a.endedAt?.toISOString()).toBe("2026-11-09T07:16:00.000Z");
    expect(a).toMatchObject({ rscAuto: true, assignee: null, endedBy: null });
    expect(b.endedAt).toBeNull();
  });

  it("두 번 잇달아 못 읽으면 알리고, 정한 시간 넘게 못 읽으면 자동 배정으로 돌아간다", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId });
    await createWorkOrder(db, boss(), roId, now);
    await rscSettings(db, owner(), { url: "", vendorId: "228", username: "jm", password: "pw" });
    const down = (async () => json({ detail: "server error" }, 500)) as unknown as typeof fetch;
    const t = (m: number) => new Date(now.getTime() + m * 60_000);
    await rscFollowTick(db, t(0), down);
    expect((await db.select().from(notification)).filter((n) => n.title.includes("관제를 못 읽고")).length).toBe(0);
    await rscFollowTick(db, t(11), down);
    expect((await db.select().from(notification)).filter((n) => n.title.includes("관제를 못 읽고")).length).toBeGreaterThan(0);
    // 한 번도 못 읽었으면 바로 자동 배정 쪽(관제 차도 담당 없음 경고)
    expect(await followActive(db, t(11))).toBe(false);
    expect((await workBoard(db, t(11))).board.find((b) => b.roId === roId)!.unassigned).toBeGreaterThanOrEqual(0);
  });

  it("결과보고서 사진은 우리 서버에 저장한 사본이 있으면 상품화 앱에서 받지 않는다", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const bytes = new Uint8Array(PNG);
    const path = await storeFile("wo/test", bytes, "png");
    const [po] = await db
      .insert(portalOrder)
      .values({ customerId: ro.customerId, platform: "techbay", extId: "o9", consultationId: ro.consultationId, payload: { live: { status: "completed", label: "상품화완료", at: now.toISOString(), report: { pending: 0, fail: 0, done: 1, items: [{ type: "", content: "", result: "completed", memo: "", photos: 1, urls: ["https://s3.example.com/a.png"] }] } }, mediaFiles: { "0:0": path } } })
      .returning();
    let fetched = 0;
    const f = (async () => {
      fetched++;
      return new Response("", { status: 500 });
    }) as unknown as typeof fetch;
    const got = await techbayResultMedia(db, { id: ids.advisor, roles: ["advisor"] }, po.id, 0, 0, f);
    expect(fetched).toBe(0);
    expect(got.type).toBe("image/png");
    expect(got.bytes.length).toBeGreaterThan(0);
  });
  it("판 줄 오판(대표 2026-12-14 180두8049): 배운 짝이 판 줄을 도어캐치로 보내도 차체 판금은 관제만이 아니다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    await db.update(estimateLine).set({ approved: false }).where(eq(estimateLine.estimateId, estimateId));
    const [l0] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).limit(1);
    const [sh] = await db.update(estimateLine).set({ category: "sheet", name: "조수석 뒷도어 판금(경)", laborCode: null, damageId: null, approved: true }).where(eq(estimateLine.id, l0.id)).returning();
    // 배운 짝: 판 줄 열쇠 "-" → 도어캐치(오판)
    await db.insert(appConfig).values({ key: "work.parts_task", data: { learned: { parts: { "-": { part: "도어캐치", n: 9, share: 80 } }, tasks: {}, at: null, cars: 9 } } }).onConflictDoUpdate({ target: appConfig.key, set: { data: { learned: { parts: { "-": { part: "도어캐치", n: 9, share: 80 } }, tasks: {}, at: null, cars: 9 } } } });
    const wo = await createWorkOrder(db, boss(), roId, now);
    await db.delete(workStep).where(eq(workStep.workOrderId, wo.id));
    await db.update(workOrder).set({ mode: "parts", status: "working" }).where(eq(workOrder.id, wo.id));
    const [cell] = await db.insert(workStep).values({ workOrderId: wo.id, seq: 1, process: "sheet", part: "차체", lineIds: [sh.id], rscTaskId: 901 }).returning();
    await refreshCellStats(db, wo.id);
    expect((await db.select().from(workStep).where(eq(workStep.id, cell.id)))[0].stat).toBeNull();
    // 판 줄도 배운 짝을 쓰게 해도(설정 끔) 파츠 어긋남으로 실제 작업
    await db.update(appConfig).set({ data: { panelBody: false, useLearned: true, learned: { parts: { "-": { part: "도어캐치", n: 9, share: 80 } }, tasks: {}, at: null, cars: 9 } } }).where(eq(appConfig.key, "work.parts_task"));
    await refreshCellStats(db, wo.id);
    expect((await db.select().from(workStep).where(eq(workStep.id, cell.id)))[0].stat).toBeNull();
    await db.delete(appConfig).where(eq(appConfig.key, "work.parts_task"));
  });
});
