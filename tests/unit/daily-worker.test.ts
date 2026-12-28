// 일용근로자(대표 2026-12-23): 일용근로소득 원천징수·일당 계산·보조 시간 나누기·계속 고용 기간·주휴 확인·기간제 알림·상시 인원
import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR } from "@/modules/platform/business-days";
import { contractEndTodos } from "@/modules/staff/contract-todo";
import { addMonths, currentStretch, DAILY_MUSTS, dailyIncomeTax, dailyMusts, dailyPay, dateRange, employerIns, helpOfProcess, hourlyOf, maskRrn, splitHelp, weeklyHolidayChecks, workSpan } from "@/modules/staff/daily-rules";
import { countHeadcount } from "@/modules/staff/headcount";

const tax = { deduct: 150_000, rate: 6000, credit: 55000, smallSkip: 1000 };
const pol = { ...tax, employmentRate: 900, insByCompany: false };

describe("일용근로소득 원천징수", () => {
  it("일당 20만 원 = 소득세 1,350원·지방소득세 135원", () => {
    expect(dailyIncomeTax(200_000, tax)).toEqual({ incomeTax: 1350, localTax: 135 });
  });
  it("15만 원 이하면 세금 없음", () => {
    expect(dailyIncomeTax(150_000, tax)).toEqual({ incomeTax: 0, localTax: 0 });
  });
  it("세액 1,000원 미만은 소액부징수(18만 원 → 810원 → 0)", () => {
    expect(dailyIncomeTax(180_000, tax)).toEqual({ incomeTax: 0, localTax: 0 });
  });
});

describe("하루 임금", () => {
  it("일당제: 정한 시간 채우면 일당 그대로, 고용보험 0.9% 공제", () => {
    const r = dailyPay({ payType: "daily", payAmount: 200_000, minutes: 480, schedMinutes: 480, legal5: true }, pol);
    expect(r.gross).toBe(200_000);
    expect(r.insEmployment).toBe(1800);
    expect(r.incomeTax).toBe(1350);
    expect(r.net).toBe(200_000 - 1800 - 1350 - 135);
  });
  it("일당제: 덜 일하면 시간 비율, 더 일하면 연장 1.5배(5명 이상)", () => {
    expect(dailyPay({ payType: "daily", payAmount: 160_000, minutes: 240, schedMinutes: 480, legal5: true }, pol).gross).toBe(80_000);
    const ot = dailyPay({ payType: "daily", payAmount: 160_000, minutes: 540, schedMinutes: 480, legal5: true }, pol);
    expect(ot.otMinutes).toBe(60);
    expect(ot.otPay).toBe(30_000);
    expect(dailyPay({ payType: "daily", payAmount: 160_000, minutes: 540, schedMinutes: 480, legal5: false }, pol).otPay).toBe(20_000);
  });
  it("설정 연장 시간당 금액이 있으면 그 값", () => {
    expect(dailyPay({ payType: "hourly", payAmount: 15_000, minutes: 540, schedMinutes: 480, legal5: true, otHourPay: 27_000 }, pol).otPay).toBe(27_000);
  });
  it("회사가 근로자 몫 보험료를 내면 과세에 더하고 실지급에서 안 뺌", () => {
    const r = dailyPay({ payType: "daily", payAmount: 200_000, minutes: 480, schedMinutes: 480, legal5: true }, { ...pol, insByCompany: true });
    expect(r.taxable).toBe(201_800);
    expect(r.net).toBe(200_000 - r.incomeTax - r.localTax);
  });
  it("일당제 시간당 임금(최저임금 비교)", () => {
    expect(hourlyOf("daily", 100_000, 480)).toBe(12_500);
    expect(hourlyOf("hourly", 11_000, 480)).toBe(11_000);
  });
});

