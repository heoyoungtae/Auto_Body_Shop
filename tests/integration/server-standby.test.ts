// 사무실 대기 서버(대표 2026-12-21): '집 서버 준비' 넘기기·상태 받기·끊김 알림
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { agentReport } from "@/modules/platform/server-ops";
import { requestStandbyPrepare, standbyView } from "@/modules/platform/server-standby";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const t = (min: number) => new Date(Date.parse("2026-12-21T10:00:00+09:00") + min * 60_000);
const KEY = `ssh-ed25519 ${"B".repeat(68)} abs-server-to-standby`;

describe("사무실 대기 서버", () => {
  it("대표 요청을 미니 PC 가 한 번만 받아 가고, 준비 결과와 설치 명령을 보여 준다", async () => {
    await expect(requestStandbyPrepare(db, { id: ids.manager, roles: ["plant_manager"] }, t(0))).rejects.toThrow(/대표/);
    await requestStandbyPrepare(db, { id: ids.owner, roles: ["owner"] }, t(0));
    await expect(requestStandbyPrepare(db, { id: ids.owner, roles: ["owner"] }, t(0))).rejects.toThrow(/이미/);
    expect((await standbyView(db, t(0).getTime())).waiting).toBe(true);

    // 짧은 확인(poll)에서도 받아 간다. 다른 일 없이 한 번만
    expect(await agentReport(db, { poll: true }, t(1))).toMatchObject({ standbyGo: true });
    expect(await agentReport(db, { poll: true }, t(1))).not.toHaveProperty("standbyGo");
    expect((await standbyView(db, t(1).getTime())).running).toBe(true);

    await agentReport(db, { standby: { ready: false, ts: { installed: true, state: "NeedsLogin", loginUrl: "https://login.tailscale.com/a/xyz" }, pubKey: "", sync: null }, standbyResult: { ok: false, login: true, message: "Tailscale 로그인이 필요합니다" } }, t(2));
    let v = await standbyView(db, t(2).getTime());
    expect(v).toMatchObject({ running: false, health: "off", result: { ok: false, login: true } });
    expect(v.agent?.ts.loginUrl).toBe("https://login.tailscale.com/a/xyz");

    await agentReport(db, { standby: { ready: true, ts: { installed: true, state: "Running", ip: "100.90.1.2" }, pubKey: KEY, sync: null } }, t(5));
    v = await standbyView(db, t(5).getTime());
    expect(v.health).toBe("setup");
    expect(v.command).toContain(`'${KEY}'`);
    expect(v.rep?.connected ?? false).toBe(false); // 시험 DB 에는 복제가 없다
  });

  it("한 번도 정상이 아니었으면 끊김 알림을 보내지 않는다", async () => {
    for (const m of [0, 40, 80]) await agentReport(db, { status: { host: "abs-server" }, standby: { ready: true, ts: {}, pubKey: KEY, sync: { at: "2026-12-21T01:00:00Z", ok: false, message: "사무실 대기 서버를 아직 찾지 못했습니다" } } }, t(m));
    const n = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(n.filter((x) => /대기 서버/.test(x.title + (x.body ?? "")))).toHaveLength(0);
  });
});
