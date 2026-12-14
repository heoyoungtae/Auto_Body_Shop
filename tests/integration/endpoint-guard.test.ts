// 주소 바뀜 자동 대처(대표 2026-12-12): 원인 가리기·새 주소 찾기·확인·자동 바꿈·되돌리기·후보 확인
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customer, notification, portalOrder } from "@/db/schema";
import { techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { diagnose, endpointGuardTick, endpointSave, endpointUseCandidate, sendGate } from "@/modules/partner/endpoint-guard";
import { loadEp, loadEpState } from "@/modules/partner/endpoint-conf";
import { noteCall, resetCounts } from "@/modules/partner/endpoints";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
  resetCounts();
});
const now = new Date("2026-12-12T01:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

const OLD = "https://car-purchase-api.prnd.co.kr";
const NEW = "https://recon-api.prnd.co.kr";
const bundle = (host: string, extra = "") =>
  `X9=\`${host}\`;base:new URL(\`/reconditioning/\`,X9).toString();a.post(\`/login/\`);a.post(\`/phone_number_verifications/request/\`);a.get(\`/reconditioning_orders/\`);a.get(\`/reconditioning_orders/\${e}/\`);a.post(\`/reconditioning_orders/\${e}/complete_reception/\`);a.post(\`/reconditioning_orders/\${e}/complete/\`);a.post(\`/car_media_files/\`);a.post(\`/car_media_files/\${e}/complete_upload/\`);a.get(\`/car_media_files/\${e}/process/\${t}/\`);${extra}`;

/** 가짜 인터넷: alive = 답하는 데이터 주소들, js = 화면 프로그램 글 */
function net(o: { alive: string[]; js: string; redirect?: Record<string, string>; rows?: string[] }) {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  return (async (url: string) => {
    const u = String(url);
    if (u.startsWith("https://www.google.com") || u.startsWith("https://www.naver.com")) return new Response(null, { status: 204 });
    if (u.startsWith("https://techbay-reconditioning.prnd.co.kr/assets/")) return new Response(o.js, { status: 200 });
    if (u.startsWith("https://techbay-reconditioning.prnd.co.kr")) return new Response('<script type="module" src="/assets/index-x.js"></script>', { status: 200, headers: { "Content-Type": "text/html" } });
    for (const [from, to] of Object.entries(o.redirect ?? {})) if (u.startsWith(from)) return new Response(null, { status: 301, headers: { Location: u.replace(from, to) } });
    const host = o.alive.find((h) => u.startsWith(h));
    if (!host) throw new TypeError("fetch failed");
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, 200, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (/\/reconditioning_orders\/(\?|$)/.test(u)) return json({ results: u.includes("status=requested") ? (o.rows ?? ["o1"]).map((h) => ({ hash_id: h, car: { car_number: "12가3456" } })) : [] });
    return json({}, 404);
  }) as unknown as typeof fetch;
}
const look = (dead: string[]) => async (h: string) => {
  if (dead.some((d) => d.includes(h))) throw new Error("ENOTFOUND");
  return { address: "1.2.3.4" };
};

async function setup(f: typeof fetch) {
  await techbayRequestCode(db, advisor(), "010-1234-5678", f);
  await techbayLogin(db, advisor(), "123456", f, now);
  const [c] = await db.insert(customer).values({ name: "테크베이", kind: "business" }).returning();
  await db.insert(portalOrder).values({ customerId: c.id, platform: "techbay", extId: "o1" });
}

describe("주소 바뀜 자동 대처", () => {
  it("데이터 주소가 없어지면 화면 프로그램에서 새 주소를 찾아 읽어 보고 바꾼다", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    // 첫 진단: 그대로(지문 남김)
    const first = await diagnose(db, "tb", { f: net({ alive: [OLD], js: bundle(OLD) }), look: look([]), now, reason: "scan" });
    expect(first.switched).toBeUndefined();
    // 테크베이가 주소를 바꿈: 옛 주소 이름이 없어짐
    const f = net({ alive: [NEW], js: bundle(NEW) });
    const r = await diagnose(db, "tb", { f, look: look([OLD]), now });
    expect(r.switched).toContain(`${NEW}/reconditioning`);
    expect((await loadEp(db)).tb.api).toBe(`${NEW}/reconditioning`);
    const st = (await loadEpState(db)).tb!;
    expect(st.held).toBeNull();
    expect(st.prev?.base).toBe(`${OLD}/reconditioning`);
    // 바꾼 직후 보내기는 한 건 먼저
    expect(await sendGate(db)).toEqual({ held: false, one: true });
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.owner));
    expect(notes.some((n) => n.title.includes("자동으로 바꿨습니다"))).toBe(true);
  });

  it("옮김 안내(301)를 따라 새 주소로", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    const f = net({ alive: [NEW], js: bundle(OLD), redirect: { [OLD]: NEW } });
    const r = await diagnose(db, "tb", { f, look: look([]), now });
    expect(r.switched).toContain(`${NEW}/reconditioning`);
  });

  it("새 주소에 우리가 아는 주문이 하나도 없으면 바꾸지 않고 멈춰 둔다", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    const f = net({ alive: [NEW], js: bundle(NEW), rows: ["zz"] });
    const r = await diagnose(db, "tb", { f, look: look([OLD]), now });
    expect(r.switched).toBeUndefined();
    expect((await loadEp(db)).tb.api).toBeUndefined();
    expect((await loadEpState(db)).tb?.candidate?.base).toBe(`${NEW}/reconditioning`);
    expect((await sendGate(db)).held).toBe(true);
  });

  it("허용 도메인 밖이면 후보로만, 대표가 '이 후보로 바꾸기'", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    const EVIL = "https://api.other.com";
    const f = net({ alive: [EVIL], js: bundle(EVIL) });
    const r = await diagnose(db, "tb", { f, look: look([OLD]), now });
    expect(r.switched).toBeUndefined();
    expect((await loadEpState(db)).tb?.candidate?.base).toBe(`${EVIL}/reconditioning`);
    await endpointUseCandidate(db, owner(), "tb", f);
    expect((await loadEp(db)).tb.api).toBe(`${EVIL}/reconditioning`);
  });

  it("주소는 그대로인데 서버만 멈추면 바꾸지 않는다", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    const r = await diagnose(db, "tb", { f: net({ alive: [], js: bundle(OLD) }), look: look([]), now });
    expect(r.switched).toBeUndefined();
    expect(r.verdict).toMatch(/서버가 답하지 않습니다/);
    expect((await sendGate(db)).held).toBe(true);
  });

  it("보내는 경로가 바뀌면 후보로 두고 알린다(읽어서 시험 못 함)", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    await diagnose(db, "tb", { f: net({ alive: [OLD], js: bundle(OLD) }), look: look([]), now, reason: "scan" });
    const js = bundle(OLD).replace("/complete_reception/", "/receive/");
    noteCall("tb", { status: 404, key: "reception" });
    const r = await diagnose(db, "tb", { f: net({ alive: [OLD], js }), look: look([]), now });
    expect(r.switched, JSON.stringify(r)).toBeUndefined();
    expect((await loadEpState(db)).tb?.candidate?.paths, JSON.stringify([r, (await loadEpState(db)).tb?.finger?.paths])).toEqual({ reception: "/reconditioning_orders/{id}/receive/" });
    await endpointUseCandidate(db, owner(), "tb");
    expect((await loadEp(db)).tb.paths?.reception).toBe("/reconditioning_orders/{id}/receive/");
  });

  it("바꾼 뒤 새 주소도 막히면 예전 주소로 되돌린다", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    await diagnose(db, "tb", { f: net({ alive: [NEW], js: bundle(NEW) }), look: look([OLD]), now });
    expect((await loadEp(db)).tb.api).toBe(`${NEW}/reconditioning`);
    noteCall("tb", { net: true });
    noteCall("tb", { net: true });
    await endpointGuardTick(db, new Date(now.getTime() + 5 * 60_000), net({ alive: [OLD], js: bundle(OLD) }), look([NEW]));
    expect((await loadEp(db)).tb.api).toBe(`${OLD}/reconditioning`);
  });

  it("대표가 주소를 고치면 먼저 읽어 보고, 안 되면 저장하지 않는다", async () => {
    await setup(net({ alive: [OLD], js: bundle(OLD) }));
    const base = { tbPaths: {}, rscPaths: {}, on: true, allow: "prnd.co.kr", perDay: 3, rollbackMin: 30, scanHours: 0 };
    await expect(endpointSave(db, owner(), { ...base, tbApi: `${NEW}/reconditioning` }, net({ alive: [OLD], js: "" }))).rejects.toThrow(/저장하지 않았습니다/);
    await endpointSave(db, owner(), { ...base, tbApi: `${NEW}/reconditioning` }, net({ alive: [NEW], js: "" }));
    expect((await loadEp(db)).tb.api).toBe(`${NEW}/reconditioning`);
    await expect(endpointSave(db, owner(), { ...base, tbApi: "", tbPaths: { order: "/orders/" } })).rejects.toThrow(/칸/);
  });
  it("관제: 로그인 경로는 POST 만 받아 GET 에 404 여도 경로가 바뀐 것으로 보지 않는다(2026-12-14 오판)", async () => {
    const RSC = "https://reconditioning-shop-control.prnd.co.kr";
    const js = "a.post(`/auth/login`);a.get(`/vehicles/search`);a.get(`/vehicles/${t}`);a.get(`/admin/locations`);a.post(`/movements`);a.get(`/parts/${t}/next-locations`);a.patch(`/parts/${t}/tasks/${e}`);a.post(`/parts/${t}/unclaim`);a.get(`/kanban`);a.get(`/admin/auth/me`);a.get(`/users/workers`);";
    const f = (async (url: string) => {
      const u = String(url);
      if (u.startsWith("https://www.google.com")) return new Response(null, { status: 204 });
      if (u === `${RSC}/assets/index-x.js`) return new Response(js, { status: 200 });
      if (u.startsWith(`${RSC}/api/`)) return new Response("{}", { status: u.includes("/api/auth/login") ? 404 : 401 });
      if (u.startsWith(RSC)) return new Response('<script type="module" src="/assets/index-x.js"></script>', { status: 200, headers: { "Content-Type": "text/html" } });
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const r = await diagnose(db, "rsc", { f, look: look([]), now, reason: "scan" });
    expect(r.verdict, JSON.stringify(r.rows)).toBe("주소·경로 그대로");
    expect((await loadEpState(db)).rsc?.held ?? null).toBeNull();
    // 차 목록 경로가 정말 없어지면(404) 그때는 알아챈다
    const gone = (async (url: string) => (String(url).includes("/api/vehicles/search") ? new Response("{}", { status: 404 }) : f(url))) as unknown as typeof fetch;
    const r2 = await diagnose(db, "rsc", { f: gone, look: look([]), now });
    expect(r2.verdict).toMatch(/경로가 바뀐 것 같습니다\(차 목록\)/);
  });
});
