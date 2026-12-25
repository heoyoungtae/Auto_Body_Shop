// 읽기 전용 개발자 창구(대표 2026-12-19): 대표만 발급, 조회만, 비밀 칸·로그인 표 못 봄, 회수·기간 끝이면 못 씀
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, auditLog } from "@/db/schema";
import { eq } from "drizzle-orm";
import { checkDevPhoto, checkDevSql, devKeysView, findDevKey, issueDevKey, readDevPhoto, resetDevRoleCache, revokeDevKey, runDevQuery } from "@/modules/platform/dev-access";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveStored } from "@/modules/platform/storage";
import { repairOrder } from "@/db/schema";
import { seedShop, testDb } from "./db";
import { estimating } from "./flow";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
  resetDevRoleCache();
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

describe("개발자 창구", () => {
  it("대표만, 앱 비밀번호가 맞아야 발급하고 열쇠는 해시로만 남긴다", async () => {
    await expect(issueDevKey(db, { id: ids.manager, roles: ["plant_manager"] }, { label: "Claude", days: 7, password: ids.password })).rejects.toThrow(/대표만/);
    await expect(issueDevKey(db, owner(), { label: "Claude", days: 7, password: "틀림" })).rejects.toThrow(/비밀번호/);
    await expect(issueDevKey(db, owner(), { label: "Claude", days: 366, password: ids.password })).rejects.toThrow(/1~365일/);
    const { token } = await issueDevKey(db, owner(), { label: "Claude", days: 7, password: ids.password });
    expect(token.startsWith("absdev_")).toBe(true);
    const view = await devKeysView(db);
    expect(view).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain(token);
    expect(await findDevKey(db, token)).not.toBeNull();
    expect(await findDevKey(db, token + "x")).toBeNull();
  });

  it("조회는 되고, 고치기·비밀 칸·로그인 표는 못 하며 감사 기록이 남는다", async () => {
    const { token } = await issueDevKey(db, owner(), { label: "Claude", days: 7, password: ids.password });
    const key = (await findDevKey(db, token))!;
    const r = await runDevQuery(db, key, "select id, name from app_user order by name;", "1.2.3.4");
    expect(r.rowCount).toBeGreaterThan(0);
    await expect(runDevQuery(db, key, "select password_hash from app_user", null)).rejects.toThrow(/조회 오류/);
    await expect(runDevQuery(db, key, "select * from session", null)).rejects.toThrow(/조회 오류/);
    await expect(runDevQuery(db, key, "with x as (delete from app_user returning id) select * from x", null)).rejects.toThrow(/조회 오류/);
    await expect(runDevQuery(db, key, "update app_user set name = 'x'", null)).rejects.toThrow(/조회\(SELECT·WITH\)만/);
    await expect(runDevQuery(db, key, "select 1; delete from app_user", null)).rejects.toThrow(/한 문장/);
    const logs = await db.select().from(auditLog).where(eq(auditLog.action, "server.dev_query"));
    expect(logs.length).toBeGreaterThanOrEqual(4);
    expect((await devKeysView(db))[0].uses).toBeGreaterThanOrEqual(4);
  });

  it("회사 설정은 비밀값을 지운 보기로만 읽는다", async () => {
    await db
      .insert(appConfig)
      .values([
        { key: "rsc_test", data: { username: "shop", passwordEnc: "x1", follow: { on: true, intervalSec: 10 }, list: [{ name: "a", tokenPending: { enc: "y" } }] } },
        { key: "dev_access", data: { keys: [{ hash: "h" }] } },
        { key: "domain", data: { registrar: { pwEnc: "z" } } },
      ])
      .onConflictDoNothing();
    const { token } = await issueDevKey(db, owner(), { label: "Claude", days: 7, password: ids.password });
    const key = (await findDevKey(db, token))!;
    await expect(runDevQuery(db, key, "select * from app_config", null)).rejects.toThrow(/dev_app_config/);
    const r = await runDevQuery(db, key, "select key, data from dev_app_config where key in ('rsc_test', 'dev_access', 'domain')", null);
    expect(r.rows.map((x) => x.key)).toEqual(["rsc_test"]);
    expect(r.rows[0].data).toEqual({ username: "shop", follow: { on: true, intervalSec: 10 }, list: [{ name: "a" }] });
  });

  it("회수하면 바로 못 쓴다", async () => {
    const { token, key } = await issueDevKey(db, owner(), { label: "Claude", days: 1, password: ids.password });
    await revokeDevKey(db, owner(), key.id);
    expect(await findDevKey(db, token)).toBeNull();
    expect(await findDevKey(db, token, Date.now())).toBeNull();
  });

  it("기간이 지나면 못 쓴다", async () => {
    const { token } = await issueDevKey(db, owner(), { label: "Claude", days: 1, password: ids.password }, new Date("2026-12-01T00:00:00Z"));
    expect(await findDevKey(db, token, Date.parse("2026-12-01T12:00:00Z"))).not.toBeNull();
    expect(await findDevKey(db, token, Date.parse("2026-12-02T00:00:01Z"))).toBeNull();
  });
});

