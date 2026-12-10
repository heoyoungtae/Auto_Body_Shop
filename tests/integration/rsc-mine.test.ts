// 작업자 본인 관제 계정(대표 2026-12-10): 관제 로그인으로 확인해야 저장, 비밀번호·토큰 암호화
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appUser } from "@/db/schema";
import { clearMyRsc, myRsc, saveMyRsc, workerRsc } from "@/modules/partner/rsc-mine";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const fake = (ok: (b: { username: string; password: string }) => boolean): typeof fetch =>
  (async (_u: string, init?: RequestInit) => {
    const b = JSON.parse(String(init?.body ?? "{}"));
    return ok(b) ? new Response(JSON.stringify({ token: "tok-1" }), { status: 200 }) : new Response(JSON.stringify({ detail: "bad" }), { status: 401 });
  }) as typeof fetch;

describe("내 관제 계정", () => {
  it("틀리면 저장 안 함, 맞으면 암호화해 저장, 비밀번호 비우면 예전 것으로 확인, 지우기", async () => {
    const f = fake((b) => b.username === "kim" && b.password === "pw1");
    await expect(saveMyRsc(db, ids.tech1, "kim", "nope", f)).rejects.toThrow(/저장하지 않았습니다/);
    expect((await myRsc(db, ids.tech1)).has).toBe(false);
    await saveMyRsc(db, ids.tech1, " kim ", "pw1", f);
    const m = await myRsc(db, ids.tech1);
    expect(m).toMatchObject({ login: "kim", has: true });
    const [u] = await db.select().from(appUser).where(eq(appUser.id, ids.tech1));
    expect(u.rscPasswordEnc).not.toContain("pw1");
    expect(u.rscTokenEnc).not.toContain("tok-1");
    await saveMyRsc(db, ids.tech1, "kim", "", f);
    expect(await workerRsc(db, ids.tech1, f)).not.toBeNull();
    expect(await workerRsc(db, ids.tech2, f)).toBeNull();
    await clearMyRsc(db, ids.tech1);
    expect((await myRsc(db, ids.tech1)).has).toBe(false);
  });
});
