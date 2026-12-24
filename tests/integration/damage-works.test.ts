// 수리 방법 → 작업 체크 조합(대표 2026-12-12): 진단 작업 체크, 견적 줄 → 작업 저절로 맞춤, 도장 없는 교환
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, roDamage } from "@/db/schema";
import { createConsultation } from "@/modules/customer/service";
import { DIRECTION_SLOTS } from "@/modules/repair/rules";
import { addPhoto, confirmDiagnosis, saveDamage, signIntake, startRepair } from "@/modules/repair/service";
import { createEstimate, getEstimate, removeLine, saveLine } from "@/modules/repair/estimate";
import { syncWorks, worksResyncTick } from "@/modules/repair/work-sync";
import { seedShop, testDb } from "./db";
import { TINY_PNG, TINY_WEBP } from "../fixtures/tiny-images";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-12T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

async function intake() {
  const c = await createConsultation(db, ids.advisor, { newCustomer: { name: "홍길동", phone: "010-1234-5678" }, consent: { required: true, photo: false, marketing: false, method: "phone" }, newVehicle: { plateNo: "12가3456", model: "아반떼", year: 2021, options: [] }, channel: "phone", damageTypes: ["긁힘"], damageParts: "뒤펜더", methods: [], insurance: "self", result: "open", partsPref: "품질인증 대체부품" }, now);
  const { id } = await startRepair(db, ids.advisor, c.id, now);
  for (const s of [...DIRECTION_SLOTS, "dash"]) await addPhoto(db, ids.advisor, id, s, TINY_WEBP);
  await signIntake(db, ids.advisor, id, { mileage: 45000, bodyNotes: [], warningLights: "", marks: [], valuables: "", valuablesNone: true, devices: [], keyCount: 1, keyTag: "", coversOn: true, parkSpot: "", delivered: false, driverName: "", intakeNote: "", agreeChecked: true, agreeMove: true, signerName: "홍길동", signaturePng: TINY_PNG, consentNow: false }, now);
  return id;
}
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const dmg = async (roId: string) => db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(roDamage.seq);

describe("작업 체크 조합", () => {
  it("진단에서 '교환'만 체크하면 도장 줄 없이 견적, 견적에서 판금 줄을 넣으면 작업에 판금이 저절로 더해진다", async () => {
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "f_bumper", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["replace"], methodReason: "도장된 새 부품" });
    await saveDamage(db, tech(), roId, { part: "l_quarter", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["paint"] });
    let [a, b] = await dmg(roId);
    expect(a.method).toBe("replace");
    expect(a.works).toEqual(["replace"]);
    expect(b.works).toEqual(["paint"]);
    await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager"] }, roId, "", now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    let e = await getEstimate(db, id);
    expect(e.lines.filter((l) => l.damageId === a.id).map((l) => l.category).sort()).toEqual(["detach", "part"]);
    // 견적에서 쿼터 판금 줄을 손으로 넣음
    await saveLine(db, advisor(), id, { payer: "general", category: "sheet", name: "운전석 뒤펜더(쿼터) 판금", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 30_000, note: "", damageId: b.id }, now);
    [a, b] = await dmg(roId);
    // 쿼터 도장 때 리어램프 탈부착이 저절로 붙어 있어 탈부착도 들어 있다
    expect(b.works).toEqual(["detach", "sheet", "paint"]);
    expect(b.method).toBe("paint"); // 줄을 만드는 예전 방법은 그대로(다시 계산 때 겹치지 않게)
    // 도장 줄을 지우면 도장이 빠진다
    e = await getEstimate(db, id);
    for (const l of e.lines.filter((x) => x.damageId === b.id && x.category === "paint")) await removeLine(db, advisor(), id, l.id);
    [, b] = await dmg(roId);
    expect(b.works).toEqual(["detach", "sheet"]);
  });

  it("결정(수리 안 함)을 고르면 작업 칸이 비고 체크 칸 없는 저장은 작업을 그대로 둔다", async () => {
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "f_bumper", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["sheet", "paint"], methodReason: "판금 필요" });
    let [a] = await dmg(roId);
    expect(a.works).toEqual(["sheet", "paint"]);
    await saveDamage(db, tech(), roId, { id: a.id, part: "f_bumper", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, method: "none", works: [], methodReason: "손님이 원치 않음" });
    [a] = await dmg(roId);
    expect(a.method).toBe("none");
    expect(a.works).toBeNull();
  });
});

