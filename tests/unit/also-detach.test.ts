// 도장할 때 함께 떼는 부품 자동 줄(대표 2026-12-04)
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { alsoDetach, buildLines, DEFAULT_BUILTIN, DEFAULT_DETACH_RULES } from "@/modules/repair/estimate-rules";
import { cleanRules, checkRule, checkWhen, defaultState, resetPreview, ruleText } from "@/modules/repair/detach-rules";
import { lineDamageNotices, lineDamageIssues } from "@/modules/repair/line-damage";
import { NO_RATE_NOTE, techbaySeed, type PartnerRates } from "@/modules/repair/partner-rate-rules";

type Dm = { id: string; part: string; method: string; subPart?: string | null; paintScope?: string; withDetach?: boolean };
const dm = (id: string, part: string, method = "paint", x: Partial<Dm> = {}) => ({ id, part, method, sizeCm: null, calibrate: false, paintScope: "full", ...x });
const t = defaultLaborTable();
const lines = (ds: ReturnType<typeof dm>[]) => buildLines(ds, t, "solid", "general");
const extra = (ds: ReturnType<typeof dm>[]) => lines(ds).filter((l) => /^RI-(bumper|headlamp|taillamp)$/.test(l.laborCode ?? "")).map((l) => `${l.damageId}:${l.laborCode}:${l.name}`);

