// 업체 찾기: (주)·주식회사 빼고, 일부 글자·초성(대표 2026-12-08)
import { describe, expect, it } from "vitest";
import { bizKey, supHit } from "@/app/stock/supplier-match";

describe("업체 이름 찾기", () => {
  it("회사 형태를 빼고 앞부분·일부 글자·초성으로 맞는다", () => {
    expect(bizKey("(주)동아상사")).toBe(bizKey("동아상사"));
    expect(bizKey("주식회사 스타파츠")).toBe("스타파츠");
    expect(supHit("(주)동아상사", "동아상사")).toBe(0);
    expect(supHit("(주)동아상사", "동아")).toBe(0);
    expect(supHit("㈜동아상사", "(주)동아")).toBe(0);
    expect(supHit("주식회사 칼라뱅크", "뱅크")).toBe(1);
    expect(supHit("(주)동아상사", "ㄷㅇ")).toBe(0);
    expect(supHit("은영상사", "동아")).toBe(-1);
  });
});
