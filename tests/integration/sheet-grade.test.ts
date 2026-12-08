// 판금 단계표·사진 판독 시험(대표 2026-12-08, 앱 안 규칙): 설정 저장, 지난 테크베이 차 찾기, 잰 크기·표시로 판정하고 실제 금액과 맞춰 보기. 견적은 건드리지 않는다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimateLine, portalOrder, repairOrder, roDamage, roPhoto } from "@/db/schema";
import { storeFile } from "@/modules/platform/storage";
import { judgeRoCase, judgeUpload, type LabAsk, loadGrade, loadLab, loadRuns, roCases, saveGrade, saveLab } from "@/modules/repair/sheet-grade";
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
async function techbayCase(ask?: string) {
  const { roId } = await approvedRepair(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, checked: ask ? { at: "2026-11-10", by: ids.owner, lines: [{ no: 1, text: ask }] } : null });
  const sheet = (await db.select().from(estimateLine)).filter((l) => l.category === "sheet" && l.damageId);
  expect(sheet.length).toBeGreaterThan(0);
  const l = sheet[0];
  await db.update(estimateLine).set({ laborWon: 50_000, qty: 1, unitWon: 0 }).where(eq(estimateLine.id, l.id));
  for (const o of sheet.slice(1).filter((x) => x.damageId === l.damageId)) await db.update(estimateLine).set({ laborWon: 0, unitWon: 0 }).where(eq(estimateLine.id, o.id));
  const jpg = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: { r: 90, g: 90, b: 100 } } }).jpeg().toBuffer();
  const path = await storeFile(`ro/${ro.docNo}`, new Uint8Array(jpg), "jpg");
  if (ask) await db.update(roDamage).set({ reqNos: [1] }).where(eq(roDamage.id, l.damageId!));
  await db.insert(roPhoto).values({ repairOrderId: roId, slot: "close", damageId: l.damageId, path, bytes: jpg.length });
  return { roId, damageId: l.damageId!, docNo: ro.docNo, path };
}

const ask = (x: Partial<LabAsk> = {}): LabAsk => ({ sheetAsked: false, part: null, memo: null, marks: [], depthMm: null, sizeCm: null, agreeWon: null, measure: null, measureIndex: null, ...x });
/** 번호판(52cm) 520칸, 손상 100칸 → 10cm */
const plate10cm = { w: 1000, h: 800, ruler: [{ x: 0.1, y: 0.5 }, { x: 0.62, y: 0.5 }], rulerCm: 52, rulerName: "번호판", dmg: [{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.2 }] };

describe("판금 단계표 설정", () => {
  it("처음엔 가이드라인 값, 대표만 고친다", async () => {
    expect(await loadGrade(db)).toEqual(DEFAULT_GRADE);
    const g = { ...DEFAULT_GRADE, tiers: DEFAULT_GRADE.tiers.map((t) => (t.k === "putty" ? { ...t, won: 0 } : t)) };
    await expect(saveGrade(db, advisor(), g)).rejects.toThrow(/대표/);
    await saveGrade(db, owner(), g);
    expect((await loadGrade(db)).tiers[0].won).toBe(0);
  });

  it("시험 설정(한 번에 올릴 사진)", async () => {
    expect(await loadLab(db)).toEqual(DEFAULT_LAB);
    await expect(saveLab(db, owner(), { photoMax: 0 })).rejects.toThrow(/1~8/);
    await saveLab(db, owner(), { photoMax: 2 });
    expect((await loadLab(db)).photoMax).toBe(2);
  });
});

describe("직접 올린 사진 판독", () => {
  it("잰 점으로 서버가 크기를 다시 재고 규칙으로 판정, 없는 표시는 버린다", async () => {
    const jpg = await sharp({ create: { width: 1000, height: 800, channels: 3, background: { r: 90, g: 90, b: 100 } } }).jpeg().toBuffer();
    const run = await judgeUpload(db, advisor(), [new Uint8Array(jpg)], ask({ part: "f_bumper", sizeCm: 99, marks: ["없는 표시"], measure: plate10cm, measureIndex: 0, sheetAsked: true }));
    expect(run.input.sizeCm).toBe(10);
    expect(run.input.marks).toEqual([]);
    expect(run.result.tier).toBe("bumper");
    expect(run.measurePhoto).toBe(run.photos[0]);
    await expect(judgeUpload(db, advisor(), [new Uint8Array([1, 2, 3])], ask())).rejects.toThrow(/사진 파일/);
  });
});

describe("지난 테크베이 차와 맞춰 보기", () => {
  it("판금 줄이 있는 테크베이 진단 줄을 실제 금액·사진·요청과 함께 찾는다", async () => {
    const c = await techbayCase("앞범퍼 판금 도색");
    const hit = (await roCases(db)).find((x) => x.damageId === c.damageId)!;
    expect(hit).toMatchObject({ docNo: c.docNo, actualWon: 50_000, sheetAsked: true, ask: "앞범퍼 판금 도색" });
    expect(hit.photos.length).toBe(1);
  });

  it("판정을 기록하고 실제 단계와 맞춰 본다. 견적 줄은 그대로", async () => {
    const c = await techbayCase();
    const before = await db.select().from(estimateLine);
    const run = await judgeRoCase(db, advisor(), c.damageId, { ...ask({ marks: ["휀더 아치 변형"], measure: plate10cm }), measurePhoto: c.path });
    expect(run.result.tier).toBe("heavy");
    expect(run.actualTier).toBe("heavy");
    expect(run.measurePhoto).toBe(c.path);
    const runs = await loadRuns(db);
    expect(runs.length).toBe(1);
    expect(labScore(await loadGrade(db), runs)).toMatchObject({ tried: 1, hit: 1, pct: 100 });
    expect(await db.select().from(estimateLine)).toEqual(before);
    expect((await db.select().from(roDamage)).length).toBeGreaterThan(0);
  });

  it("요청이 판금이면 작아도 퍼티만으로 보지 않는다(화면 체크와 관계없이 요청 글로)", async () => {
    const c = await techbayCase("판금 후 도장");
    const run = await judgeRoCase(db, advisor(), c.damageId, { ...ask({ sizeCm: 2, depthMm: 1, sheetAsked: false }), measurePhoto: null });
    expect(run.result.tier).not.toBe("putty");
    expect(run.input.sheetAsked).toBe(true);
  });

  it("견적 권한 없는 사람은 판독하지 않는다", async () => {
    const c = await techbayCase();
    await expect(judgeRoCase(db, { id: ids.owner, roles: ["technician" as const] }, c.damageId, { ...ask(), measurePhoto: null })).rejects.toThrow(/견적 담당/);
  });
});
