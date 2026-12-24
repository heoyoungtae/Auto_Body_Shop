import { describe, expect, it } from "vitest";
import { convertedDeduction, retirementTax, serviceDeduction, serviceSpan } from "@/modules/staff/retire-tax";

describe("퇴직소득세(소득세법 제48조·제55조②)", () => {
  it("근속월수·근속연수: 끝수 달은 1개월, 끝수 해는 1년", () => {
    expect(serviceSpan("2020-03-02", "2021-03-01")).toEqual({ months: 12, years: 1 });
    expect(serviceSpan("2020-03-02", "2021-03-02")).toEqual({ months: 13, years: 2 });
    expect(serviceSpan("2016-01-01", "2025-12-31")).toEqual({ months: 120, years: 10 });
    expect(serviceSpan("2025-01-31", "2025-02-27")).toEqual({ months: 1, years: 1 });
  });
  it("근속연수공제·환산급여공제 구간", () => {
    expect(serviceDeduction(3)).toBe(3_000_000);
    expect(serviceDeduction(10)).toBe(15_000_000);
    expect(serviceDeduction(12)).toBe(20_000_000);
    expect(serviceDeduction(22)).toBe(46_000_000);
    expect(convertedDeduction(5_000_000)).toBe(5_000_000);
    expect(convertedDeduction(102_000_000)).toBe(62_600_000);
  });
  it("퇴직금 1억 · 근속 10년", () => {
    const t = retirementTax({ amount: 100_000_000, hiredOn: "2016-01-01", leftOn: "2025-12-31" });
    expect(t.serviceDeduct).toBe(15_000_000);
    expect(t.converted).toBe(102_000_000);
    expect(t.base).toBe(39_400_000);
    expect(t.convertedTax).toBe(4_650_000);
    expect(t.tax).toBe(3_875_000);
    expect(t.local).toBe(387_500);
    expect(t.net).toBe(100_000_000 - 3_875_000 - 387_500);
  });
  it("IRP로 옮기면 떼지 않음", () => {
    const t = retirementTax({ amount: 3_000_000, hiredOn: "2024-01-01", leftOn: "2024-12-31", irp: true });
    expect(t.tax).toBe(32_000);
    expect(t.withheld).toBe(0);
    expect(t.net).toBe(3_000_000);
  });
  it("퇴직금이 근속연수공제보다 적으면 세금 0", () => {
    const t = retirementTax({ amount: 800_000, hiredOn: "2024-01-01", leftOn: "2024-12-31" });
    expect(t.serviceDeduct).toBe(800_000);
    expect(t.tax).toBe(0);
  });
});
