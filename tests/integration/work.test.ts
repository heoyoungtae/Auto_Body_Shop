// 작업(STD-04): 승인한 줄만으로 작업 지시서, 배정, 앞 공정이 끝나야 다음 공정, 자주 검사·사진, 끝나면 검사 대기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { messageLog, policySetting, repairOrder, workDay, workOrder, workStep } from "@/db/schema";
import { addStepPhoto, assignRest, assignStep, closeDoneWorkTick, createWorkOrder, finishStep, getWorkOrder, startStep, workTodos } from "@/modules/repair/work";
import { PROCESSES, type Process } from "@/modules/repair/work-rules";
import { approvedRepair, PNG, WEBP } from "./flow";
import { ncFor } from "@/modules/quality/nc";
import { addInspectionPhoto, deliver, sendReadyNotice, inspectionContext, inspectionsOf, issueStatement, judgeInspection, startInspection, statementOf } from "@/modules/repair/inspect";
import { itemsFor } from "@/modules/repair/inspect-rules";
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
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const tech2 = () => ({ id: ids.tech2, roles: ["technician" as const] });
const detail: Partial<Record<Process, Record<string, string>>> = { color: { colorCode: "NKA", mixNo: "M-1" }, dry: { tempC: "60", minutes: "30" }, sheet: { weld: "없음" } };

describe("작업(STD-04)", () => {
  it("승인한 줄만으로 공정을 만들고, 순서·자주 검사·사진을 지키면 검사 대기로 넘어간다", async () => {
    // 출퇴근 기록이 있는 날만 작업 시간으로 센다(대표 2026-12-18)
    for (const u of [ids.tech1, ids.tech2]) await db.insert(workDay).values({ userId: u, day: "2026-11-09", inAt: new Date("2026-11-09T00:00:00Z"), outAt: new Date("2026-11-09T09:00:00Z") });
    // 앞문 묶음은 빼고 앞범퍼 묶음만 승인
    const { roId } = await approvedRepair(db, ids, now, (names) => names.some((n) => n.includes("범퍼")));
    await expect(createWorkOrder(db, tech(), roId, now)).rejects.toThrow(/공장장/);
    const { id } = await createWorkOrder(db, boss(), roId, now);
    expect((await createWorkOrder(db, boss(), roId, now)).id).toBe(id);
    let w = await getWorkOrder(db, id);
    expect(w.docNo).toBe("WO-2611-0001");
    expect(w.dueDate).toBe("2026-11-13");
    expect(w.steps.map((s) => s.process)).toEqual(["detach", "color", "mask", "paint", "dry", "calibrate", "assemble"]); // 덴트 없음, 연마 없앰(대표 2026-12-05)
    expect((await workTodos(db, boss(), now)).map((t) => t.kind)).toEqual(["assign"]);

    const [detach, color, mask, paint] = w.steps;
    await expect(startStep(db, tech(), detach.id, now)).rejects.toThrow(/담당/);
    await expect(assignStep(db, boss(), detach.id, { assignee: ids.advisor, planDate: "", stdMinutes: null }, now)).rejects.toThrow(/기술자/);
    await assignStep(db, boss(), color.id, { assignee: ids.tech2, planDate: "2026-11-10", stdMinutes: null }, now);
    expect(await assignRest(db, boss(), id, { assignee: ids.tech1, planDate: "2026-11-10" }, now)).toBe(w.steps.length - 1);
    expect((await workTodos(db, tech(), now)).map((t) => t.label)).toEqual([expect.stringContaining("탈거")]);
    await expect(startStep(db, tech2(), detach.id, now)).rejects.toThrow(/담당/);
    await startStep(db, tech(), detach.id, now);
    const all = PROCESSES.detach.checks as readonly string[];
    await expect(finishStep(db, tech(), detach.id, { checks: [...all], detail: {}, note: "" }, now)).rejects.toThrow(/사진/);
    await addStepPhoto(db, tech(), detach.id, WEBP);
    await expect(finishStep(db, tech(), detach.id, { checks: [all[0]], detail: {}, note: "" }, now)).rejects.toThrow(/자주 검사 2개/);
    await finishStep(db, tech(), detach.id, { checks: [...all], detail: {}, note: "" }, new Date(now.getTime() + 45 * 60000));
    // 차례는 막지 않고 알림만(대표 2026-12-05 "막힘없이")
    await startStep(db, tech2(), color.id, now);
    await startStep(db, tech(), mask.id, now);
    await finishStep(db, tech(), mask.id, { checks: [...PROCESSES.mask.checks], detail: {}, note: "" }, now);
    expect((await startStep(db, tech(), paint.id, now)).before).toContain("조색");
    await addStepPhoto(db, tech2(), color.id, WEBP);
    await expect(finishStep(db, tech2(), color.id, { checks: [...PROCESSES.color.checks].slice(1), detail: {}, note: "" }, now)).rejects.toThrow(/자주 검사/);

    w = await getWorkOrder(db, id);
    for (const s of w.steps.filter((x) => !x.endedAt)) {
      const actor = s.process === "color" ? tech2() : tech();
      if (!s.startedAt) await startStep(db, actor, s.id, now);
      if (PROCESSES[s.process as Process].photo) await addStepPhoto(db, actor, s.id, WEBP);
      await finishStep(db, actor, s.id, { checks: [...PROCESSES[s.process as Process].checks], detail: detail[s.process as Process] ?? {}, note: "" }, now);
    }
    w = await getWorkOrder(db, id);
    expect(w.status).toBe("done");
    expect(w.steps[0].actualMinutes).toBe(45);
    expect(w.steps[1].detail).toEqual({ colorCode: "NKA", mixNo: "M-1" });
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("inspecting");
  });
});

