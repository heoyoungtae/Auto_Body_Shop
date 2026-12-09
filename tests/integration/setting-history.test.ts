// 설정 › 바꾼 이력(대표 2026-12-09 "모든 설정 이력관리·롤백"): 어느 화면에서 바꿔도 기록되고, 한 건·시점으로 되돌린다
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, settingChange } from "@/db/schema";
import { DEFAULT_LOOK, loadAppLook, saveAppLook } from "@/modules/platform/app-look";
import { changePolicy, loadPolicy } from "@/modules/platform/policy";
import { changeBands, loadBands } from "@/modules/platform/delegation";
import { setRoles } from "@/modules/auth/service";
import { saveInsurer } from "@/modules/repair/insurers";
import { addMark, carryPath, listSettingChanges, markAt, mergeCfg, pointPlan, revertChange, revertPreview, revertToPoint, undoRevert } from "@/modules/platform/setting-history";
import { DEMO_PASSWORD } from "@/db/seed";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const now = new Date("2026-12-09T01:00:00Z");
const why = { reason: "시험" };
const cfgRows = async (key: string) => (await db.select().from(settingChange).where(eq(settingChange.key, key))).filter((r) => r.area === "cfg");

describe("기록", () => {
  it("app_config 를 바꾸면 누가·전·후가 남고, 묶음 안 이력 칸은 빠진다", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "제이모터스" }, now);
    const [r] = await cfgRows("app");
    expect(r.actorId).toBe(ids.owner);
    expect(r.before).toBeNull();
    expect((r.after as { name: string }).name).toBe("제이모터스");
    expect(r.after).not.toHaveProperty("history");
    const [v] = await listSettingChanges(db, { area: "cfg", key: "app" });
    expect(v.label).toBe("앱 설정(이름·색·잠금)");
    expect(v.who).toBeTruthy();
  });
  it("직원 개인 화면값·상태 칸만 바뀐 것은 남기지 않는다", async () => {
    await db.insert(appConfig).values({ key: `ui.user:${ids.owner}`, data: { theme: "dark" } });
    await db.insert(appConfig).values({ key: "server_ops", data: { status: { host: "a" } } });
    await db.insert(appConfig).values({ key: "server_ops", data: { status: { host: "b" } } }).onConflictDoUpdate({ target: appConfig.key, set: { data: { status: { host: "b" } } } });
    expect(await cfgRows(`ui.user:${ids.owner}`)).toHaveLength(0);
    expect(await cfgRows("server_ops")).toHaveLength(0);
    await db.update(appConfig).set({ data: { status: { host: "b" }, auto: { on: true } } }).where(eq(appConfig.key, "server_ops"));
    const rows = await cfgRows("server_ops");
    expect(rows).toHaveLength(1);
    expect(rows[0].after).toEqual({ auto: { on: true } });
  });
  it("비밀 값은 지문만 남는다", async () => {
    await db.insert(appConfig).values({ key: "techbay-rsc", data: { username: "a", passwordEnc: "enc:abc", lastOk: "x" } });
    const [r] = await cfgRows("techbay-rsc");
    expect(JSON.stringify(r.after)).not.toContain("enc:abc");
    expect((r.after as Record<string, string>).passwordEnc).toMatch(/^secret:/);
    expect(r.after).not.toHaveProperty("lastOk");
  });
  it("정책값·전결·역할·보험사도 남는다", async () => {
    await changePolicy(db, ids.owner, { key: "consult.follow_up_days", value: 5, effectiveFrom: "2026-12-09", reason: "시험" }, "2026-12-09");
    await changeBands(db, ids.owner, "purchase", [{ upTo: 100_000, role: "plant_manager" }, { upTo: null, role: "owner" }], "2026-12-09", null, "2026-12-09");
    await setRoles(db, ids.owner, ids.advisor, ["advisor", "quality"]);
    await saveInsurer(db, owner(), { name: "시험화재", kind: "insurer", rateWon: null, partsDiscount: "", note: "", active: true, contacts: [] }, now);
    const all = await listSettingChanges(db);
    const areas = all.map((r) => r.area);
    expect(areas).toEqual(expect.arrayContaining(["policy", "delegation", "roles", "insurer"]));
    const p = all.find((r) => r.area === "policy")!;
    expect(p.changes[0]).toMatchObject({ before: "처음 값", after: "5 일 뒤" });
  });
});