describe("차 사진 보기", () => {
  beforeAll(() => {
    process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
  });
  it("차 사진 폴더의 사진·동영상만 열고, 서명·다른 폴더는 열지 않으며 감사 기록이 남는다", async () => {
    const { token } = await issueDevKey(db, owner(), { label: "Claude", days: 7, password: ids.password });
    const key = (await findDevKey(db, token))!;
    const photo = "wo/wo-2612-9999/aaaa.webp";
    await mkdir(dirname(resolveStored(photo)), { recursive: true });
    await writeFile(resolveStored(photo), Buffer.from("RIFF0000WEBP"));
    const r = await readDevPhoto(db, key, "/" + photo.toUpperCase(), "1.2.3.4");
    expect(r.rel).toBe(photo);
    expect(r.bytes.length).toBe(12);
    await expect(readDevPhoto(db, key, "wo/wo-2612-9999/none.jpg", null)).rejects.toThrow(/없는 파일/);
    for (const bad of ["hr/u1/x.bin", "exp/1/a.jpg", "quotes/q/a.pdf", "estimate/e/a.png", "sign/u/a.png", "qa/qa-1/a.jpg", "ro/../hr/x.jpg", "ro/ro-1/a.pdf", "quarantine/a.jpg"])
      expect((await checkDevPhoto(db, bad)).ok, bad).toBe(false);
    expect((await checkDevPhoto(db, "ro/ro-2612-0001/b.jpg")).ok).toBe(true);
    expect((await checkDevPhoto(db, "report/x/c.mp4")).ok).toBe(true);
    expect((await checkDevPhoto(db, "tb-req/abc/d.jpg")).ok).toBe(true);
    const roId = await estimating(db, ids, new Date("2026-12-01T09:00:00+09:00"));
    await db.update(repairOrder).set({ signaturePath: "ro/ro-x/sig.png" }).where(eq(repairOrder.id, roId));
    expect(await checkDevPhoto(db, "ro/ro-x/sig.png")).toEqual({ ok: false, why: "서명 그림은 받을 수 없습니다" });
    expect((await checkDevPhoto(db, "ro/ro-x/photo.png")).ok).toBe(true);
    const logs = await db.select().from(auditLog).where(eq(auditLog.action, "server.dev_photo"));
    expect(logs.length).toBe(2);
  });
});

describe("문장 점검", () => {
  it("조회 한 문장만 받는다", () => {
    expect(checkDevSql("select 1;").ok).toBe(true);
    expect(checkDevSql("with a as (select 1) select * from a").ok).toBe(true);
    expect(checkDevSql("select set_config('role', 'postgres', true)").ok).toBe(false);
    expect(checkDevSql("select pg_sleep(100)").ok).toBe(false);
    expect(checkDevSql("select * into t from app_user").ok).toBe(false);
    expect(checkDevSql("").ok).toBe(false);
  });
});
