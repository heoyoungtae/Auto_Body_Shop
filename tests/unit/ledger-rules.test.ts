// 거래처 청구 기간 규칙(대표 2026-12-04 "청구서는 정해진 청구 기간별로 자동")
import { describe, expect, it } from "vitest";
import { billPeriodLabel, billPeriodOf, customerLedgerRule, DEFAULT_LEDGER_BASIS, normLedgerBasis, parseBillPeriod } from "@/modules/money/ledger-rules";
import { wonWords } from "@/app/money/accounts/app-trade-sheet";
import { ledgerCarCount, ledgerCarText } from "@/modules/money/ar-ledger";

describe("청구 기간", () => {
  it("글 읽기", () => {
    expect(parseBillPeriod("month_end")).toEqual({ kind: "month_end" });
    expect(parseBillPeriod("month_day:25")).toEqual({ kind: "month_day", day: 25 });
    expect(parseBillPeriod("month_day:31")).toBeNull();
    expect(parseBillPeriod("week:5")).toEqual({ kind: "week", day: 5 });
    expect(parseBillPeriod("")).toBeNull();
    expect(billPeriodLabel({ kind: "week", day: 5 })).toBe("매주 금요일 마감");
  });
  it("날짜가 들어가는 기간", () => {
    expect(billPeriodOf("2026-12-02", { kind: "month_end" })).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(billPeriodOf("2026-02-20", { kind: "half" })).toEqual({ from: "2026-02-16", to: "2026-02-28" });
    expect(billPeriodOf("2026-12-15", { kind: "half" })).toEqual({ from: "2026-12-01", to: "2026-12-15" });
    expect(billPeriodOf("2026-12-25", { kind: "month_day", day: 25 })).toEqual({ from: "2026-11-26", to: "2026-12-25" });
    expect(billPeriodOf("2026-12-26", { kind: "month_day", day: 25 })).toEqual({ from: "2026-12-26", to: "2027-01-25" });
    // 2026-12-02 수요일, 금요일 마감 → 11-28(토) ~ 12-04(금)
    expect(billPeriodOf("2026-12-02", { kind: "week", day: 5 })).toEqual({ from: "2026-11-28", to: "2026-12-04" });
    expect(billPeriodOf("2026-12-04", { kind: "week", day: 5 })).toEqual({ from: "2026-11-28", to: "2026-12-04" });
    expect(billPeriodOf("2026-12-02", { kind: "each" })).toEqual({ from: "2026-12-02", to: "2026-12-02" });
  });
  it("업체 값 > 기본값, 잘못된 저장 값은 처음 값", () => {
    expect(normLedgerBasis({ period: "x", form: "y", remindDays: 99 })).toEqual(DEFAULT_LEDGER_BASIS);
    const b = { ...DEFAULT_LEDGER_BASIS, period: "half" };
    expect(customerLedgerRule({ billPeriod: null, tradeForm: null }, b)).toMatchObject({ period: { kind: "half" }, periodOwn: false, form: "app" });
    expect(customerLedgerRule({ billPeriod: "week:5", tradeForm: "techbay" }, b)).toMatchObject({ period: { kind: "week", day: 5 }, periodOwn: true, form: "techbay", formOwn: true });
  });
  it("금액 한글", () => {
    expect(wonWords(473_000)).toBe("사십칠만삼천");
    expect(wonWords(10_000)).toBe("일만");
    expect(wonWords(1_230_000_000)).toBe("십이억삼천만");
  });
});

describe("원장 기간 합계 대수(대표 2026-12-15)", () => {
  it("0원은 무상보증으로 따로", () => {
    const n = ledgerCarCount([{ totalWon: 198_000 }, { totalWon: 0 }, { totalWon: 55_000 }]);
    expect(n).toEqual({ cars: 3, freeCars: 1 });
    expect(ledgerCarText(n)).toBe("3대 (무상보증 1대)");
    expect(ledgerCarText({ cars: 2, freeCars: 0 })).toBe("2대");
    expect(ledgerCarText({ cars: 0, freeCars: 0 })).toBe("");
  });
});
