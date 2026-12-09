import { describe, expect, it } from "vitest";
import { cellMm, fillerRows, pagesByHeight, stretchMm, textLines } from "@/modules/money/paper-fit";

describe("textLines", () => {
  it("짧은 글은 한 줄", () => {
    expect(textLines("앞 범퍼 - 교체", 51, 10)).toBe(1);
  });
  it("좁은 차종 칸에서 긴 차 이름은 여러 줄", () => {
    expect(textLines("기아 더 뉴 레이 (17년~22년)", 17.3, 11)).toBeGreaterThanOrEqual(2);
  });
  it("빈 글도 한 줄 자리", () => {
    expect(textLines("", 20, 10)).toBe(1);
  });
});

describe("pagesByHeight", () => {
  const h = (x: number) => x;
  it("쪽 자리에 들어가는 만큼만 싣는다", () => {
    expect(pagesByHeight([40, 40, 40, 10], h, 100, 80)).toEqual([[40, 40], [40, 10]]);
  });
  it("마지막 쪽에 합계 자리가 없어도 줄은 앞 쪽에 다 싣고 합계만 다음 쪽으로(앞 쪽에 빈 줄 없음)", () => {
    expect(pagesByHeight([40, 40], h, 100, 60)).toEqual([[40, 40], []]);
    expect(pagesByHeight([40, 40, 40, 10], h, 100, 80)).toEqual([[40, 40], [40, 10]]);
  });
  it("앞 쪽은 남은 자리를 줄마다 나눠 늘린다", () => {
    expect(stretchMm(80, 100, 2)).toBe(10);
    expect(stretchMm(100, 100, 2)).toBe(0);
    expect(stretchMm(0, 100, 0)).toBe(0);
  });
  it("쪽보다 높은 줄도 빠뜨리지 않는다", () => {
    const pages = pagesByHeight([150, 10], h, 100, 80);
    expect(pages.flat()).toEqual([150, 10]);
  });
  it("줄이 없으면 빈 쪽 하나", () => {
    expect(pagesByHeight([], h, 100, 80)).toEqual([[]]);
  });
});

describe("fillerRows·cellMm", () => {
  it("남은 자리를 빈 줄로 채운다", () => {
    expect(fillerRows(30, 100, 7)).toBe(9);
    expect(fillerRows(100, 100, 7)).toBe(0);
  });
  it("줄 수가 늘면 칸이 높아진다", () => {
    expect(cellMm(3, 11, 1.375, 4)).toBeGreaterThan(cellMm(1, 11, 1.375, 4));
  });
});
