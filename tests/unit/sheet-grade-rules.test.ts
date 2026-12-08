// 판금 단계표(테크베이 판금 가이드라인 ver.2)와 사진 판독 시험 계산(대표 2026-12-08)
import { describe, expect, it } from "vitest";
import { cleanGrade, costWon, DEFAULT_GRADE, judgeSystem, labScore, type LabRun, monthRuns, normGrade, normLab, sameTier, tierOfWon, tierWonText } from "@/modules/repair/sheet-grade-rules";

describe("판금 단계표", () => {
  it("가이드라인 처음 값: 퍼티만 금액 없음, 3만·3만·5만·5~15만", () => {
    expect(DEFAULT_GRADE.tiers.map((t) => tierWonText(t))).toEqual(["금액 미정", "3만 원", "3만 원", "5만 원", "5만~15만 원(협의)"]);
    expect(DEFAULT_GRADE.puttyDepthMm).toBe(3);
    expect(DEFAULT_GRADE.puttyWidthCm).toBe(3);
  });

  it("실제 금액을 단계로: 3만은 범퍼면 범퍼 복원, 5만은 한판(중상), 8만은 협의, 20만은 없음", () => {
    expect(tierOfWon(DEFAULT_GRADE, 30_000)).toBe("basic");
    expect(tierOfWon(DEFAULT_GRADE, 30_000, true)).toBe("bumper");
    expect(tierOfWon(DEFAULT_GRADE, 50_000)).toBe("heavy");
    expect(tierOfWon(DEFAULT_GRADE, 80_000)).toBe("agree");
    expect(tierOfWon(DEFAULT_GRADE, 200_000)).toBeNull();
    expect(tierOfWon(DEFAULT_GRADE, 0)).toBe("putty");
  });

  it("한판(기본)과 범퍼 복원은 같은 단계로 센다", () => {
    expect(sameTier(DEFAULT_GRADE, "basic", "bumper")).toBe(true);
    expect(sameTier(DEFAULT_GRADE, "basic", "heavy")).toBe(false);
    expect(sameTier(DEFAULT_GRADE, "heavy", null)).toBeNull();
  });

  it("저장 값 다듬기: 쉼표·원 글자 허용, 최대가 최소보다 작으면 거절", () => {
    const base = DEFAULT_GRADE.tiers.map((t) => ({ k: t.k, name: t.name, won: t.won == null ? "" : String(t.won), maxWon: t.maxWon == null ? "" : String(t.maxWon), signs: t.signs }));
    const ok = cleanGrade({ tiers: base.map((t) => (t.k === "putty" ? { ...t, won: "10,000원" } : t)), puttyDepthMm: "3", puttyWidthCm: "3" });
    expect(ok.ok && ok.grade.tiers[0].won).toBe(10_000);
    const bad = cleanGrade({ tiers: base.map((t) => (t.k === "agree" ? { ...t, maxWon: "40000" } : t)), puttyDepthMm: "3", puttyWidthCm: "3" });
    expect(bad.ok).toBe(false);
  });

  it("예전·빈 저장 값은 처음 값으로 채운다", () => {
    expect(normGrade(null)).toEqual(DEFAULT_GRADE);
    expect(normGrade({ tiers: [{ k: "heavy", name: "중상", won: 60_000 }] }).tiers[3]).toMatchObject({ name: "중상", won: 60_000 });
  });

  it("판독기에게 주는 기준에 설정 값이 들어간다", () => {
    const s = judgeSystem(DEFAULT_GRADE);
    expect(s).toContain("한판(중상)");
    expect(s).toContain("5만~15만 원(협의)");
    expect(s).toContain("깊이 3mm 미만이고 너비 3cm 미만");
  });
});

describe("사진 판독 시험", () => {
  const run = (x: Partial<LabRun>): LabRun => ({ id: "1", at: "2026-12-08 10:00", by: "u", src: "ro", photos: [], model: "claude-opus-5-5", ...x });
  const res = (tier: "basic" | "heavy", won: number) => ({ tier, won, sizeCm: null, sizeHow: "unknown" as const, depth: "unknown" as const, signs: [], reason: "", confidence: "mid" as const, photoTip: "" });

  it("맞춰 본 결과: 맞은 수·차이 합(직접 올린 사진·오류는 빼고)", () => {
    const s = labScore(DEFAULT_GRADE, [
      run({ result: res("heavy", 50_000), actualWon: 50_000, actualTier: "heavy" }),
      run({ result: res("basic", 30_000), actualWon: 50_000, actualTier: "heavy" }),
      run({ src: "upload", result: res("basic", 30_000) }),
      run({ error: "x", actualTier: "heavy" }),
    ]);
    expect(s).toEqual({ tried: 2, hit: 1, wonGap: 20_000, pct: 50 });
  });

  it("이번 달 횟수는 오류 없는 판독만 센다", () => {
    expect(monthRuns([run({}), run({ at: "2026-11-30 10:00" }), run({ error: "x" })], "2026-12")).toBe(1);
  });

  it("사용료 어림(원)과 설정 다듬기", () => {
    expect(costWon("claude-opus-5-5", 1_000_000, 0, 1000)).toBe(4000);
    expect(normLab({ model: "없는모델", monthMax: -1, on: true })).toMatchObject({ model: "claude-opus-5-5", monthMax: 200, on: true });
  });
});
