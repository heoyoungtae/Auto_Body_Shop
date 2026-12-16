// 업체 전용 '외캐치·트림 같이 탈부착' → 기본 세트 '캐치+트림'으로 합치기(마이그레이션 0134, 대표 2026-12-16)와 업체 전용 항목 빼기
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, customer, estimate, estimateLine } from "@/db/schema";
import { loadDetachRules } from "@/modules/repair/detach-rules";
import { createEstimate } from "@/modules/repair/estimate";
import { addPartnerItem, partnerConfigs, partnerDefs, removePartnerItem } from "@/modules/repair/partner-rate";
import { estimating } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-16T04:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

async function runMigration(file = "0134_merge_catch_trim.sql") {
  const text = readFileSync(`src/db/migrations/${file}`, "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) if (stmt.trim()) await db.execute(sql.raw(stmt));
}

describe("외캐치·트림 → 캐치+트림 세트(0134)", () => {
  it("업체 전용 항목에서 빠지고, 지난 견적 줄 코드·규칙 항목이 세트로 바뀐다(이름·금액은 그대로)", async () => {
    const roId = await estimating(db, ids, now);
    const { id } = await createEstimate(db, { id: ids.advisor, roles: ["advisor"] }, roId, now);
    const [{ cid }] = await db.select({ cid: customer.id }).from(customer).limit(1);
    await db.update(estimate).set({ rateCustomerId: cid }).where(eq(estimate.id, id));
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id)).limit(1);
    await db.update(estimateLine).set({ laborCode: "P-001", name: "외캐치·트림 같이 탈부착", laborWon: 30_000 }).where(eq(estimateLine.id, l.id));
    const other = { code: "P-002", section: "업체 전용 항목", name: "번호판 브래킷 탈부착", cat: "detach" };
    await db.insert(appConfig).values({ key: "partner_rates", data: { [cid]: { items: [{ code: "P-001", section: "업체 전용 항목", name: "외캐치·트림 같이 탈부착", cat: "detach" }, other], spotPct: 50, createdAt: "2026-12-02" } } });
    const rule = { id: "u1", paint: "r_r_door", detach: [], spot: true, on: true, when: ["paint"], items: [{ code: "P-001", name: "외캐치·트림 같이 탈부착", cat: "detach", won: 30000 }], rate: cid };
    await db.insert(appConfig).values({ key: "estimate.also_detach", data: { rules: [rule] } }).onConflictDoUpdate({ target: appConfig.key, set: { data: { rules: [rule] } } });

    await runMigration();

    const [l2] = await db.select().from(estimateLine).where(eq(estimateLine.id, l.id));
    expect(l2).toMatchObject({ laborCode: "SET-catch-trim", name: "외캐치·트림 같이 탈부착", laborWon: 30_000 });
    expect((await partnerConfigs(db))[cid].items).toEqual([other]);
    const r = (await loadDetachRules(db)).rules.find((x) => x.id === "u1")!;
    expect(r.items).toEqual([{ code: "SET-catch-trim", name: "캐치+트림 탈부착", cat: "detach", won: 30000 }]);
  });
});

describe("세트 이름 '+' → '/'(0137)", () => {
  it("규칙의 세트 항목과 작성 중 견적의 세트 줄 이름만 바꾼다", async () => {
    const roId = await estimating(db, ids, now);
    const { id } = await createEstimate(db, { id: ids.advisor, roles: ["advisor"] }, roId, now);
    const [l] = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id)).limit(1);
    await db.update(estimateLine).set({ laborCode: "SET-catch-trim-mirror", name: "운전석 앞도어 캐치+트림+미러 탈부착" }).where(eq(estimateLine.id, l.id));
    const rule = { id: "u1", paint: "r_r_door", detach: [], spot: true, on: true, when: ["paint"], items: [{ code: "SET-catch-trim", name: "캐치+트림 탈부착", cat: "detach", won: 30000 }, { code: "X-1", name: "A+B", cat: "detach", won: 0 }] };
    await db.insert(appConfig).values({ key: "estimate.also_detach", data: { rules: [rule] } }).onConflictDoUpdate({ target: appConfig.key, set: { data: { rules: [rule] } } });

    await runMigration("0137_set_name_slash.sql");

    const [l2] = await db.select().from(estimateLine).where(eq(estimateLine.id, l.id));
    expect(l2.name).toBe("운전석 앞도어 캐치/트림/미러 탈부착");
    const r = (await loadDetachRules(db)).rules.find((x) => x.id === "u1")!;
    expect(r.items?.map((i) => i.name)).toEqual(["캐치/트림 탈부착", "A+B"]);
  });
});

describe("업체 전용 항목 빼기", () => {
  it("업체 전용 항목만 빠지고, 기본 항목은 뺄 수 없다, 뺀 코드는 다시 쓰지 않는다", async () => {
    await estimating(db, ids, now);
    const [{ cid }] = await db.select({ cid: customer.id }).from(customer).limit(1);
    await db.insert(appConfig).values({ key: "partner_rates", data: { [cid]: { items: [], spotPct: 50, createdAt: "2026-12-02" } } });
    const code = await addPartnerItem(db, owner(), { customerId: cid, section: "", name: "번호판 브래킷 탈부착", cat: "detach", dom: 15_000, imp: null }, now);
    expect((await partnerDefs(db, cid)).some((d) => d.code === code)).toBe(true);
    await expect(removePartnerItem(db, owner(), cid, "SET-catch-trim", now)).rejects.toThrow(/업체 전용 항목만/);
    expect(await removePartnerItem(db, owner(), cid, code, now)).toBe("번호판 브래킷 탈부착");
    expect((await partnerDefs(db, cid)).some((d) => d.code === code)).toBe(false);
    const again = await addPartnerItem(db, owner(), { customerId: cid, section: "", name: "번호판 브래킷 탈부착", cat: "detach", dom: 15_000, imp: null }, now);
    expect(again).not.toBe(code); // 지난 견적 줄·단가 이력이 그 코드를 쓰므로 새 번호
  });
});