describe("근무 시간·날짜", () => {
  it("휴게 뺀 근무 분", () => {
    expect(workSpan("09:00", "18:00", [{ from: 720, to: 780 }])).toEqual({ minutes: 480, breakMinutes: 60 });
    expect(workSpan("18:00", "09:00", [])).toBeNull();
  });
  it("날짜 범위·달 더하기", () => {
    expect(dateRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
  });
  it("주민등록번호 가림", () => {
    expect(maskRrn("900101-1234567")).toMatch(/^900101-1\*+$/);
  });
});

describe("보조 시간 나누기", () => {
  it("공정 하나면 전부", () => {
    expect([...splitHelp(480, ["sheet"], { sheet: 10, paint: 100 })]).toEqual([["sheet", 480]]);
  });
  it("여럿이면 그날 정직원 공정 칸 시간 비율, 기록 없으면 똑같이", () => {
    expect(Object.fromEntries(splitHelp(480, ["putty", "paint"], { putty: 100, paint: 300 }))).toEqual({ putty: 120, paint: 360 });
    expect(Object.fromEntries(splitHelp(480, ["putty", "paint"], {}))).toEqual({ putty: 240, paint: 240 });
  });
  it("탈거·장착 = 탈부착, 조색 = 도장", () => {
    expect(helpOfProcess("assemble")).toBe("detach");
    expect(helpOfProcess("color")).toBe("paint");
    expect(helpOfProcess("parts")).toBeNull();
  });
});

describe("계속 고용 기간", () => {
  it("일한 날 사이가 끊는 날 수를 넘으면 새 기간", () => {
    expect(currentStretch(["2026-09-01", "2026-11-20", "2026-12-01", "2026-12-10"], 30)).toEqual({ from: "2026-11-20", to: "2026-12-10", days: 3 });
    expect(currentStretch([], 30)).toBeNull();
  });
});

describe("주휴 확인", () => {
  it("그 주 영업일을 다 나오고 15시간 이상이면 주휴 어림", () => {
    const week = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((d) => ({ workDate: d, minutes: 480, hourly: 12_500 }));
    const open = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() % 6 !== 0;
    expect(weeklyHolidayChecks(week, open)).toEqual([{ week: "2026-12-14", minutes: 2400, hours: 8, amount: 100_000 }]);
    expect(weeklyHolidayChecks(week.slice(0, 4), open)).toEqual([]);
  });
});

describe("기간제 알림", () => {
  it("계약 끝 알림 일수 안이면 할 일, 5명 이상이면 2년 알림", () => {
    const rows = [{ userId: "u1", name: "가", hiredOn: "2025-01-10", contractEnd: "2027-01-10" }];
    const t = contractEndTodos(rows, "2026-12-23", 30, true);
    expect(t.map((x) => x.key)).toEqual(["fixed-end-u1-2027-01-10", "fixed-2y-u1-2027-01-10"]);
    expect(contractEndTodos(rows, "2026-12-23", 30, false).map((x) => x.key)).toEqual(["fixed-end-u1-2027-01-10"]);
    expect(contractEndTodos(rows, "2026-11-01", 30, true)).toEqual([]);
  });
});

describe("상시 인원에 일용직은 일한 날만", () => {
  it("정직원 4명 + 영업일마다 일용 1명이면 5명 이상", () => {
    const four = [1, 2, 3, 4].map(() => ({ hiredOn: "2026-01-01", leftOn: null }));
    expect(countHeadcount(four, "2026-11-25", DEFAULT_CALENDAR).legal5).toBe(false);
    const daily = new Map<string, number>();
    for (const d of dateRange("2026-10-25", "2026-11-24")) daily.set(d, 1);
    expect(countHeadcount(four, "2026-11-25", DEFAULT_CALENDAR, daily).legal5).toBe(true);
  });
});

describe("꼭 할 일", () => {
  const p = { gapDays: 30, regularMonths: 3, insDays: 8, insHours: 60, pensionPay: 2_200_000 };
  const w = { contractSignedOn: null, foreigner: false, stayCheckedOn: null, address: "" };
  const st = (xs: ReturnType<typeof dailyMusts>) => Object.fromEntries(xs.map((x) => [x.key, x.state]));
  it("모든 항목에 불이익이 적혀 있고 반드시·해당하면·선택으로 나뉨", () => {
    expect(DAILY_MUSTS.every((m) => m.penalty)).toBe(true);
    expect(DAILY_MUSTS.filter((m) => m.level === "must").map((m) => m.key)).toEqual(["contract", "slip", "tax", "report"]);
  });
  it("일하기 전: 계약서 할 일, 외국인 아니면 체류자격 해당 없음", () => {
    expect(st(dailyMusts(w, [], p, "2026-12-23"))).toMatchObject({ contract: "todo", stay: "na", ins: "na", regular: "na" });
  });
  it("일했는데 계약서 서명 없으면 빠짐, 외국인 확인 없으면 빠짐", () => {
    const works = [{ workDate: "2026-12-22", minutes: 480, gross: 200_000 }];
    expect(st(dailyMusts({ ...w, foreigner: true }, works, p, "2026-12-23"))).toMatchObject({ contract: "late", stay: "late" });
    expect(st(dailyMusts({ ...w, contractSignedOn: "2026-12-22", foreigner: true, stayCheckedOn: "2026-12-22" }, works, p, "2026-12-23"))).toMatchObject({ contract: "done", stay: "done" });
  });
  it("1개월 넘게 이어서 월 8일 이상이면 4대 보험 할 일, 30일 넘으면 명부", () => {
    const days = [...dateRange("2026-11-02", "2026-11-30"), ...dateRange("2026-12-01", "2026-12-20")].filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() % 6 !== 0);
    const works = days.map((d) => ({ workDate: d, minutes: 480, gross: 200_000 }));
    const r = st(dailyMusts(w, works, p, "2026-12-23"));
    expect(r.ins).toBe("todo");
    expect(r.roster).toBe("todo");
    expect(r.regular).toBe("na");
    const more = [...works, ...["2027-01-05", "2027-01-15", "2027-01-25"].map((d) => ({ workDate: d, minutes: 480, gross: 200_000 }))];
    expect(st(dailyMusts(w, more, p, "2027-01-25")).regular).toBe("todo");
    expect(st(dailyMusts(w, more, p, "2027-02-03")).regular).toBe("late");
    // 마지막으로 일한 뒤 끊는 날 수가 지나면 이어진 고용이 아님
    expect(st(dailyMusts(w, works, p, "2027-02-03")).regular).toBe("na");
  });
});

describe("일용직 회사 몫 보험", () => {
  it("고용(회사 몫)·산재 요율로 각각 10원 아래 버림", () => {
    expect(employerIns(200_000, { "ins.employment_employer_rate": 1150, "ins.accident_rate": 0 })).toBe(2300);
    expect(employerIns(123_456, { "ins.employment_employer_rate": 1150, "ins.accident_rate": 1530 })).toBe(1410 + 1880);
  });
});
