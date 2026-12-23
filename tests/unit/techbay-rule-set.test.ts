// 테크베이 기본 규칙 고치기(대표 결정 2026-12-03): 낱말 더하기·빼기가 실제 읽기에 들어가고, 고친 것이 없으면 기본 그대로
import { describe, expect, it } from "vitest";
import { methodIn, parseLine } from "@/modules/partner/techbay-items";
import { cleanOverrides, compileRules, DEFAULT_RULES } from "@/modules/partner/techbay-rule-set";
import { ruleClashes, techbayBaseRules } from "@/modules/partner/techbay-rules";

describe("기본 규칙 고치기", () => {
  it("고친 것이 없으면 기본표 그대로", () => {
    expect(compileRules({})).toBe(DEFAULT_RULES);
    expect(compileRules(null)).toBe(DEFAULT_RULES);
  });
  it("낱말 빼기·더하기가 읽기에 들어간다", () => {
    expect(methodIn("펴기")).toBe("partial");
    expect(methodIn("펴기", compileRules({ "method:1": { remove: ["펴"] } }))).toBeNull();
    expect(methodIn("뽑기작업", compileRules({ "method:1": { add: ["뽑기"] } }))).toBe("partial");
    // 운 줄임말 끄기
    expect(parseLine(1, "", "운 앞 휀다 찍힘 - 판금").items.map((i) => i.part)).toEqual(["l_f_fender"]);
    expect(parseLine(1, "", "운 앞 휀다 찍힘 - 판금", { rules: { "side:l": { remove: ["운"] } } }).items).toEqual([]);
    // 부위 낱말 더하기(정규식 글자는 그대로 낱말로)
    expect(parseLine(1, "", "왼쪽 앞 윙 찍힘 - 판금").items).toEqual([]);
    expect(parseLine(1, "", "왼쪽 앞 윙 찍힘 - 판금", { rules: { "part:fender": { add: ["윙"] } } }).items.map((i) => i.part)).toEqual(["l_f_fender"]);
    expect(parseLine(1, "", "앞 범퍼 찍힘 - 판금", { rules: { "part:bumper": { add: ["a+b"] } } }).items.map((i) => i.part)).toEqual(["f_bumper"]);
    // 부분 도색 낱말
    expect(parseLine(1, "", "앞 범퍼 긁힘 - 조금 도색", { rules: { "scope:part": { add: ["조금"] } } }).items[0].scope).toBe("part");
  });
  it("모든 낱말을 빼면 그 줄은 아무것도 맞지 않는다", () => {
    expect(parseLine(1, "", "앞 범퍼 찍힘 - 판금", { rules: { "part:bumper": { remove: ["범퍼"] } } }).items).toEqual([]);
  });
  it("표에 바꾼 표시, 겹침 경고, 이상한 값 버림", () => {
    const ov = { "method:3": { add: ["뽑기"], remove: ["칠"] }, "method:1": { add: ["뽑기"] } };
    // 표는 읽는 차례(교환 → 판금만 → 판금 → 덴트 → 도장 …)라 method:3(도장)은 다섯째 줄
    const row = techbayBaseRules(ov).find((g) => g.title === "요청 방법")!.rows[4];
    expect(row.added).toEqual(["뽑기"]);
    expect(row.removed).toEqual(["칠"]);
    expect(row.words).not.toContain("칠");
    expect(ruleClashes(ov).length).toBe(1);
    expect(ruleClashes({})).toEqual([]);
    expect(cleanOverrides({ nope: { add: ["x"] }, "kind:D": { add: [" 쭈 그 러 짐 ", ""], remove: "x" } })).toEqual({ "kind:D": { add: ["쭈그러짐"] } });
  });
});

describe("직접 더한 작은 부품(대표 2026-12-21)", () => {
  it("붙일 부위가 있으면 낱말 없이도 남고, 모르는 부위는 버린다", async () => {
    const { cleanOverrides, compileRules, customSubs } = await import("@/modules/partner/techbay-rule-set");
    const ov = cleanOverrides({ "sub:번호판 가드": { home: "범퍼" }, "sub:이상한것": { home: "달" }, "sub:가니시": { add: ["가니씨"] } });
    expect(Object.keys(ov).sort()).toEqual(["sub:가니시", "sub:번호판 가드"]);
    expect(customSubs(ov)).toEqual([{ name: "번호판 가드", words: ["번호판가드"], home: "범퍼" }]);
    const c = compileRules(ov);
    expect(c.sub[0]).toEqual(["번호판가드", "번호판 가드"]);
    expect(c.home["번호판 가드"]).toBe("범퍼");
  });
});
