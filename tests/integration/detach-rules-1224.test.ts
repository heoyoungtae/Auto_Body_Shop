// 12월 예비견적↔최종견적 대조 뒤 규칙·단가 고침(마이그레이션 0176, 대표 2026-12-24 '1~6 진행')
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, customer, partnerRate } from "@/db/schema";
import { loadDetachRules } from "@/modules/repair/detach-rules";
import { seedShop, testDb } from "./db";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  await seedShop(db);
});
async function runMigration() {
  const text = readFileSync(
    "src/db/migrations/0176_detach_rules_1224.sql",
    "utf8",
  );
  for (const stmt of text.split("--> statement-breakpoint"))
    if (stmt.trim()) await db.execute(sql.raw(stmt));
}

describe("0176 견적 자동 규칙·단가", () => {
  it("운영 규칙: 처음 값 그대로인 d1·d2·d3만 범퍼를 빼고, 고친 d4·직접 만든 규칙은 그대로, 새 규칙 넷을 더한다(두 번 돌려도 같음)", async () => {
    const saved = [
      {
        id: "d1",
        on: true,
        spot: true,
        paint: "l_f_fender",
        detach: ["l_headlamp", "f_bumper"],
      },
      {
        id: "d2",
        on: true,
        spot: true,
        paint: "r_f_fender",
        detach: ["r_headlamp", "f_bumper"],
      },
      {
        id: "d3",
        on: true,
        spot: true,
        paint: "l_quarter",
        detach: ["l_taillamp", "r_bumper"],
      },
      {
        id: "d4",
        on: true,
        spot: true,
        paint: "r_quarter",
        detach: ["r_taillamp"],
      },
      {
        id: "d5",
        on: true,
        spot: true,
        paint: "r_bumper",
        detach: ["l_taillamp", "r_taillamp", "r_bumper"],
      },
      { id: "mine", on: true, spot: true, paint: "hood", detach: ["f_bumper"] },
    ];
    await db
      .insert(appConfig)
      .values({ key: "estimate.also_detach", data: { rules: saved } })
      .onConflictDoUpdate({
        target: appConfig.key,
        set: { data: { rules: saved } },
      });
    await runMigration();
    await runMigration();
    const { rules } = await loadDetachRules(db);
    const by = (id: string) => rules.find((r) => r.id === id)!;
    expect([
      by("d1").detach,
      by("d2").detach,
      by("d3").detach,
      by("d4").detach,
      by("d5").detach,
      by("mine").detach,
    ]).toEqual([
      ["l_headlamp"],
      ["r_headlamp"],
      ["l_taillamp"],
      ["r_taillamp"],
      ["l_taillamp", "r_taillamp", "r_bumper"],
      ["f_bumper"],
    ]);
    expect(["d11", "d12", "d13", "d14"].map((id) => by(id).on)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(by("d13").subs).toEqual(["가니시", "가니쉬", "클래딩", "스키드"]);
    expect(by("d11").items?.[0].code).toBe("SET-mirror-trim");
  });
  it("테크베이 단가표: 미러 도장 국산 5만·수입 6만(12-24부터), 사이드미러/트림 세트 5만, 작은 부품 낱말에 휠하우스커버", async () => {
    const [c] = await db
      .insert(customer)
      .values({ name: "테크베이", kind: "business" })
      .returning({ id: customer.id });
    await db.insert(partnerRate).values([
      {
        customerId: c.id,
        code: "PNT-mirror",
        origin: "dom",
        valueWon: 80000,
        effectiveFrom: "2026-12-02",
        reason: "테크베이가 준 단가(대표 2026-12-01)",
      },
      {
        customerId: c.id,
        code: "PNT-mirror",
        origin: "imp",
        valueWon: 100000,
        effectiveFrom: "2026-12-02",
        reason: "가격변동",
      },
    ]);
    const basis = {
      calc: {
        spotPct: 50,
        innerPct: 50,
        moldingWords: ["가니시", "클래딩"],
        spoilerWords: [],
        notSmallWords: [],
        bitWords: [],
      },
    };
    await db
      .insert(appConfig)
      .values({ key: "estimate.basis", data: basis })
      .onConflictDoUpdate({ target: appConfig.key, set: { data: basis } });
    await runMigration();
    await runMigration();
    const rows = await db
      .select()
      .from(partnerRate)
      .where(eq(partnerRate.customerId, c.id));
    expect(
      rows
        .filter((r) => r.code === "PNT-mirror")
        .map((r) => `${r.origin}:${r.valueWon}:${r.effectiveFrom}`)
        .sort(),
    ).toEqual([
      "dom:50000:2026-12-24",
      "dom:80000:2026-12-02",
      "imp:100000:2026-12-02",
      "imp:60000:2026-12-24",
    ]);
    expect(
      rows
        .filter((r) => r.code === "SET-mirror-trim")
        .map((r) => `${r.origin}:${r.valueWon}:${r.effectiveFrom}`)
        .sort(),
    ).toEqual(["dom:50000:2026-12-02", "imp:50000:2026-12-02"]);
    const [b] = await db
      .select()
      .from(appConfig)
      .where(and(eq(appConfig.key, "estimate.basis")));
    expect((b.data as typeof basis).calc.moldingWords).toEqual([
      "가니시",
      "클래딩",
      "휠하우스커버",
    ]);
  });
});