describe("부품 줄 없는 교환 탈부착(2026-12-17)", () => {
  it("교환 번호에서 부품 줄을 지우면 '탈부착(교환)' 줄이 '탈부착'이 되고 작업에 탈부착이 남는다", async () => {
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "r_mirror", subPart: "상부 커버", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["replace", "paint"], methodReason: "교환" });
    const [a] = await dmg(roId);
    await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager"] }, roId, "", now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    let e = await getEstimate(db, id);
    const rr = e.lines.find((l) => l.damageId === a.id && l.laborCode === "RR-mirror")!;
    expect(rr.name).toMatch(/탈부착\(교환\)$/);
    for (const l of e.lines.filter((x) => x.damageId === a.id && x.category === "part")) await removeLine(db, advisor(), id, l.id);
    e = await getEstimate(db, id);
    const after = e.lines.find((l) => l.id === rr.id)!;
    expect(after.name).not.toMatch(/교환/);
    expect(after.name).toMatch(/탈부착$/);
    expect(after.laborWon).toBe(rr.laborWon); // 금액은 그대로
    const [b] = await dmg(roId);
    expect(b.works).toEqual(["detach", "paint"]);
  });
});
describe("지난 기록 옮기기(0124)", () => {
  it("지금 견적 줄로 작업을 채우고(코드와 같은 규칙), 줄 없는 번호는 비워 둔다", async () => {
    const { readFileSync } = await import("node:fs");
    const { sql } = await import("drizzle-orm");
    const { worksOfLines } = await import("@/modules/repair/works");
    const { estimateLine } = await import("@/db/schema");
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "f_bumper", kind: "D", sizeCm: 30, depthMm: 5, paintLayer: "base", crease: false, broken: true, structural: false });
    await saveDamage(db, tech(), roId, { part: "l_quarter", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false });
    await saveDamage(db, tech(), roId, { part: "roof", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, method: "none", methodReason: "안 고침" });
    await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager"] }, roId, "", now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    const [, b] = await dmg(roId);
    await saveLine(db, advisor(), id, { payer: "general", category: "sheet", name: "쿼터 판금", partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 30_000, note: "", damageId: b.id }, now);
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id));
    // 예전 상태로: 작업 칸을 비운 뒤 옮기기
    await db.update(roDamage).set({ works: null }).where(eq(roDamage.repairOrderId, roId));
    const text = readFileSync("src/db/migrations/0124_damage_works.sql", "utf8");
    for (const stmt of text.split("--> statement-breakpoint")) if (stmt.trim()) await db.execute(sql.raw(stmt));
    for (const d of await dmg(roId)) {
      const want = worksOfLines(lines.filter((l) => l.damageId === d.id));
      expect(d.works, d.part).toEqual(want);
    }
    const quarter = (await dmg(roId))[1];
    expect(quarter.works).toContain("sheet");
    expect((await dmg(roId))[2].works).toBeNull();
  });
  it("05노5249: 앞범퍼 번호에 브라켓 부품 줄을 넣어도 교환이 아니다, 낱말 바뀌면 지난 기록 다시 맞춤", async () => {
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "f_bumper", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["detach", "spot"] });
    await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager"] }, roId, "", now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    let [a] = await dmg(roId);
    await db.insert(estimateLine).values({ estimateId: id, seq: 99, category: "part", name: "올 뉴 카니발 조수석 앞범퍼 브라켓 교환", partCode: "A", damageId: a.id });
    await syncWorks(db, id);
    [a] = await dmg(roId);
    expect(a.works).not.toContain("replace");
    // 예전에 교환으로 저장된 기록은 새 버전 뒤 한 번 다시 맞춘다
    await db.update(roDamage).set({ works: ["detach", "replace", "spot"] }).where(eq(roDamage.id, a.id));
    expect(await worksResyncTick(db)).toBeGreaterThan(0);
    [a] = await dmg(roId);
    expect(a.works).not.toContain("replace");
    expect(await worksResyncTick(db)).toBe(0);
  });
  it("143조1223: 부분 도장 줄을 한판으로 고치면 진단 도장 범위도 한판, 되돌리면 부분", async () => {
    const roId = await intake();
    await saveDamage(db, tech(), roId, { part: "f_bumper", kind: "S", sizeCm: 5, depthMm: 0, paintLayer: "clear", crease: false, broken: false, structural: false, works: ["detach", "spot"] });
    await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager"] }, roId, "", now);
    const { id } = await createEstimate(db, advisor(), roId, now);
    let [a] = await dmg(roId);
    expect(a.paintScope).toBe("part");
    const spot = (await getEstimate(db, id)).lines.find((l) => l.damageId === a.id && l.name.includes("부분 도장"))!;
    await db.update(estimateLine).set({ name: "앞범퍼 도장", category: "paint" }).where(eq(estimateLine.id, spot.id));
    await syncWorks(db, id);
    [a] = await dmg(roId);
    expect(a.works).toEqual(["detach", "paint"]);
    expect(a.paintScope).toBe("full");
    await db.update(estimateLine).set({ name: "앞범퍼 부분 도장", category: "spot" }).where(eq(estimateLine.id, spot.id));
    await syncWorks(db, id);
    [a] = await dmg(roId);
    expect(a.paintScope).toBe("part");
    // 작업은 맞는데 범위만 어긋난 지난 기록도 새 버전 뒤 한 번 맞춘다
    await db.update(roDamage).set({ paintScope: "full" }).where(eq(roDamage.id, a.id));
    expect(await worksResyncTick(db)).toBeGreaterThan(0);
    [a] = await dmg(roId);
    expect(a.paintScope).toBe("part");
  });
});
