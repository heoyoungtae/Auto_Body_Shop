// 사무실 대기 서버(대표 2026-12-21): '집 서버 준비' 넘기기·상태 받기·끊김 알림
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, notification } from "@/db/schema";
import { agentReport, requestUpdate } from "@/modules/platform/server-ops";
import { requestStandbyPrepare, setStandbyDetect, setStandbyManagerSwitch, standbyIsOwner, standbyView, submitStandbyTunnelToken } from "@/modules/platform/server-standby";
import { sendStandbyPush } from "@/modules/platform/standby-push";
import { staffPush } from "@/db/schema";
import { vapidKeys } from "@/modules/carbook/push";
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
  it("끊김 판단(초)은 대표만, 처음 5초·10초, 판단은 간격의 두 배 이상", async () => {
    expect(await standbyView(db, t(0).getTime())).toMatchObject({ probeSec: 5, downSec: 10, managerSwitch: false });
    await expect(setStandbyDetect(db, { id: ids.manager, roles: ["plant_manager"] }, { probeSec: 5, downSec: 30 })).rejects.toThrow(/대표/);
    await expect(setStandbyDetect(db, { id: ids.owner, roles: ["owner"] }, { probeSec: 1, downSec: 30 })).rejects.toThrow(/2~60/);
    await expect(setStandbyDetect(db, { id: ids.owner, roles: ["owner"] }, { probeSec: 10, downSec: 15 })).rejects.toThrow(/두 배/);
    await setStandbyDetect(db, { id: ids.owner, roles: ["owner"] }, { probeSec: 5, downSec: 30 });
    await setStandbyManagerSwitch(db, { id: ids.owner, roles: ["owner"] }, true);
    expect(await standbyView(db, t(0).getTime())).toMatchObject({ probeSec: 5, downSec: 30, managerSwitch: true });
  });

  it("standby 주소 터널 토큰: 대표·비밀번호 확인, 설치 명령째 붙여도 토큰만, 미니 PC 가 가져가고 결과를 남긴다", async () => {
    const owner = { id: ids.owner, roles: ["owner" as const] };
    const tok = "eyJhIjoiYWJjIiwidCI6IjEyMyIsInMiOiJ4eXoifQ" + "A".repeat(80);
    await expect(submitStandbyTunnelToken(db, owner, tok, "wrong-password", t(0))).rejects.toThrow();
    await expect(submitStandbyTunnelToken(db, owner, "abc", ids.password, t(0))).rejects.toThrow(/모양/);
    await submitStandbyTunnelToken(db, owner, `sudo cloudflared service install ${tok}`, ids.password, t(0));
    expect((await standbyView(db, t(0).getTime())).tunnelPending?.last4).toBe(tok.slice(-4));
    expect(await agentReport(db, { status: { host: "abs-server" } }, t(1))).toMatchObject({ standbyTunnelNew: tok });
    await agentReport(db, { standbyTunnelResult: { ok: true, message: "서버 설정에 저장함", last4: tok.slice(-4) } }, t(1));
    const v = await standbyView(db, t(1).getTime());
    expect(v.tunnelPending).toBeNull();
    expect(v.tunnelResult).toMatchObject({ ok: true });
    expect(await agentReport(db, { status: { host: "abs-server" } }, t(2))).not.toHaveProperty("standbyTunnelNew");
  });

  it("사무실이 앱을 맡는 동안 새 버전 올리기를 막는다", async () => {
    await db.insert(appConfig).values({ key: "server_standby", data: { owner: { who: "office", at: t(0).toISOString(), how: "forced" } } });
    expect(await standbyIsOwner(db)).toBe(true);
    await expect(requestUpdate(db, { id: ids.owner, roles: ["owner"] }, t(1))).rejects.toThrow(/대기 서버가 앱을 맡고/);
  });

  it("대기 서버 휴대폰 알림은 대표 기기에만 깨우기를 보내고 데이터베이스에 쓰지 않는다", async () => {
    expect((await sendStandbyPush(db, "owner", t(0), (async () => new Response(null, { status: 201 })) as typeof fetch)).error).toMatch(/열쇠/);
    await vapidKeys(db);
    await db.insert(staffPush).values([
      { userId: ids.owner, endpoint: "https://push.example.com/a" },
      { userId: ids.manager, endpoint: "https://push.example.com/b" },
    ]);
    const hit: string[] = [];
    const f = (async (u: string) => {
      hit.push(u);
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    const r = await sendStandbyPush(db, "owner", t(0), f);
    expect(r).toMatchObject({ sent: 1, devices: 1 });
    expect(hit).toEqual(["https://push.example.com/a"]);
    expect((await db.select().from(staffPush).where(eq(staffPush.userId, ids.owner)))[0].lastOkAt).toBeNull();
    hit.length = 0;
    await sendStandbyPush(db, "manager", t(0), f);
    expect(hit).toEqual(["https://push.example.com/b"]);
  });
});
