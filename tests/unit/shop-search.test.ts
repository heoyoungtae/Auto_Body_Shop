// 입고 차량 현황 찾기 칸(대표 2026-12-05): 초성·뒷자리·작업자
import { describe, expect, it } from "vitest";
import { findIn, normalize } from "@/app/_menu-search";

const t = normalize("130가7452 더 뉴 SM6 테크베이 앞범퍼 샌딩룸#12-1 조색/도장 정민섭");
describe("현황 찾기", () => {
  it("뒷자리·초성·작업자·부위", () => {
    for (const q of ["7452", "ㅇㅂㅍ", "정민", "앞범퍼", "sm6"]) expect(findIn(t, normalize(q))).toBeGreaterThanOrEqual(0);
    expect(findIn(t, normalize("뒷범퍼"))).toBe(-1);
  });
});
