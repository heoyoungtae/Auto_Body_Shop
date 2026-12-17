// 수리 방법 → 작업 체크 조합(대표 2026-12-12): 견적 줄 → 작업, 예전 방법 → 작업, 작업 → 방법, 나눠 칠함 색
import { describe, expect, it } from "vitest";
import { DEFAULT_CAT_RULES, ruleMatches } from "@/modules/repair/line-cat-rules";
import { rulesFor } from "@/modules/repair/estimate-rules";
import { DEFAULT_CALC } from "@/modules/repair/estimate-basis";
import { unreplacedDetachName, wayOfWorks, DEFAULT_WORK_DEFS, mainWork, methodOfWorks, pieColors, tidyWorks, worksFromMethod, worksOfLines, worksText } from "@/modules/repair/works";

describe("작업 체크 조합", () => {
  it("견적 줄로 작업을 정한다(232오2175 ③: 손으로 넣은 판금 줄 → 판금·도장)", () => {
    expect(worksOfLines([
      { category: "detach", laborCode: "RI-taillamp" },
      { category: "sheet", laborCode: null },
      { category: "paint", laborCode: "PNT-quarter" },
    ])).toEqual(["detach", "sheet", "paint"]);
  });
  it("도장된 새 부품 교환(10라0363 ③)은 교환·탈부착만, 도장 없음", () => {
    expect(worksOfLines([{ category: "detach", laborCode: "RI-molding" }, { category: "part", laborCode: null }])).toEqual(["detach", "replace"]);
  });
  it("교환 탈부착(RR-)은 교환에 들어 있어 세지 않고, 범퍼 오버홀은 공임 코드로 나눈다", () => {
    expect(worksOfLines([{ category: "detach", laborCode: "RR-bumper" }, { category: "part", laborCode: null }, { category: "paint", laborCode: "PNT-bumper" }])).toEqual(["replace", "paint"]);
    expect(worksOfLines([{ category: "bumper", laborCode: "SHT-bumper" }, { category: "bumper", laborCode: "PNT-bumper" }, { category: "bumper", laborCode: "RI-bumper" }])).toEqual(["detach", "sheet", "paint"]);
  });
  it("작은 부품 한판 도장은 구분이 '부분도색'이어도 도장, 부분 도장은 이름·SPOT 코드로, 재료비는 따라간다", () => {
    expect(worksOfLines([{ category: "detach", laborCode: "RI-molding" }, { category: "spot", laborCode: "PNT-molding", name: "뒷범퍼(클래딩) 도장" }])).toEqual(["detach", "paint"]);
    expect(worksOfLines([{ category: "spot", laborCode: "PNT-bumper", name: "앞범퍼 부분 도장" }, { category: "spot", laborCode: "MAT-bumper", name: "앞범퍼 도장 재료비" }])).toEqual(["spot"]);
    expect(worksOfLines([{ category: "spot", laborCode: "SPOT-bumper", name: "앞범퍼 부분 도장" }])).toEqual(["spot"]);
    expect(worksOfLines([{ category: "spot", laborCode: null, name: "손으로 넣은 부분도색" }])).toEqual(["spot"]);
  });
  it("기타 줄만 있으면 작업을 바꾸지 않는다(null), 한판 도장이 있으면 부분 도장은 뺀다", () => {
    expect(worksOfLines([{ category: "etc", laborCode: null }])).toBeNull();
    expect(tidyWorks(["spot", "paint"])).toEqual(["paint"]);
  });
  it("예전 수리 방법 → 작업", () => {
    expect(worksFromMethod({ method: "partial", paintScope: "full" })).toEqual(["sheet", "paint"]);
    expect(worksFromMethod({ method: "paint", paintScope: "part", withDetach: true })).toEqual(["detach", "spot"]);
    expect(worksFromMethod({ method: "replace" })).toEqual(["replace", "paint"]);
    expect(worksFromMethod({ method: "replace" }, true)).toEqual(["detach", "replace"]);
    expect(worksFromMethod({ method: "outsource" })).toEqual([]);
  });
  it("작업 → 견적 줄을 만드는 방법·도장 범위·함께 탈부착", () => {
    expect(methodOfWorks(["detach", "sheet", "paint"])).toEqual({ method: "partial", paintScope: "full", withDetach: true });
    expect(methodOfWorks(["replace"])).toEqual({ method: "replace", paintScope: "full", withDetach: false });
    expect(methodOfWorks(["spot"])).toEqual({ method: "paint", paintScope: "part", withDetach: false });
    expect(methodOfWorks(["detach"])).toEqual({ method: "detach", paintScope: "full", withDetach: false });
  });
  it("나눠 칠함: 탈부착도 색, 딱지 글은 작업을 '·'로 잇는다", () => {
    const d = DEFAULT_WORK_DEFS;
    expect(pieColors(["detach"], d)).toEqual(["#4f8a3c"]);
    expect(pieColors(["detach", "sheet", "paint"], d)).toEqual(["#4f8a3c", "#e08a1e", "#0b84c6"]);
    expect(worksText(["sheet", "paint"], d)).toBe("판금·도장");
    expect(mainWork(["detach", "sheet", "paint"])).toBe("sheet");
  });
  it("규칙은 작업 체크에서 읽는다: 도장만 요청에 판금 줄을 손으로 넣은 범퍼는 범퍼 오버홀, 도장 없는 교환은 함께 떼기 없음", () => {
    const ovh = DEFAULT_CAT_RULES.find((r) => r.id === "bumper-ovh")!;
    const l = { laborCode: "PNT-bumper", name: "앞범퍼 도장" };
    const no = () => false;
    expect(ruleMatches(ovh, l, { part: "f_bumper", method: "paint", paintScope: "full" }, no)).toBe(false);
    expect(ruleMatches(ovh, l, { part: "f_bumper", method: "paint", paintScope: "full", works: ["sheet", "paint"] }, no)).toBe(true);
    expect(rulesFor({ part: "l_f_fender", method: "replace" }).length).toBeGreaterThan(0);
    expect(rulesFor({ part: "l_f_fender", method: "replace", works: ["replace"] })).toEqual([]);
    expect(rulesFor({ part: "l_f_fender", method: "paint", works: ["spot"] }).length).toBeGreaterThan(0);
  });
  it("보고서·배운 것의 방법은 작업에서: 판금 줄이 있으면 판금+도장, 도장 없는 교환은 규칙에선 탈부착만", () => {
    expect(wayOfWorks(["detach", "sheet", "paint"])?.method).toBe("partial");
    expect(wayOfWorks(["detach", "replace"])?.method).toBe("replace");
    expect(wayOfWorks(["detach", "replace"], true)?.method).toBe("detach");
    expect(wayOfWorks(null)).toBeNull();
  });
  it("05노5249 카니발: 앞범퍼 번호에 브라켓 부품 줄만 있으면 교환이 아니다(탈부착·부분 도장)", () => {
    const lines = [
      { category: "detach", laborCode: "RI-bumper", name: "앞범퍼 탈부착" },
      { category: "spot", laborCode: "PNT-bumper", name: "앞범퍼 부분 도장" },
      { category: "part", laborCode: null, name: "올 뉴 카니발 조수석 앞범퍼 브라켓 교환" },
    ];
    const bitWords = DEFAULT_CALC.bitWords;
    expect(worksOfLines(lines, { bitWords, panel: true })).toEqual(["detach", "spot"]);
    // 세부 부위(브래킷) 번호면 그 부품 교환이 맞다
    expect(worksOfLines(lines, { bitWords, panel: false })).toEqual(["detach", "replace", "spot"]);
    // 범퍼 통째 교환은 그대로 교환
    expect(worksOfLines([{ category: "detach", laborCode: "RR-bumper", name: "앞범퍼 탈부착(교환)" }, { category: "part", laborCode: null, name: "범퍼 부품(앞범퍼)" }], { bitWords, panel: true })).toEqual(["replace"]);
    // 낱말을 비우면 예전처럼
    expect(worksOfLines(lines, { bitWords: [], panel: true })).toEqual(["detach", "replace", "spot"]);
  });
  it("부품 줄을 지운 번호의 교환 탈부착(RR-)은 탈부착으로 세고, 이름의 (교환)은 탈부착·재조립으로(ES-2612-0241 사이드미러)", () => {
    expect(worksOfLines([{ category: "detach", laborCode: "RR-mirror", name: "조수석 사이드미러(상부 커버) 탈부착(교환)" }, { category: "paint", laborCode: "PNT-mirror" }])).toEqual(["detach", "paint"]);
    expect(unreplacedDetachName("조수석 사이드미러(상부 커버) 탈부착(교환)")).toBe("조수석 사이드미러(상부 커버) 탈부착·재조립");
    expect(unreplacedDetachName("앞범퍼 탈부착·재조립")).toBeNull();
    expect(unreplacedDetachName("사이드미러(교환)")).toBe("사이드미러");
  });
});
