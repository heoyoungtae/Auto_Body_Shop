// 설정 › 견적 기준 › 항목 구분 기준 저장·이력·되돌리기(대표 2026-12-08)
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { basisHistory, loadBasis, resetBasis, revertBasis, saveCatRule, saveCodeCats } from "@/modules/repair/estimate-basis-store";
import { laborCatalog } from "@/modules/repair/labor-store";
import { DEFAULT_CAT_RULES } from "@/modules/repair/line-cat-rules";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const at = (m: number) => new Date(Date.UTC(2026, 11, 8, 5, m));

describe("항목 구분 기준", () => {
  it("범퍼 탈부착 규칙 켜기·되돌리기, 대표만 바꿈", async () => {
    await expect(saveCatRule(db, advisor(), { op: "toggle", id: "bumper-detach" })).rejects.toThrow();
    await saveCatRule(db, owner(), { op: "toggle", id: "bumper-detach" }, undefined, at(1));
    expect((await loadBasis(db)).catRules.find((r) => r.id === "bumper-detach")?.on).toBe(true);
    const h = await basisHistory(db);
    expect(h[0].what).toContain("켬");
    await revertBasis(db, owner(), h[0].at, at(2));
    expect((await loadBasis(db)).catRules).toEqual(DEFAULT_CAT_RULES);
  });
  it("규칙 더하기·▲·지우기", async () => {
    await saveCatRule(db, owner(), { op: "save", rule: { name: "후드 탈부착", kinds: ["ri"], parts: ["hood"], cat: "etc" } }, undefined, at(1));
    let rules = (await loadBasis(db)).catRules;
    const id = rules.at(-1)!.id;
    expect(rules.at(-1)?.name).toBe("후드 탈부착");
    await saveCatRule(db, owner(), { op: "up", id }, undefined, at(2));
    rules = (await loadBasis(db)).catRules;
    expect(rules.at(-2)?.id).toBe(id);
    await saveCatRule(db, owner(), { op: "delete", id }, undefined, at(3));
    expect((await loadBasis(db)).catRules).toEqual(DEFAULT_CAT_RULES);
  });
  it("공임 항목 구분: 바꾼 것만 저장, 견적 고르기 구분에도 쓰임, 처음 값으로", async () => {
    await saveCodeCats(db, owner(), { "RI-bumper": "bumper", "SHT-door": "sheet" }, { "RI-bumper": "범퍼" }, at(1));
    expect((await loadBasis(db)).codeCats).toEqual({ "RI-bumper": "bumper" });
    expect((await laborCatalog(db)).find((d) => d.code === "RI-bumper")?.cat).toBe("bumper");
    expect((await basisHistory(db))[0].what).toContain("범퍼 탈부착→범퍼 오버홀");
    await resetBasis(db, owner(), "cats", at(2));
    expect((await loadBasis(db)).codeCats).toEqual({});
  });
});
