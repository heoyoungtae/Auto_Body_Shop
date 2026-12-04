// 테크베이 단가표 헤드램프 탈부착 3만 채우기(마이그레이션 0091, 대표 2026-12-04 "한쪽이든 양쪽이든 3만원")
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customer, partnerRate } from "@/db/schema";
import { testDb } from "./db";

let db: Db;
beforeEach(async () => {
  db = await testDb();
});
const run = async () => db.execute(sql.raw(readFileSync("src/db/migrations/0091_techbay_headlamp_rate.sql", "utf8")));
const head = (customerId: string) => db.select().from(partnerRate).where(and(eq(partnerRate.customerId, customerId), eq(partnerRate.code, "RI-headlamp")));

describe("테크베이 헤드램프 탈부착 단가 채우기(0091)", () => {
  it("테크베이 단가표에만, 비어 있을 때만, 첫 시행일로 국산·수입 3만", async () => {
    const [tb] = await db.insert(customer).values({ name: "테크베이", kind: "business" }).returning();
    const [seeded] = await db.insert(customer).values({ name: "헤이딜러 상품화", kind: "business" }).returning();
    const [done] = await db.insert(customer).values({ name: "테크베이 2", kind: "business" }).returning();
    const [other] = await db.insert(customer).values({ name: "다른 업체", kind: "business" }).returning();
    const row = (customerId: string, code: string, effectiveFrom: string, reason = "고침", valueWon = 30000) => ({ customerId, code, origin: "dom", valueWon, effectiveFrom, reason });
    await db.insert(partnerRate).values([
      row(tb.id, "RI-taillamp", "2026-12-01"),
      row(tb.id, "RI-bumper", "2026-12-02"),
      row(seeded.id, "RI-taillamp", "2026-11-30", "테크베이가 준 단가(대표 2026-12-01)"),
      row(done.id, "RI-taillamp", "2026-12-01"),
      row(done.id, "RI-headlamp", "2026-12-03", "대표가 넣음", 25000),
      row(other.id, "RI-taillamp", "2026-12-01"),
    ]);
    await run();
    const a = await head(tb.id);
    expect(a.map((r) => `${r.origin}:${r.valueWon}:${r.effectiveFrom}`).sort()).toEqual(["dom:30000:2026-12-01", "imp:30000:2026-12-01"]);
    expect(a[0].reason).toContain("대표 2026-12-04");
    expect((await head(seeded.id)).length).toBe(2);
    expect((await head(done.id)).map((r) => r.valueWon)).toEqual([25000]);
    expect(await head(other.id)).toEqual([]);
    // 다시 돌려도 더 넣지 않는다
    await run();
    expect((await head(tb.id)).length).toBe(2);
  });
});
