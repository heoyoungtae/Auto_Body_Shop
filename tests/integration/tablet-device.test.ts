// 작업장 태블릿 기기 등록(대표 2026-12-11): 태블릿 계정은 비밀번호 로그인 안 됨, 등록한 기기에서만 저절로 로그인, 지우면 끝
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createUser, getCurrentUser, loginWithPassword } from "@/modules/auth/service";
import { deviceLogin, registerDevice, removeDevice, tabletAccounts, tabletDevices } from "@/modules/repair/tablet-device";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

describe("작업장 태블릿 기기", () => {
  it("등록한 기기에서만 저절로 로그인, 비밀번호 로그인 막음, 지우면 다시 안 됨", async () => {
    await expect(createUser(db, ids.owner, { loginId: "tab-mix", name: "섞음", roles: ["tablet", "technician"], password: "abcd1234" })).rejects.toThrow(/사람 역할과 함께/);
    const tid = await createUser(db, ids.owner, { loginId: "tablet1", name: "작업장 태블릿", roles: ["tablet"], password: "abcd1234" });
    expect((await tabletAccounts(db)).map((u) => u.id)).toEqual([tid]);
    await expect(loginWithPassword(db, "tablet1", "abcd1234")).rejects.toThrow(/비밀번호로 로그인하지 않습니다/);
    await expect(registerDevice(db, { id: ids.tech1, roles: ["technician"] }, "태블릿 1", tid)).rejects.toThrow(/대표/);
    await expect(registerDevice(db, owner(), "태블릿 1", ids.tech1)).rejects.toThrow(/작업장 태블릿/);
    const token = await registerDevice(db, owner(), "태블릿 1", tid);
    await expect(registerDevice(db, owner(), "태블릿 1", tid)).rejects.toThrow(/이미/);
    expect(await deviceLogin(db, "wrong")).toBeNull();
    const s = await deviceLogin(db, token);
    expect(s).toBeTruthy();
    const u = await getCurrentUser(db, s);
    expect(u?.roles).toEqual(["tablet"]);
    expect(u?.mustChangePassword).toBe(false);
    const [d] = await tabletDevices(db);
    expect(d.lastAt).toBeTruthy();
    await removeDevice(db, owner(), d.id);
    expect(await getCurrentUser(db, s)).toBeNull();
    expect(await deviceLogin(db, token)).toBeNull();
  });
});
