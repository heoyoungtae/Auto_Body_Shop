// 범퍼 탈부착도 범퍼 오버홀로(대표 2026-12-08 '만들고 끈 채로 두기')
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { buildLines, DEFAULT_DETACH_RULES } from "@/modules/repair/estimate-rules";
import { bumperDetachOn, DEFAULT_BASIS, DEFAULT_CALC, DEFAULT_CAT_WORDS, isBumperDetachLine, normBasis, normBumperDetach } from "@/modules/repair/estimate-basis";
import { ruleCategory } from "@/modules/repair/line-recategorize";

const dm = (id: string, part: string, method = "paint", x: Record<string, unknown> = {}) => ({ id, part, method, sizeCm: null, calibrate: false, paintScope: "full", ...x });
const t = defaultLaborTable();
const build = (ds: ReturnType<typeof dm>[], on: boolean) => buildLines(ds, t, "solid", "general", null, null, DEFAULT_DETACH_RULES, DEFAULT_CALC, true, on);
const bumperRows = (ls: ReturnType<typeof build>) => ls.filter((l) => /bumper/.test(l.laborCode ?? "")).map((l) => `${l.laborCode}:${l.category}`);

describe("범퍼 탈부착도 범퍼 오버홀로", () => {
  it("처음 값은 꺼짐, 예전에 저장한 기준에도 꺼짐으로 채움", () => {
    expect(DEFAULT_BASIS.bumperDetach).toEqual({ on: false, rates: [] });
    expect(normBasis({}).bumperDetach).toEqual({ on: false, rates: [] });
    expect(normBumperDetach({ on: true, rates: ["a", "a", "", 3] })).toEqual({ on: true, rates: ["a"] });
  });
  it("업체를 고르면 그 업체 단가표 견적만, 안 고르면 모든 견적", () => {
    expect(bumperDetachOn({ on: false, rates: [] }, "a")).toBe(false);
    expect(bumperDetachOn({ on: true, rates: [] }, null)).toBe(true);
    expect(bumperDetachOn({ on: true, rates: ["a"] }, "a")).toBe(true);
    expect(bumperDetachOn({ on: true, rates: ["a"] }, "b")).toBe(false);
    expect(bumperDetachOn({ on: true, rates: ["a"] }, null)).toBe(false);
  });
  it("꺼 두면 지금과 같다: 펜더 도장 때 같이 떼는 범퍼·범퍼 도장만+탈부착은 탈부착", () => {
    expect(bumperRows(build([dm("1", "l_f_fender")], false))).toEqual(["RI-bumper:detach"]);
    expect(bumperRows(build([dm("1", "r_bumper", "paint", { withDetach: true })], false))).toContain("RI-bumper:detach");
  });
  it("켜면 도장·판금 때 떼는 범퍼 탈부착이 범퍼 오버홀, 도장 줄은 그대로 도색", () => {
    expect(bumperRows(build([dm("1", "l_f_fender")], true))).toEqual(["RI-bumper:bumper"]);
    const rows = bumperRows(build([dm("1", "r_bumper", "paint", { withDetach: true })], true));
    expect(rows).toContain("RI-bumper:bumper");
    expect(rows).toContain("PNT-bumper:paint");
  });
  it("범퍼 교환 때 탈부착은 켜도 탈부착", () => {
    expect(bumperRows(build([dm("1", "f_bumper", "replace")], true))).toContain("RR-bumper:detach");
  });
  it("판금+한판 도장 범퍼는 설정과 상관없이 늘 범퍼 오버홀", () => {
    expect(bumperRows(build([dm("1", "f_bumper", "partial", { withDetach: true })], false)).every((r) => r.endsWith(":bumper"))).toBe(true);
  });
  it("줄 판별: 손으로 적은 '앞범퍼 탈부착'은 맞고, '범퍼 탈부착(교환)'·'범퍼 도장'은 아님", () => {
    expect(isBumperDetachLine({ category: "detach", laborCode: null, name: "앞범퍼 탈부착" })).toBe(true);
    expect(isBumperDetachLine({ category: "detach", laborCode: "RR-bumper", name: "앞범퍼 탈부착(교환)" })).toBe(false);
    expect(isBumperDetachLine({ category: "paint", laborCode: null, name: "앞범퍼 도장" })).toBe(false);
    expect(isBumperDetachLine({ category: "part", laborCode: null, name: "범퍼 탈부착 클립" })).toBe(false);
  });
  it("다시 분류 규칙도 같은 기준(켰을 때만)", () => {
    const l = { category: "detach", laborCode: "RI-bumper", name: "앞범퍼 탈부착·재조립" };
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS)).toBe("detach");
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, true)).toBe("bumper");
    expect(ruleCategory({ category: "detach", laborCode: "RR-bumper", name: "앞범퍼 탈부착(교환)" }, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, true)).toBe("detach");
  });
});
