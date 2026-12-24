// 견적에서 바로 규칙으로(대표 결정 2026-12-07): 손으로 더한 줄 → 규칙, 규칙 줄을 지움 → 다음부터 안 넣기, 직원 요청 → 대표 받아들이기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimate, estimateLine, notification, roDamage } from "@/db/schema";
import { createConsultation } from "@/modules/customer/service";
import { DIRECTION_SLOTS } from "@/modules/repair/rules";
import { addPhoto, confirmDiagnosis, saveDamage, signIntake, startRepair } from "@/modules/repair/service";
import { autoLineDiff, createEstimate, removeLine, ruleHistory, saveLine } from "@/modules/repair/estimate";
import { addDraftRules, decideRuleRequest, dropRuleTarget, loadDetachRules, removeDetachRule, replaceDetachRules, toggleDetachRule, loadRuleRequests, requestRule } from "@/modules/repair/detach-rules";
import { DEFAULT_DETACH_RULES, lineKeyOf } from "@/modules/repair/estimate-rules";
import { TINY_PNG, TINY_WEBP } from "../fixtures/tiny-images";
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
const now = new Date("2026-11-09T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

async function estimating(part = "l_f_door") {
  const c = await createConsultation(db, ids.advisor, { newCustomer: { name: "홍길동", phone: "010-1234-5678" }, consent: { required: true, photo: false, marketing: false, method: "phone" }, newVehicle: { plateNo: "12가3456", model: "아반떼", year: 2021, options: [] }, channel: "phone", damageTypes: ["긁힘"], damageParts: "운전석 앞도어", methods: [], insurance: "self", result: "open", partsPref: "" }, now);
  const { id } = await startRepair(db, ids.advisor, c.id, now);
  for (const s of [...DIRECTION_SLOTS, "dash"]) await addPhoto(db, ids.advisor, id, s, TINY_WEBP);
  await signIntake(db, ids.advisor, id, { mileage: 45000, bodyNotes: [], warningLights: "", marks: [], valuables: "", valuablesNone: true, devices: [], keyCount: 1, keyTag: "", coversOn: true, parkSpot: "", delivered: false, driverName: "", intakeNote: "", agreeChecked: true, agreeMove: true, signerName: "홍길동", signaturePng: TINY_PNG, consentNow: false }, now);
  await saveDamage(db, { id: ids.tech1, roles: ["technician" as const] }, id, { part, kind: "D", sizeCm: 8, depthMm: 2, paintLayer: "base", crease: false, broken: false, structural: false });
  await confirmDiagnosis(db, { id: ids.manager, roles: ["plant_manager" as const] }, id, "", now);
  const e = await createEstimate(db, advisor(), id, now);
  const [d] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, id));
  const [row] = await db.select().from(estimate).where(eq(estimate.id, e.id));
  return { roId: id, e: row, d };
}
const NAME = "운전석 앞도어 트림 탈부착";

describe("견적에서 바로 규칙으로", () => {
  it("손으로 더한 줄은 규칙으로 저장하면 다음부터 자동 줄이 되고, 지우면 '다음부터 안 넣기'로 규칙을 끈다", async () => {
    const { e, d } = await estimating();
    await saveLine(db, advisor(), e.id, { payer: "general", category: "detach", name: NAME, partCode: "", partNo: "", qty: 1, unitWon: 0, laborMinutes: null, laborWon: 20000, note: "", damageId: d.id });
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.name, NAME));
    expect((await autoLineDiff(db, e)).extra).toEqual([l.id]);
    // 직원은 바로 못 넣고, 대표는 넣는다
    await expect(addDraftRules(db, advisor(), { paint: d.part, when: [d.method], spot: true, mirror: true, items: [{ code: null, name: NAME, cat: "detach", won: 20000 }], detach: [] })).rejects.toThrow();
    const texts = await addDraftRules(db, owner(), { paint: d.part, when: [d.method], spot: true, mirror: true, items: [{ code: null, name: NAME, cat: "detach", won: 20000 }], detach: [] });
    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain("조수석 앞도어 트림 탈부착");
    expect((await autoLineDiff(db, e)).extra).toEqual([]);
    expect(await ruleHistory(db, { paint: d.part, when: [d.method], key: lineKeyOf({ laborCode: null, name: NAME }) })).toEqual({ cases: 0, withLine: 0 }); // 발급한 견적 없음
    // 지우면 규칙 줄이 없다고 보이고, 다음부터 안 넣기
    await removeLine(db, advisor(), e.id, l.id);
    const miss = (await autoLineDiff(db, e)).missing;
    expect(miss.map((m) => m.name)).toEqual([NAME]);
    expect(await dropRuleTarget(db, owner(), miss[0].rules[0])).toContain("껐습니다");
    expect((await autoLineDiff(db, e)).missing).toEqual([]);
    expect((await loadDetachRules(db)).rules.filter((r) => r.items?.some((i) => !i.code) && r.on)).toHaveLength(1); // 반대쪽은 그대로(처음 규칙의 도어 세트 줄은 빼고 셈)
  });

  it("규칙 줄의 공임 항목을 고쳐도 같은 번호·같은 이름이면 '없음'·'＋규칙으로'를 띄우지 않는다(대표 2026-12-09)", async () => {
    const { e } = await estimating("l_f_fender");
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id));
    const auto = lines.find((l) => l.name.startsWith("운전석 헤드램프 탈부착"));
    expect(auto).toBeTruthy();
    await db.update(estimateLine).set({ laborCode: null, category: "bumper" }).where(eq(estimateLine.id, auto!.id));
    const diff = await autoLineDiff(db, e);
    expect(diff.extra).toEqual([]);
    expect(diff.missing).toEqual([]);
  });

  it("직원 요청은 대표에게 알리고, 대표가 받아들이면 규칙이 된다", async () => {
    const { d } = await estimating();
    const text = await requestRule(db, advisor(), { add: { paint: d.part, when: [d.method], spot: true, mirror: false, items: [{ code: null, name: NAME, cat: "detach", won: 20000 }], detach: [] }, link: "/x" });
    expect(text).toContain(NAME);
    const reqs = await loadRuleRequests(db);
    expect(reqs).toHaveLength(1);
    expect((await db.select().from(notification).where(eq(notification.userId, ids.owner))).some((n) => n.title.includes("견적 자동 규칙 요청"))).toBe(true);
    await expect(decideRuleRequest(db, advisor(), reqs[0].id, true)).rejects.toThrow();
    expect(await decideRuleRequest(db, owner(), reqs[0].id, true)).toContain("더했습니다");
    expect(await loadRuleRequests(db)).toHaveLength(0);
    expect((await loadDetachRules(db)).rules.some((r) => r.items?.some((i) => i.name === NAME))).toBe(true);
  });

  it("처음 규칙은 지울 수 없고(끄기만), 예전에 지운 처음 규칙은 꺼진 채 다시 보인다(대표 2026-12-16)", async () => {
    await toggleDetachRule(db, owner(), "d1"); // 저장된 규칙으로 바꿈
    await expect(removeDetachRule(db, owner(), "d1")).rejects.toThrow(/지우지 않습니다/);
    await replaceDetachRules(db, owner(), DEFAULT_DETACH_RULES.filter((r) => r.id !== "d2"), "예전에 지운 경우");
    const { rules } = await loadDetachRules(db);
    expect(rules.map((r) => r.id).sort()).toEqual(DEFAULT_DETACH_RULES.map((r) => r.id).sort());
    expect(rules.find((r) => r.id === "d2")?.on).toBe(false);
  });
});
