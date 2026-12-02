// 항목 구분 8가지로 옮기기(마이그레이션 0086, 대표 2026-12-02): 예전 구분(탈부착·판금·도장·부품·외주·기타)으로 저장된 견적 줄이
// 지금 진단으로 다시 만든 줄(buildLines)과 같은 구분이 되어야 한다(작성 중 견적을 진단과 맞출 때 줄이 지워졌다 생기지 않게).
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { appConfig, estimate, estimateLine, repairStatement, roDamage } from "@/db/schema";
import { buildLines, diagnosisDiff } from "@/modules/repair/estimate-rules";
import { defaultLaborTable } from "@/modules/repair/labor";
import { estimating } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-02T01:00:00Z");

/** 새 구분 → 예전 구분(옮기기 전 모양) */
function oldCat(category: string, code: string | null) {
  if (category === "bumper") return code!.startsWith("SHT-") ? "sheet" : /^(RI|RR)-/.test(code!) ? "detach" : "paint";
  if (category === "spot") return "paint";
  if (category === "restore") return code!.startsWith("SHT-") ? "sheet" : "paint";
  if (category === "etc" && code?.startsWith("OUT-")) return "outsource";
  return category;
}

async function runMigration() {
  const text = readFileSync("src/db/migrations/0086_line_category8.sql", "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) if (stmt.trim()) await db.execute(sql.raw(stmt));
}

describe("항목 구분 옮기기(0086)", () => {
  it("예전 구분 → 8가지, 진단으로 다시 만든 줄과 같아 줄이 바뀌지 않음, 정비명세서 내역·공업사 항목도", async () => {
    const roId = await estimating(db, ids, now);
    const base = { repairOrderId: roId, kind: "D", suggested: "partial", sizeCm: 10, calibrate: false };
    await db.delete(roDamage).where(eq(roDamage.repairOrderId, roId));
    const dmg = await db
      .insert(roDamage)
      .values([
        { ...base, seq: 1, part: "f_bumper", method: "partial", withDetach: true },
        { ...base, seq: 2, part: "r_bumper", method: "partial", paintScope: "part" },
        { ...base, seq: 3, part: "l_f_door", method: "partial", paintScope: "part" },
        { ...base, seq: 4, part: "hood", method: "partial" },
        { ...base, seq: 5, part: "trunk", subPart: "트렁크 가니시", method: "paint" },
        { ...base, seq: 6, part: "l_f_wheel", method: "partial" },
        { ...base, seq: 7, part: "roof", method: "outsource" },
      ])
      .returning();
    const want = buildLines(dmg, defaultLaborTable(), "solid", "general");
    const [e] = await db.insert(estimate).values({ docNo: "ES-T-1", repairOrderId: roId, kind: "general", createdBy: ids.advisor }).returning();
    const rows = await db
      .insert(estimateLine)
      .values(want.map((w, i) => ({ estimateId: e.id, seq: i + 1, payer: "general", category: oldCat(w.category, w.laborCode), damageId: w.damageId, laborCode: w.laborCode, name: w.name, partCode: w.partCode, qty: 1, unitWon: 0, laborWon: w.laborWon, approved: true })))
      .returning();
    expect(rows.some((r) => r.category === "outsource")).toBe(true);
    await db.insert(repairStatement).values({ docNo: "IV-T-1", repairOrderId: roId, estimateId: e.id, laborWon: 1, issuedOn: "2026-12-02", snapshot: { lines: rows.map((r) => ({ category: r.category, name: r.name, qty: 1, unitWon: 0, laborWon: r.laborWon })) } });
    await db.insert(appConfig).values({ key: "labor_custom", data: [{ code: "U-001", section: "외주", name: "광택 외주", kind: "price", value: 1, cat: "outsource" }] }).onConflictDoNothing();

    await runMigration();

    const after = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id));
    const byCode = (code: string) => after.find((l) => l.laborCode === code)?.category;
    expect(after.filter((l) => l.laborCode === "SHT-bumper").map((l) => l.category).sort()).toEqual(["bumper", "sheet"]);
    expect(byCode("RI-bumper")).toBe("bumper");
    expect(after.filter((l) => l.laborCode === "PNT-bumper").map((l) => l.category).sort()).toEqual(["bumper", "spot"]);
    expect(byCode("SPOT")).toBeUndefined();
    expect(byCode("PNT-door")).toBe("spot");
    expect(byCode("PNT-hood")).toBe("paint");
    expect(byCode("SHT-hood")).toBe("sheet");
    expect(byCode("PNT-molding")).toBe("spot");
    expect(byCode("RI-molding")).toBe("detach");
    expect(byCode("SHT-wheel")).toBe("restore");
    expect(byCode("OUT-DIAG")).toBe("etc");
    // 진단으로 다시 만든 줄과 모두 같다 → 맞추기에서 지울 줄·더할 줄 없음
    for (const w of want) expect(after.find((l) => l.damageId === w.damageId && l.laborCode === w.laborCode && l.name === w.name)?.category).toBe(w.category);
    expect(diagnosisDiff(after, want, new Set(dmg.map((d) => d.id)))).toEqual({ remove: [], add: [] });

    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
    const snapCats = (st.snapshot as { lines: { category: string; laborWon: number }[] }).lines.map((l) => l.category);
    expect(snapCats).toEqual(after.sort((a, b) => a.seq - b.seq).map((l) => l.category));
    expect(snapCats).not.toContain("outsource");
    const [cfg] = await db.select().from(appConfig).where(eq(appConfig.key, "labor_custom"));
    expect((cfg.data as { cat: string }[])[0].cat).toBe("etc");
  });
});