describe("되돌리기", () => {
  it("한 건 되돌리기 → 바로 전 값, 되돌린 것도 기록되어 다시 되돌린다", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "하나" }, now);
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "둘" }, new Date(now.getTime() + 1000));
    const [second] = await listSettingChanges(db, { area: "cfg", key: "app" });
    await revertChange(db, owner(), second.id, why, now);
    expect((await loadAppLook(db)).name).toBe("하나");
    const [rv] = await listSettingChanges(db, { area: "cfg", key: "app" });
    expect(rv.kind).toBe("revert");
    expect(rv.revertOf).toBe(second.id);
    await revertChange(db, owner(), rv.id, why, now);
    expect((await loadAppLook(db)).name).toBe("둘");
  });
  it("처음 저장을 되돌리면 지워져 처음 값으로", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "하나" }, now);
    const [first] = await listSettingChanges(db, { area: "cfg", key: "app" });
    await revertChange(db, owner(), first.id, why, now);
    expect(await loadAppLook(db)).toEqual(DEFAULT_LOOK);
  });
  it("정책값·역할 되돌리기, 대표만", async () => {
    await changePolicy(db, ids.owner, { key: "consult.follow_up_days", value: 5, effectiveFrom: "2026-12-09", reason: "시험" }, "2026-12-09");
    const [p] = await listSettingChanges(db, { area: "policy" });
    await expect(revertChange(db, { id: ids.advisor, roles: ["advisor"] }, p.id, why, now)).rejects.toThrow("대표");
    await revertChange(db, owner(), p.id, why, now);
    expect((await loadPolicy(db, "2026-12-09"))["consult.follow_up_days"]).toBe(3);
    await setRoles(db, ids.owner, ids.advisor, ["advisor", "quality"]);
    const [r] = await listSettingChanges(db, { area: "roles" });
    await revertChange(db, owner(), r.id, why, now);
    const [again] = await listSettingChanges(db, { area: "roles" });
    expect(again.kind).toBe("revert");
    expect(again.changes[0].after).not.toContain("품질");
  });
  it("보관 시점으로: 그 뒤에 바뀐 설정을 골라 되돌린다(상태 칸은 지금 값 그대로)", async () => {
    await db.insert(appConfig).values({ key: "server_ops", data: { auto: { on: false }, status: { host: "a" } } });
    const mid = await addMark(db, owner(), "단가 바꾸기 전", new Date(Date.now() + 1000));
    const at = (await markAt(db, mid))!.at;
    await new Promise((r) => setTimeout(r, 1100));
    await db.update(appConfig).set({ data: { auto: { on: true }, status: { host: "b" } } }).where(eq(appConfig.key, "server_ops"));
    await changeBands(db, ids.owner, "purchase", [{ upTo: 100_000, role: "plant_manager" }, { upTo: null, role: "owner" }], "2026-12-09", null, "2026-12-09");
    const plan = await pointPlan(db, at);
    expect(plan.map((p) => p.area).sort()).toEqual(["cfg", "delegation"]);
    expect(await revertToPoint(db, owner(), at, ["cfg|server_ops"], { reason: "시험", password: DEMO_PASSWORD }, now)).toMatchObject({ n: 1 });
    const [c] = await db.select().from(appConfig).where(eq(appConfig.key, "server_ops"));
    expect(c.data).toEqual({ auto: { on: false }, status: { host: "b" } });
    expect((await loadBands(db, "purchase", "2026-12-09"))[0].upTo).toBe(100_000);
  });
});