describe("검사·출고(STD-05)", () => {
  async function workedRepair() {
    const { roId } = await approvedRepair(db, ids, now, (names) => !names.some((n) => n.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    await assignRest(db, boss(), id, { assignee: ids.tech1, planDate: "" }, now);
    await finishAll(id);
    return { roId, woId: id };
  }
  async function finishAll(woId: string) {
    const w = await getWorkOrder(db, woId);
    for (const s of w.steps.filter((x) => !x.endedAt)) {
      if (!s.assignee) await assignStep(db, boss(), s.id, { assignee: ids.tech1, planDate: "", stdMinutes: null }, now);
      if (!s.startedAt) await startStep(db, tech(), s.id, now);
      if (PROCESSES[s.process as Process].photo) await addStepPhoto(db, tech(), s.id, WEBP);
      await finishStep(db, tech(), s.id, { checks: [...PROCESSES[s.process as Process].checks], detail: detail[s.process as Process] ?? {}, note: "" }, now);
    }
  }
  const quality = () => ({ id: ids.quality, roles: ["quality" as const] });
  const FILM = [150, 152, 148, 155, 150];

  it("다른 길로 칸이 모두 끝나도 1분 점검이 지시서를 닫는다(대표 2026-12-18 실시간)", async () => {
    const { roId } = await approvedRepair(db, ids, now, (names) => names.some((n) => n.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    await db.update(workOrder).set({ status: "working" }).where(eq(workOrder.id, id));
    await db.update(repairOrder).set({ status: "working" }).where(eq(repairOrder.id, roId));
    expect(await closeDoneWorkTick(db, now)).toBe(0);
    await db.update(workStep).set({ startedAt: now, endedAt: now }).where(eq(workStep.workOrderId, id));
    expect(await closeDoneWorkTick(db, now)).toBe(1);
    expect((await getWorkOrder(db, id)).status).toBe("done");
    expect((await db.select().from(repairOrder).where(eq(repairOrder.id, roId)))[0].status).toBe("inspecting");
    expect(await closeDoneWorkTick(db, now)).toBe(0);
  });

  it("작업한 사람도 검사(정책값 inspect.self_ok 처음 1): 사유 없이 시작, 검사표에 '작업 참여'", async () => {
    const { roId, woId } = await workedRepair();
    // 한품질이 이 차 칸 하나를 끝낸 것으로(작업 참여)
    const [st] = await db.select({ id: workStep.id }).from(workStep).where(eq(workStep.workOrderId, woId)).limit(1);
    await db.update(workStep).set({ endedBy: ids.quality }).where(eq(workStep.id, st.id));
    const { id } = await startInspection(db, quality(), roId, "", now);
    const r = (await inspectionsOf(db, roId)).find((x) => x.id === id)!;
    expect(r.independenceNote).toMatch(/작업에 참여/);
    expect((await inspectionContext(db, roId, now)).selfOk).toBe(true);
  });

  it("작업자는 검사 못 하고, 불합격이면 재작업 뒤 다시 검사, 합격하면 정비명세서·인수 서명으로 출고", async () => {
    // 정책값 0 = 작업한 사람은 검사 못 함(공장장·대표만 사유 적고)
    await db.insert(policySetting).values({ key: "inspect.self_ok", value: 0, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });
    const { roId, woId } = await workedRepair();
    await expect(startInspection(db, tech(), roId, "", now)).rejects.toThrow(/품질/);
    await expect(startInspection(db, { id: ids.tech1, roles: ["plant_manager"] }, roId, "", now)).rejects.toThrow(/사유/);
    const { id } = await startInspection(db, quality(), roId, "", now);
    const ctx = await inspectionContext(db, roId, now);
    const all = itemsFor(ctx.processes).map((i) => i.key);
    expect(all).toContain("surface");
    expect(all).toContain("film"); // 앞문 판금+도장
    // 작업 후 사진은 선택(정책값 0): 사진 항목을 묻지 않는다
    expect(ctx.limits.photos).toBe(0);
    expect(itemsFor(ctx.processes, false, true).map((i) => i.key)).not.toContain("photos");
    const res = await judgeInspection(db, quality(), id, { passed: all.filter((k) => k !== "surface"), gapMm: 1, filmUm: FILM, failNote: "앞문 아래 굴곡 남음" }, now);
    expect(res.pass).toBe(false);
    let [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("working");
    expect((await getWorkOrder(db, woId)).steps.at(-1)!.process).toBe("rework");
    // 불합격은 부적합(F-Q-10) 자동 발행
    const ncs = await ncFor(db, "repair_order", [roId]);
    expect(ncs.length).toBe(1);
    await finishAll(woId);
    const second = await startInspection(db, quality(), roId, "", now);
    for (let k = 0; k < 4; k++) await addInspectionPhoto(db, quality(), second.id, WEBP);
    expect((await judgeInspection(db, quality(), second.id, { passed: all, gapMm: 1, filmUm: FILM, failNote: "" }, now)).pass).toBe(true);
    [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("ready");
    expect((await inspectionsOf(db, roId)).map((i) => i.result)).toEqual(["fail", "pass"]);

    const advisor = { id: ids.advisor, roles: ["advisor" as const] };
    // 출고 안내에는 내 차 수첩 링크가 들어가고, 발송 기록에는 링크의 비밀 부분이 가려진다
    const notice = await sendReadyNotice(db, advisor, roId, now, (async () => new Response("{}")) as unknown as typeof fetch);
    expect(notice.text).toMatch(/내 차 수첩[\s\S]*\/my\/l\/[A-Za-z0-9_-]{20,}/);
    const [lg] = await db.select().from(messageLog).where(eq(messageLog.purpose, "수리 완료 안내"));
    expect(lg.body).toContain("/my/l/●●●●");
    await expect(issueStatement(db, advisor, roId, { mileageOut: 40000 }, now)).rejects.toThrow(/입고 때/);
    const st = await issueStatement(db, advisor, roId, { mileageOut: 45012 }, now);
    const s = (await statementOf(db, roId))!;
    expect(s.docNo).toBe("IV-2611-0001");
    expect(s.totalWon).toBe(546_700); // 앞문 판금·도장(메탈릭)·재료비 + 캐치/트림/미러 세트 5만(대표 2026-12-16) + 부가세
    expect((s.snapshot as { legalFreeDays: number }).legalFreeDays).toBe(60); // 2021년 등록·4.5만km
    expect(st.created).toBe(true);
    const deliverIn = { payMethod: "card", notices: ["photos", "care", "warranty"], receiverName: "홍길동", proxy: false, proxyNote: "", signaturePng: PNG };
    await expect(deliver(db, advisor, roId, deliverIn, now)).rejects.toThrow(/안내 확인 1개/);
    await deliver(db, advisor, roId, { ...deliverIn, notices: ["photos", "care", "warranty", "returned"] }, now);
    [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("delivered");
  });
});
