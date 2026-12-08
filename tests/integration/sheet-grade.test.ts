// 판금 단계표·사진 판독 시험(대표 2026-12-08): 설정 저장, 지난 테크베이 차 찾기, 판독(서버 흉내)과 실제 금액 맞춰 보기. 견적은 건드리지 않는다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimateLine, portalOrder, repairOrder, roDamage, roPhoto } from "@/db/schema";
import { storeFile } from "@/modules/platform/storage";
import { judgeRoCase, loadGrade, loadLab, loadRuns, roCases, saveGrade, saveLab } from "@/modules/repair/sheet-grade";
import { DEFAULT_GRADE, DEFAULT_LAB, labScore } from "@/modules/repair/sheet-grade-rules";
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
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

/** 지난 테크베이 차: 판금 줄 하나(금액 5만)와 근접 사진 한 장 */
async function techbayCase() {
  const { roId } = await approvedRepair(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId });
  const sheet = (await db.select().from(estimateLine)).filter((l) => l.category === "sheet" && l.damageId);
  expect(sheet.length).toBeGreaterThan(0);
  const l = sheet[0];
  await db.update(estimateLine).set({ laborWon: 50_000, qty: 1, unitWon: 0 }).where(eq(estimateLine.id, l.id));
  for (const o of sheet.slice(1).filter((x) => x.damageId === l.damageId)) await db.update(estimateLine).set({ laborWon: 0, unitWon: 0 }).where(eq(estimateLine.id, o.id));
  const jpg = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: { r: 90, g: 90, b: 100 } } }).jpeg().toBuffer();
  const path = await storeFile(`ro/${ro.docNo}`, new Uint8Array(jpg), "jpg");
  await db.insert(roPhoto).values({ repairOrderId: roId, slot: "close", damageId: l.damageId, path, bytes: jpg.length });
  return { roId, damageId: l.damageId!, docNo: ro.docNo };
}

/** 판독 서버 흉내: 받은 요청을 적어 두고 정한 답을 돌려준다 */
function fakeApi(answer: Record<string, unknown>) {
  const seen: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")), headers: new Headers(init?.headers) });
    return new Response(
      JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 2000, output_tokens: 300 } }),
      { status: 200, headers: { "content-type": "application/json", "request-id": "req_1" } },
    );
  }) as unknown as typeof fetch;
  return { f, seen };
}

describe("판금 단계표 설정", () => {
  it("처음엔 가이드라인 값, 대표만 고친다", async () => {
    expect(await loadGrade(db)).toEqual(DEFAULT_GRADE);
    const g = { ...DEFAULT_GRADE, tiers: DEFAULT_GRADE.tiers.map((t) => (t.k === "putty" ? { ...t, won: 0 } : t)) };
    await expect(saveGrade(db, advisor(), g)).rejects.toThrow(/대표/);
    await saveGrade(db, owner(), g);
    expect((await loadGrade(db)).tiers[0].won).toBe(0);
  });

  it("판독 키는 암호화해 두고, 모양이 틀리면 거절", async () => {
    await expect(saveLab(db, owner(), DEFAULT_LAB, "abc")).rejects.toThrow(/sk-ant-/);
    await saveLab(db, owner(), { ...DEFAULT_LAB, on: true }, "sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
    const lab = await loadLab(db);
    expect(lab).toMatchObject({ on: true, hasKey: true });
    await saveLab(db, owner(), { ...DEFAULT_LAB, on: true }, "");
    expect((await loadLab(db)).hasKey).toBe(true); // 비우면 그대로
    await saveLab(db, owner(), { ...DEFAULT_LAB, on: true }, "-");
    expect((await loadLab(db)).hasKey).toBe(false);
  });
});

describe("지난 테크베이 차와 맞춰 보기", () => {
  it("판금 줄이 있는 테크베이 진단 줄을 실제 금액·사진과 함께 찾는다", async () => {
    const c = await techbayCase();
    const list = await roCases(db);
    const hit = list.find((x) => x.damageId === c.damageId)!;
    expect(hit).toMatchObject({ docNo: c.docNo, actualWon: 50_000 });
    expect(hit.photos.length).toBe(1);
  });

  it("꺼져 있으면 판독하지 않는다", async () => {
    const c = await techbayCase();
    await expect(judgeRoCase(db, advisor(), c.damageId)).rejects.toThrow(/꺼져/);
  });

  it("판독 결과를 기록하고 실제 단계와 맞춰 본다. 견적 줄은 그대로", async () => {
    const c = await techbayCase();
    await saveLab(db, owner(), { ...DEFAULT_LAB, on: true }, "sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
    const before = await db.select().from(estimateLine);
    const api = fakeApi({ tier: "heavy", won: 50_000, sizeCm: 12, sizeHow: "guess", depth: "unknown", signs: ["캐릭터라인 걸림"], reason: "라인에 걸친 찌그러짐", confidence: "mid", photoTip: "자를 대고 찍어 주세요" });
    const run = await judgeRoCase(db, advisor(), c.damageId, api.f);
    expect(run.result?.tier).toBe("heavy");
    expect(run.actualTier).toBe("heavy");
    expect(run.won).toBeGreaterThan(0);
    // 보낸 요청: 사진 1장(줄인 JPG), 설정의 단계표, 구조화 출력, 대체 모델
    const body = api.seen[0].body as { model: string; system: string; messages: { content: { type: string; source?: { media_type: string } }[] }[]; fallbacks: unknown; output_config: { format: { type: string } } };
    expect(api.seen[0].url).toContain("/v1/messages");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.system).toContain("한판(중상)");
    expect(body.messages[0].content.filter((x) => x.type === "image").map((x) => x.source?.media_type)).toEqual(["image/jpeg"]);
    expect(body.fallbacks).toBe("default");
    expect(body.output_config.format.type).toBe("json_schema");
    const runs = await loadRuns(db);
    expect(runs.length).toBe(1);
    expect(labScore(await loadGrade(db), runs)).toMatchObject({ tried: 1, hit: 1, pct: 100 });
    expect(await db.select().from(estimateLine)).toEqual(before);
    expect((await db.select().from(roDamage)).length).toBeGreaterThan(0);
  });

  it("한 달 횟수를 넘으면 멈춘다", async () => {
    const c = await techbayCase();
    await saveLab(db, owner(), { ...DEFAULT_LAB, on: true, monthMax: 1 }, "sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
    const api = fakeApi({ tier: "basic", won: 30_000, sizeCm: null, sizeHow: "unknown", depth: "unknown", signs: [], reason: "", confidence: "low", photoTip: "" });
    await judgeRoCase(db, advisor(), c.damageId, api.f);
    await expect(judgeRoCase(db, advisor(), c.damageId, api.f)).rejects.toThrow(/이번 달/);
  });
});
