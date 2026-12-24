// 견적 항목 구분 기준을 설정으로(대표 2026-12-08): ② 진단 조건별 규칙 → ① 공임 항목별 구분 → ③ 낱말
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { buildLines, DEFAULT_DETACH_RULES, DEFAULT_LINE_CAT_BASIS, type LineCatBasis } from "@/modules/repair/estimate-rules";
import { DEFAULT_BASIS, DEFAULT_CALC, DEFAULT_CAT_WORDS, normBasis } from "@/modules/repair/estimate-basis";
import { baseCodeCat, codeCat, DEFAULT_CAT_RULES, lineGroupOf, lineKindOf, normCatRules, normCodeCats } from "@/modules/repair/line-cat-rules";
import { ruleCategory } from "@/modules/repair/line-recategorize";

const dm = (id: string, part: string, method = "paint", x: Record<string, unknown> = {}) => ({ id, part, method, sizeCm: null, calibrate: false, paintScope: "full", ...x });
const t = defaultLaborTable();
const withBumperDetach = (rates: string[] = []): LineCatBasis => ({ codeCats: {}, catRules: DEFAULT_CAT_RULES.map((r) => (r.id === "bumper-detach" ? { ...r, on: true, rates } : r)) });
// 앞펜더 도장 때 앞범퍼를 떼는 규칙(처음 규칙에서는 뺐음, 대표 2026-12-24)으로 '같이 떼는 범퍼' 줄을 만든다
const RULES = DEFAULT_DETACH_RULES.map((r) => (r.id === "d1" ? { ...r, detach: ["l_headlamp", "f_bumper"] } : r));
const build = (ds: ReturnType<typeof dm>[], cats: LineCatBasis = DEFAULT_LINE_CAT_BASIS) => buildLines(ds, t, "solid", "general", null, null, RULES, DEFAULT_CALC, true, cats);
const rows = (ls: ReturnType<typeof build>, re = /bumper/) => ls.filter((l) => re.test(l.laborCode ?? "")).map((l) => `${l.laborCode}:${l.category}`);

describe("항목 구분 기준(처음 값 = 예전 그대로)", () => {
  it("처음 값: 규칙 4줄(범퍼 탈부착은 꺼짐), 공임 항목 구분은 바꾼 것 없음", () => {
    expect(DEFAULT_BASIS.catRules.map((r) => `${r.id}:${r.on}`)).toEqual(["bumper-ovh:true", "part-paint:true", "small-paint:true", "bumper-detach:false"]);
    expect(normBasis({}).catRules).toEqual(DEFAULT_CAT_RULES);
    expect(normBasis({}).codeCats).toEqual({});
  });
  it("코드 머리 구분(①의 처음 값)", () => {
    expect(["SHT-door", "SHT-wheel", "PNT-wheel", "PNT-hood", "SPOT-door", "PNT-molding", "RI-bumper", "RR-lamp", "CAL", "OUT-DIAG", "P-001"].map(baseCodeCat)).toEqual(["sheet", "restore", "restore", "paint", "spot", "spot", "detach", "detach", "etc", "etc", null]);
    expect(codeCat("SHT-bumper:d1", { "SHT-bumper": "bumper" })).toBe("bumper");
    expect(normCodeCats({ "SHT-door": "sheet", "RI-bumper": "bumper", X: "nope" })).toEqual({ "RI-bumper": "bumper" });
  });
  it("줄 종류·부위", () => {
    expect([lineKindOf("RI-bumper", "앞범퍼 탈부착"), lineKindOf("RR-bumper", "앞범퍼 탈부착(교환)"), lineKindOf(null, "앞범퍼 탈부착"), lineKindOf("MAT-door")]).toEqual(["ri", "rr", "ri", "paint"]);
    expect([lineGroupOf("RI-taillamp", ""), lineGroupOf("SHT-bumper:d1", ""), lineGroupOf("PNT-molding", "", "l_f_door"), lineGroupOf(null, "뒷범퍼 탈부착")]).toEqual(["lamp", "bumper", "door", "bumper"]);
  });
  it("범퍼 판금+한판 도장 = 범퍼 오버홀, 부분 도장 = 부분도색", () => {
    expect(rows(build([dm("1", "f_bumper", "partial", { withDetach: true })])).every((r) => r.endsWith(":bumper"))).toBe(true);
    expect(rows(build([dm("1", "f_bumper", "partial", { paintScope: "part" })]))).toEqual(["SHT-bumper:sheet", "PNT-bumper:spot", "MAT-bumper:spot"].filter((r) => rows(build([dm("1", "f_bumper", "partial", { paintScope: "part" })])).includes(r)));
  });
});

describe("범퍼 탈부착 줄 = 범퍼 오버홀(처음엔 꺼짐)", () => {
  it("꺼 두면 펜더 도장 때 같이 떼는 범퍼는 탈부착", () => {
    expect(rows(build([dm("1", "l_f_fender")]))).toEqual(["RI-bumper:detach"]);
  });
  it("켜면 범퍼 오버홀, 도장 줄은 그대로 도색, 교환 때 탈부착은 그대로", () => {
    expect(rows(build([dm("1", "l_f_fender")], withBumperDetach()))).toEqual(["RI-bumper:bumper"]);
    const r = rows(build([dm("1", "r_bumper", "paint", { withDetach: true })], withBumperDetach()));
    expect(r).toContain("RI-bumper:bumper");
    expect(r).toContain("PNT-bumper:paint");
    expect(rows(build([dm("1", "f_bumper", "replace")], withBumperDetach()))).toContain("RR-bumper:detach");
  });
  it("업체를 고르면 그 업체 단가표 견적만", () => {
    expect(rows(build([dm("1", "l_f_fender")], withBumperDetach(["tb"])))).toEqual(["RI-bumper:detach"]);
  });
  it("다시 분류 규칙도 같은 기준", () => {
    const l = { category: "detach", laborCode: "RI-bumper", name: "앞범퍼 탈부착" };
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS)).toBe("detach");
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, withBumperDetach())).toBe("bumper");
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, withBumperDetach(["tb"]), "tb")).toBe("bumper");
    expect(ruleCategory(l, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, withBumperDetach(["tb"]), "x")).toBe("detach");
    expect(ruleCategory({ category: "detach", laborCode: "RR-bumper", name: "앞범퍼 탈부착(교환)" }, null, DEFAULT_CALC, DEFAULT_CAT_WORDS, withBumperDetach())).toBe("detach");
  });
});

describe("① 공임 항목 구분 바꾸기", () => {
  it("바꾼 구분이 새 견적 줄에 쓰인다(규칙에 안 맞는 줄)", () => {
    const cats: LineCatBasis = { catRules: DEFAULT_CAT_RULES, codeCats: { "RI-bumper": "bumper" } };
    expect(rows(build([dm("1", "l_f_fender")], cats))).toEqual(["RI-bumper:bumper"]);
  });
  it("규칙 표 정리: 겹친 id·빈 종류는 뺌", () => {
    expect(normCatRules([{ id: "a", kinds: ["ri"], cat: "bumper" }, { id: "a", kinds: ["ri"], cat: "detach" }, { id: "b", kinds: [], cat: "paint" }]).map((r) => `${r.id}:${r.cat}`)).toEqual(["a:bumper"]);
  });
});
