// 공정 묶음 설정(설정 › 작업·검사 기준 › 공정 묶음)과 변경 견적으로 더해진 공정 자동 배정(대표 2026-12-05)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting, workOrder, workStep } from "@/db/schema";
import type { PolicyKey } from "@/modules/platform/policy";
import { getEstimate, issueEstimate, reviewEstimate, reviseEstimate, saveLine, submitEstimate } from "@/modules/repair/estimate";
import { approveInStore } from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { loadWorkBasis, resetWorkBasis, saveGroups } from "@/modules/repair/work-basis-store";
import { DEFAULT_GROUPS, groupOf, groupOrderIssue, groupSteps } from "@/modules/repair/work-rules";
import { makeGroups } from "@/modules/repair/work-basis";
import { fillUnassigned, fillUnassignedTick } from "@/modules/repair/work";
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
const turnOn = (key: PolicyKey) => db.insert(policySetting).values({ key, value: 1, effectiveFrom: "2000-01-02", reason: "시험: 켬", changedBy: ids.owner });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

describe("공정 묶음 설정", () => {
  it("처음 값은 앱에 있던 세 묶음, 공정을 옮기고 이름을 바꾸면 묶음이 따라 바뀌고, 차례를 거스르면 저장하지 않는다", async () => {
    expect((await loadWorkBasis(db)).groups).toEqual(DEFAULT_GROUPS);
    expect(groupOrderIssue(DEFAULT_GROUPS)).toBeNull();
    // 조색을 판금 준비로(퍼티와 같은 차례라 됨), 첫 묶음 이름 바꿈
    const g = await saveGroups(db, owner(), { labels: { prep: "판금·퍼티" }, map: { color: "prep" } }, now);
    expect(groupOf("color", g.groups)).toBe("prep");
    expect(g.groups.find((x) => x.key === "prep")!.label).toBe("판금·퍼티");
    const steps = [
      { process: "sheet", seq: 1, endedAt: null },
      { process: "color", seq: 2, endedAt: null },
      { process: "paint", seq: 3, endedAt: null },
    ];
    expect(groupSteps(steps, g.groups).map((x) => [x.label, x.steps.length])).toEqual([
      ["판금·퍼티", 2],
      ["도장", 1],
    ]);
    // 도장(뒤 공정)을 판금 준비에 두면 마스킹(앞 공정)이 더 뒤 묶음이 되어 막힌다
    await expect(saveGroups(db, owner(), { labels: {}, map: { paint: "prep" } }, now)).rejects.toThrow(/먼저 하는 공정/);
    // 탈부착을 마무리로 옮기면 판금(뒤 공정)보다 뒤라 막힌다
    expect(groupOrderIssue(makeGroups({}, { detach: "finish" }))).toMatch(/탈착은/);
    // 대표만 바꾼다
    await expect(saveGroups(db, boss(), { labels: {}, map: { color: "paint" } }, now)).rejects.toThrow(/대표/);
    await resetWorkBasis(db, owner(), "groups", now);
    expect((await loadWorkBasis(db)).groups).toEqual(DEFAULT_GROUPS);
  });
});

describe("변경 견적으로 더해진 공정 자동 배정", () => {
  async function addOutsource(roId: string, estimateId: string) {
    const r = await reviseEstimate(db, advisor(), estimateId, now);
    await saveLine(db, advisor(), r.id, { payer: "general", category: "etc", name: "휠 수리 외주", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: 60, laborWon: null, note: "" }, now);
    const e = await getEstimate(db, r.id);
    for (const l of e.lines.filter((x) => x.category === "part" && !x.unitWon))
      await saveLine(db, advisor(), r.id, { id: l.id, payer: "general", category: "part", name: l.name, partCode: "D", partNo: "", qty: 1, unitWon: 180_000, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
    await submitEstimate(db, advisor(), r.id, now);
    await reviewEstimate(db, boss(), r.id, true, "", now);
    await issueEstimate(db, advisor(), r.id, now);
    const e2 = await getEstimate(db, r.id);
    await approveInStore(db, advisor(), r.id, { groups: approvalGroups(e2.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
    const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId));
    return db.select().from(workStep).where(eq(workStep.workOrderId, w.id));
  }

  it("자동 지시서가 켜져 있으면 더한 공정도 담당이 들어가고, 묶음이면 그 묶음 담당을 먼저 쓴다", async () => {
    await turnOn("simple.work_order_auto");
    await turnOn("simple.step_groups");
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId));
    const before = await db.select().from(workStep).where(eq(workStep.workOrderId, w.id));
    const prepWho = before.find((s) => groupOf(s.process) === "prep" && s.assignee)?.assignee ?? null;
    const after = await addOutsource(roId, estimateId);
    const added = after.filter((s) => !before.some((b) => b.id === s.id));
    expect(added.map((s) => s.process)).toEqual(["outsource"]);
    expect(added[0].assignee).toBeTruthy();
    if (prepWho) expect(added[0].assignee).toBe(prepWho);
  });

  it("자동 지시서가 꺼져 있으면(표준) 더한 공정은 공장장이 정한다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    // 표준: 지시서를 공장장이 만든다
    const { createWorkOrder } = await import("@/modules/repair/work");
    const wo = await createWorkOrder(db, boss(), roId, now);
    const before = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id));
    const after = await addOutsource(roId, estimateId);
    const added = after.filter((s) => !before.some((b) => b.id === s.id));
    expect(added).toHaveLength(1);
    expect(added[0].assignee).toBeNull();
  });

  it("이미 담당이 빈 공정도 10분마다 자동 배정한다(자동 지시서가 켜져 있을 때만)", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const { createWorkOrder } = await import("@/modules/repair/work");
    const wo = await createWorkOrder(db, boss(), roId, now);
    const empty = async () => (await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).filter((s) => !s.assignee).length;
    expect(await empty()).toBeGreaterThan(0);
    expect(await fillUnassigned(db, now)).toBe(0); // 꺼져 있으면 그대로
    await turnOn("simple.work_order_auto");
    expect(await fillUnassignedTick(db, new Date("2026-11-09T01:03:00Z"))).toBe(0); // 10분 차례가 아님
    expect(await fillUnassignedTick(db, new Date("2026-11-09T01:10:00Z"))).toBeGreaterThan(0);
    expect(await empty()).toBe(0);
  });
});