describe("도장할 때 함께 떼는 부품", () => {
  it("앞펜더 도장 → 같은 쪽 헤드램프 탈부착(도장 번호에 붙음, 앞범퍼는 넣지 않음 대표 2026-12-24)", () => {
    expect(extra([dm("1", "l_f_fender")])).toEqual(["1:RI-headlamp:운전석 헤드램프 탈부착"]);
  });
  it("앞펜더 양쪽이면 헤드램프는 '양쪽' 한 줄·한 값(대표 2026-12-04)", () => {
    expect(extra([dm("1", "l_f_fender"), dm("2", "r_f_fender", "partial")])).toEqual(["1:RI-headlamp:헤드램프(양쪽) 탈부착"]);
    // 설정에서 끄면 쪽마다 한 줄
    const each = buildLines([dm("1", "l_f_fender"), dm("2", "r_f_fender")], t, "solid", "general", null, null, DEFAULT_DETACH_RULES, undefined, false);
    expect(each.filter((l) => l.laborCode === "RI-headlamp").map((l) => l.name)).toEqual(["운전석 헤드램프 탈부착", "조수석 헤드램프 탈부착"]);
  });
  it("부분 도장도 같고, 뒤펜더는 같은 쪽 리어램프(뒷범퍼는 넣지 않음 대표 2026-12-24)", () => {
    expect(extra([dm("1", "r_quarter", "paint", { paintScope: "part" })])).toEqual(["1:RI-taillamp:조수석 리어램프 탈부착"]);
    expect(extra([dm("1", "l_quarter")])).toEqual(["1:RI-taillamp:운전석 리어램프 탈부착"]);
  });
  it("뒷범퍼 도장 → 양쪽 리어램프·뒷범퍼 탈부착(뒷범퍼 번호에)", () => {
    expect(extra([dm("1", "r_bumper")]).map((s) => s.split(":").slice(0, 2).join(":"))).toEqual(["1:RI-taillamp", "1:RI-bumper"]);
    expect(extra([dm("1", "r_bumper")])[0]).toBe("1:RI-taillamp:리어램프(양쪽) 탈부착");
  });
  it("이미 떼는 줄이 있으면 더하지 않는다(탈부착 함께·교환·진단의 탈부착 번호)", () => {
    expect(extra([dm("1", "r_bumper", "paint", { withDetach: true })]).filter((s) => s.includes("RI-bumper"))).toEqual(["1:RI-bumper:뒷범퍼 탈부착"]);
    expect(extra([dm("1", "l_f_fender"), dm("2", "f_bumper", "detach")]).filter((s) => s.includes("RI-bumper"))).toEqual(["2:RI-bumper:앞범퍼 탈부착"]);
    expect(lines([dm("1", "l_f_fender"), dm("2", "l_headlamp", "replace")]).filter((l) => /lamp/.test(l.laborCode ?? "")).map((l) => l.laborCode)).toEqual(["RR-lamp"]);
  });
  it("그 부품이 진단 번호로 있으면 그 번호에 붙인다(뒷범퍼 오버홀이면 범퍼 오버홀 구분)", () => {
    const ls = lines([dm("1", "l_quarter"), dm("2", "r_bumper", "partial")]);
    const b = ls.find((l) => l.laborCode === "RI-bumper")!;
    expect([b.damageId, b.category]).toEqual(["2", "bumper"]);
    // 리어램프는 뒤펜더에서 한 줄 만들고, 뒷범퍼의 다른 쪽은 그 줄에 합친다(양쪽 한 값)
    expect(ls.filter((l) => l.laborCode === "RI-taillamp").map((l) => `${l.damageId}:${l.name}`)).toEqual(["1:리어램프(양쪽) 탈부착"]);
  });
  it("작은 부품만 칠하거나 도장이 없으면 더하지 않는다", () => {
    expect(alsoDetach({ part: "l_f_fender", subPart: "휠 아치 몰딩", method: "paint" })).toEqual([]);
    expect(alsoDetach({ part: "l_f_fender", method: "detach" })).toEqual([]);
    expect(alsoDetach({ part: "f_bumper", method: "paint" })).toEqual([]);
    expect(alsoDetach({ part: "l_f_fender", method: "replace" })).toEqual(["l_headlamp"]);
  });
  it("돕는 작업이라 번호 어긋남 알림·막힘이 없다", () => {
    const ls = lines([dm("1", "l_f_fender")]).map((l, i) => ({ id: `x${i}`, damageId: l.damageId, name: l.name, category: l.category }));
    const ds = [{ id: "1", seq: 1, part: "l_f_fender" }];
    expect(lineDamageNotices(ls, ds)).toEqual([]);
    expect(lineDamageIssues(ls, ds)).toEqual([]);
  });
  it("테크베이 단가: 램프·범퍼는 단가표 값(헤드램프 3만, 대표 2026-12-04), 단가 없으면 0원+메모", () => {
    const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
    const p = { customerId: "c", name: "테크베이", onDate: "2026-12-04", origin: "dom" as const, values, spotPct: 50 };
    const ls = buildLines([dm("1", "l_f_fender"), dm("2", "l_quarter")], t, "solid", "general", null, p).filter((l) => /^RI-/.test(l.laborCode ?? ""));
    expect(ls.map((l) => `${l.laborCode}:${l.laborWon}`)).toEqual(["RI-headlamp:30000", "RI-taillamp:30000"]);
    const noHead = { ...p, values: Object.fromEntries(Object.entries(values).filter(([k]) => k !== "RI-headlamp")) };
    const h = buildLines([dm("1", "l_f_fender")], t, "solid", "general", null, noHead).find((l) => l.laborCode === "RI-headlamp")!;
    expect([h.laborWon, h.note]).toEqual([0, NO_RATE_NOTE]);
  });
  it("설정의 규칙을 따른다: 끈 규칙·부분 도장 빼기·새 규칙", () => {
    const off = DEFAULT_DETACH_RULES.map((r) => (r.paint === "l_f_fender" ? { ...r, on: false } : r));
    expect(alsoDetach({ part: "l_f_fender", method: "paint" }, off)).toEqual([]);
    const noSpot = DEFAULT_DETACH_RULES.map((r) => ({ ...r, spot: false }));
    expect(alsoDetach({ part: "r_quarter", method: "paint", paintScope: "part" }, noSpot)).toEqual([]);
    expect(alsoDetach({ part: "r_quarter", method: "paint", paintScope: "full" }, noSpot)).toEqual(["r_taillamp"]);
    const mine = [{ id: "x", paint: "l_f_door", detach: ["l_mirror"], spot: true, on: true }];
    const ls = buildLines([dm("1", "l_f_door")], t, "solid", "general", null, null, mine).filter((l) => l.category === "detach");
    expect(ls.map((l) => `${l.laborCode}:${l.name}`)).toEqual(["RI-mirror:운전석 사이드미러 탈부착"]);
    expect(extra([dm("1", "l_f_fender")]).length).toBe(1);
    expect(buildLines([dm("1", "l_f_fender")], t, "solid", "general", null, null, []).some((l) => l.category === "detach")).toBe(false);
  });
  it("저장 값 검사", () => {
    expect(cleanRules(null)).toBeNull();
    expect(cleanRules({ rules: [{ id: "a", paint: "hood", detach: ["없는부위", "f_bumper"], on: false }, { id: "b", paint: "x", detach: ["f_bumper"] }] })).toEqual([{ id: "a", paint: "hood", detach: ["f_bumper"], spot: true, on: false }]);
    expect(checkRule("l_headlamp", ["f_bumper"])).toEqual(["f_bumper"]);
    expect(() => checkRule("없는부위", ["f_bumper"])).toThrow();
    expect(() => checkRule("hood", [])).toThrow();
    expect(ruleText(DEFAULT_DETACH_RULES[0])).toBe("운전석 앞펜더 판금 있음·도장만·교환+도장 → 운전석 헤드램프 탈부착");
  });
  it("규칙마다 작업을 고른다(대표 2026-12-04 \"다른 작업은?\")", () => {
    const fog = [{ id: "x", paint: "f_bumper", detach: ["grille"], spot: true, on: true, when: ["replace" as const] }];
    expect(alsoDetach({ part: "f_bumper", method: "replace" }, fog)).toEqual(["grille"]);
    expect(alsoDetach({ part: "f_bumper", method: "paint" }, fog)).toEqual([]);
    const det = [{ id: "y", paint: "r_bumper", detach: ["l_taillamp"], spot: false, on: true, when: ["detach" as const] }];
    // 탈부착만은 도장이 없으니 '부분 도장 빼기'와 상관없다
    expect(alsoDetach({ part: "r_bumper", method: "detach", paintScope: "part" }, det)).toEqual(["l_taillamp"]);
    expect(alsoDetach({ part: "r_bumper", method: "none" }, det)).toEqual([]);
    const ls = buildLines([dm("1", "r_bumper", "detach")], t, "solid", "general", null, null, det);
    expect(ls.map((l) => l.laborCode)).toEqual(["RI-bumper", "RI-taillamp"]);
    expect(checkWhen(["replace", "partial", "paint"])).toBeUndefined();
    expect(checkWhen(["detach", "paint"])).toEqual(["paint", "detach"]);
    expect(() => checkWhen([])).toThrow();
    expect(cleanRules({ rules: [{ id: "a", paint: "hood", detach: ["f_bumper"], when: ["detach", "모름"] }] })![0].when).toEqual(["detach"]);
  });
});

