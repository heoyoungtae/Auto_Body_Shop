// 청구서·견적서로 부품번호·업체 품명 채우기 계획(대표 2027-01-02 "부품번호는 없으면 채우고, 다르면 확인요구, 부품명은 업체부품명으로 별도 저장")
import { describe, expect, it } from "vitest";
import { matchBill, type AppLine, type BillLine } from "@/modules/money/bill-match";
import { parseFills, planFills } from "@/modules/purchase/bill-fill";
import { readPartQuote } from "@/modules/purchase/bill-quote";

const app = (id: string, name: string, unitWon: number, plate: string | null, itemId: string, itemPartNo: string | null = null, docNo = "PO-1"): AppLine => ({ id, lineId: id, on: "2026-12-10", name, qty: 1, unitWon, amountWon: unitWon, docNo, kind: "po", plate, itemId, itemName: name, itemPartNo, supName: null });
const bill = (name: string, unitWon: number, plate: string | null, partNo: string, on = ""): BillLine => ({ on, name, qty: 1, unitWon, amountWon: unitWon, plate, partNo });
const I = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;

describe("부품 견적서 엑셀(차 한 대 = 시트 한 장)", () => {
  it("머리의 차량번호, 품번·품명·수량·부가세 별도 단가, 합계·부가세를 읽는다", () => {
    const sheet = (plate: string, lines: (string | number)[][], sum: number) => [
      ["부 품 견 적 서"],
      ["차량번호", `\u00a0${plate}`, "차대번호", "X"],
      ["No", "품번", "품명", "수량", "납품단가(VAT 별도)", "총 납품가(VAT 별도)"],
      ...lines,
      ["납품가 합계", null, null, null, null, sum],
      ["부가세", null, null, null, null, sum / 10],
    ];
    const q = readPartQuote([
      { name: "20루8996", grid: sheet("20루8996", [[1, "149495000A", "트렁크 엠블럼 T,(에프터마켓)", 1, 30000, 30000], [2, "148484800B", "엠블럼 DUAL MOTOR", 1, 32400, 32400]], 62400) },
      { name: "146가9109", grid: sheet("146가9109", [[1, "51118098670", "안개등 그릴 우", 1, 76100, 76100]], 76100) },
      { name: "메모", grid: [["아무 글"]] },
    ])!;
    expect(q.vatIn).toBe(false);
    expect([q.supplyWon, q.vatWon]).toEqual([138500, 13850]);
    expect(q.lines.map((l) => [l.plate, l.partNo, l.name, l.qty, l.unitWon, l.on])).toEqual([
      ["20루8996", "149495000A", "트렁크 엠블럼 T,(에프터마켓)", 1, 30000, ""],
      ["20루8996", "148484800B", "엠블럼 DUAL MOTOR", 1, 32400, ""],
      ["146가9109", "51118098670", "안개등 그릴 우", 1, 76100, ""],
    ]);
    expect(readPartQuote([{ name: "x", grid: [["날짜", "품명"]] }])).toBeNull();
  });
});

describe("짝이 확실한가·부품번호 채우기 계획", () => {
  it("날짜 없는 견적서 줄은 차량번호로 맞추고, 단가 같은 줄이 여럿이면 품명 낱말로 고르되 짐작으로 둔다", () => {
    const rows = matchBill(
      [app("a1", "뉴 시에나 트렁크 HYBRID 엠블럼", 17930, "372거3960", I(1)), app("a2", "뉴 시에나 트렁크 LIMITED 엠블럼", 17930, "372거3960", I(2)), app("a3", "BMW 앞범퍼 몰딩", 76100, "146가9109", I(3))],
      [bill("트렁크 LIMITED 엠블렘", 17930, "372거3960", "754450E010"), bill("트렁크 HYBRID 엠블렘", 17930, "372거3960", "7544542030"), bill("안개등 그릴 우", 76100, "146가9109", "51118098670")],
      { vatIn: false },
    );
    const by = Object.fromEntries(rows.map((r) => [r.bill!.partNo, [r.app!.id, r.sure]]));
    expect(by).toEqual({ "754450E010": ["a2", false], "7544542030": ["a1", false], "51118098670": ["a3", true] });
  });
  it("빈 번호는 채움(짐작은 고른 것만), 다르면 확인, 한 번호에 품목 여럿이면 합치기 먼저, 한 품목에 번호 여럿이면 넣지 않음", () => {
    const rows = matchBill(
      [
        app("b1", "캐스퍼 운전석 펜더 브라켓", 1818, "123부6027", I(4), null, "PO-19"),
        app("b2", "더 뉴 캐스퍼 운전석 앞범퍼 브라켓", 1818, "185노8488", I(5), null, "PO-127"),
        app("c1", "아반떼 AD 앞범퍼", 87900, "65어3321", I(6)),
        app("c2", "아반떼 AD 앞범퍼", 87900, null, I(6)),
        app("d1", "코나 가니쉬", 9400, "04모8233", I(7), "87731J9000"),
        app("e1", "스포일러", 135000, "07라5529", I(8), "87210J9000"),
        app("f1", "사이드실", 66200, "38어3948", I(9)),
      ],
      [
        bill("브라켓-프론트 범퍼 사이드,좌측", 2000, "123부6027", "86551O6000", "2026-12-10"),
        bill("브라켓-프론트 범퍼 사이드,좌측", 2000, "185노8488", "86551O6000", "2026-12-10"),
        bill("커버 어셈블리-프론트범퍼", 96690, "65어3321", "86510F2000", "2026-12-10"),
        bill("커버 어셈블리-프론트범퍼", 96690, null, "86510F2020", "2026-12-10"),
        bill("가니쉬 어셈블리", 10340, "04모8233", "87731J9001", "2026-12-10"),
        bill("스포일러－리어", 148500, "07라5529", "87210-J9000", "2026-12-10"),
        bill("몰딩 어셈블리-사이드 실", 72820, "38어3948", "87751C1500PG9", "2026-12-10"),
      ],
      { vatIn: true },
    );
    const { plans, dups } = planFills(rows);
    const by = Object.fromEntries(plans.map((p) => [p.key, [p.part, p.sure, p.supName]]));
    expect(by).toEqual({
      b1: ["hold", true, "브라켓-프론트 범퍼 사이드,좌측"],
      b2: ["hold", true, "브라켓-프론트 범퍼 사이드,좌측"],
      c1: ["hold", true, "커버 어셈블리-프론트범퍼"],
      c2: ["hold", false, "커버 어셈블리-프론트범퍼"],
      d1: ["differ", true, "가니쉬 어셈블리"],
      e1: ["same", true, "스포일러－리어"],
      f1: ["fill", true, "몰딩 어셈블리-사이드 실"],
    });
    expect(dups).toEqual([{ partNo: "86551O6000", billName: "브라켓-프론트 범퍼 사이드,좌측", items: [{ id: I(5), name: "더 뉴 캐스퍼 운전석 앞범퍼 브라켓", docNos: ["PO-127"] }, { id: I(4), name: "캐스퍼 운전석 펜더 브라켓", docNos: ["PO-19"] }] }]);
  });
  it("보낸 값은 품목마다 하나로 모으고 잘못된 값은 건너뛴다", () => {
    expect(parseFills([JSON.stringify({ itemId: I(1), unitWon: 100, partNo: "A1" }), JSON.stringify({ itemId: I(1), unitWon: 100, supName: "업체 품명" }), "{", JSON.stringify({ itemId: "x" })])).toEqual([{ itemId: I(1), unitWon: 100, partNo: "A1", replace: false, supName: "업체 품명" }]);
  });
});
