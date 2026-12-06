// 설정 › 인사 기준(4묶음): 작업 배정(공정 역량·자동 배정 대상·차례), 온보딩·평가·퇴직 항목 이름, 인사 숫자는 정책값
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { policySetting, workOrder, workStep } from "@/db/schema";
import { defaultPolicy, type PolicyKey } from "@/modules/platform/policy";
import { assignmentIssue, PROCESS_SKILL } from "@/modules/staff/rules";
import { defaultPeopleBasis, normPeopleBasis } from "@/modules/staff/people-basis";
import { loadPeopleBasis, peopleBasisHistory, resetPeopleBasis, revertPeopleBasis, saveAssignBasis, saveItemTexts, saveSkillBook } from "@/modules/staff/people-basis-store";
import { levelImpact } from "@/modules/staff/competency-impact";
import { checkAssignment } from "@/modules/staff/service";
import { approvedRepair } from "./flow";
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
const later = (m: number) => new Date(now.getTime() + m * 1000);
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const setPolicy = (key: PolicyKey, value: number) => db.insert(policySetting).values({ key, value, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });

describe("인사 기준", () => {
  it("처음 값은 지금까지 앱에 있던 값", async () => {
    const pb = await loadPeopleBasis(db);
    expect(pb).toEqual(defaultPeopleBasis());
    expect(pb.processSkill.paint).toBe("paint");
    expect(pb.processSkill.outsource).toBe("");
    expect(pb.assignPool).toBe("tech");
    const p = defaultPolicy();
    expect([p["competency.mentor_level"], p["competency.inspector_level"], p["hr.onboard_window_days"], p["hr.training_hire_due_days"], p["hr.training_effect_days"], p["hr.training_pass_score"], p["leave.overtime_after_days"], p["leave.late_report_days"], p["leave.sick_proof_days"]]).toEqual([3, 3, 120, 14, 30, 80, 7, 30, 3]);
    // 지도자 단계를 바꾸면 그 단계로 판정
    expect(assignmentIssue("paint", { paint: 1 }, { paint: 3 }, 2)).toBeNull();
    expect(assignmentIssue("paint", { paint: 1 }, { paint: 3 }, 2, 4)).toMatch(/4단계/);
    expect(assignmentIssue("paint", { paint: 1 }, null, 2, 3, null)).toBeNull();
    expect(PROCESS_SKILL.detach).toBe("detach");
  });

  it("공정 역량을 바꾸면 배정 확인이 그 역량을 본다", async () => {
    await expect(saveAssignBasis(db, boss(), { processSkill: {}, assignPool: "tech", assignOrder: "steps" })).rejects.toThrow(/대표/);
    const before = await checkAssignment(db, "paint", ids.manager, null);
    await saveAssignBasis(db, owner(), { processSkill: { paint: "" }, assignPool: "tech", assignOrder: "steps" }, now);
    expect((await loadPeopleBasis(db)).processSkill.paint).toBe("");
    expect(await checkAssignment(db, "paint", ids.manager, null)).toBeNull();
    expect(before === null || typeof before === "string").toBe(true);
    await expect(saveAssignBasis(db, owner(), { processSkill: { paint: "" }, assignPool: "tech", assignOrder: "steps" }, later(1))).rejects.toThrow(/바뀐 것이 없습니다/);
    await expect(saveAssignBasis(db, owner(), { processSkill: {}, assignPool: "all", assignOrder: "steps" }, later(1))).rejects.toThrow(/대상/);
    const hs = await peopleBasisHistory(db);
    await revertPeopleBasis(db, owner(), hs[0].at, later(2));
    expect((await loadPeopleBasis(db)).processSkill.paint).toBe("paint");
  });

  it("자동 배정 대상에 공장장을 넣으면 공장장도 맡는다", async () => {
    await setPolicy("simple.work_order_auto", 1);
    // 역량 확인을 모두 끄고 공장장을 대상에 넣는다
    const off = Object.fromEntries(Object.keys(defaultPeopleBasis().processSkill).map((p) => [p, ""]));
    await saveAssignBasis(db, owner(), { processSkill: off, assignPool: "tech_pm", assignOrder: "minutes" }, now);
    const { roId } = await approvedRepair(db, ids, now);
    const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId));
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, w.id));
    expect(steps.every((s) => s.assignee)).toBe(true);
    for (const s of steps) expect([ids.tech1, ids.tech2, ids.manager]).toContain(s.assignee);
  });

  it("온보딩·평가·퇴직 항목 이름을 고치고 처음 값으로 돌린다", async () => {
    await saveItemTexts(db, owner(), "onboard", { contract: { label: "근로계약서", day: "3", who: "대표" } }, now);
    let pb = await loadPeopleBasis(db);
    expect(pb.onboard.contract).toEqual({ label: "근로계약서", day: 3, who: "대표" });
    await saveItemTexts(db, owner(), "review", { quality: { label: "품질·재작업", std: "" } }, later(1));
    await saveItemTexts(db, owner(), "exit", { handover: { label: "업무 인계" } }, later(2));
    pb = await loadPeopleBasis(db);
    expect(pb.review.quality).toEqual({ label: "품질·재작업", std: "" });
    expect(pb.exit.handover.label).toBe("업무 인계");
    await resetPeopleBasis(db, owner(), "onboard", later(3));
    expect((await loadPeopleBasis(db)).onboard).toEqual(defaultPeopleBasis().onboard);
    // 빈 이름·이상한 날수는 처음 값으로 읽는다
    expect(normPeopleBasis({ onboard: { contract: { label: "", day: -5 } } }).onboard.contract).toEqual(defaultPeopleBasis().onboard.contract);
  });
});

