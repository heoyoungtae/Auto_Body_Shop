// 메뉴 숫자 = 열린 목록 화면이 읽은 값(대표 2026-12-16 "메뉴 숫자와 목록이 같이")
import { describe, expect, it } from "vitest";
import { overlayCounts } from "@/app/_menu-count";

const K = "/portal-orders?src=requested";
describe("overlayCounts", () => {
  it("화면 값이 있으면 서버 숫자 대신 쓴다", () => {
    expect(overlayCounts({ [K]: 1 }, { [K]: 2 })).toEqual({ [K]: 2 });
    expect(overlayCounts({}, { [K]: 3 })).toEqual({ [K]: 3 });
  });
  it("화면이 0건(null)이면 숨긴다", () => {
    expect(overlayCounts({ [K]: 2 }, { [K]: null })).toEqual({});
  });
  it("로그인 끊김 '!'는 그대로, 화면 없으면 서버 숫자 그대로", () => {
    expect(overlayCounts({ [K]: "!" }, { [K]: 2 })).toEqual({ [K]: "!" });
    const c = { [K]: 1 };
    expect(overlayCounts(c, {})).toBe(c);
  });
});