// 대표 2026-12-16: 탈부착 세트(기본 공임 기준표, 국산·수입 같은 값)·도어 도장 규칙·포터만 앞범퍼·앞범퍼 교환 두 줄 막기
describe("탈부착 세트·차종 규칙·교환 중복", () => {
  const all = (ds: ReturnType<typeof dm>[], model: string | null = null, rules = DEFAULT_DETACH_RULES) => buildLines(ds, t, "solid", "general", null, null, rules, undefined, true, undefined, model);
  it("앞도어 도장 → 캐치/트림/미러 5만 한 줄, 뒷도어 → 캐치/트림 3만", () => {
    const ls = all([dm("1", "l_f_door"), dm("2", "r_r_door", "partial")]).filter((l) => l.laborCode?.startsWith("SET-"));
    expect(ls.map((l) => [l.damageId, l.name, l.laborWon, l.category])).toEqual([
      ["1", "운전석 앞도어 캐치/트림/미러 탈부착", 50_000, "detach"],
      ["2", "조수석 뒷도어 캐치/트림 탈부착", 30_000, "detach"],
    ]);
  });
  it("도어 교환 때는 세트를 넣지 않는다", () => {
    expect(all([dm("1", "l_f_door", "replace")]).some((l) => l.laborCode?.startsWith("SET-"))).toBe(false);
  });
  it("테크베이 단가표: 세트는 국산·수입 같은 값", () => {
    const seed = techbaySeed();
    expect([seed["SET-catch-trim"], seed["SET-catch-trim-mirror"]]).toEqual([{ dom: 30_000, imp: null }, { dom: 50_000, imp: null }]);
  });
  it("미러 세트를 넣는 쪽은 규칙의 미러 탈부착을 따로 넣지 않는다", () => {
    const rules = [...DEFAULT_DETACH_RULES, { id: "x", paint: "l_f_door", detach: ["l_mirror"], spot: true, on: true }];
    expect(all([dm("1", "l_f_door")], null, rules).filter((l) => l.laborCode === "RI-mirror")).toEqual([]);
  });
  it("포터만: 앞범퍼 도장 → 헤드램프(양쪽) 한 줄, 다른 차는 없음", () => {
    expect(all([dm("1", "f_bumper")], "포터 II").filter((l) => l.laborCode === "RI-headlamp").map((l) => l.name)).toEqual(["헤드램프(양쪽) 탈부착"]);
    expect(all([dm("1", "f_bumper")], "쏘나타").some((l) => l.laborCode === "RI-headlamp")).toBe(false);
    expect(all([dm("1", "f_bumper")]).some((l) => l.laborCode === "RI-headlamp")).toBe(false);
  });
  it("앞범퍼 교환 때 규칙 항목 '앞범퍼 탈부착'을 또 넣지 않는다(운영 규칙 모양)", () => {
    const rules = [{ id: "q", paint: "f_bumper", detach: [], spot: true, on: true, when: ["paint", "replace", "detach"] as ("paint" | "replace" | "detach")[], items: [{ code: null, name: "앞범퍼 탈부착", cat: "detach" as const, won: 30_000 }] }];
    const rep = all([dm("1", "f_bumper", "replace")], null, rules).filter((l) => l.category === "detach").map((l) => l.name);
    expect(rep).toEqual(["앞범퍼 탈부착(교환)"]);
    // 도장만이면 그대로 들어간다
    expect(all([dm("1", "f_bumper", "paint")], null, rules).filter((l) => l.category === "detach").map((l) => l.name)).toEqual(["앞범퍼 탈부착"]);
    // 코드가 있는 항목도 같다
    const coded = [{ ...rules[0], items: [{ code: "RI-bumper", name: "앞범퍼 탈부착", cat: "detach" as const, won: 0 }] }];
    expect(all([dm("1", "f_bumper", "replace")], null, coded).filter((l) => l.category === "detach").map((l) => l.name)).toEqual(["앞범퍼 탈부착(교환)"]);
  });
  it("차종 낱말은 저장 때 다듬고 규칙 글에 보인다", () => {
    const r = cleanRules({ rules: [{ id: "a", paint: "f_bumper", detach: ["l_headlamp"], models: [" 포터 ", "", "포터"] }] })!;
    expect(r[0].models).toEqual(["포터"]);
    expect(ruleText(r[0])).toBe("[포터만] 앞범퍼 판금 있음·도장만·교환+도장 → 운전석 헤드램프 탈부착");
  });
});

