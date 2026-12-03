// 테크베이 기본 규칙 고치기·되돌리기(대표 결정 2026-12-03)
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { loadRules, resetRules, restoreRules, rulesHistory, saveRuleRow } from "@/modules/partner/techbay-check";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

describe("테크베이 기본 규칙 고치기·되돌리기", () => {
  it("줄 고치기 → 줄·묶음·전체 원래대로 → 이력으로 되돌리기", async () => {
    await expect(saveRuleRow(db, advisor(), "method:1", { remove: [], add: "뽑기" })).rejects.toThrow(/공장장·대표/);
    await expect(saveRuleRow(db, owner(), "nope", { remove: [], add: "x" })).rejects.toThrow(/없는/);
    await saveRuleRow(db, owner(), "method:1", { remove: ["펴"], add: "뽑기, 당김 작업" });
    expect(await loadRules(db)).toEqual({ "method:1": { add: ["뽑기", "당김작업"], remove: ["펴"] } });
    await expect(saveRuleRow(db, owner(), "method:1", { remove: ["펴"], add: "뽑기,당김작업" })).rejects.toThrow(/바뀐 것이 없습니다/);
    // 공장장이 바꾸면 대표에게 알림
    await saveRuleRow(db, manager(), "kind:D", { remove: [], add: "쭈그러짐" });
    await saveRuleRow(db, owner(), "method:3", { remove: ["칠"], add: "" });
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(notes.filter((n) => n.title.startsWith("테크베이 기본 규칙을 바꿨습니다")).length).toBe(1);
    // 한 줄 원래대로
    await resetRules(db, owner(), { key: "method:3" });
    expect(Object.keys(await loadRules(db)).sort()).toEqual(["kind:D", "method:1"]);
    // 묶음 원래대로
    await resetRules(db, owner(), { group: "요청 방법" });
    expect(Object.keys(await loadRules(db))).toEqual(["kind:D"]);
    // 전체 원래대로
    await resetRules(db, owner(), {});
    expect(await loadRules(db)).toEqual({});
    // 이력: 최근 것부터. '묶음 원래대로' 바꾸기 전으로 되돌리면 method:1 이 돌아온다
    const h = await rulesHistory(db);
    expect(h.map((x) => x.what)).toEqual(["모든 기본 규칙 원래대로", "요청 방법 묶음 원래대로", "요청 방법 한 줄 원래대로", "요청 방법 한 줄 고침", "손상 종류 한 줄 고침", "요청 방법 한 줄 고침"]);
    await restoreRules(db, owner(), h[1].at);
    expect(Object.keys(await loadRules(db)).sort()).toEqual(["kind:D", "method:1"]);
  });
});
