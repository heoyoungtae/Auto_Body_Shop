import { describe, expect, it } from "vitest";
import { findInCar, findWords } from "@/modules/repair/board-find";

const car = "130가7452 2026-12-04";
const chips = ["앞범퍼 탈착 김은주", "차체 탈착 김은주", "앞범퍼 조색/도장 최송필", "뒷범퍼 샌딩 손재완"];

describe("작업 보드 찾기", () => {
  it("빈 말은 모두 보임", () => {
    expect(findInCar(findWords("  "), car, chips)).toEqual({ show: true, hits: null });
  });
  it("작업자 이름으로 그 사람 칸 강조", () => {
    expect(findInCar(findWords("최송"), car, chips)).toEqual({ show: true, hits: [false, false, true, false] });
  });
  it("차량번호 일부(띄어쓰기 무시)는 차만, 칸 강조 없음", () => {
    expect(findInCar(findWords("7452"), car, chips)).toEqual({ show: true, hits: null });
    expect(findInCar(findWords("130 가"), car, chips).show).toBe(true);
  });
  it("부위로 찾기", () => {
    expect(findInCar(findWords("앞범퍼"), car, chips).hits).toEqual([true, false, true, false]);
  });
  it("낱말 여러 개는 모두 맞아야 차를 보임", () => {
    expect(findInCar(findWords("7452 손재완"), car, chips)).toEqual({ show: true, hits: [false, false, false, true] });
    expect(findInCar(findWords("7452 정민섭"), car, chips).show).toBe(false);
  });
  it("맞는 게 없으면 숨김", () => {
    expect(findInCar(findWords("3948"), car, chips).show).toBe(false);
  });
});
