// 견적에서 바로 규칙으로(대표 결정 2026-12-07): 규칙이 넣는 작업 항목·업체 견적에서만·반대쪽 같이
import { describe, expect, it } from "vitest";
import { defaultLaborTable } from "@/modules/repair/labor";
import { buildLines, DEFAULT_DETACH_RULES, type DetachRule } from "@/modules/repair/estimate-rules";
import { cleanRules, mirrorName, mirrorPart, ruleText } from "@/modules/repair/detach-rules";
import { techbaySeed, type PartnerRates } from "@/modules/repair/partner-rate-rules";

const dm = (id: string, part: string, method = "paint", x: Record<string, unknown> = {}) => ({ id, part, method, sizeCm: null, calibrate: false, paintScope: "full", ...x });
const t = defaultLaborTable();
const tb: PartnerRates = { customerId: "tb", name: "테크베이", onDate: "2026-12-01", origin: "dom", spotPct: 50, values: { ...Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]]))), "P-001": 30_000 } }; // P-001 = 그 업체가 더한 업체 전용 항목
const rule: DetachRule = { id: "x", paint: "r_r_door", detach: [], spot: true, on: true, when: ["paint"], items: [{ code: "P-001", name: "조수석 뒷도어 트림,캐치 탈부착", cat: "detach", won: 30000 }], rate: "tb" };

describe("규칙이 넣는 작업 항목", () => {
  it("그 업체 단가표 견적에서만, 업체 단가로 넣는다", () => {
    const ls = buildLines([dm("1", "r_r_door")], t, "solid", "general", null, tb, [...DEFAULT_DETACH_RULES, rule]);
    const it = ls.find((l) => l.laborCode === "P-001")!;
    expect([it.damageId, it.category, it.name, it.laborWon]).toEqual(["1", "detach", "조수석 뒷도어 트림,캐치 탈부착", 30000]);
    // 다른 업체·기본 공임 견적에는 안 넣음
    expect(buildLines([dm("1", "r_r_door")], t, "solid", "general", null, null, [rule]).some((l) => l.name.includes("트림"))).toBe(false);
    // 판금+도장은 작업 조건 밖
    expect(buildLines([dm("1", "r_r_door", "partial")], t, "solid", "general", null, tb, [rule]).some((l) => l.laborCode === "P-001")).toBe(false);
  });
  it("단가표에 없는 코드 없는 줄은 저장한 금액, 같은 줄이 있으면 한 번만", () => {
    const r2: DetachRule = { ...rule, rate: undefined, items: [{ code: null, name: "실링 작업", cat: "etc", won: 15000 }, { code: null, name: "실링  작업", cat: "etc", won: 1 }] };
    const ls = buildLines([dm("1", "r_r_door")], t, "solid", "general", null, null, cleanRules({ rules: [r2] })!);
    expect(ls.filter((l) => l.name.startsWith("실링")).map((l) => [l.laborCode, l.laborWon])).toEqual([[null, 15000]]);
  });
  it("작업 항목만 있는 규칙도 저장되고 글로 보인다", () => {
    const c = cleanRules({ rules: [rule, { ...rule, id: "y", items: [] }] })!;
    expect(c.map((r) => r.id)).toEqual(["x"]);
    expect(ruleText(c[0])).toBe("조수석 뒷도어 도장만 → '조수석 뒷도어 트림,캐치 탈부착'");
  });
  it("반대쪽: 부위와 이름의 운전석·조수석을 바꾼다", () => {
    expect(mirrorPart("r_r_door")).toBe("l_r_door");
    expect(mirrorPart("f_bumper")).toBeNull();
    expect(mirrorName("조수석 뒷도어 트림")).toBe("운전석 뒷도어 트림");
  });
});
