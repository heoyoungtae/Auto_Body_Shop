// 근로계약서로 어림한 4대보험 신고 보수(대표 2026-12-23 "보수월액은 계산 안해줘?" → 진행)
import { describe, expect, it } from "vitest";
import { fixedOtPay, type ContractTerms } from "@/modules/staff/contract-rules";
import { contractInsBase, type PayPolicy } from "@/modules/staff/payroll-rules";

const terms = (o: Partial<ContractTerms> = {}): ContractTerms => ({
  contractType: "regular",
  startOn: "2026-01-01",
  endOn: "",
  place: "공업사",
  duties: "판금",
  workDays: [1, 2, 3, 4, 5],
  workStart: "09:00",
  workEnd: "18:00",
  breakStart: "12:00",
  breakEnd: "13:00",
  holiday: 0,
  payType: "monthly",
  basePay: 2_090_000,
  allowances: [{ name: "식대", amount: 200_000 }],
  bonus: "",
  payDay: 10,
  payMethod: "account",
  insurances: ["employment", "accident", "pension", "health"],
  extra: "",
  ...o,
});
const pol: PayPolicy = {
  legal5: true,
  minWage: 10_320,
  pensionRate: 4750,
  healthRate: 3595,
  ltcRatio: 13140,
  employmentRate: 900,
  pensionCap: 6_370_000,
  pensionFloor: 400_000,
  mealExempt: 200_000,
  carExempt: 200_000,
  childcareExempt: 200_000,
  otExemptPayCap: 2_600_000,
  otExemptAnnual: 2_400_000,
  otExemptPrevGross: 37_000_000,
  groupInsExempt: 700_000,
  discountExempt: 2_400_000,
  employmentEmployerRate: 1150,
  accidentRate: 0,
  taxTable: { pensionRate: 4500, pensionCap: 6_170_000, pensionFloor: 390_000, childOne: 12_500, childTwo: 29_160, childMore: 25_000 },
};

describe("계약서 기준 보수월액", () => {
  it("기본급 + 고정 수당 − 비과세(식대)", () => {
    const r = contractInsBase({ terms: terms(), pol, ym: "2026-12" });
    expect(r.taxfree).toBe(200_000);
    expect(r.health).toBe(2_090_000);
    expect(r.pension).toBe(2_090_000);
  });
  it("고정 연장근로수당은 약정 시간만큼 넣는다(과세)", () => {
    const t = terms({ fixedOtHours: 10 });
    t.fixedOtAmount = fixedOtPay(t, true);
    const r = contractInsBase({ terms: t, pol, ym: "2026-12" });
    expect(r.health).toBe(2_090_000 + t.fixedOtAmount);
  });
  it("국민연금은 1,000원 미만 버리고 상한에 맞춘다", () => {
    expect(contractInsBase({ terms: terms({ basePay: 2_345_678, allowances: [] }), pol, ym: "2026-12" }).pension).toBe(2_345_000);
    const big = contractInsBase({ terms: terms({ basePay: 9_000_000, allowances: [] }), pol, ym: "2026-12" });
    expect(big.pension).toBe(6_370_000);
    expect(big.health).toBe(9_000_000);
  });
});
