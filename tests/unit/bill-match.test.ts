// 청구서 줄 맞추기·세금계산서 파일 읽기·매입할인 나누기(대표 2027-01-02)
import { describe, expect, it } from "vitest";
import { matchBill, type AppLine } from "@/modules/money/bill-match";
import { settleDiscount } from "@/modules/money/rules";
import { pickInvoices, readTaxInvoiceFile, readTaxInvoiceXml } from "@/modules/money/tax-invoice-read";

const app = (name: string, on: string, qty: number, unitWon: number): AppLine => ({ id: name, lineId: name, on, name, qty, unitWon, amountWon: qty * unitWon, docNo: "PO-1", kind: "po" });

describe("청구서 줄 맞추기", () => {
  it("같은 날·품명·수량, 3일 안, 품명 품음 차례로 짝 짓고 단가·수량을 견준다", () => {
    const rows = matchBill(
      [app("에코퍼티", "2026-12-16", 1, 42_000), app("우레탄 시너 4L", "2026-12-10", 2, 15_000), app("마스킹 테이프", "2026-12-11", 10, 1_000), app("샌드페이퍼 P320", "2026-12-12", 5, 500)],
      [
        { on: "2026-12-12", name: "우레탄시너 4L", qty: 2, unitWon: 15_000, amountWon: 30_000 },
        { on: "2026-12-11", name: "마스킹", qty: 12, unitWon: 1_000, amountWon: 12_000 },
        { on: "2026-12-12", name: "샌드페이퍼 P320", qty: 5, unitWon: 600, amountWon: 3_000 },
        { on: "2026-12-20", name: "러버씰", qty: 1, unitWon: 7_800, amountWon: 7_800 },
      ],
    );
    const by = Object.fromEntries(rows.map((r) => [r.app?.name ?? r.bill?.name, [r.state, r.note]]));
    expect(by).toEqual({
      "우레탄 시너 4L": ["same", null],
      "마스킹 테이프": ["price", "수량 다름(앱 10 · 청구서 12)"],
      "샌드페이퍼 P320": ["price", null],
      에코퍼티: ["app_only", null],
      러버씰: ["bill_only", null],
    });
  });
  it("대부분 줄이 부가세 포함 단가인 청구서는 1.1로 나눠 견주고, 섞여 있으면 그대로 견준다", () => {
    const a = [app("가", "2026-12-01", 1, 10_000), app("나", "2026-12-01", 1, 20_000), app("다", "2026-12-01", 1, 27_273)];
    const vatIn = matchBill(a, [
      { on: "2026-12-01", name: "가", qty: 1, unitWon: 11_000, amountWon: 11_000 },
      { on: "2026-12-01", name: "나", qty: 1, unitWon: 22_000, amountWon: 22_000 },
      { on: "2026-12-01", name: "다", qty: 1, unitWon: 33_000, amountWon: 33_000 },
    ]);
    expect(vatIn.map((r) => [r.state, r.billUnit])).toEqual([
      ["same", 10_000],
      ["same", 20_000],
      ["price", 30_000],
    ]);
    // 스타파츠: 앱에 부가세 포함 30,000÷1.1로 넣은 27,273 → 청구서 30,000(부가세 별도)이면 금액 다름
    const mixed = matchBill(a, [
      { on: "2026-12-01", name: "가", qty: 1, unitWon: 10_000, amountWon: 10_000 },
      { on: "2026-12-01", name: "다", qty: 1, unitWon: 30_000, amountWon: 30_000 },
    ]);
    expect(mixed.find((r) => r.app?.name === "다")).toMatchObject({ state: "price", billUnit: 30_000 });
  });
});

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<TaxInvoice xmlns="urn:kr:or:kec:standard:Tax:ReusableAggregateBusinessInformationEntitySchemaModule:1:0">
  <ExchangedDocument><IssueDateTime>20261231093000</IssueDateTime></ExchangedDocument>
  <TaxInvoiceDocument><IssueID>20261231-10261231-84070161</IssueID><TypeCode>0101</TypeCode><IssueDateTime>20261231</IssueDateTime></TaxInvoiceDocument>
  <TaxInvoiceTradeSettlement>
    <InvoicerParty><ID>4228703756</ID><NameText>주식회사 스타파츠</NameText></InvoicerParty>
    <InvoiceeParty><ID>2396800461</ID><NameText>제이 모터스</NameText></InvoiceeParty>
    <SpecifiedMonetarySummation><ChargeTotalAmount>336364</ChargeTotalAmount><TaxTotalAmount>33636</TaxTotalAmount><GrandTotalAmount>370000</GrandTotalAmount></SpecifiedMonetarySummation>
  </TaxInvoiceTradeSettlement>
  <TaxInvoiceTradeLineItem><ChargeableAmount>336364</ChargeableAmount></TaxInvoiceTradeLineItem>
