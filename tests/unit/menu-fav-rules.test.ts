// ☆ 자주 쓰는 메뉴 빈도순(대표 2026-12-05): 요즘 점수 줄이기, 📌 고정 먼저, ▲▼
import { describe, expect, it } from "vitest";
import { bumpMenuUse, DEFAULT_MENU, MENU_USE_MAX, moveMenuFav, normFavPrefs, normMenuRules, normMenuUse, scoreNow, sortMenuFav, type MenuFav, type MenuUse } from "@/modules/platform/menu-fav-rules";
import { DEFAULT_LOOK, lookDiff, normLook } from "@/modules/platform/app-look-rules";

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 9));
const open = (u: MenuUse, h: string, d: number, n = 1, half = 14) => {
  for (let i = 0; i < n; i++) u = bumpMenuUse(u, h, day(d), half);
  return u;
};

describe("회사 처음 값", () => {
  it("처음은 빈도순·14일마다 절반, 깨진 값은 처음 값", () => {
    expect(DEFAULT_MENU).toEqual({ order: "freq", halfDays: 14 });
    expect(normLook(undefined).menu).toEqual(DEFAULT_MENU);
    expect(normMenuRules({ order: "x", halfDays: 5 })).toEqual(DEFAULT_MENU);
    expect(normMenuRules({ order: "manual", halfDays: "0" })).toEqual({ order: "manual", halfDays: 0 });
    expect(normMenuRules({ halfDays: "" })).toEqual(DEFAULT_MENU);
  });
  it("바꾸면 이력에 한 줄", () => {
    expect(lookDiff(DEFAULT_LOOK, { ...DEFAULT_LOOK, menu: { order: "manual", halfDays: 30 } })).toBe("☆ 메뉴 처음 차례 내가 정한 차례, ☆ 메뉴 요즘 점수 30일마다 절반");
  });
});

describe("요즘 점수", () => {
  it("14일 지나면 절반, 줄이지 않음이면 횟수 그대로", () => {
    const u = open({}, "/a", 1, 4);
    expect(u["/a"].n).toBe(4);
    expect(scoreNow(u["/a"], day(15), 14)).toBeCloseTo(2);
    expect(scoreNow(u["/a"], day(29), 14)).toBeCloseTo(1);
    expect(scoreNow(u["/a"], day(29), 0)).toBe(4);
  });
  it("한 달 전 10번보다 이번 주 3번이 위", () => {
    let u = open({}, "/old", 1, 10);
    u = open(u, "/new", 30, 3);
    const fav: MenuFav = { hrefs: ["/old", "/new"], pins: [], order: null };
    expect(sortMenuFav(fav, u, DEFAULT_MENU, day(31))).toEqual(["/new", "/old"]);
    // 줄이지 않으면 모두 센 횟수
    expect(sortMenuFav(fav, u, { order: "freq", halfDays: 0 }, day(31))).toEqual(["/old", "/new"]);
  });
  it("앱 밖 주소는 세지 않고, 너무 많으면 점수 낮은 것부터 지운다", () => {
    expect(bumpMenuUse({}, "https://x", day(1), 14)).toEqual({});
    let u: MenuUse = {};
    for (let i = 0; i < MENU_USE_MAX + 5; i++) u = bumpMenuUse(u, `/m${i}`, day(1), 14);
    expect(Object.keys(u)).toHaveLength(MENU_USE_MAX);
    expect(normMenuUse({ "/a": { n: 2, s: 1, at: "x" }, "//e": { n: 1, s: 1, at: day(1).toISOString() } })).toEqual({});
  });
});

describe("차례", () => {
  const u = open(open(open({}, "/a", 1, 1), "/b", 1, 5), "/c", 1, 3);
  it("📌 고정이 먼저(내가 정한 차례), 나머지는 빈도순", () => {
    const fav: MenuFav = { hrefs: ["/a", "/b", "/c", "/d"], pins: ["/a"], order: null };
    expect(sortMenuFav(fav, u, DEFAULT_MENU, day(2))).toEqual(["/a", "/b", "/c", "/d"]);
    expect(sortMenuFav({ ...fav, pins: [] }, u, DEFAULT_MENU, day(2))).toEqual(["/b", "/c", "/a", "/d"]);
  });
  it("내 설정이 회사 처음 값보다 먼저", () => {
    const fav: MenuFav = { hrefs: ["/a", "/b", "/c"], pins: [], order: "manual" };
    expect(sortMenuFav(fav, u, DEFAULT_MENU, day(2))).toEqual(["/a", "/b", "/c"]);
    expect(sortMenuFav({ ...fav, order: "freq" }, u, { order: "manual", halfDays: 14 }, day(2))).toEqual(["/b", "/c", "/a"]);
  });
  it("▲▼: 고정·안 고정 사이는 못 넘고, 빈도순이면 고정끼리만", () => {
    const fav: MenuFav = { hrefs: ["/a", "/b", "/c"], pins: ["/a", "/b"], order: null };
    expect(moveMenuFav(["/a", "/b", "/c"], fav, "freq", 1, -1)).toEqual(["/b", "/a", "/c"]);
    expect(moveMenuFav(["/a", "/b", "/c"], fav, "freq", 2, -1)).toBeNull();
    expect(moveMenuFav(["/a", "/b", "/c"], fav, "freq", 0, -1)).toBeNull();
    const free: MenuFav = { ...fav, pins: [] };
    expect(moveMenuFav(["/a", "/b", "/c"], free, "freq", 1, 1)).toBeNull();
    expect(moveMenuFav(["/a", "/b", "/c"], free, "manual", 1, 1)).toEqual(["/a", "/c", "/b"]);
  });
  it("예전 모양(주소 배열)과 ☆ 에 없는 고정은 다듬는다", () => {
    expect(normFavPrefs(["/a"])).toEqual({ hrefs: ["/a"], pins: [], order: null });
    expect(normFavPrefs({ hrefs: ["/a"], pins: ["/a", "/z"], order: "x" })).toEqual({ hrefs: ["/a"], pins: ["/a"], order: null });
  });
});
