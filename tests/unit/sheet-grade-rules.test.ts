// 판금 단계표(테크베이 판금 가이드라인 ver.2)와 앱 안 판정 규칙(대표 2026-12-08 "외부 API 안쓰고 자체 알고리즘으로")
import { describe, expect, it } from "vitest";
import { cleanGrade, cleanMeasure, DEFAULT_GRADE, judgeSheet, type JudgeInput, labScore, type LabRun, measureCm, normGrade, parseRefs, sameTier, tierOfWon, tierWonText } from "@/modules/repair/sheet-grade-rules";

const form = (over: Partial<Record<string, string>> = {}) => ({
  tiers: DEFAULT_GRADE.tiers.map((t) => ({ k: t.k, name: t.name, won: t.won == null ? "" : String(t.won), maxWon: t.maxWon == null ? "" : String(t.maxWon), signs: t.signs, marks: t.marks.join(", ") })),
  heavyFromCm: "",
  heavyFromMm: "",
  refs: "번호판(긴 것) 가로 = 52",
  ...over,
});

describe("판금 단계표", () => {
  it("가이드라인 처음 값: 퍼티만 단계 없음, 3만·3만·5만·5~15만, 번호판 기준", () => {
    expect(DEFAULT_GRADE.tiers.map((t) => tierWonText(t))).toEqual(["3만 원", "3만 원", "5만 원", "5만~15만 원(협의)"]);
    expect(DEFAULT_GRADE.tiers.map((t) => t.k)).not.toContain("putty");
    expect(DEFAULT_GRADE.refs.find((r) => r.name.includes("긴 것"))?.cm).toBe(52);
    expect(DEFAULT_GRADE.heavyFromCm).toBeNull();
  });

  it("실제 금액을 단계로: 3만은 범퍼면 범퍼 복원, 5만은 한판(중상), 8만은 협의, 20만은 없음", () => {
    expect(tierOfWon(DEFAULT_GRADE, 30_000)).toBe("basic");
    expect(tierOfWon(DEFAULT_GRADE, 30_000, true)).toBe("bumper");
    expect(tierOfWon(DEFAULT_GRADE, 50_000)).toBe("heavy");
    expect(tierOfWon(DEFAULT_GRADE, 80_000)).toBe("agree");
    expect(tierOfWon(DEFAULT_GRADE, 200_000)).toBeNull();
  });

  it("한판(기본)과 범퍼 복원은 같은 단계로 센다", () => {
    expect(sameTier(DEFAULT_GRADE, "basic", "bumper")).toBe(true);
    expect(sameTier(DEFAULT_GRADE, "basic", "heavy")).toBe(false);
    expect(sameTier(DEFAULT_GRADE, "heavy", null)).toBeNull();
  });

  it("저장 값 다듬기: 쉼표·원 글자 허용, 최대<최소·같은 표시 두 단계·못 읽는 기준 물건은 거절", () => {
    const ok = cleanGrade({ ...form(), tiers: form().tiers.map((t) => (t.k === "basic" ? { ...t, won: "35,000원" } : t)) });
    expect(ok.ok && ok.grade.tiers[0].won).toBe(35_000);
    expect(cleanGrade({ ...form(), tiers: form().tiers.map((t) => (t.k === "agree" ? { ...t, maxWon: "40000" } : t)) }).ok).toBe(false);
    expect(cleanGrade({ ...form(), tiers: form().tiers.map((t) => (t.k === "agree" ? { ...t, marks: `${t.marks}, 철판 패임` } : t)) }).ok).toBe(false);
    expect(cleanGrade(form({ refs: "번호판 쉰둘" })).ok).toBe(false);
    expect(cleanGrade(form({ heavyFromCm: "0" })).ok).toBe(false);
    const h = cleanGrade(form({ heavyFromCm: "15", heavyFromMm: "8" }));
    expect(h.ok && [h.grade.heavyFromCm, h.grade.heavyFromMm]).toEqual([15, 8]);
  });

  it("기준 물건 글 읽기", () => {
    expect(parseRefs("번호판 = 52\n휠 18인치 : 45.7 cm")).toEqual({ ok: true, refs: [{ name: "번호판", cm: 52 }, { name: "휠 18인치", cm: 45.7 }] });
  });

  it("예전·빈 저장 값은 처음 값으로 채운다", () => {
    expect(normGrade(null)).toEqual(DEFAULT_GRADE);
    expect(normGrade({ tiers: [{ k: "putty", name: "퍼티만", won: 0 }, { k: "heavy", name: "중상", won: 60_000 }] }).tiers[2]).toMatchObject({ name: "중상", won: 60_000 });
  });
});

