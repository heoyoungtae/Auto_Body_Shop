// 설정 › 작업·검사 기준(2묶음): 공정 자주 검사·사진, 최종 검사 항목, 입고 점검 목록을 설정에서 고치고 앱이 그 값을 쓴다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { addStepPhoto, assignRest, createWorkOrder, finishStep, getWorkOrder, startStep } from "@/modules/repair/work";
import { activeInspect, DEFAULT_WORK_BASIS } from "@/modules/repair/work-basis";
import { loadWorkBasis, moveInspectItem, removeInspectItem, resetWorkBasis, revertWorkBasis, saveInspectItem, saveIntakeLists, saveProcCfg, toggleInspectItem, workBasisHistory } from "@/modules/repair/work-basis-store";
import { itemsFor } from "@/modules/repair/inspect-rules";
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
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const later = (m: number) => new Date(now.getTime() + m * 1000);

describe("작업·검사 기준", () => {
  it("처음 값은 지금까지 앱에 있던 값", async () => {
    const wb = await loadWorkBasis(db);
    expect(wb).toEqual(DEFAULT_WORK_BASIS);
    expect(wb.procs.detach.checks.length).toBe(3);
    expect(activeInspect(wb).map((i) => i.key)).toContain("gap");
  });

  it("공정 자주 검사·사진을 바꾸면 다음에 끝내는 공정부터 그 기준", async () => {
    await expect(saveProcCfg(db, boss(), "detach", { checks: "a", photo: false, std: "" })).rejects.toThrow(/대표/);
    await saveProcCfg(db, owner(), "detach", { checks: "배터리 차단\n\n배터리 차단\n부품 보관", photo: false, std: "메모" }, now);
    expect((await loadWorkBasis(db)).procs.detach).toEqual({ checks: ["배터리 차단", "부품 보관"], photo: false, std: "메모" });

    const { roId } = await approvedRepair(db, ids, now, (names) => names.some((n) => n.includes("범퍼")));
    const { id } = await createWorkOrder(db, boss(), roId, now);
    await assignRest(db, boss(), id, { assignee: ids.tech1, planDate: "2026-11-10" }, now);
    const detach = (await getWorkOrder(db, id)).steps[0];
    await startStep(db, tech(), detach.id, now);
    await expect(finishStep(db, tech(), detach.id, { checks: ["배터리 차단"], detail: {}, note: "" }, now)).rejects.toThrow(/자주 검사 1개/);
    // 사진은 선택으로 바꿨으므로 사진 없이 끝난다
    await finishStep(db, tech(), detach.id, { checks: ["배터리 차단", "부품 보관", "엉뚱한 것"], detail: {}, note: "" }, now);
    const done = (await getWorkOrder(db, id)).steps[0];
    expect(done.endedAt).not.toBeNull();
    expect(done.checks).toEqual(["배터리 차단", "부품 보관"]);
    // 사진 필수로 되돌리면 다음 공정은 사진이 있어야
    await saveProcCfg(db, owner(), "color", { checks: "", photo: true, std: "" }, later(1));
    const color = (await getWorkOrder(db, id)).steps.find((s) => s.process === "color")!;
    await startStep(db, tech(), color.id, now);
    await expect(finishStep(db, tech(), color.id, { checks: [], detail: {}, note: "" }, now)).rejects.toThrow(/사진/);
    await addStepPhoto(db, tech(), color.id, WEBP);
    await finishStep(db, tech(), color.id, { checks: [], detail: {}, note: "" }, now);
  });

  it("최종 검사 항목: 더하기·고치기·끄기·차례·지우기, 처음 항목은 지우지 못함", async () => {
    await saveInspectItem(db, owner(), { group: "청결", label: "휠 세척", method: "육안", pass: "얼룩 없음", need: ["paint", "nope"] }, now);
    let wb = await loadWorkBasis(db);
    const added = wb.inspect.at(-1)!;
    expect(added).toMatchObject({ label: "휠 세척", need: ["paint"], builtin: false, on: true });
    expect(itemsFor(["paint"], false, false, activeInspect(wb)).some((i) => i.key === added.key)).toBe(true);
    expect(itemsFor(["detach"], false, false, activeInspect(wb)).some((i) => i.key === added.key)).toBe(false);
    await saveInspectItem(db, owner(), { key: added.key, group: "청결", label: "휠·타이어 세척", method: "", pass: "", need: [] }, later(1));
    await toggleInspectItem(db, owner(), "film", later(2));
    await moveInspectItem(db, owner(), added.key, "up", later(3));
    wb = await loadWorkBasis(db);
    expect(wb.inspect.find((i) => i.key === "film")!.on).toBe(false);
    expect(activeInspect(wb).some((i) => i.key === "film")).toBe(false);
    expect(wb.inspect.at(-2)!.label).toBe("휠·타이어 세척");
    await expect(removeInspectItem(db, owner(), "scope", later(4))).rejects.toThrow(/끕니다/);
    await removeInspectItem(db, owner(), added.key, later(5));
    expect((await loadWorkBasis(db)).inspect.some((i) => i.key === added.key)).toBe(false);
    // 지운 것 되돌리기
    const h = await workBasisHistory(db);
    expect(h[0].what).toMatch(/지움/);
    await revertWorkBasis(db, owner(), h[0].at, later(6));
    wb = await loadWorkBasis(db);
    expect(wb.inspect.some((i) => i.key === added.key)).toBe(true);
    expect(wb.inspect.find((i) => i.key === "film")!.on).toBe(false); // 다른 바꿈은 그대로
    await resetWorkBasis(db, owner(), "inspect", later(7));
    expect((await loadWorkBasis(db)).inspect).toEqual(DEFAULT_WORK_BASIS.inspect);
  });

  it("입고 점검 목록", async () => {
    await saveIntakeLists(db, owner(), { bodyNotes: "알루미늄 패널\n카본 패널", devices: "블랙박스" }, now);
    const wb = await loadWorkBasis(db);
    expect(wb.bodyNotes).toEqual(["알루미늄 패널", "카본 패널"]);
    expect(wb.devices).toEqual(["블랙박스"]);
    await expect(saveIntakeLists(db, owner(), { bodyNotes: "알루미늄 패널\n카본 패널", devices: "블랙박스" }, later(1))).rejects.toThrow(/바뀐 것이 없습니다/);
  });
});
