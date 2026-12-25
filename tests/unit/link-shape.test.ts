// 요청 ↔ 견적 줄 ↔ 관제 파츠 짜임 비교(대표 2026-12-19 잇기 2·3·4번). 실제 기록에서 잡힌 줄로 시험
import { describe, expect, it } from "vitest";
import { parseShape, reqMismatchesAll, reqShapeMismatches, SHAPE_WORDS, shapeText } from "@/modules/repair/line-damage";
import { pairByText } from "@/modules/repair/item-link";
import { partLineMismatches } from "@/modules/partner/rsc-pair";

const d = (id: string, seq: number, reqNos: number[]) => ({ id, seq, part: "x", reqNos });
const l = (id: string, damageId: string, name: string, category = "paint") => ({ id, damageId, name, category });

describe("짜임 비교", () => {
  it("157다6745: 가니쉬 줄이 요1(앞범퍼)에 붙었는데 요3 가니쉬 일", () => {
    const ds = [d("a", 1, [1]), d("b", 2, [3])];
    const reqs = [
      { no: 1, text: "앞 범퍼 - 부분도색" },
      { no: 3, text: "운전석 앞 범퍼 가니쉬(도색) - 교체" },
    ];
    const m = reqShapeMismatches([l("1", "a", "운전석 하단 가니쉬 도장"), l("2", "a", "앞범퍼 부분 도장", "spot")], ds, reqs);
    expect(m.map((x) => [x.lineId, x.suggest?.seq, x.req?.no])).toEqual([["1", 2, 3]]);
  });
  it("202로4368: 앞범퍼 부분 도장은 운전석 앞 범퍼 요청(요2) 일", () => {
    const ds = [d("a", 1, [1]), d("b", 2, [2])];
    const reqs = [
      { no: 1, text: "운전석 앞 범퍼 가니쉬(도색) - 한판도색" },
      { no: 2, text: "운전석 앞 범퍼 - 부분도색" },
    ];
    expect(reqShapeMismatches([l("1", "a", "앞범퍼 부분 도장", "spot")], ds, reqs).map((x) => x.suggest?.seq)).toEqual([2]);
  });
  it("51루1411: 클래딩 줄이 요4(범퍼 부분도색)에 붙었는데 맞는 요청이 요1·요6 둘이어도 알림", () => {
    const ds = [d("a", 1, [1]), d("b", 2, [4]), d("c", 3, [6])];
    const reqs = [
      { no: 1, text: "앞 범퍼 하단 일체형 클래딩(도색) - 교체" },
      { no: 4, text: "운전석 앞 범퍼 - 부분도색" },
      { no: 6, text: "운전석 앞 범퍼 하단 분리형 클래딩(도색) - 교체" },
    ];
    const lines = [l("1", "b", "앞범퍼 클래딩 도장"), l("2", "b", "기아 디 올 뉴 니로 EV 앞범퍼 클래딩", "part"), l("3", "b", "앞범퍼 부분 도장", "spot"), l("4", "b", "앞범퍼(클래딩) 탈부착", "detach")];
    const m = reqMismatchesAll(lines, ds, reqs);
    expect(m.map((x) => [x.lineId, x.suggest?.seq, x.req?.no, x.alt?.map((a) => [a.d.seq, a.req.no])])).toEqual([
      ["1", 1, 1, [[3, 6]]],
      ["2", 1, 1, [[3, 6]]],
    ]);
    // 바로잡은 뒤(1번이 요1·요6 함께): 알림 없음
    const fixed = [d("a", 1, [1, 6]), d("b", 2, [4])];
    expect(reqMismatchesAll([l("1", "a", "앞범퍼 클래딩 도장"), l("2", "a", "기아 디 올 뉴 니로 EV 앞범퍼 클래딩", "part")], fixed, reqs)).toEqual([]);
  });
  it("맞는 요청 하나가 번호 없음이거나 지금 번호면 알리지 않음", () => {
    const reqs = [{ no: 1, text: "앞 범퍼 클래딩 - 교체" }, { no: 2, text: "앞 범퍼 - 부분도색" }, { no: 3, text: "앞 범퍼 클래딩 - 도색" }];
    expect(reqShapeMismatches([l("1", "b", "앞범퍼 클래딩 도장")], [d("a", 1, [1]), d("b", 2, [2])], reqs)).toEqual([]);
  });
  it("142조5254: 조수석 클래딩만 요청이면 알리지 않음", () => {
    const ds = [d("a", 1, [1])];
    expect(reqShapeMismatches([l("1", "a", "조수석 클래딩 도장")], ds, [{ no: 1, text: "조수석 뒤 범퍼 클래딩 - 한판도색" }])).toEqual([]);
  });
  it("탈부착 줄·기타 줄은 보지 않음", () => {
    const ds = [d("a", 1, [1]), d("b", 2, [2])];
    const reqs = [{ no: 1, text: "후드 - 한판도색" }, { no: 2, text: "운전석 앞 범퍼 가니쉬 - 교체" }];
    expect(reqShapeMismatches([l("1", "a", "가니쉬 탈부착", "detach"), l("2", "a", "가니쉬 세차", "etc")], ds, reqs)).toEqual([]);
  });
  it("글 닮음으로 잡은 줄은 짜임에서 다시 넣지 않음", () => {
    const ds = [d("a", 1, [1]), d("b", 2, [2])];
    const reqs = [{ no: 1, text: "후드 - 한판도색" }, { no: 2, text: "하단 라디에이터그릴 유격 - 재조립" }];
    expect(reqMismatchesAll([l("1", "a", "하단 라디에이터그릴 유격 - 재조립", "restore")], ds, reqs)).toHaveLength(1);
  });
  it("설정 글 ↔ 낱말표", () => {
    expect(parseShape(shapeText(SHAPE_WORDS.small))).toEqual(SHAPE_WORDS.small);
    expect(parseShape("가니시 = 가니시, 가니쉬\n\n잘못")).toEqual([["가니시", ["가니시", "가니쉬"]], ["잘못", ["잘못"]]]);
  });
});

