// 연장근로수당(대표 2026-12-21): 임원(허준수·정민섭)은 연장수당 없음(기본급에 포함), 그 외는 시간당 27,000원으로 같게
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser } from "@/db/schema";
import { DEFAULT_POLICY } from "@/modules/platform/policy";
import type { ContractTerms } from "@/modules/staff/contract-rules";
import { computeSlip, type PayPolicy } from "@/modules/staff/payroll-rules";
import { ownerPayOf } from "@/modules/staff/people-basis";
import { editOwnerPast, loadPeopleBasis, saveNoOtPay, saveOwner, saveOwnerLatest, seedNoOtPayTick, seedOwnerTick } from "@/modules/staff/people-basis-store";
import { insReportedOf, monthLaborCost, payrollTargets } from "@/modules/staff/payroll";
import { saveContract } from "@/modules/staff/documents";
import { seedShop, testDb } from "./db";

const terms: ContractTerms = {
  contractType: "regular", startOn: "2026-10-01", endOn: "", place: "본 사업장", duties: "판금", workDays: [1, 2, 3, 4, 5],
  workStart: "09:00", workEnd: "18:00", breakStart: "12:00", breakEnd: "13:00", holiday: 0, payType: "monthly", basePay: 2_500_000,
  allowances: [{ name: "식대", amount: 200_000 }], bonus: "", payDay: 10, payMethod: "account", insurances: ["employment", "accident", "pension", "health"], extra: "",
};
const pol: PayPolicy = {
  legal5: true, minWage: 10_320, pensionRate: 4750, healthRate: 3595, ltcRatio: 13140, employmentRate: 900, pensionCap: 6_370_000, pensionFloor: 400_000,
  mealExempt: 200_000, carExempt: 200_000, childcareExempt: 200_000, otExemptPayCap: 2_600_000, otExemptAnnual: 2_400_000, employmentEmployerRate: 1150, accidentRate: 0,
  taxTable: { pensionRate: 4500, pensionCap: 5_900_000, pensionFloor: 370_000, childOne: 12_500, childTwo: 29_160, childMore: 25_000 },
};
const att = { overtime: 10, night: 1, holiday: 0, holidayOver8: 0, absentDays: 0, sickDays: 0, shortHours: 0 };
const slip = (p: PayPolicy, noOtPay = false, basePay = 2_500_000) =>
  computeSlip({ name: "x", terms: { ...terms, basePay }, ym: "2026-11", hiredOn: "2026-10-01", leftOn: null, att, pol: p, incomeTax: 0, incomeTaxSource: "auto", family: 1, extras: [], noOtPay });

describe("연장근로수당 시간당 금액", () => {
  it("처음 값 27,000원", () => {
    expect(DEFAULT_POLICY["pay.ot_hour_pay"].value).toBe(27_000);
  });
  it("정한 금액 × 시간, 0이면 통상시급 × 1.5", () => {
    expect(slip({ ...pol, otHourPay: 27_000 }).pays.find((x) => x.code === "ot")!.amount).toBe(270_000);
    expect(slip({ ...pol, otHourPay: 0 }).pays.find((x) => x.code === "ot")!.amount).toBe(Math.round(12_918 * 10 * 1.5));
  });
  it("법정 기준보다 적으면 알림(설정, 처음 값 끔)만, 계산은 정한 금액", () => {
    expect(DEFAULT_POLICY["pay.ot_legal_warn"].value).toBe(0);
    const d = slip({ ...pol, otHourPay: 27_000 }, false, 4_000_000); // 통상시급 20,096 × 1.5 = 30,144
    expect(d.pays.find((x) => x.code === "ot")!.amount).toBe(270_000);
    expect(d.warnings.some((w) => w.includes("법정 기준"))).toBe(false);
    expect(slip({ ...pol, otHourPay: 27_000, otLegalWarn: true }, false, 4_000_000).warnings.some((w) => w.includes("법정 기준"))).toBe(true);
  });
  it("임원: 연장·야간 가산 0원, 시간은 남김", () => {
    const d = slip({ ...pol, otHourPay: 27_000 }, true);
    expect(d.pays.find((x) => x.code === "ot")).toMatchObject({ amount: 0 });
    expect(d.pays.find((x) => x.code === "night")).toBeUndefined();
    expect(d.att.overtime).toBe(10);
  });
  it("근로계약서 관리·감독자: 연장·휴일 0원, 야간 가산은 줌", () => {
    const d = computeSlip({ name: "x", terms: { ...terms, supervisor: { duties: "작업 배정" } }, ym: "2026-11", hiredOn: "2026-10-01", leftOn: null, att: { ...att, holiday: 8 }, pol: { ...pol, otHourPay: 27_000 }, incomeTax: 0, incomeTaxSource: "auto", family: 1, extras: [] });
    expect(d.pays.find((x) => x.code === "ot")).toMatchObject({ amount: 0 });
    expect(d.pays.find((x) => x.code === "hol")).toMatchObject({ amount: 0 });
    expect(d.pays.find((x) => x.code === "night")!.amount).toBeGreaterThan(0);
  });
});

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});