describe("앱 기본 규칙 켜고 끄기(대표 2026-12-16)", () => {
  const b = (x: Partial<typeof DEFAULT_BUILTIN>) => ({ ...DEFAULT_BUILTIN, ...x });
  const codes = (ds: ReturnType<typeof dm>[], x: Partial<typeof DEFAULT_BUILTIN>) => buildLines(ds, t, "solid", "general", null, null, [], undefined, true, undefined, null, b(x)).map((l) => l.laborCode ?? "부품");
  it("처음 값은 모두 켬(예전과 같음)", () => {
    expect(codes([dm("1", "hood", "replace")], {})).toEqual(["RR-hood", "부품", "PNT-hood", "MAT-hood"]);
    expect(codes([dm("1", "trunk", "paint", { subPart: "트렁크 가니시" })], {})).toEqual(["PNT-molding", "RI-molding"]);
  });
  it("끄면 그 줄만 빠진다", () => {
    expect(codes([dm("1", "hood", "replace")], { replaceDetach: false, material: false })).toEqual(["부품", "PNT-hood"]);
    expect(codes([dm("1", "trunk", "paint", { subPart: "트렁크 가니시" })], { smallDetach: false })).toEqual(["PNT-molding"]);
  });
});

describe("처음 값과 견주기(대표 2026-12-16)", () => {
  const names = { smallDetach: "작은 부품", replaceDetach: "교환", material: "재료비" };
  it("바꾼 규칙·지운 규칙·직접 더한 규칙·앱 기본을 보인다", () => {
    const d4 = DEFAULT_DETACH_RULES.find((r) => r.id === "d4")!;
    const rules = [...DEFAULT_DETACH_RULES.filter((r) => r.id !== "d4" && r.id !== "d6"), { ...d4, detach: ["r_taillamp", "r_bumper"] }, { id: "rx", paint: "f_bumper", detach: [], spot: true, on: true, items: [{ code: null, name: "앞범퍼 탈부착", cat: "detach" as const, won: 0 }] }];
    expect(defaultState(rules, "d4")).toBe("changed");
    expect(defaultState(rules, "d6")).toBe("missing");
    expect(defaultState(rules, "d1")).toBe("same");
    expect(defaultState(rules, "rx")).toBe(null);
    const rows = resetPreview(rules, { ...DEFAULT_BUILTIN, material: false }, "all", names);
    expect(rows.filter((r) => r.kind !== "same").map((r) => [r.what, r.kind])).toEqual([
      ["조수석 뒤펜더(쿼터)", "changed"],
      ["운전석 앞도어", "add"],
      ["앞범퍼", "drop"],
      ["앱 기본: 재료비", "changed"],
    ]);
    expect(resetPreview(rules, DEFAULT_BUILTIN, "d4", names)).toHaveLength(1);
  });
});