describe("사진에서 크기 재기", () => {
  it("번호판(52cm) 길이 비율로 손상 길이를 잰다", () => {
    const m = cleanMeasure({ w: 1000, h: 800, ruler: [{ x: 0.1, y: 0.5 }, { x: 0.62, y: 0.5 }], rulerCm: 52, rulerName: "번호판", dmg: [{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.2 }] });
    expect(measureCm(m)).toBe(10);
  });
  it("점이 모자라거나 범위 밖이면 재지 않는다", () => {
    expect(measureCm(cleanMeasure({ w: 1000, h: 800, ruler: [{ x: 0.1, y: 0.5 }], rulerCm: 52, dmg: null }))).toBeNull();
    expect(cleanMeasure({ w: 1000, h: 800, ruler: [{ x: 2, y: 0 }, { x: 0, y: 0 }], rulerCm: 52 })?.ruler).toBeNull();
  });
});

describe("판정 규칙", () => {
  const j = (x: Partial<JudgeInput>) => judgeSheet(DEFAULT_GRADE, { part: null, sizeCm: null, depthMm: null, marks: [], ...x });
  it("퍼티만은 하지 않으므로 작고 얕아도 한판(기본)", () => {
    expect(j({ sizeCm: 2, depthMm: 1 })).toMatchObject({ tier: "basic", won: 30_000 });
  });
  it("범퍼는 범퍼 복원, 그 밖은 한판(기본)", () => {
    expect(j({ part: "f_bumper", sizeCm: 10 }).tier).toBe("bumper");
    expect(j({ part: "l_door_f", sizeCm: 10 })).toMatchObject({ tier: "basic", won: 30_000 });
  });
  it("중상 표시면 한판(중상), 협의 표시가 먼저", () => {
    expect(j({ sizeCm: 2, marks: ["휀더 아치 변형"] })).toMatchObject({ tier: "heavy", won: 50_000 });
    expect(j({ marks: ["휀더 아치 변형", "철판 녹"] }).tier).toBe("agree");
    expect(j({ marks: ["철판 녹"], agreeWon: 300_000 }).won).toBe(150_000);
    expect(j({ marks: ["철판 녹"], agreeWon: 80_000 }).won).toBe(80_000);
  });
  it("중상 크기 기준을 정하면 그 이상은 한판(중상)", () => {
    const g = { ...DEFAULT_GRADE, heavyFromCm: 15 };
    expect(judgeSheet(g, { part: null, sizeCm: 20, depthMm: null, marks: [] }).tier).toBe("heavy");
    expect(judgeSheet(g, { part: null, sizeCm: 10, depthMm: null, marks: [] }).tier).toBe("basic");
  });
  it("중상 크기 기준이 있을 때만 크기 안 잰 것을 안내", () => {
    expect(j({}).need).toEqual([]);
    expect(judgeSheet({ ...DEFAULT_GRADE, heavyFromCm: 15 }, { part: null, sizeCm: null, depthMm: null, marks: [] }).need.join()).toContain("크기");
  });
});

describe("맞춰 본 결과", () => {
  const input: JudgeInput = { part: null, sizeCm: null, depthMm: null, marks: [] };
  const run = (x: Partial<LabRun>): LabRun => ({ id: "1", at: "2026-12-08 10:00", by: "u", src: "ro", photos: [], input, result: { tier: "basic", won: 30_000, why: [], need: [] }, ...x });
  it("맞은 수·차이 합(직접 올린 사진은 빼고)", () => {
    const s = labScore(DEFAULT_GRADE, [
      run({ result: { tier: "heavy", won: 50_000, why: [], need: [] }, actualWon: 50_000, actualTier: "heavy" }),
      run({ actualWon: 50_000, actualTier: "heavy" }),
      run({ src: "upload" }),
    ]);
    expect(s).toEqual({ tried: 2, hit: 1, wonGap: 20_000, pct: 50 });
  });
});