describe("실수 막기(대표 2026-12-09)", () => {
  it("이유 없이는 안 되고, 뒤에 또 바꾼 게 있으면 확인해야 하며, 미리보기는 지금 → 되돌린 뒤", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "하나" }, now);
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "둘" }, now);
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "셋" }, now);
    const list = await listSettingChanges(db, { area: "cfg", key: "app" });
    const second = list[1];
    await expect(revertChange(db, owner(), second.id, {}, now)).rejects.toThrow("이유");
    await expect(revertChange(db, owner(), second.id, why, now)).rejects.toThrow("1번 더");
    const pv = (await revertPreview(db, second.id))!;
    expect(pv.later).toHaveLength(1);
    expect(pv.changes.find((c) => c.after === "하나")?.before).toBe("셋");
    const created = await revertChange(db, owner(), second.id, { reason: "잘못 넣음", ackLater: true }, now);
    expect((await loadAppLook(db)).name).toBe("하나");
    const [rv] = await listSettingChanges(db, { area: "cfg", key: "app" });
    expect(created).toEqual([rv.id]);
    expect(rv.meta?.revertReason).toBe("잘못 넣음");
    // 방금 되돌린 것 취소
    expect(await undoRevert(db, owner(), created, now)).toBe(1);
    expect((await loadAppLook(db)).name).toBe("셋");
    await expect(undoRevert(db, owner(), created, now)).rejects.toThrow("또 바꿔");
  });
  it("취소는 30분 안, 되돌린 기록만", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "하나" }, now);
    const [c] = await listSettingChanges(db, { area: "cfg", key: "app" });
    await expect(undoRevert(db, owner(), [c.id], now)).rejects.toThrow("되돌린 기록이 아닙니다");
    const ids2 = await revertChange(db, owner(), c.id, why, now);
    await expect(undoRevert(db, owner(), ids2, new Date(Date.now() + 31 * 60_000))).rejects.toThrow("30분");
  });
  it("시점으로 되돌리기는 이유와 앱 비밀번호", async () => {
    const mid = await addMark(db, owner(), "전", new Date());
    await new Promise((r) => setTimeout(r, 20));
    const at = (await markAt(db, mid))!.at;
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, name: "하나" }, now);
    await expect(revertToPoint(db, owner(), at, ["cfg|app"], { reason: "시험", password: "틀림" }, now)).rejects.toThrow("비밀번호");
    await expect(revertToPoint(db, owner(), at, ["cfg|app"], { password: DEMO_PASSWORD }, now)).rejects.toThrow("이유");
    const r = await revertToPoint(db, owner(), at, ["cfg|app"], { reason: "시험", password: DEMO_PASSWORD }, now);
    expect(r.n).toBe(1);
    expect(await loadAppLook(db)).toEqual(DEFAULT_LOOK);
    expect(await undoRevert(db, owner(), r.ids, now)).toBe(1);
    expect((await loadAppLook(db)).name).toBe("하나");
  });
});

describe("값 잇기", () => {
  it("상태 칸·비밀 칸은 지금 값을 옮긴다", () => {
    expect(carryPath({ items: [{ id: "a", lastYm: "2026-12" }] }, { items: [{ id: "a", lastYm: "2026-10" }, { id: "b" }] }, ["items", "*", "lastYm"])).toEqual({ items: [{ id: "a", lastYm: "2026-12" }, { id: "b" }] });
    expect(mergeCfg({ a: 1, pw: "enc:new", seen: 3 }, { a: 2, pw: "secret:xx" }, { keep: [], ignore: ["seen"], secret: ["pw"] })).toEqual({ a: 2, pw: "enc:new", seen: 3 });
    expect(mergeCfg({ auto: 1, status: 2 }, null, { keep: ["auto"], ignore: [], secret: [] })).toEqual({ status: 2 });
    expect(mergeCfg({ a: 1 }, null, { keep: [], ignore: ["history"], secret: [] })).toBeNull();
  });
});
