// 입고 전 예상 견적(대표 2026-12-07): 요청 줄 → 업체 단가표 금액, 저장 없이
import { describe, expect, it } from "vitest";
import { resolveCheck } from "@/modules/partner/techbay-items";
import { previewOf } from "@/modules/partner/techbay-preview";
import type { RecentPartPrice } from "@/modules/purchase/car-part";
import { defaultLaborTable } from "@/modules/repair/labor";
import { techbaySeed } from "@/modules/repair/partner-rate-rules";

const values = Object.fromEntries(Object.entries(techbaySeed()).flatMap(([k, v]) => (v.dom == null ? [] : [[k, v.dom]])));
const partner = { customerId: "c", name: "테크베이", onDate: "2026-12-07", origin: "dom" as const, values, spotPct: 50 };
const run = (texts: string[], type = "판금/도색", partPrices?: Map<string, RecentPartPrice>) => {
  const r = resolveCheck(texts.map((content) => ({ type, content })), {});
  return previewOf(r.lines, new Map(r.open.map((o) => [o.no, o.why])), { options: [], kind: "general", partner, t: defaultLaborTable(), partPrices });
};

describe("입고 전 예상 견적", () => {
  it("요청 줄마다 업체 단가 금액을 붙이고 합계에 부가세를 더한다", () => {
    const p = run(["조 앞 범퍼 측면 긁힘 - 부분도색", "운전석 뒤 범퍼 상단(도색) 유격 - 재조립"]);
    expect(p.reqs.map((r) => r.won)).toEqual([50_000, 160_000]);
    expect(p.labor).toBe(210_000);
    expect(p.vat).toBe(21_000);
    expect(p.total).toBe(231_000);
    expect(p.open).toBe(0);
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
