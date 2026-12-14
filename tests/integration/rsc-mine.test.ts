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

describe("관제 권한 확인(대표 2026-12-14)", () => {
  it("계정마다 관제 '내 정보'만 읽어 작업 보드 고치기 권한을 적는다(관제에 쓰지 않음)", async () => {
    const calls: string[] = [];
    const tok: Record<string, string> = { kim: "t-kim", lee: "t-lee" };
    const f = (async (u: string, init?: RequestInit) => {
      const m = init?.method ?? "GET";
      calls.push(`${m} ${new URL(u).pathname}`);
      if (u.endsWith("/api/auth/login")) {
        const b = JSON.parse(String(init?.body ?? "{}"));
        return b.username === "bad" ? new Response(JSON.stringify({ detail: "bad" }), { status: 401 }) : new Response(JSON.stringify({ token: tok[b.username] ?? "t-x" }), { status: 200 });
      }
      if (u.endsWith("/api/admin/auth/me")) {
        const t = String((init?.headers as Record<string, string>)?.Authorization ?? "");
        const edit = t.includes("t-lee");
        return new Response(JSON.stringify({ role: edit ? "vendor_manager" : "worker", display_name: "x", access_matrix: { workBoard: { pc: { can_edit: edit }, tablet: { can_edit: edit }, mobile: { can_edit: edit } } } }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    await saveMyRsc(db, ids.tech1, "kim", "pw", f);
    await saveMyRsc(db, ids.tech2, "lee", "pw", f);
    const { rscCheckRights, loadRscRights } = await import("@/modules/partner/rsc-service");
    await expect(rscCheckRights(db, { id: ids.tech1, roles: ["technician"] }, f)).rejects.toThrow(/대표/);
    calls.length = 0;
    const r = await rscCheckRights(db, { id: ids.owner, roles: ["owner"] }, f);
    expect(r.rows.map((x) => [x.login, x.role, x.edit?.tablet])).toEqual(
      expect.arrayContaining([
        ["kim", "worker", false],
        ["lee", "vendor_manager", true],
      ]),
    );
    expect(calls.every((c) => c.startsWith("GET ") || c === "POST /api/auth/login")).toBe(true);
    expect((await loadRscRights(db))?.rows).toHaveLength(r.rows.length);
  });
});
