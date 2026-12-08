// 판금 단계표(테크베이 판금 가이드라인, 대표 2026-12-09 "경 3만, 중 5만, 심 5~15만")
import { describe, expect, it } from "vitest";
import { cleanGrade, DEFAULT_GRADE, normGrade, sheetRange, sheetWonOf, tierWonText } from "@/modules/repair/sheet-grade-rules";

const form = () => ({ tiers: DEFAULT_GRADE.tiers.map((t) => ({ k: t.k, name: t.name, won: String(t.won), maxWon: t.maxWon == null ? "" : String(t.maxWon), signs: t.signs })) });

describe("판금 단계표", () => {
  it("처음 값: 경 3만·중 5만·심 5~15만, 범위 3만~15만", () => {
    expect(DEFAULT_GRADE.tiers.map((t) => `${t.name} ${tierWonText(t)}`)).toEqual(["경 3만 원", "중 5만 원", "심 5만~15만 원"]);
    expect(sheetRange(DEFAULT_GRADE)).toEqual([30_000, 150_000]);
  });

  it("단계 → 금액: 비면 경, 심은 범위 안으로", () => {
    expect(sheetWonOf(DEFAULT_GRADE, {}).won).toBe(30_000);
    expect(sheetWonOf(DEFAULT_GRADE, { sheetGrade: "mid" }).won).toBe(50_000);
    expect(sheetWonOf(DEFAULT_GRADE, { sheetGrade: "heavy" }).won).toBe(50_000);
    expect(sheetWonOf(DEFAULT_GRADE, { sheetGrade: "heavy", sheetWon: 80_000 }).won).toBe(80_000);
    expect(sheetWonOf(DEFAULT_GRADE, { sheetGrade: "heavy", sheetWon: 300_000 }).won).toBe(150_000);
    expect(sheetWonOf(DEFAULT_GRADE, { sheetGrade: "basic" }).tier.k).toBe("light"); // 예전 키는 경
  });

  it("저장 값 다듬기: 쉼표·원 글자 허용, 빈 금액·최대<최소는 거절", () => {
    const ok = cleanGrade({ tiers: form().tiers.map((t) => (t.k === "light" ? { ...t, won: "35,000원" } : t)) });
    expect(ok.ok && ok.grade.tiers[0].won).toBe(35_000);
    expect(cleanGrade({ tiers: form().tiers.map((t) => (t.k === "mid" ? { ...t, won: "" } : t)) }).ok).toBe(false);
    expect(cleanGrade({ tiers: form().tiers.map((t) => (t.k === "heavy" ? { ...t, maxWon: "40000" } : t)) }).ok).toBe(false);
  });

  it("예전 다섯 단계 저장 값은 버리고 처음 값으로", () => {
    expect(normGrade(null)).toEqual(DEFAULT_GRADE);
    expect(normGrade({ tiers: [{ k: "putty", won: 0 }, { k: "basic", name: "한판(기본)", won: 30_000 }], refs: [] })).toEqual(DEFAULT_GRADE);
    expect(normGrade({ tiers: [{ k: "mid", name: "중", won: 60_000 }] }).tiers[1].won).toBe(60_000);
  });
});
