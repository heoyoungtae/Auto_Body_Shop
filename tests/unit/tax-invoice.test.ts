// 업체 청구서 뒤 전자세금계산서(대표 결정 2026-12-05 "청구 발행 + 홈택스 엑셀")
import { describe, expect, it } from "vitest";
import { readSheet } from "@/modules/bank/sheet-read";
import { DEFAULT_LEDGER_BASIS, normLedgerBasis } from "@/modules/money/ledger-rules";
import { billInvoiceOf, invoiceWhen } from "@/modules/money/tax-invoice";
import { HOMETAX_HEADERS, hometaxRow, hometaxXlsx, invoiceMarkOf, invoiceNos, invoiceParts, missingParty, type HometaxInvoice } from "@/modules/money/tax-invoice-rules";

const L = (deliveredOn: string, supplyWon = 100_000) => ({ deliveredOn, supplyWon, vatWon: supplyWon / 10 });

describe("세금계산서 장 나누기·기한", () => {
  it("월 1일~말일: 말일 작성, 다음 달 9일(설정)·10일(법정)", () => {
    const p = invoiceParts([L("2026-11-03"), L("2026-11-28", 200_000)], { ym: "2026-11", periodTo: "2026-11-30" }, 9);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ writeDate: "2026-11-30", supplyWon: 300_000, vatWon: 30_000, totalWon: 330_000, count: 2, ownDue: "2026-12-09", legalDue: "2026-12-10" });
  });
  it("보름 기간은 기간 끝날, 12월분은 다음 해 1월 기한", () => {
    expect(invoiceParts([L("2026-12-03")], { ym: "2026-12", periodTo: "2026-12-15" }, 9)[0]).toMatchObject({ writeDate: "2026-12-15", legalDue: "2027-01-10" });
  });
  it("매월 25일 마감처럼 달을 넘으면 달마다 한 장", () => {
    const p = invoiceParts([L("2026-11-27"), L("2026-12-05"), L("2026-12-20")], { ym: "2026-12", periodTo: "2026-12-25" }, 9);
    expect(p.map((x) => [x.writeDate, x.count, x.legalDue])).toEqual([
      ["2026-11-30", 1, "2026-12-10"],
      ["2026-12-25", 2, "2027-01-10"],
    ]);
  });
  it("늦어도 ○일은 법정 10일을 넘지 않음", () => {
    expect(invoiceParts([L("2026-11-03")], { ym: "2026-11" }, 25)[0].ownDue).toBe("2026-12-10");
    expect(normLedgerBasis({ invoiceLastDay: 15 }).invoiceLastDay).toBe(9);
    expect(normLedgerBasis({ invoiceLastDay: 5 }).invoiceLastDay).toBe(5);
  });
  it("영수·청구: 자동이면 다 받았을 때만 영수", () => {
    expect(invoiceMarkOf("auto", false)).toBe("charge");
    expect(invoiceMarkOf("auto", true)).toBe("receipt");
    expect(invoiceMarkOf("charge", true)).toBe("charge");
  });
  it("승인번호 여러 개", () => {
    expect(invoiceNos("20261209-1, 20270109-2")).toEqual(["20261209-1", "20270109-2"]);
    expect(invoiceNos(null)).toEqual([]);
  });
});

describe("발행 때", () => {
  const bill = { id: "b", ym: "2026-11", periodTo: "2026-11-30", issuedOn: "2026-12-01", taxInvoiceNo: null };
  const lines = [L("2026-11-10")];
  it("청구서마다 확인하는 업체: 확인 전엔 늦어도 날까지 기다리고, 확인되면 바로", () => {
    const c = { confirmBy: "bill" };
    const wait = billInvoiceOf(bill, c, lines, false, DEFAULT_LEDGER_BASIS, { state: "waiting", at: null, name: null, note: null, sentAt: new Date("2026-12-02T01:00:00Z"), via: "sms" });
    expect(wait.readyOn).toBeNull();
    expect(invoiceWhen(wait, "2026-12-05")).toBe("soon");
    expect(invoiceWhen(wait, "2026-12-09")).toBe("today");
    expect(invoiceWhen(wait, "2026-12-11")).toBe("late");
    const ok = billInvoiceOf(bill, c, lines, false, DEFAULT_LEDGER_BASIS, { state: "ok", at: new Date("2026-12-03T01:00:00Z"), name: "김과장", note: null, sentAt: null, via: "sms" });
    expect(ok.readyOn).toBe("2026-12-03");
    expect(ok.mark).toBe("charge");
    expect(invoiceWhen(ok, "2026-12-03")).toBe("today");
  });
  it("거래명세서마다 확인·'청구서 발행하면' 설정은 발행하면 바로", () => {
    expect(billInvoiceOf(bill, { confirmBy: "trade" }, lines, false, DEFAULT_LEDGER_BASIS, null).readyOn).toBe("2026-12-01");
    expect(billInvoiceOf(bill, { confirmBy: "bill" }, lines, false, { ...DEFAULT_LEDGER_BASIS, invoiceWhen: "issue" }, null).readyOn).toBe("2026-12-01");
  });
  it("번호가 다 있으면 끝", () => {
    const inv = billInvoiceOf({ ...bill, taxInvoiceNo: "20261209-41000000-00000001" }, {}, lines, false, DEFAULT_LEDGER_BASIS, null);
    expect(inv.done).toBe(true);
  });
});

describe("홈택스 일괄발급 엑셀", () => {
  const sup = { bizNo: "123-45-67891", name: "제이모터스", ceo: "허영태", address: "인천", bizType: "서비스", bizItem: "자동차 정비", email: "a@b.kr" };
  const buy = { bizNo: "2208162517", name: "피알앤디", ceo: "홍길동", address: "", bizType: "", bizItem: "", email: "tax@x.kr" };
  const part = invoiceParts([L("2026-11-03", 1_000_000)], { ym: "2026-11" }, 9)[0];
  const x: HometaxInvoice = { sup, buy, part, mark: "charge", item: "차량 외관 수리(판금·도장) 1대", memo: "청구서 BL-2612-0001" };
  it("59칸, 양식 순서", () => {
    expect(HOMETAX_HEADERS).toHaveLength(59);
    const r = hometaxRow(x);
    expect(r).toHaveLength(59);
    expect(r.slice(0, 3)).toEqual(["01", "20261130", "1234567891"]);
    expect(r[10]).toBe("2208162517");
    expect(r[13]).toBe("홍길동");
    expect([r[19], r[20]]).toEqual([1_000_000, 100_000]);
    expect(r[22]).toBe("30");
    expect(r[57]).toBe(1_100_000); // 외상미수금
    expect(r[58]).toBe("02"); // 청구
    expect(hometaxRow({ ...x, mark: "receipt" })[54]).toBe(1_100_000); // 현금
    expect(hometaxRow({ ...x, mark: "receipt" })[58]).toBe("01");
  });
  it("7행부터 자료, 6행 머리줄", () => {
    const g = readSheet(new Uint8Array(hometaxXlsx([x, x])), "a.xlsx");
    expect(String(g[5][0])).toMatch(/전자\(세금\)계산서 종류/);
    expect(String(g[6][1])).toBe("20261130");
    expect(String(g[7][4])).toBe("제이모터스");
  });
  it("필수 칸(등록번호·상호·성명)", () => {
    expect(missingParty({ ...buy, ceo: "" }, "공급받는자")).toEqual(["공급받는자 성명"]);
    expect(missingParty(sup, "공급자")).toEqual([]);
  });
});