describe("업체 단가표 탈부착 금액 기준(대표 2026-12-21)", () => {
  const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
  const imp = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.imp ?? v.dom]])));
  const dom = { customerId: "c", name: "테크베이", onDate: "2026-12-21", origin: "dom" as const, values, spotPct: 50 };
  const impP = { ...dom, origin: "imp" as const, values: imp };
  const det = (ds: ReturnType<typeof dm>[], p: PartnerRates) => buildLines(ds, t, "solid", "general", null, p).filter((l) => /^(RI|RR|SET)-/.test(l.laborCode ?? "")).map((l) => `${l.damageId}:${l.laborCode}:${l.laborWon}`);
  it("뒷범퍼 도장: 뒷범퍼 탈부착 국산·수입 모두 5만, 리어램프는 포함 → 세트 한 줄 '뒷범퍼/리어램프(양쪽) 탈부착'(대표 2026-12-24)", () => {
    expect(det([dm("1", "r_bumper")], dom)).toEqual(["1:RI-bumper:rear:50000"]);
    expect(det([dm("1", "r_bumper")], impP)).toEqual(["1:RI-bumper:rear:50000"]);
    const ls = buildLines([dm("1", "r_bumper")], t, "solid", "general", null, dom);
    expect(ls.find((l) => l.laborCode === "RI-bumper:rear")!.name).toBe("뒷범퍼/리어램프(양쪽) 탈부착");
  });
  it("뒤펜더와 뒷범퍼가 따로 번호여도 리어램프는 뒷범퍼 세트 줄로(55가7729)", () => {
    expect(det([dm("1", "l_quarter"), dm("2", "r_bumper")], dom)).toEqual(["2:RI-bumper:rear:50000"]);
  });
  it("앞범퍼는 그대로 국산 3만·수입 5만", () => {
    expect(det([dm("1", "f_bumper", "paint", { withDetach: true })], dom)).toEqual(["1:RI-bumper:30000"]);
    expect(det([dm("1", "f_bumper", "paint", { withDetach: true })], impP)).toEqual(["1:RI-bumper:50000"]);
  });
  it("한 부위 탈부착 합계 상한 5만: 수입 앞펜더(헤드램프·앞범퍼를 떼는 규칙) = 헤드램프 3만 + 앞범퍼 2만", () => {
    const old = [{ id: "x", paint: "l_f_fender", detach: ["l_headlamp", "f_bumper"], spot: true, on: true }];
    const ls = buildLines([dm("1", "l_f_fender")], t, "solid", "general", null, impP, old);
    expect(ls.filter((l) => /^RI-/.test(l.laborCode ?? "")).map((l) => `${l.damageId}:${l.laborCode}:${l.laborWon}`)).toEqual(["1:RI-headlamp:30000", "1:RI-bumper:20000"]);
    const capped = ls.find((l) => l.laborCode === "RI-bumper")!;
    expect(capped.note).toContain("상한");
  });
  it("단가표에 기준이 없으면(지난 입고) 예전 그대로", () => {
    const old = { ...dom, onDate: "2026-12-04", values: Object.fromEntries(Object.entries(values).filter(([k]) => !k.includes(":rear") && k !== "CAP-detach")) };
    expect(det([dm("1", "r_bumper")], old)).toEqual(["1:RI-taillamp:30000", "1:RI-bumper:30000"]);
  });
  it("일반 견적(업체 단가표 없음)은 바뀌지 않는다", () => {
    expect(buildLines([dm("1", "r_bumper")], t, "solid", "general").some((l) => (l.laborCode ?? "").includes(":rear"))).toBe(false);
  });
});

