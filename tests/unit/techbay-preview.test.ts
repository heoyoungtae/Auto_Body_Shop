// 입고 전 예상 견적(대표 2026-12-07): 요청 줄 → 업체 단가표 금액, 저장 없이
import { describe, expect, it } from "vitest";
import { resolveCheck } from "@/modules/partner/techbay-items";
import { previewOf } from "@/modules/partner/techbay-preview";
import type { RecentPartPrice } from "@/modules/purchase/car-part";
import { defaultLaborTable } from "@/modules/repair/labor";
import { techbaySeed } from "@/modules/repair/partner-rate-rules";
import { DEFAULT_CALC } from "@/modules/repair/estimate-basis";

const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
const partner = { customerId: "c", name: "테크베이", onDate: "2026-12-07", origin: "dom" as const, values, spotPct: 50 };
const run = (texts: string[], type = "판금/도색", partPrices?: Map<string, RecentPartPrice>) => {
  const r = resolveCheck(texts.map((content) => ({ type, content })), {});
  return previewOf(r.lines, new Map(r.open.map((o) => [o.no, o.why])), { options: [], kind: "general", partner, t: defaultLaborTable(), partPrices });
};

describe("직접 더한 작은 부품(대표 2026-12-21 '앞 번호판 가드 고정핀 - 교체')", () => {
  const rules = { "sub:번호판 가드": { add: ["번호판프레임"], home: "범퍼" } };
  const calc = { ...DEFAULT_CALC, moldingWords: [...DEFAULT_CALC.moldingWords, "번호판 가드"] };
  const go = (texts: string[], ov: typeof rules | null, c = DEFAULT_CALC) => {
    const r = resolveCheck(texts.map((content) => ({ type: "판금/도색", content })), {}, [], undefined, ov);
    return previewOf(r.lines, new Map(r.open.map((o) => [o.no, o.why])), { options: [], kind: "general", partner, t: defaultLaborTable(), calc: c });
  };
  const line = "앞 번호판 가드 고정핀 부러짐·플라스틱 깨짐 - 교체";
  it("없으면 부위를 못 찾아 빠진다", () => {
    const p = go([line], null);
    expect(p.open).toBe(1);
    expect(p.reqs[0].why).toBe("부위 이름을 찾지 못했습니다");
  });
  it("더하면 앞범퍼의 그 부품 교체로 읽고, 범퍼 통째 교환이 아니라 부품 줄 + 작은 부품 탈부착으로 잡는다", () => {
    const p = go([line, "뒤 번호판 프레임 - 교체"], rules, calc);
    expect(p.open).toBe(0);
    const names = p.reqs.map((r) => r.lines.map((l) => l.name));
    expect(names[0].some((n) => n.includes("번호판 가드") && n.includes("탈부착"))).toBe(true);
    expect(names[0].some((n) => n.includes("번호판 가드") && n.includes("부품"))).toBe(true);
    expect(names[0].some((n) => /도장|범퍼 부품/.test(n))).toBe(false);
    expect(p.reqs[0].won).toBe(20_000);
    expect(names[1].join(" ")).toMatch(/뒷범퍼/);
  });
});

