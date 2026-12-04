// 도장할 때 함께 떼는 부품 자동 줄(대표 2026-12-04)
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { alsoDetach, buildLines } from "@/modules/repair/estimate-rules";
import { lineDamageNotices, lineDamageIssues } from "@/modules/repair/line-damage";
import { NO_RATE_NOTE, techbaySeed } from "@/modules/repair/partner-rate-rules";

type Dm = { id: string; part: string; method: string; subPart?: string | null; paintScope?: string; withDetach?: boolean };
const dm = (id: string, part: string, method = "paint", x: Partial<Dm> = {}) => ({ id, part, method, sizeCm: null, calibrate: false, paintScope: "full", ...x });
const t = defaultLaborTable();
const lines = (ds: ReturnType<typeof dm>[]) => buildLines(ds, t, "solid", "general");
const extra = (ds: ReturnType<typeof dm>[]) => lines(ds).filter((l) => /^RI-(bumper|headlamp|taillamp)$/.test(l.laborCode ?? "")).map((l) => `${l.damageId}:${l.laborCode}:${l.name}`);

describe("도장할 때 함께 떼는 부품", () => {
  it("앞펜더 도장 → 같은 쪽 헤드램프·앞범퍼 탈부착(도장 번호에 붙음)", () => {
    expect(extra([dm("1", "l_f_fender")])).toEqual(["1:RI-headlamp:운전석 헤드램프 탈부착·재조립", "1:RI-bumper:앞범퍼 탈부착·재조립"]);
  });
  it("앞펜더 양쪽이면 헤드램프는 두 쪽, 앞범퍼는 한 줄", () => {
    expect(extra([dm("1", "l_f_fender"), dm("2", "r_f_fender", "partial")]).map((s) => s.split(":")[1])).toEqual(["RI-headlamp", "RI-bumper", "RI-headlamp"]);
  });
  it("부분 도장도 같고, 뒤펜더는 같은 쪽 리어램프·뒷범퍼", () => {
    expect(extra([dm("1", "r_quarter", "paint", { paintScope: "part" })])).toEqual(["1:RI-taillamp:조수석 리어램프 탈부착·재조립", "1:RI-bumper:뒷범퍼 탈부착·재조립"]);
  });
  it("뒷범퍼 도장 → 양쪽 리어램프·뒷범퍼 탈부착(뒷범퍼 번호에)", () => {
    expect(extra([dm("1", "r_bumper")]).map((s) => s.split(":").slice(0, 2).join(":"))).toEqual(["1:RI-taillamp", "1:RI-taillamp", "1:RI-bumper"]);
  });
  it("이미 떼는 줄이 있으면 더하지 않는다(탈부착 함께·교환·진단의 탈부착 번호)", () => {
    expect(extra([dm("1", "r_bumper", "paint", { withDetach: true })]).filter((s) => s.includes("RI-bumper"))).toEqual(["1:RI-bumper:뒷범퍼 탈부착·재조립"]);
    expect(extra([dm("1", "l_f_fender"), dm("2", "f_bumper", "detach")]).filter((s) => s.includes("RI-bumper"))).toEqual(["2:RI-bumper:앞범퍼 탈부착·재조립"]);
    expect(lines([dm("1", "l_f_fender"), dm("2", "l_headlamp", "replace")]).filter((l) => /lamp/.test(l.laborCode ?? "")).map((l) => l.laborCode)).toEqual(["RR-lamp"]);
  });
  it("그 부품이 진단 번호로 있으면 그 번호에 붙인다(뒷범퍼 오버홀이면 범퍼 오버홀 구분)", () => {
    const ls = lines([dm("1", "l_quarter"), dm("2", "r_bumper", "partial")]);
    const b = ls.find((l) => l.laborCode === "RI-bumper")!;
    expect([b.damageId, b.category]).toEqual(["2", "bumper"]);
    // 운전석 리어램프는 뒤펜더에서 한 번, 조수석은 뒷범퍼에서
    expect(ls.filter((l) => l.laborCode === "RI-taillamp").map((l) => `${l.damageId}:${l.name}`)).toEqual(["1:운전석 리어램프 탈부착·재조립", "2:조수석 리어램프 탈부착·재조립"]);
  });
  it("작은 부품만 칠하거나 도장이 없으면 더하지 않는다", () => {
    expect(alsoDetach({ part: "l_f_fender", subPart: "휠 아치 몰딩", method: "paint" })).toEqual([]);
    expect(alsoDetach({ part: "l_f_fender", method: "detach" })).toEqual([]);
    expect(alsoDetach({ part: "f_bumper", method: "paint" })).toEqual([]);
    expect(alsoDetach({ part: "l_f_fender", method: "replace" })).toEqual(["l_headlamp", "f_bumper"]);
  });
  it("돕는 작업이라 번호 어긋남 알림·막힘이 없다", () => {
    const ls = lines([dm("1", "l_f_fender")]).map((l, i) => ({ id: `x${i}`, damageId: l.damageId, name: l.name, category: l.category }));
    const ds = [{ id: "1", seq: 1, part: "l_f_fender" }];
    expect(lineDamageNotices(ls, ds)).toEqual([]);
    expect(lineDamageIssues(ls, ds)).toEqual([]);
  });
  it("테크베이 단가: 리어램프·범퍼는 단가표 값, 헤드램프는 단가 없으면 0원+메모", () => {
    const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
    const p = { customerId: "c", name: "테크베이", onDate: "2026-12-04", origin: "dom" as const, values, spotPct: 50 };
    const ls = buildLines([dm("1", "l_f_fender"), dm("2", "l_quarter")], t, "solid", "general", null, p).filter((l) => /^RI-/.test(l.laborCode ?? ""));
    expect(ls.map((l) => `${l.laborCode}:${l.laborWon}`)).toEqual(["RI-headlamp:0", "RI-bumper:30000", "RI-taillamp:30000", "RI-bumper:30000"]);
    expect(ls[0].note).toBe(NO_RATE_NOTE);
  });
});