describe("관제 파츠 대조", () => {
  it("30너3763: 가니시 줄이 도어 파츠(요2)에 이어졌는데 가니쉬 파츠(요3) 일", () => {
    const parts = [
      { part: 29020, reqs: [{ no: 2, text: "조수석 뒤 도어 - 한판도색" }] },
      { part: 29022, reqs: [{ no: 3, text: "조수석 뒤 도어 가니쉬(도색) - 한판도색" }] },
    ];
    const m = partLineMismatches([{ id: "1", name: "아이오닉 일렉트릭 조수석 뒷도어 가니시 도장(O)", category: "part", reqNos: [2] }, { id: "2", name: "조수석 뒤 도어 도장", category: "paint", reqNos: [2] }], parts, SHAPE_WORDS);
    expect(m.map((x) => [x.lineId, x.to.part, x.to.req])).toEqual([["1", 29022, 3]]);
  });
});

describe("재작업 짝", () => {
  it("'(상품화 불량건)' 꼬리를 떼고 관제 글과 짝", () => {
    expect(pairByText([{ key: "1", content: "조수석 뒤 도어 - 판금(상품화 불량건)" }], [{ id: "2221355", content: "조수석 뒤 도어 - 판금" }, { id: "9", content: "후드 - 판금" }])).toEqual({ "1": "2221355" });
  });
  it("글 안 괄호는 그대로(같은 글끼리만)", () => {
    expect(pairByText([{ key: "1", content: "중앙 앞 범퍼 가니쉬(도색) - 한판도색" }], [{ id: "5", content: "중앙 앞 범퍼 가니쉬 - 한판도색" }])).toEqual({});
  });
});