describe("역량 직무·단계(2026-12-06)", () => {
  it("옛 저장값은 탈착·부착·조색을 새 직무로 옮기고, 연마·조색·용접은 끈 채로 둔다", () => {
    const pb = normPeopleBasis({ processSkill: { detach: "sheet", assemble: "sheet", color: "color", polish: "polish", paint: "" } });
    expect(pb.processSkill.detach).toBe("detach");
    expect(pb.processSkill.assemble).toBe("detach");
    expect(pb.processSkill.color).toBe("paint");
    expect(pb.processSkill.polish).toBe("");
    expect(pb.processSkill.paint).toBe("");
    expect(pb.skills.filter((x) => !x.on).map((x) => x.key)).toEqual(["weld", "color", "polish"]);
  });

  it("직무 이름·차례·켜기를 고치고 새 직무를 더하며, 끈 직무는 배정 확인에서 빠진다", async () => {
    const pb = await loadPeopleBasis(db);
    const skills = pb.skills.map((x, i) => ({ key: x.key, label: x.key === "equip" ? "보정" : x.label, on: x.key === "paint" ? false : x.on, order: x.key === "inspect" ? 0 : i + 1 }));
    await saveSkillBook(db, owner(), { skills, added: ["유리 교환", ""], levels: { 1: { label: "배우는 중", can: "" } }, boardFilter: "all", rscAlertMin: 0 }, now);
    const next = await loadPeopleBasis(db);
    expect(next.skills[0].key).toBe("inspect");
    expect(next.skills.find((x) => x.key === "equip")?.label).toBe("보정");
    expect(next.skills.find((x) => x.label === "유리 교환")).toMatchObject({ key: "x1", on: true });
    expect(next.levels["1"].label).toBe("배우는 중");
    expect(next.levels["2"].label).toBe(defaultPeopleBasis().levels["2"].label);
    expect([next.boardFilter, next.rscAlertMin]).toEqual(["all", 0]);
    expect(await checkAssignment(db, "paint", ids.tech1, null)).toBeNull();
    await expect(saveSkillBook(db, boss(), { skills, added: [], levels: {}, boardFilter: "all", rscAlertMin: 0 }, later(1))).rejects.toThrow(/대표/);
    await expect(saveSkillBook(db, owner(), { skills, added: ["판금"], levels: {}, boardFilter: "all", rscAlertMin: 0 }, later(1))).rejects.toThrow(/이미/);
    await resetPeopleBasis(db, owner(), "skillBook", later(2));
    const back = await loadPeopleBasis(db);
    expect(back.skills.find((x) => x.key === "paint")?.on).toBe(true);
    expect(back.skills.find((x) => x.key === "x1")?.on).toBe(false);
  });

  it("단계를 고를 때 미치는 영향을 알려 준다", () => {
    const base = { skill: "탈착·부착", uses: ["탈착", "부착"], inspect: false, minSolo: 2, mentorLevel: 3, inspectorLevel: 3, boardSolo: true, openSteps: 0, needsConfirm: false };
    const up = levelImpact({ ...base, from: 0, to: 2 }).map((x) => x.text).join(" ");
    expect(up).toMatch(/혼자 맡을 수 있게/);
    expect(up).toMatch(/작업 보드/);
    const down = levelImpact({ ...base, from: 3, to: 1, openSteps: 2, needsConfirm: true }).map((x) => x.text).join(" ");
    expect(down).toMatch(/혼자 맡지 못합니다/);
    expect(down).toMatch(/지도자로 정할 수 없게/);
    expect(down).toMatch(/2건/);
    expect(down).toMatch(/대표가 확인/);
    expect(levelImpact({ ...base, uses: [], inspect: true, from: 2, to: 3 })[0].text).toMatch(/최종 검사를 시작할 수 있게/);
    expect(levelImpact({ ...base, uses: [], from: 1, to: 2 }).map((x) => x.text).join(" ")).toMatch(/배정에는 쓰지 않는/);
  });
});
