// 테크베이 결과보고서 사진(대표 2026-12-07): 작업 중에도·전부·작게·요청 줄별 공정에
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimate, estimateLine, photoMeta, portalOrder, repairOrder, repairStatement, roDamage, workStep } from "@/db/schema";
import { createWorkOrder } from "@/modules/repair/work";
import { techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { fillPhotoTimes, importResultPhotos, placeLateMedia, placeOf, placeOldPhotos, planMediaSync, shrinkOldPhotos, shrinkPhoto, syncReportNow } from "@/modules/partner/result-photos";
import { techbayResultMedia } from "@/modules/partner/service";
import { resultCounts } from "@/modules/partner/techbay";
import { loadWorkReport, removeReportMedia } from "@/modules/repair/work-report";
import { saveTablet } from "@/modules/repair/tablet";
import { workReportSendTick } from "@/modules/repair/work-report-send";
import { workReport } from "@/db/schema";
import { photoRecords, setPhotoStage } from "@/modules/repair/photo-records";
import { FOLLOW_DEFAULTS } from "@/modules/partner/rsc-follow-state";
import { readStored, storeFile } from "@/modules/platform/storage";
import { approvedRepair } from "./flow";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-10T01:00:00Z");
const min = (n: number) => new Date(now.getTime() + n * 60_000);
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

/** 휴대폰 원본 흉내(긴 쪽 3000칸 JPG) */
const bigJpg = () => sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();

describe("사진 놓을 곳", () => {
  const base = {
    items: [{ hashId: "ha", content: "앞범퍼 도색" }, { hashId: "hb", content: "운 뒤 도어 판금" }, { content: "모르는 요청" }],
    reqs: [
      { no: 1, text: "앞범퍼 도색", ext: "ha" },
      { no: 2, text: "운 뒤 도어 판금" },
    ],
    damages: [
      { id: "d1", reqNos: [1] },
      { id: "d2", reqNos: [2] },
    ],
    lines: [
      { root: "l1", damageId: "d1", approved: true },
      { root: "l2", damageId: "d2", approved: true },
    ],
    steps: [
      { id: "s1", seq: 1, process: "detach", lineRoots: ["l1"] },
      { id: "s2", seq: 2, process: "paint", lineRoots: ["l1"] },
      { id: "s3", seq: 3, process: "sheet", lineRoots: ["l2"] },
      { id: "s4", seq: 4, process: "assemble", lineRoots: [] },
      { id: "s5", seq: 5, process: "rework", lineRoots: ["l1"] },
    ],
  };
  it("상품화 항목 번호로 요청을 찾아 그 부위 작업항목이 든 마지막 칸에", () => {
    expect(placeOf(base, "0:0")).toBe("s2");
  });
  it("번호가 없으면 같은 글의 요청으로", () => {
    expect(placeOf(base, "1:3")).toBe("s3");
  });
  it("못 찾은 사진·전체 사진은 마지막 공정(재작업 뺌)", () => {
    expect(placeOf(base, "2:0")).toBe("s4");
    expect(placeOf(base, "-1:0")).toBe("s4");
  });
  it("공정 칸이 없으면 null", () => {
    expect(placeOf({ ...base, steps: [] }, "0:0")).toBeNull();
  });
});

describe("바뀐 것 가리기", () => {
  it("옛 차례 열쇠로 받은 파일은 번호 열쇠로 옮기고 다시 받지 않는다", () => {
    const rep = { items: [{ hashId: "ha", content: "x", media: [{ id: "7", kind: "photo" as const, url: "https://s/7.jpg" }, { id: "8", kind: "photo" as const, url: "https://s/8.jpg" }] }] };
    const p = planMediaSync(rep, { "0:0": "wo/a.jpg", "m:9": "wo/gone.jpg" }, new Set(["8"]));
    expect(p.rename.map(([a, x]) => [a, x.key])).toEqual([["0:0", "m:7"]]);
    expect(p.fresh).toEqual([]);
    expect(p.ours).toEqual(["m:8"]);
    expect(p.gone).toEqual(["m:9"]);
  });
  it("결과보고서가 통째로 비어 보이면 빠짐으로 보지 않는다", () => {
    expect(planMediaSync({ items: [] }, { "m:9": "wo/a.jpg" }, new Set()).gone).toEqual([]);
  });
});

describe("사진 줄이기", () => {
  it("긴 쪽을 정한 칸으로 줄이고, 이미 작으면 그대로", async () => {
    const small = await shrinkPhoto(new Uint8Array(await bigJpg()), 2400);
    const m = await sharp(small!).metadata();
    expect([m.width, m.height, m.format]).toEqual([2400, 1600, "jpeg"]);
    expect(await shrinkPhoto(small!, 2400)).toBeNull();
  });
});

describe("결과보고서 사진 받기", () => {
  /** 테크베이 흉내: 결과보고서(상태·요청 줄별 사진·전체 사진)와 사진 파일 */
  /** ids = 파일마다 상품화 앱 파일 번호를 붙인다(주소 끝 이름 = 번호). 동영상은 주소가 .mp4 */
  async function setup(ext = "o1", jpgOf?: (url: string) => Uint8Array, withIds = false) {
    const jpg = await bigJpg();
    const st = { status: "reception_completed", items: [["https://s3.example.com/a1.jpg"], ["https://s3.example.com/b1.jpg"]], whole: ["https://s3.example.com/w.jpg"] };
    const got: string[] = [];
    let details = 0;
    const idOf = (u: string) => u.split("/").pop()!.replace(/\.\w+$/, "");
    const file = (u: string) => (u.endsWith(".mp4") ? { ...(withIds ? { id: idOf(u) } : {}), type: "video", video_url: u } : { ...(withIds ? { id: idOf(u) } : {}), type: "image", image_url: u });
    const det = () => ({
      status: st.status,
      car: { car_number: "12가3456" },
      groups: [{ type_display: "외판", items: [{ hash_id: "ha", content: "앞범퍼 도색", result: "completed", result_media_files: st.items[0].map(file) }, { hash_id: "hb", content: "뒤범퍼 도색", result: "", result_media_files: st.items[1].map(file) }] }],
      result: { images: st.whole.map(file) },
    });
    const mp4 = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
    const f = (async (url: string) => {
      const u = String(url);
      const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
      if (u.includes(`/reconditioning_orders/${ext}/`)) {
        details++;
        return json(det());
      }
      if (u.startsWith("https://s3.example.com/")) {
        got.push(u);
        if (u.endsWith(".mp4")) return new Response(Buffer.from(mp4), { status: 200, headers: { "Content-Type": "video/mp4" } });
        return new Response(Buffer.from(jpgOf ? jpgOf(u) : jpg), { status: 200, headers: { "Content-Type": "image/jpeg" } });
      }
      return json({});
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    // 첫 진단 부위를 요1(상품화 항목 ha)로
    const [d] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    await db.update(roDamage).set({ reqNos: [1] }).where(eq(roDamage.id, d.id));
    const [po] = await db
      .insert(portalOrder)
      .values({ customerId: ro.customerId, platform: "techbay", extId: ext, consultationId: ro.consultationId, checked: { at: now.toISOString(), by: ids.advisor, lines: [{ no: 1, type: "외판", text: "앞범퍼 도색", read: "", skip: false, method: null, items: [], ext: "ha" }] } })
      .returning();
    const wo = await createWorkOrder(db, { id: ids.manager, roles: ["plant_manager"] }, roId, now);
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id)).orderBy(asc(workStep.seq));
    const lines = (await db.select({ id: estimateLine.id, damageId: estimateLine.damageId }).from(estimateLine).innerJoin(estimate, eq(estimate.id, estimateLine.estimateId)).where(eq(estimate.repairOrderId, roId))).filter((l) => l.damageId === d.id).map((l) => l.id);
    // 부위 작업항목은 가운데 공정 하나에만 둔다(파츠×작업처럼)
    const work = steps.filter((s) => s.process !== "rework");
    const target = work[Math.floor(work.length / 2)];
    const last = work.at(-1)!;
    for (const s of steps) await db.update(workStep).set({ lineIds: s.id === target.id ? lines : [] }).where(eq(workStep.id, s.id));
    /** 주문 상태 읽기 흉내: 결과보고서를 읽어 live 에 저장(받기는 이것이 새로 읽은 뒤에만 움직인다) */
    const stateRead = async (at: Date) => {
      const c = resultCounts(det());
      const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, po.id));
      const live = { status: st.status, label: "", at: at.toISOString(), readAt: at.toISOString(), report: { pending: c.pending, fail: c.fail, done: c.done, items: c.items, images: c.images, ...(c.wholeMedia ? { wholeMedia: c.wholeMedia } : {}), whole: true } };
      await db.update(portalOrder).set({ payload: { ...((cur?.payload ?? {}) as object), live } }).where(eq(portalOrder.id, po.id));
    };
    return { st, got, f, roId, poId: po.id, woId: wo.id, target, last, stateRead, details: () => details };
  }
  const photosOf = async (stepId: string) => (await db.select({ photos: workStep.photos }).from(workStep).where(eq(workStep.id, stepId)))[0].photos;
  const payloadOf = async (poId: string) => (await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, poId)))[0].payload as Record<string, unknown>;

  it("입고 뒤 새 요청 줄(대표 2026-12-16 180조6020 요3): 예전에 받아 둔 그 줄 사진을 결과보고서에 한 번 넣는다(저장본에 없던 줄도)", async () => {
    const { st, roId, poId, stateRead } = await setup("o1", undefined, true);
    st.status = "completed";
    await stateRead(min(1));
    // 예전 모양: 요2(hb)는 입고 뒤 새 요청이라 기타 요구 줄, 사진은 받아 공정 칸에만 두었고 결과보고서 저장본엔 요1만
    const [cur] = await db.select({ payload: portalOrder.payload, checked: portalOrder.checked }).from(portalOrder).where(eq(portalOrder.id, poId));
    const ck = cur.checked as { at: string; by: string; lines: unknown[] };
    const path = await storeFile("wo/test", new Uint8Array(await bigJpg()), "jpg");
    await db
      .update(portalOrder)
      .set({
        checked: { ...ck, lines: [...ck.lines, { no: 2, type: "외판", text: "뒤범퍼 도색", read: "", skip: true, method: null, items: [], ext: "hb" }] },
        payload: { ...(cur.payload as object), added: [{ content: "뒤범퍼 도색", hashId: "hb", at: now.toISOString() }], mediaFiles: { "m:b1": path }, mediaSaved: now.toISOString() },
      })
      .where(eq(portalOrder.id, poId));
    await db.insert(workReport).values({ repairOrderId: roId, items: [{ key: "req:1", no: 1, type: "외판", content: "앞범퍼 도색", result: "done", memo: "", media: [] }], version: 1 });
    expect(await placeLateMedia(db, min(2))).toBe(1);
    const v = await loadWorkReport(db, roId);
    const it2 = v.items.find((i) => i.key === "req:2")!;
    expect(it2).toMatchObject({ late: true });
    expect(it2.media.map((m) => m.spId)).toEqual(["b1"]);
    // 한 번만
    expect(await placeLateMedia(db, min(3))).toBe(0);
  });

  it("작업 중에도 받고, 요청 줄 사진은 그 부위 공정에, 나머지는 마지막 공정에. 받은 사진은 다시 받지 않는다", async () => {
    const x = await setup();
    expect(x.target.id).not.toBe(x.last.id);
    // 상태 읽기 전에는 아무것도 하지 않는다(따로 정한 간격 없음)
    expect(await importResultPhotos(db, now, x.f)).toBe(0);
    await x.stateRead(now);
    expect(await importResultPhotos(db, now, x.f)).toBe(3);
    expect((await photosOf(x.target.id)).length).toBe(1);
    expect((await photosOf(x.last.id)).length).toBe(2); // 전체 사진 + 짝 없는 요청(hb)
    expect((await payloadOf(x.poId)).mediaSaved).toBeUndefined(); // 아직 상품화 완료 전
    // 상태 읽기가 다시 읽기 전에는 다시 보지 않는다
    expect(await importResultPhotos(db, min(10), x.f)).toBe(0);
    // 새 사진이 올라오면 그것만, 12장 제한 없이
    x.st.items[0].push(...Array.from({ length: 13 }, (_, i) => `https://s3.example.com/a${i + 2}.jpg`));
    x.st.status = "completed";
    x.got.length = 0;
    await x.stateRead(min(31));
    expect(await importResultPhotos(db, min(31), x.f)).toBe(13);
    expect(x.got.length).toBe(13);
    expect((await photosOf(x.target.id)).length).toBe(14);
    expect((await payloadOf(x.poId)).mediaSaved).toBeTruthy();
    await x.stateRead(min(90));
    expect(await importResultPhotos(db, min(90), x.f)).toBe(0);
  });

  it("파일 번호로 바뀐 것만: 동영상도 받고, 바뀐 게 없으면 상품화 앱을 읽지 않고, 우리가 보낸 것은 되받지 않고, 빠진 것은 우리 쪽에서도 뺀다", async () => {
    const x = await setup("o5", undefined, true);
    x.st.items[0].push("https://s3.example.com/v1.mp4");
    await x.stateRead(now);
    expect(await importResultPhotos(db, now, x.f)).toBe(4);
    expect(x.details()).toBe(1);
    const rep = async () => (await db.select().from(workReport).where(eq(workReport.repairOrderId, x.roId)))[0].items;
    const a = (await rep()).find((i) => i.key === "req:1")!;
    expect(a.media.map((m) => [m.kind, m.spId, m.src])).toEqual([
      ["photo", "a1", "sp"],
      ["video", "v1", "sp"],
    ]);
    expect((await photosOf(x.target.id)).length).toBe(1); // 동영상은 공정 칸(사진 목록)에 넣지 않는다
    // 상태 읽기가 다시 읽었어도 바뀐 게 없으면 상품화 앱 상세를 읽지 않는다
    await x.stateRead(min(30));
    expect(await importResultPhotos(db, min(30), x.f)).toBe(0);
    expect(x.details()).toBe(1);
    // 우리가 보낸 사진(번호 o1)이 그쪽에 붙어도 되받지 않는다
    const items = await rep();
    await db.update(workReport).set({ items: items.map((i) => (i.key === "req:1" ? { ...i, media: [...i.media, { path: "report/x/mine.jpg", kind: "photo" as const, at: now.toISOString(), by: ids.tech1, spId: "o1" }] } : i)) }).where(eq(workReport.repairOrderId, x.roId));
    x.st.items[0].push("https://s3.example.com/o1.jpg");
    x.got.length = 0;
    await x.stateRead(min(60));
    expect(await importResultPhotos(db, min(60), x.f)).toBe(0);
    expect(x.got).toEqual([]);
    // 상품화 앱에서 a1 을 빼면 결과보고서·공정 칸에서도 빠진다
    const a1 = a.media[0].path;
    x.st.items[0] = x.st.items[0].filter((u) => !u.endsWith("a1.jpg"));
    await x.stateRead(min(90));
    await importResultPhotos(db, min(90), x.f);
    expect((await rep()).find((i) => i.key === "req:1")!.media.map((m) => m.spId)).toEqual(["v1", "o1"]);
    expect(await photosOf(x.target.id)).not.toContain(a1);
    // 받아 온 것은 상품화 보내기가 꺼져 있으면 우리 앱에서 빼지 못한다(그쪽과 어긋나므로)
    await expect(removeReportMedia(db, { id: ids.manager, roles: ["plant_manager"] }, ids.manager, x.roId, "req:1", a.media[1].path)).rejects.toThrow(/상품화 앱/);
    // 보내기를 켜면 공장장이 빼고(설정 '사진 빼기' 처음 값), 그 번호는 다음 보내기 때 상품화 앱에서도 뺀다(대표 2026-12-11).
    // 받은 사진에는 '등록한 작업자'가 없어 작업자는 못 뺀다
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spSend: true });
    await expect(removeReportMedia(db, { id: ids.tech1, roles: ["technician"] }, ids.tech1, x.roId, "req:1", a.media[1].path)).rejects.toThrow(/뺄 수 없습니다/);
    await removeReportMedia(db, { id: ids.manager, roles: ["plant_manager"] }, ids.manager, x.roId, "req:1", a.media[1].path);
    const after = (await rep()).find((i) => i.key === "req:1")!;
    expect(after.spDrop).toEqual(["v1"]);
    expect(after.media.map((m) => m.spId)).toEqual(["o1"]);
    // 다시 받아 오지 않는다
    await x.stateRead(min(120));
    await importResultPhotos(db, min(120), x.f);
    expect((await rep()).find((i) => i.key === "req:1")!.media.map((m) => m.spId)).toEqual(["o1"]);
    // 상품화 완료된 차는 고치거나 뺄 수 없다
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, (await db.select().from(repairOrder).where(eq(repairOrder.id, x.roId)))[0].consultationId));
    const pl = po.payload as { live?: Record<string, unknown> };
    await db.update(portalOrder).set({ payload: { ...pl, live: { ...(pl.live ?? {}), status: "completed" } } }).where(eq(portalOrder.id, po.id));
    expect((await loadWorkReport(db, x.roId)).locked).toMatch(/상품화 완료/);
    await expect(removeReportMedia(db, { id: ids.owner, roles: ["owner"] }, ids.owner, x.roId, "req:1", after.media[0].path)).rejects.toThrow(/상품화 완료/);
    // 사진 기록: 줄 = 상품화 요청 항목, 결과·사진·동영상 수
    const rows = (await photoRecords(db, "all", { margin: 15, burst: 3, before: 10 })).filter((r) => r.roId === x.roId);
    const r1 = rows.find((r) => r.label.startsWith("요1"))!;
    expect(r1.sp).toMatchObject({ result: "done", photos: 1, videos: [a.media[1].path] });
    expect(rows.some((r) => r.label === "결과보고서 전체")).toBe(true);
  });

  it("결과보고서를 열 때 그 차 한 대만 바로 맞춘다: 상태 읽기를 기다리지 않고, 바로 다시 열면 읽지 않고, 받은 사본은 번호로 찾아 보인다", async () => {
    const x = await setup("o7", undefined, true);
    expect(await syncReportNow(db, { roId: x.roId }, x.f, now)).toEqual({ changed: true });
    expect(x.details()).toBe(1);
    const rep = (await db.select().from(workReport).where(eq(workReport.repairOrderId, x.roId)))[0].items;
    expect(rep.find((i) => i.key === "req:1")!.media.map((m) => m.spId)).toEqual(["a1"]);
    // 30초 안에 다시 열면 상품화 앱을 읽지 않는다
    expect((await syncReportNow(db, { roId: x.roId }, x.f, min(0.2))).skipped).toBe("방금 맞춤");
    expect(x.details()).toBe(1);
    // 그 뒤에 열면 바뀐 것만
    x.st.items[0].push("https://s3.example.com/a2.jpg");
    x.got.length = 0;
    expect((await syncReportNow(db, { roId: x.roId }, x.f, min(1))).changed).toBe(true);
    expect(x.got).toEqual(["https://s3.example.com/a2.jpg"]);
    // 저장본 live.report 도 새것(사무실 결과보고서 창): 받은 사본을 번호로 찾아 상품화 앱에 다시 묻지 않는다
    x.got.length = 0;
    const m = await techbayResultMedia(db, advisor(), x.poId, 0, 1, x.f);
    expect(m.bytes.length).toBeGreaterThan(0);
    expect(x.got).toEqual([]);
  });

  it("받아 온 사진을 다시 붙여 보내지 않는다: 그쪽 번호(숫자)와 우리 번호(글자)를 같게 보고, 같은 번호 거절로 멈춘 것은 소급해 다시 보낸다(대표 2026-12-11)", async () => {
    const x = await setup("o8", undefined, true);
    x.st.items[0] = ["https://s3.example.com/101.jpg"];
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spSend: true });
    const patches: unknown[] = [];
    // 상품화 앱은 파일 번호를 숫자로 준다
    const num = (v: unknown): unknown => (Array.isArray(v) ? v.map(num) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "id" && typeof x === "string" && /^\d+$/.test(x) ? Number(x) : num(x)])) : v);
    const f = (async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { groups: { items: { result_media_file_ids: unknown[] }[] }[] };
        patches.push(body);
        const ids = body.groups.flatMap((g) => g.items.flatMap((i) => i.result_media_file_ids.map(String)));
        if (new Set(ids).size !== ids.length) return new Response(JSON.stringify({ detail: "같은 사진·동영상을 여러 번 연결할 수 없습니다." }), { status: 400, headers: { "Content-Type": "application/json" } });
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      const r = await x.f(url, init);
      if (!String(url).includes("/reconditioning_orders/")) return r;
      return new Response(JSON.stringify({ revision: 3, ...(num(await r.json()) as object) }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    await x.stateRead(now);
    await importResultPhotos(db, now, f);
    const [wr] = await db.select().from(workReport).where(eq(workReport.repairOrderId, x.roId));
    const got = wr.items.find((i) => i.key === "req:1")!.media;
    expect(got.map((m) => [String(m.spId), m.src])).toEqual([["101", "sp"]]);
    // 우리 쪽엔 글자로 둔다(운영에서 본 모양) → 예전 코드는 101 을 한 번 더 붙여 거절당했다
    await db.update(workReport).set({ items: wr.items.map((i) => ({ ...i, media: i.media.map((m) => ({ ...m, spId: String(m.spId) })) })), spState: "failed", spNote: "같은 사진·동영상을 여러 번 연결할 수 없습니다." }).where(eq(workReport.repairOrderId, x.roId));
    // 소급: 같은 번호 거절로 멈춘 것은 다음 틱에 다시 보내고, 이번엔 한 번만 붙인다
    await workReportSendTick(db, min(1), f);
    const [after] = await db.select().from(workReport).where(eq(workReport.repairOrderId, x.roId));
    expect([after.spState, after.spNote]).toEqual(["sent", expect.anything()]);
    const body = patches.at(-1) as { groups: { items: { result_media_file_ids: unknown[] }[] }[] };
    expect(body.groups[0].items[0].result_media_file_ids).toEqual([101]);
  });

  it("상품화 앱에서 먼저 상품화 완료되면 보내지 않고, 못 간 특이사항·사진은 '미전송'으로 남기고 결과는 상품화 앱 값으로(대표 2026-12-11)", async () => {
    const x = await setup("o9", undefined, true);
    x.st.items[0] = ["https://s3.example.com/101.jpg"];
    x.st.status = "completed";
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spSend: true });
    const sent: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") sent.push(`${init.method} ${url}`);
      return x.f(url, init);
    }) as unknown as typeof fetch;
    await db.insert(workReport).values({
      repairOrderId: x.roId,
      spState: "queued",
      items: [
        {
          key: "req:1",
          no: 1,
          type: "",
          content: "앞범퍼 도색",
          result: "pending",
          memo: "뒤늦게 적은 글",
          spSeen: { result: "done", memo: "" },
          media: [
            { path: "x/sent.webp", kind: "photo", at: now.toISOString(), by: ids.tech1, spId: "101" },
            { path: "x/late.webp", kind: "photo", at: now.toISOString(), by: ids.tech1 },
          ],
        },
      ],
    });
    await workReportSendTick(db, min(1), f);
    expect(sent).toEqual([]);
    const [wr] = await db.select().from(workReport).where(eq(workReport.repairOrderId, x.roId));
    expect(wr.spState).toBe("late");
    expect(wr.spNote).toMatch(/특이사항 1개 · 사진·동영상 1개/);
    const it0 = wr.items[0];
    // 결과는 상품화 앱 값(작업완료), 특이사항 칸은 상품화 앱 글, 우리 글은 미전송으로 남김
    expect([it0.result, it0.memo, it0.spLate?.memo]).toEqual(["done", "", "뒤늦게 적은 글"]);
    expect(it0.media.map((m) => [m.path, !!m.late])).toEqual([
      ["x/sent.webp", false],
      ["x/late.webp", true],
    ]);
    // 우리 앱도 바로 상품화 완료 → 잠김
    expect(((await payloadOf(x.poId)).live as { status?: string }).status).toBe("completed");
    expect((await loadWorkReport(db, x.roId)).locked).toMatch(/상품화 완료/);
  });

  it("원본 보관 0개월이면 받을 때 바로 줄인다. 기간이 지나면 원본을 줄인다", async () => {
    const x = await setup();
    await x.stateRead(now);
    await importResultPhotos(db, now, x.f, { ...FOLLOW_DEFAULTS, photoKeepMonths: 0, photoEdge: 1600 });
    const p = (await photosOf(x.target.id))[0];
    expect((await sharp(await readStored(p)).metadata()).width).toBe(1600);

    const y = await setup("o2");
    y.st.status = "completed";
    await y.stateRead(now);
    await importResultPhotos(db, now, y.f);
    const orig = (await photosOf(y.target.id))[0];
    expect((await sharp(await readStored(orig)).metadata()).width).toBe(3000);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, y.roId));
    await db.insert(repairStatement).values({ docNo: "RS-TEST-0001", repairOrderId: ro.id, estimateId: (await db.select().from(estimate).where(eq(estimate.repairOrderId, ro.id)))[0].id, issuedOn: "2026-11-10", deliveredAt: now });
    expect(await shrinkOldPhotos(db, new Date("2027-01-10T00:00:00Z"))).toBe(0); // 3개월 전
    expect(await shrinkOldPhotos(db, new Date("2027-02-11T00:00:00Z"))).toBeGreaterThan(0);
    expect((await sharp(await readStored(orig)).metadata()).width).toBe(2400);
  });

  it("예전에 마지막 공정에 몰아 둔 사진은 요청 줄별 공정으로 한 번 옮긴다", async () => {
    const x = await setup();
    x.st.status = "completed";
    await x.stateRead(now);
    await importResultPhotos(db, now, x.f);
    // 예전 방식처럼 모두 마지막 공정으로 되돌리고 '놓음' 표시를 지운다
    const a = await photosOf(x.target.id);
    await db.update(workStep).set({ photos: [] }).where(eq(workStep.id, x.target.id));
    await db.update(workStep).set({ photos: [...(await photosOf(x.last.id)), ...a] }).where(eq(workStep.id, x.last.id));
    const pl = await payloadOf(x.poId);
    const live = { status: "completed", report: { items: [{ hashId: "ha", content: "앞범퍼 도색" }, { hashId: "hb", content: "뒤범퍼 도색" }] } };
    await db.update(portalOrder).set({ payload: { ...pl, mediaPlaced: undefined, live } }).where(eq(portalOrder.id, x.poId));
    expect(await placeOldPhotos(db, now)).toBe(1);
    expect(await photosOf(x.target.id)).toEqual(a);
    expect(await placeOldPhotos(db, now)).toBe(0);
  });
  it("찍은 시각을 저장 전에 읽어 두고, 공정 시각에 맞춰 손상 전·작업·완성으로 나눈다. 지운 기록은 원본을 다시 읽어 채운다", async () => {
    const plain = new Uint8Array(await bigJpg());
    // 사진마다 다른 찍은 시각(EXIF)을 넣는다: 전체 사진 08:00(손상 전), 요청 줄 a1 10:30(작업 중), b1 13:00(완성)
    const at = (u: string) => (u.endsWith("w.jpg") ? "2026:11:10 08:00:00" : u.endsWith("a1.jpg") ? "2026:11:10 10:30:00" : "2026:11:10 13:00:00");
    const x = await setup("o9", (u) => withExif(plain, at(u)));
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, x.woId)).orderBy(asc(workStep.seq));
    // 모든 공정을 09:00~12:00 사이에 차례로 했다고 둔다(한 칸 30분 이상)
    const kst = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 10, h - 9, m));
    for (const [i, s] of steps.filter((s) => s.process !== "rework").entries()) await db.update(workStep).set({ startedAt: kst(9, i * 10), endedAt: i === 0 ? kst(9, 40) : kst(11, 30 + i) }).where(eq(workStep.id, s.id));
    await db.update(workStep).set({ startedAt: kst(10), endedAt: kst(11) }).where(eq(workStep.id, x.target.id));
    await x.stateRead(now);
    expect(await importResultPhotos(db, now, x.f)).toBe(3);
    // 입고·진단 사진(우리 앱에서 올림)도 기록된다
    const metas = (await db.select().from(photoMeta)).filter((m) => m.src === "techbay");
    expect(metas.length).toBe(3);
    expect(metas.every((m) => m.takenAt)).toBe(true);
    // 저장본에는 시각이 없다(숨은 정보 정리)
    expect((await sharp(await readStored(metas[0].path)).metadata()).exif).toBeUndefined();

    const rows = (await photoRecords(db, "all", { margin: 15, burst: 3, before: 10 })).filter((r) => r.roId === x.roId);
    expect(rows.length).toBeGreaterThan(0);
    const all = rows.flatMap((r) => r.photos).filter((p) => p.techbay);
    const stageOf = (end: string) => all.find((p) => metas.find((m) => m.path === p.path)!.takenAt!.toISOString().endsWith(end))?.stage;
    expect(stageOf("23:00:00.000Z")).toBe("close"); // 08:00 KST
    // 13:00 KST: 모든 작업이 끝난 뒤지만 상품화 앱 사진(올린 사람 모름)은 출고 검사가 아니라 마지막에 끝난 작업 사진(대표 2026-12-13)
    expect(stageOf("04:00:00.000Z")).not.toBe("inspect");
    expect(stageOf("04:00:00.000Z")).not.toBe("work");
    expect(stageOf("01:30:00.000Z")).not.toBe("work"); // 10:30 KST: 하던 공정

    // 직원이 고친 공정이 먼저
    const p0 = metas[0].path;
    await setPhotoStage(db, { id: ids.manager, roles: ["plant_manager"] }, p0, "sheet", now);
    const again = (await photoRecords(db, "all", { margin: 15, burst: 3, before: 10 })).flatMap((r) => r.photos).find((p) => p.path === p0)!;
    expect([again.stage, again.fixed]).toEqual(["sheet", true]);
    await expect(setPhotoStage(db, { id: ids.manager, roles: ["plant_manager"] }, p0, "intake", now)).rejects.toThrow();

    // 기록을 지우면(예전 사진처럼) 상품화 앱 원본 앞머리를 다시 읽어 채운다
    await db.delete(photoMeta).where(eq(photoMeta.src, "techbay"));
    expect(await fillPhotoTimes(db, now, x.f)).toBe(3);
    expect((await db.select().from(photoMeta)).filter((m) => m.src === "techbay" && m.takenAt).length).toBe(3);
    expect(await fillPhotoTimes(db, now, x.f)).toBe(0);
  });
});

/** JPEG(SOI 뒤)에 DateTimeOriginal 하나만 든 EXIF(APP1)를 끼운다 */
function withExif(jpg: Uint8Array, dt: string): Uint8Array {
  const b: number[] = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x69, 0x87, 4, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0];
  const dataAt = 26 + 2 + 12 + 4;
  b.push(1, 0, 0x03, 0x90, 2, 0, 20, 0, 0, 0, dataAt & 255, dataAt >> 8, 0, 0, 0, 0, 0, 0);
  for (const c of dt) b.push(c.charCodeAt(0));
  b.push(0);
  const len = b.length + 8;
  const app1 = [0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
  return Uint8Array.from([...jpg.subarray(0, 2), ...app1, ...jpg.subarray(2)]);
}