describe("연장수당 없는 직원(임원) 설정", () => {
  it("처음 한 번 이름으로 채우고, 그 뒤엔 설정대로", async () => {
    await db.update(appUser).set({ name: "허준수" }).where(eq(appUser.id, ids.tech1));
    expect(await seedNoOtPayTick(db)).toBe(1);
    expect((await loadPeopleBasis(db)).noOtPay).toEqual([ids.tech1]);
    await saveNoOtPay(db, { id: ids.owner, roles: ["owner"] }, [ids.tech2], {});
    expect(await seedNoOtPayTick(db)).toBe(0);
    expect((await loadPeopleBasis(db)).noOtPay).toEqual([ids.tech2]);
    await expect(saveNoOtPay(db, { id: ids.tech1, roles: ["technician"] }, [], {})).rejects.toThrow(/대표/);
  });
});

describe("사업주(대표 2026-12-23)", () => {
  it("처음 한 번 정민섭을 사업주로, 연장수당 없는 직원 목록에서 빼고, 급여 대상·근로계약서에서 빠지고 분석용 인건비만", async () => {
    await db.update(appUser).set({ name: "정민섭" }).where(eq(appUser.id, ids.tech2));
    await seedNoOtPayTick(db);
    expect((await loadPeopleBasis(db)).noOtPay).toContain(ids.tech2);
    expect(await seedOwnerTick(db)).toBeGreaterThan(0);
    const pb = await loadPeopleBasis(db);
    expect(pb.owner?.userId).toBe(ids.tech2);
    expect(pb.noOtPay).not.toContain(ids.tech2);
    expect(await seedOwnerTick(db)).toBe(0);
    await saveOwner(db, { id: ids.owner, roles: ["owner"] }, { userId: ids.tech2, pay: [{ from: "2026-12", amount: 6_860_000 }] }, { [ids.tech2]: "정민섭" });
    expect(ownerPayOf((await loadPeopleBasis(db)).owner, "2026-11")).toBeNull();
    expect(ownerPayOf((await loadPeopleBasis(db)).owner, "2027-01")).toBe(6_860_000);
    expect((await payrollTargets(db, "2026-12")).some((t) => t.id === ids.tech2)).toBe(false);
    expect((await monthLaborCost(db, "2026-12")).get(ids.tech2)).toMatchObject({ cost: 6_860_000, otCost: 0, owner: true });
    await expect(saveContract(db, { id: ids.owner, roles: ["owner"] }, ids.tech2, {} as never)).rejects.toThrow(/사업주/);
  });
});

describe("4대보험 신고 보수(대표 2026-12-23)", () => {
  it("신고 보수가 있으면 국민연금·건강은 그 값, 고용은 이달 보수, 정산분은 공제와 회사 부담에 같이", () => {
    const base = { name: "x", terms, ym: "2026-12", hiredOn: "2026-10-01", leftOn: null, att: { ...att, overtime: 0, night: 0 }, pol: { ...pol, insByCompany: true }, incomeTax: 0, incomeTaxSource: "auto" as const, family: 1, extras: [] };
    const a = computeSlip(base);
    const b = computeSlip({ ...base, insReported: { pension: 3_000_000, health: 3_100_000 } });
    expect(b.deducts.find((x) => x.code === "pension")!.amount).toBe(Math.floor((3_000_000 * pol.pensionRate) / 100000 / 10) * 10);
    expect(b.deducts.find((x) => x.code === "health")!.calc).toContain("공단 신고값");
    expect(b.deducts.find((x) => x.code === "employment")!.amount).toBe(a.deducts.find((x) => x.code === "employment")!.amount);
    const c = computeSlip({ ...base, extras: [{ kind: "deduct", name: "건강보험 연말정산분", amount: 12_340, reason: "", insAdj: true }] });
    expect(c.deducts.find((x) => x.code === "insadj")!.amount).toBe(12_340);
    expect(c.pays.find((x) => x.code === "insco")!.amount - a.pays.find((x) => x.code === "insco")!.amount).toBe(12_340);
  });
  it("그 달 줄 고르기: 빈 칸은 앞 줄 값", () => {
    const rows = [{ from: "2026-12", pension: 3_000_000, health: 3_000_000 }, { from: "2027-07", pension: 3_200_000, health: null }];
    expect(insReportedOf(rows, "2026-11")).toBeNull();
    expect(insReportedOf(rows, "2027-08")).toEqual({ pension: 3_200_000, health: 3_000_000 });
  });
});