describe("입고 전 예상 견적", () => {
  it("요청 줄마다 업체 단가 금액을 붙이고 합계에 부가세를 더한다", () => {
    const p = run(["조 앞 범퍼 측면 긁힘 - 부분도색", "운전석 뒤 범퍼 상단(도색) 유격 - 재조립"]);
    expect(p.reqs.map((r) => r.won)).toEqual([50_000, 150_000]);
    // 뒷범퍼 탈부착 5만에 리어램프 포함(대표 2026-12-21)
    expect(p.labor).toBe(200_000);
    expect(p.vat).toBe(20_000);
    expect(p.total).toBe(220_000);
    expect(p.open).toBe(0);
  });
  it("뒷범퍼 뗄 때 리어램프는 뒷범퍼 요청 밑 세트 한 줄 '뒷범퍼/리어램프(양쪽) 탈부착' 5만, 0원 줄 없음(대표 2026-12-24 55가7729)", () => {
    const p = run(["운전석 뒤 쿼터패널 - 한판도색", "운전석 앞 휀다 - 한판도색", "조수석 뒤 범퍼 - 부분도색"]);
    expect(p.reqs[0].lines.some((l) => l.name.includes("램프"))).toBe(false);
    expect(p.reqs[2].lines.map((l) => [l.name, l.won])).toContainEqual(["뒷범퍼/리어램프(양쪽) 탈부착", 50_000]);
    expect(p.reqs.flatMap((r) => r.lines).some((l) => !l.part && l.won === 0)).toBe(false);
    expect(p.reqs.map((r) => r.won)).toEqual([100_000, 130_000, 100_000]);
    expect(p.total).toBe(363_000);
  });
  it("뒷범퍼를 안 떼면 리어램프 탈부착은 쿼터 요청 밑에 단가대로", () => {
    const p = run(["운전석 뒤 쿼터패널 - 한판도색"]);
    const l = p.reqs[0].lines.find((x) => x.name.includes("리어램프"))!;
    expect(l.won).toBe(30_000);
    expect(l.included).toBeNull();
  });
  it("방법을 못 읽은 줄은 금액에 넣지 않고 확인 필요로 센다", () => {
    const p = run(["전면 범퍼 프론트립 파손 - 정비", "조 앞 범퍼 측면 긁힘 - 부분도색"]);
    expect(p.open).toBe(1);
    expect(p.reqs[0].why).toBeTruthy();
    expect(p.reqs[0].lines).toEqual([]);
    expect(p.total).toBe(55_000);
  });
  it("[기능 정비] 줄은 기타 요구로 금액 없음", () => {
    const p = run(["시트 얼룩 제거"], "기능 정비");
    expect(p.reqs[0].skip).toBe(true);
    expect(p.total).toBe(0);
  });
  it("교환 부품은 최근 거래 단가가 있으면 넣고, 없으면 부품값 별도로 센다(대표 2026-12-17)", () => {
    const bare = run(["앞 범퍼 - 교체"]);
    expect(bare.parts).toBe(1);
    expect(bare.partsPriced).toBe(0);
    expect(bare.partsWon).toBe(0);
    const part = bare.reqs[0].lines.find((l) => l.part)!;
    const priced = run(["앞 범퍼 - 교체"], "판금/도색", new Map([["f_bumper", { won: 450_000, item: "G90 앞범퍼 커버", itemId: "i", partNo: null, code: "A", supplierId: "s", supplier: "태양상사", on: "2026-12-10" }]]));
    const pl = priced.reqs[0].lines.find((l) => l.part)!;
    expect(pl.name).toBe(part.name);
    expect(pl.won).toBe(450_000);
    expect(pl.recent?.item).toBe("G90 앞범퍼 커버");
    expect(priced.parts).toBe(0);
    expect(priced.partsPriced).toBe(1);
    expect(priced.partsWon).toBe(450_000);
    expect(priced.total).toBe(bare.total + 495_000);
  });
});

describe("도색 없이 판금·견적 줄 없는 요청(대표 2026-12-24 88라6343)", () => {
  it("'도색 없이'는 판금(도장 없이) + 램프 탈부착, 도장 줄 없음", () => {
    const p = run(["조 뒤 테일램프 철판 안쪽으로 밀림 ㄴ. 도색 없이 최대한 조정 필요"], "누락");
    expect(p.reqs[0].why).toBeNull();
    expect(p.reqs[0].lines.map((l) => l.name)).toEqual(["조수석 리어램프(브래킷) 판금(도장 없이)", "조수석 리어램프 탈부착"]);
    expect(p.total).toBeGreaterThan(0);
  });
  it("읽었는데 견적 줄이 안 나오면(램프 도장) 0원으로 두지 않고 확인 필요", () => {
    const p = run(["조 뒤 테일램프 긁힘 - 도색"]);
    expect(p.reqs[0].lines).toEqual([]);
    expect(p.reqs[0].why).toMatch(/견적 줄이 없습니다/);
    expect(p.open).toBe(1);
  });
});

describe("요청서대로(대표 2026-12-24 50도8376)", () => {
  it("1열은 앞도어, 2열은 뒷도어", () => {
    const r = resolveCheck(["조수석 1열 도어 긁힘 - 도색", "조수석 2열 도어 긁힘 - 도색"].map((content) => ({ type: "판금/도색", content })), {});
    expect(r.lines.map((l) => l.items.map((i) => i.part))).toEqual([["r_f_door"], ["r_r_door"]]);
  });
  it("내캐치(차 안 문 손잡이)는 도어 판이 아니라 그 손잡이 도장 5만 + 내캐치/트림 탈부착 5만(대표 2026-12-24)", () => {
    const p = run(["조수석 2열 도어 내캐치 도장면 면 까짐 - 복원"]);
    const names = p.reqs[0].lines.map((l) => l.name);
    expect(names).toEqual(["조수석 뒷도어(내캐치) 도장", "조수석 뒷도어 내캐치/트림 탈부착"]);
    expect(p.reqs[0].lines.map((l) => l.won)).toEqual([50_000, 50_000]);
  });
  it("같은 판 요청 둘이면 세트 탈부착은 한 번, 다른 줄이 맡은 요청은 확인 필요로 묻지 않는다", () => {
    const p = run(["조수석 앞도어 하단 찍힘 - 판금", "조수석 앞도어 상단 긁힘 - 부분도색"]);
    const names = p.reqs.flatMap((r) => r.lines.map((l) => l.name));
    expect(names.filter((n) => n.includes("캐치/트림")).length).toBe(1);
    expect(p.open).toBe(0);
    expect(p.reqs[1].why).toBeNull();
  });
});
