import { describe, expect, it } from "vitest";
import { DEFAULT_PANELS, EMPTY_FOLDS, foldPrefKey, isFolded, normFolds, normPanels, routeKey, setFold } from "@/modules/platform/panel-fold-rules";

describe("패널 접기", () => {
  it("화면 종류: 번호가 든 조각은 *", () => {
    expect(routeKey("/repairs/0b1c2d3e-aaaa")).toBe("/repairs/*");
    expect(routeKey("/repairs/RO-2611-0001/estimate/abc9?x=1")).toBe("/repairs/*/estimate/*");
    expect(routeKey("/settings/app-settings")).toBe("/settings/app-settings");
  });
  it("차례: 내가 고친 것 > 화면 값 > 회사 처음 값", () => {
    const company = DEFAULT_PANELS;
    expect(isFolded({ saved: undefined, company, key: "ro.photos" })).toBe(true);
    expect(isFolded({ saved: undefined, company, key: "ro.photos", code: "open" })).toBe(false);
    expect(isFolded({ saved: 0, company, key: "ro.photos" })).toBe(false);
    expect(isFolded({ saved: 1, company, key: "ro.work", code: "open" })).toBe(true);
    expect(isFolded({ saved: undefined, company, key: "ro.work" })).toBe(false);
  });
  it("기억: PC·휴대폰 따로, null 이면 지움, 깨진 값은 버림", () => {
    const k = foldPrefKey("/repairs/1", "ro.work");
    let f = setFold(EMPTY_FOLDS, "pc", k, 1);
    expect(f.pc[k]).toBe(1);
    expect(f.mobile[k]).toBeUndefined();
    f = setFold(f, "pc", k, null);
    expect(f.pc[k]).toBeUndefined();
    expect(normFolds({ pc: { "bad key": 1, [k]: 2 }, mobile: "x" })).toEqual(EMPTY_FOLDS);
  });
  it("회사 값 정리", () => {
    expect(normPanels(undefined)).toEqual(DEFAULT_PANELS);
    expect(normPanels({ closed: ["ro.work", "ro.work", "<x>"], diagAfterWork: false })).toEqual({ closed: ["ro.work"], diagAfterWork: false });
  });
});