describe("사업주 분석용 인건비 마지막 적용·지난 이력(대표 2026-12-23)", () => {
  it("같은 달=변경, 뒤 달=새 이력, 앞 달 막음, 지난 줄은 대표·까닭·비밀번호·앞뒤 사이만", async () => {
    const own = { id: ids.owner, roles: ["owner"] as const };
    const names = { [ids.tech2]: "정민섭" };
    await saveOwnerLatest(db, { ...own, roles: [...own.roles] }, { userId: ids.tech2, from: "2026-12", amount: 6_000_000 }, names);
    await saveOwnerLatest(db, { ...own, roles: [...own.roles] }, { userId: ids.tech2, from: "2026-12", amount: 6_860_000 }, names);
    expect((await loadPeopleBasis(db)).owner?.pay).toEqual([{ from: "2026-12", amount: 6_860_000 }]);
    await saveOwnerLatest(db, { ...own, roles: [...own.roles] }, { userId: ids.tech2, from: "2027-03", amount: 7_000_000 }, names);
    await expect(saveOwnerLatest(db, { ...own, roles: [...own.roles] }, { userId: ids.tech2, from: "2027-01", amount: 1 }, names)).rejects.toThrow(/앞설 수 없/);
    const base = { from: "2026-12", newFrom: "2027-01", amount: 6_500_000, reason: "계약 금액 오기 정정", password: ids.password };
    await expect(editOwnerPast(db, { ...own, roles: [...own.roles] }, { ...base, reason: "짧음" })).rejects.toThrow(/까닭/);
    await expect(editOwnerPast(db, { ...own, roles: [...own.roles] }, { ...base, password: "wrong" })).rejects.toThrow(/비밀번호/);
    await expect(editOwnerPast(db, { ...own, roles: [...own.roles] }, { ...base, newFrom: "2027-03" })).rejects.toThrow(/앞이어야/);
    await expect(editOwnerPast(db, { id: ids.tech1, roles: ["accounting"] }, base)).rejects.toThrow();
    await editOwnerPast(db, { ...own, roles: [...own.roles] }, base);
    expect((await loadPeopleBasis(db)).owner?.pay).toEqual([{ from: "2027-01", amount: 6_500_000 }, { from: "2027-03", amount: 7_000_000 }]);
  });
});

describe("고정 연장 방식은 계약서대로(대표 2026-12-23)", () => {
  it("계약서에 적힌 방식이 설정보다 먼저, 없으면 설정", () => {
    const ft = { ...terms, fixedOtHours: 20, fixedOtAmount: 540_000 };
    const base = { name: "x", ym: "2026-12", hiredOn: "2026-10-01", leftOn: null, att: { ...att, overtime: 30, night: 0 }, incomeTax: 0, incomeTaxSource: "auto" as const, family: 1, extras: [] };
    const a = computeSlip({ ...base, terms: { ...ft, fixedOtAsBase: false }, pol: { ...pol, otHourPay: 27_000, fixedOtAsBase: true } });
    expect(a.pays.find((x) => x.code === "fixot")!.amount).toBe(540_000);
    expect(a.pays.find((x) => x.code === "ot")!.amount).toBe(30 * 27_000 - 540_000);
    const b = computeSlip({ ...base, terms: ft, pol: { ...pol, otHourPay: 27_000, fixedOtAsBase: true } });
    expect(b.pays.find((x) => x.code === "fixbase")).toBeTruthy();
  });
});
