// 앱 설정(대표 2026-12-04): 회사 전체는 대표만·이력·되돌리기, 내 설정은 본인 계정에
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { clearUserUi, DEFAULT_LOOK, loadAppLook, loadUserUi, lookHistory, resetAppLook, revertAppLook, saveAppLook, saveUserUi } from "@/modules/platform/app-look";
import { shopName } from "@/modules/messaging/service";
import { getCurrentUser, keepLong, lockSession, loginWithPassword, setLockPin, shortenSession, unlockSession } from "@/modules/auth/service";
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

describe("자리 비우기 잠금(2묶음)", () => {
  const login = async (at = now) => loginWithPassword(db, "advisor", ids.password, {}, at);
  it("잠그면 세션은 남고 잠긴 표시, PIN 으로 풀린다", async () => {
    const token = await login();
    await setLockPin(db, ids.advisor, ids.password, "4827");
    await lockSession(db, token, "manual", now);
    expect(await getCurrentUser(db, token, now)).toMatchObject({ locked: true, hasPin: true });
    expect(await unlockSession(db, token, "4827", now)).toEqual({ ok: true });
    expect((await getCurrentUser(db, token, now))?.locked).toBe(false);
  });
  it("비밀번호로도 풀리고, 5번 틀리면 로그아웃", async () => {
    const token = await login();
    await lockSession(db, token, "idle", now);
    expect(await unlockSession(db, token, ids.password, now)).toEqual({ ok: true });
    await lockSession(db, token, "idle", now);
    for (let i = 1; i < 5; i++) expect(await unlockSession(db, token, "0000", now)).toEqual({ ok: false, loggedOut: false, left: 5 - i });
    expect(await unlockSession(db, token, "0000", now)).toMatchObject({ ok: false, loggedOut: true });
    expect(await getCurrentUser(db, token, now)).toBeNull();
  });
  it("회사 설정이 '비밀번호만'이면 PIN 으로는 안 풀린다", async () => {
    const token = await login();
    await setLockPin(db, ids.advisor, ids.password, "4827");
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, lock: { ...DEFAULT_LOOK.lock, method: "password" } }, now);
    await lockSession(db, token, "manual", now);
    expect(await unlockSession(db, token, "4827", now)).toMatchObject({ ok: false });
    expect(await unlockSession(db, token, ids.password, now)).toEqual({ ok: true });
  });
  it("PIN 은 숫자 4~6자리, 지금 비밀번호가 맞아야 정한다", async () => {
    await expect(setLockPin(db, ids.advisor, "wrong", "4827")).rejects.toThrow("지금 비밀번호");
    await expect(setLockPin(db, ids.advisor, ids.password, "12a4")).rejects.toThrow("숫자 4~6자리");
    await expect(setLockPin(db, ids.advisor, ids.password, "1111")).rejects.toThrow("같은 숫자");
    await setLockPin(db, ids.advisor, ids.password, "");
  });
  it("로그인 유지 시간은 설정을 따른다", async () => {
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, lock: { ...DEFAULT_LOOK.lock, sessionHours: 4 } }, now);
    const token = await login();
    expect(await getCurrentUser(db, token, new Date(now.getTime() + 3.9 * 3600_000))).not.toBeNull();
    expect(await getCurrentUser(db, token, new Date(now.getTime() + 4.1 * 3600_000))).toBeNull();
  });
  it("개인 휴대폰은 30일 유지, 쓸 때마다 늘어나고 공용 기기로 바꾸면 줄어든다(대표 2026-12-12)", async () => {
    const phone = "Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
    expect(await keepLong(db, phone, false)).toBe(true);
    expect(await keepLong(db, phone, true)).toBe(false);
    expect(await keepLong(db, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0", false)).toBe(false);
    expect(await keepLong(db, "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari/604.1", false)).toBe(false);
    const day = 86_400_000;
    const token = await loginWithPassword(db, "advisor", ids.password, { userAgent: phone }, now, { long: true });
    expect(await getCurrentUser(db, token, new Date(now.getTime() + 29 * day))).not.toBeNull();
    // 29일째 열었으니 그날부터 다시 30일
    expect(await getCurrentUser(db, token, new Date(now.getTime() + 58 * day))).not.toBeNull();
    expect(await getCurrentUser(db, token, new Date(now.getTime() + 89 * day))).toBeNull();
    const t2 = await loginWithPassword(db, "advisor", ids.password, { userAgent: phone }, now, { long: true });
    await shortenSession(db, t2, now);
    expect(await getCurrentUser(db, t2, new Date(now.getTime() + 13 * 3600_000))).toBeNull();
    // 설정 0 = PC 와 같게
    await saveAppLook(db, owner(), { ...DEFAULT_LOOK, lock: { ...DEFAULT_LOOK.lock, phoneDays: 0 } }, now);
    expect(await keepLong(db, phone, false)).toBe(false);
  });
});