describe("12월 견적 대조 뒤 규칙(대표 2026-12-24 '1~6 진행')", () => {
  const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
  const tb = { customerId: "c", name: "테크베이", onDate: "2026-12-24", origin: "dom" as const, values, spotPct: 50 };
  const det = (ds: ReturnType<typeof dm>[]) => buildLines(ds, t, "solid", "general", null, tb).filter((l) => /^(RI|RR|SET)-/.test(l.laborCode ?? "") || /탈부착/.test(l.name)).map((l) => `${l.damageId}:${l.name}:${l.laborWon}`);
  it("1 사이드미러 도장 5만 + 사이드미러/트림 탈부착 5만", () => {
    const ls = buildLines([dm("1", "l_mirror")], t, "solid", "general", null, tb);
    expect(ls.map((l) => `${l.name}:${l.laborWon}`)).toEqual(["운전석 사이드미러 도장:50000", "운전석 사이드미러/트림 탈부착:50000"]);
    // 같은 쪽 앞도어 세트(캐치/트림/미러)가 있으면 미러 세트는 넣지 않는다. 다른 쪽이면 넣는다
    expect(det([dm("1", "l_f_door"), dm("2", "l_mirror")])).toEqual(["1:운전석 앞도어 캐치/트림/미러 탈부착:50000"]);
    expect(det([dm("1", "r_f_door"), dm("2", "l_mirror")])).toEqual(["1:조수석 앞도어 캐치/트림/미러 탈부착:50000", "2:운전석 사이드미러/트림 탈부착:50000"]);
    // 미러 교환(도장 포함)은 교환 탈부착만
    expect(det([dm("1", "l_mirror", "replace")]).some((s) => s.includes("트림"))).toBe(false);
  });
  it("2 범퍼 가니시·클래딩·스키드만 고쳐도 범퍼 탈부착, 같은 범퍼는 묶어 5만까지", () => {
    expect(det([dm("1", "f_bumper", "paint", { subPart: "가니시" })])).toEqual(["1:앞범퍼(가니시) 탈부착:20000", "1:앞범퍼 탈부착:30000"]);
    // 스키드플레이트 교환(도장 없음)도
    expect(det([dm("1", "f_bumper", "detach", { subPart: "스키드플레이트" })]).some((s) => s.includes(":앞범퍼 탈부착"))).toBe(true);
    // 셋이 함께면 범퍼 탈부착 한 줄, 합계 5만
    const three = det([dm("1", "f_bumper", "paint", { subPart: "가니시" }), dm("2", "f_bumper", "paint", { subPart: "클래딩" }), dm("3", "f_bumper", "detach", { subPart: "스키드플레이트" })]);
    expect(three.filter((s) => s.includes(":앞범퍼 탈부착")).length).toBe(1);
    expect(three.reduce((n, s) => n + Number(s.split(":").pop()), 0)).toBe(50000);
    // 번호판 가드 같은 다른 작은 부품은 범퍼를 떼지 않는다
    expect(det([dm("1", "f_bumper", "paint", { subPart: "번호판가드" })]).some((s) => s.includes(":앞범퍼 탈부착"))).toBe(false);
    // 범퍼 판을 칠하면 작은 부품 규칙은 걸리지 않는다
    expect(alsoDetach({ part: "f_bumper", method: "paint" })).toEqual([]);
    expect(alsoDetach({ part: "r_bumper", subPart: "클래딩", method: "paint" })).toEqual(["r_bumper"]);
  });
  it("3·5 운전석 뒤펜더 → 뒷범퍼, 앞펜더 → 앞범퍼는 넣지 않는다(램프는 그대로)", () => {
    expect(alsoDetach({ part: "l_quarter", method: "paint" })).toEqual(["l_taillamp"]);
    expect(alsoDetach({ part: "r_f_fender", method: "paint" })).toEqual(["r_headlamp"]);
  });
  it("작은 부품 낱말 규칙 저장·표시", () => {
    const [r] = cleanRules({ rules: [{ id: "d13", paint: "f_bumper", detach: ["f_bumper"], subs: ["가니시", " 클래딩 ", 3] }] })!;
    expect(r.subs).toEqual(["가니시", "클래딩"]);
    expect(ruleText(DEFAULT_DETACH_RULES.find((x) => x.id === "d13")!)).toBe("앞범퍼(가니시·클래딩·스키드만) 판금 있음·도장만·교환+도장·탈부착만·도장 없는 교환 → 앞범퍼 탈부착");
  });
});