</TaxInvoice>`;

describe("세금계산서 파일 읽기", () => {
  it("전자세금계산서 XML에서 승인번호·작성일자·공급가·세액·공급자를 읽는다", () => {
    expect(readTaxInvoiceXml(XML)).toEqual([{ approvalNo: "20261231-10261231-84070161", on: "2026-12-31", supplyWon: 336_364, vatWon: 33_636, totalWon: 370_000, sellerBizNo: "4228703756", sellerName: "주식회사 스타파츠" }]);
    expect(readTaxInvoiceFile(new TextEncoder().encode(XML), "a.xml")).toHaveLength(1);
  });
  it("홈택스 목록 CSV는 매입만 고르고, 이 업체·가까운 금액 순으로 놓는다. 그림·PDF는 안내", () => {
    const csv = [
      "작성일자,승인번호,공급자사업자등록번호,공급자상호,공급받는자사업자등록번호,공급받는자상호,합계금액,공급가액,세액",
      "2026-12-31,A1,422-87-03756,주식회사 스타파츠,239-68-00461,제이 모터스,370000,336364,33636",
      "2026-12-15,A2,422-87-03756,주식회사 스타파츠,239-68-00461,제이 모터스,55000,50000,5000",
      "2026-12-20,A3,123-45-67890,다른 업체,239-68-00461,제이 모터스,370000,336364,33636",
      "2026-12-20,A4,239-68-00461,제이 모터스,123-45-67890,고객,110000,100000,10000",
    ].join("\n");
    const list = readTaxInvoiceFile(new TextEncoder().encode(csv), "list.csv", { shopBizNo: "239-68-00461" });
    expect(list.map((x) => x.approvalNo)).toEqual(["A1", "A2", "A3"]);
    const p = pickInvoices(list, "422-87-03756", 370_000);
    expect([p.items.map((x) => x.approvalNo), p.other]).toEqual([["A1", "A2"], false]);
    expect(pickInvoices(list, "999-99-99999", 370_000).other).toBe(true);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    expect(() => readTaxInvoiceFile(png, "cap.png")).toThrow(/캡처/);
  });
});

describe("매입할인 나누기", () => {
  it("외상과 세금계산서의 공급가·세액 차이로 할인을 나누고, 어긋나면 막는다", () => {
    expect(settleDiscount({ supply: 363_270, vat: 36_327 }, { supply: 336_364, vat: 33_636 }, 29_597)).toEqual({ error: null, gap: 29_597, supply: 26_906, vat: 2_691 });
    expect(settleDiscount({ supply: 363_270, vat: 36_327 }, { supply: 336_364, vat: 33_636 }, 0).error).toMatch(/매입할인/);
    expect(settleDiscount({ supply: 100_000, vat: 10_000 }, { supply: 110_000, vat: 11_000 }, 0).error).toMatch(/많습니다/);
    expect(settleDiscount({ supply: 100_000, vat: 10_000 }, { supply: 100_000, vat: 10_000 }, 0)).toMatchObject({ error: null, gap: 0 });
  });
});
