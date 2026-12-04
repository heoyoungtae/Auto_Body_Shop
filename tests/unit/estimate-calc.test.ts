// 견적 계산 비율·작은 부품 낱말을 설정에서(대표 2026-12-04 "모든 규칙은 설정에서")
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { buildLines, smallPartOf } from "@/modules/repair/estimate-rules";
import { DEFAULT_CALC, normCalc, normWords } from "@/modules/repair/estimate-basis";

const t = defaultLaborTable();
const dm = (part: string, x: Record<string, unknown> = {}) => ({ id: "1", part, method: "paint", sizeCm: null, calibrate: false, paintScope: "full", ...x });
const won = (calc = DEFAULT_CALC, x: Record<string, unknown> = {}) =>
  Object.fromEntries(buildLines([dm("hood", x)], t, "solid", "general", null, null, [], calc).map((l) => [l.laborCode, l.laborWon]));

describe("계산 비율", () => {
  it("처음 값은 예전과 같다(부분도색 50%, 내판 50%)", () => {
    const full = won();
    const part = won(DEFAULT_CALC, { paintScope: "part", innerPanel: true });
    expect(part["PNT-hood"]).toBe(Math.round(full["PNT-hood"] / 2 / 10) * 10);
    expect(part["INR-hood"]).toBe(Math.round(full["PNT-hood"] / 2 / 10) * 10);
  });
  it("비율을 바꾸면 부분도색·재료비·내판이 그 비율로", () => {
    const full = won();
    const c = { ...DEFAULT_CALC, spotPct: 40, innerPct: 30 };
    const part = won(c, { paintScope: "part", innerPanel: true });
    expect(part["PNT-hood"]).toBe(Math.round((full["PNT-hood"] * 0.4) / 10) * 10);
    expect(part["MAT-hood"]).toBe(Math.round((full["MAT-hood"] * 0.4) / 10) * 10);
    expect(part["INR-hood"]).toBe(Math.round((full["PNT-hood"] * 0.3) / 10) * 10);
  });
  it("작은 부품 낱말을 설정에서", () => {
    expect(smallPartOf("엠블럼")).toBeNull();
    const c = { ...DEFAULT_CALC, moldingWords: [...DEFAULT_CALC.moldingWords, "엠블럼"] };
    expect(smallPartOf("트렁크 엠블럼", c)).toBe("molding");
    expect(smallPartOf("하단 스포일러(립)", c)).toBeNull();
    expect(smallPartOf("하단 스포일러(립)", { ...c, notSmallWords: [] })).toBe("spoiler");
    expect(buildLines([dm("trunk", { subPart: "엠블럼" })], t, "solid", "general", null, null, [], c)[0].laborCode).toBe("PNT-molding");
  });
  it("저장 값 고르기: 0~100 정수, 낱말은 띄어쓰기 빼고 겹친 것 뺌, 없으면 처음 값", () => {
    expect(normCalc({ spotPct: "150", innerPct: -3 })).toMatchObject({ spotPct: 100, innerPct: 0, moldingWords: DEFAULT_CALC.moldingWords });
    expect(normCalc({ spotPct: "abc" }).spotPct).toBe(50);
    expect(normWords("몰 딩, 몰딩,\n트림 ,")).toEqual(["몰딩", "트림"]);
    expect(normCalc({ spoilerWords: "" }).spoilerWords).toEqual([]);
  });
});
