// 앱 설정(대표 2026-12-04): 회사 전체는 대표만·이력·되돌리기, 내 설정은 본인 계정에
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { clearUserUi, DEFAULT_LOOK, loadAppLook, loadUserUi, lookHistory, resetAppLook, revertAppLook, saveAppLook, saveUserUi } from "@/modules/platform/app-look";
import { shopName } from "@/modules/messaging/service";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const now = new Date("2026-12-04T07:00:00Z");

describe("앱 설정 › 회사 전체", () => {
  it("처음에는 앱 안에 박혀 있던 값 그대로", async () => {
    expect(await loadAppLook(db)).toEqual(DEFAULT_LOOK);
    expect(await shopName(db)).toBe("제이모터스 자동차공업사");
  });
  it("대표가 바꾸면 문자 머리말도 바뀌고, 이력에서 되돌린다", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "제이모터스", accent: "navy" }, now);
    expect((await loadAppLook(db)).accent).toBe("navy");
    expect(await shopName(db)).toBe("제이모터스");
    const [h] = await lookHistory(db);
    expect(h.what).toBe("앱 이름 '제이모터스', 강조색 로고 남색");
    await revertAppLook(db, owner(), h.at, new Date(now.getTime() + 1000));
    expect(await loadAppLook(db)).toEqual(DEFAULT_LOOK);
    expect(await lookHistory(db)).toHaveLength(2);
  });
  it("바뀐 것이 없으면 저장하지 않고, 상담원은 못 바꾼다", async () => {
    await expect(saveAppLook(db, owner(), DEFAULT_LOOK, now)).rejects.toThrow("바뀐 것이 없습니다");
    await expect(saveAppLook(db, advisor(), { ...DEFAULT_LOOK, name: "x" }, now)).rejects.toThrow("대표");
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, shortName: "제이" }, now);
    await resetAppLook(db, owner(), new Date(now.getTime() + 1000));
    expect((await loadAppLook(db)).shortName).toBe("제이모터스");
  });
});

describe("앱 설정 › 내 설정", () => {
  it("고친 적 없으면 없음(회사 처음 값), 고치면 내 계정에 남고 다른 직원은 그대로", async () => {
    expect(await loadUserUi(db, ids.advisor)).toBeNull();
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, defaults: { theme: "dark", font: "md", density: "auto" } }, now);
    expect(await saveUserUi(db, ids.advisor, { font: "lg" })).toEqual({ theme: "dark", font: "lg", density: "auto" });
    expect(await saveUserUi(db, ids.advisor, { theme: "light" })).toEqual({ theme: "light", font: "lg", density: "auto" });
    expect(await loadUserUi(db, ids.owner)).toBeNull();
    await clearUserUi(db, ids.advisor);
    expect(await loadUserUi(db, ids.advisor)).toBeNull();
  });
});
