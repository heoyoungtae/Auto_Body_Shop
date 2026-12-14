// 재접수 메모 '불량N'·'사유N' 읽기(대표 2026-12-10, 03소8346 2차 재접수 메모)
import { describe, expect, it } from "vitest";
import { extraParts, reasonFromMemo, reworkMemo, sameAsBad, withMemoBad } from "@/modules/partner/rework-memo";
import { cleanReworkConfig, defectWordsFrom, defectWordsText, DEFAULT_REWORK_CONFIG, guessDefect, reworkFromForm } from "@/modules/repair/rework-rules";
import { parseLine } from "@/modules/partner/techbay-items";

const MEMO =
  "불량1 : 운전석 앞 도어 - 한판도색 사유1 : 본넷, 운 앞 뒤 휀다 운 앞 뒤 도어, 운 루프라인 조수석대비 밝은 도장면 조색작업 필요 12/11 (금) 까지 필히 반납 부탁드립니다. 부품 수급이 불가하여 반납일까지 완료가 어려운 차량이 있다면, 카톡방에 공유 부탁드립니다.";

describe("reworkMemo", () => {
  it("불량·사유 줄을 나눈다", () => {
    const m = reworkMemo(MEMO);
    expect(m.bad).toEqual([{ no: 1, text: "운전석 앞 도어 - 한판도색" }]);
    expect(m.why).toHaveLength(1);
    expect(m.why[0].text).toContain("조색작업 필요");
    expect(m.why[0].text).not.toContain("반납");
  });
  it("메모가 없으면 비어 있다", () => {
    expect(reworkMemo("")).toEqual({ bad: [], why: [] });
    expect(reworkMemo("12/11 까지 반납")).toEqual({ bad: [], why: [] });
  });
  it("까닭 처음 값: 사유 하나면 글, 불량이 있으면 번호를 붙인다", () => {
    expect(reasonFromMemo(reworkMemo(MEMO))).toMatch(/^사유1: 본넷/);
    expect(reasonFromMemo({ bad: [], why: [{ no: 1, text: "먼지 많음" }] })).toBe("먼지 많음");
    expect(reasonFromMemo(reworkMemo("메모 없음"))).toBeNull();
  });
});

describe("withMemoBad", () => {
  it("같은 글의 작업 항목에 불량 번호를 붙인다(괄호 글은 무시)", () => {
    const out = withMemoBad([{ type: "판금/도색", content: "운전석 앞 도어 - 한판도색(상품화 불량건)" }], MEMO);
    expect(out).toHaveLength(1);
    expect(out[0].bad).toBe(1);
    expect(out[0].fromMemo).toBeUndefined();
  });
  it("작업 항목에 없으면 끝에 메모 줄로 더한다(앞 줄 번호는 그대로)", () => {
    const out = withMemoBad([{ type: "판금/도색", content: "조수석 앞 범퍼 - 부분도색" }], MEMO);
    expect(out).toHaveLength(2);
    expect(out[0].bad).toBeUndefined();
    expect(out[1]).toMatchObject({ type: "메모 불량1", content: "운전석 앞 도어 - 한판도색", bad: 1, fromMemo: true });
  });
  it("불량 줄이 없으면 그대로", () => {
    const items = [{ type: "", content: "앞범퍼 - 판금" }];
    expect(withMemoBad(items, "반납 부탁")).toBe(items);
  });
  it("sameAsBad", () => {
    expect(sameAsBad("운전석 앞 도어 - 한판도색", "운전석앞도어-한판도색")).toBe(true);
    expect(sameAsBad("운전석 뒤 도어 - 한판도색", "운전석 앞 도어 - 한판도색")).toBe(false);
  });
});

describe("사유에만 있는 부위", () => {
  it("요청은 운전석 앞 도어 하나, 사유는 본넷·펜더·뒤도어·루프 등", () => {
    const why = reworkMemo(MEMO).why[0].text;
    const whyParts = parseLine(0, "", why, {}).items.map((i) => i.part);
    const req = parseLine(1, "", "운전석 앞 도어 - 한판도색", {}).items.map((i) => i.part);
    const extra = extraParts(whyParts, req);
    expect(extra).not.toContain("l_f_door");
    expect(extra).toEqual(expect.arrayContaining(["hood", "l_f_fender", "l_r_door", "roof"]));
  });
});

describe("흠 종류 짐작", () => {
  it("밝은 도장면·조색 → 색 차이", () => {
    expect(guessDefect(reworkMemo(MEMO).why[0].text, DEFAULT_REWORK_CONFIG)).toBe("색 차이");
    expect(guessDefect("도어 먼지 많이 박힘", DEFAULT_REWORK_CONFIG)).toBe("먼지·이물");
    expect(guessDefect("모르겠음", DEFAULT_REWORK_CONFIG)).toBeNull();
  });
  it("목록에 없는 흠 종류는 쓰지 않는다", () => {
    expect(guessDefect("밝음", { defects: ["먼지·이물"], defectWords: { "색 차이": ["밝"] } })).toBeNull();
  });
  it("설정 글 ↔ 표", () => {
    const m = defectWordsFrom("색 차이: 밝, 어둡\n먼지·이물: 먼지\n잘못된 줄");
    expect(m).toEqual({ "색 차이": ["밝", "어둡"], "먼지·이물": ["먼지"] });
    expect(defectWordsFrom(defectWordsText(m))).toEqual(m);
  });
  it("예전에 저장한 설정(낱말 표 없음)은 처음 값", () => {
    const c = cleanReworkConfig({ on: true, words: ["재접수"], defects: ["색 차이"] });
    expect(c.defectWords["색 차이"]).toContain("조색");
    expect(DEFAULT_REWORK_CONFIG.words).toContain("불량");
  });
});

describe("reworkFromForm", () => {
  it("불량 줄 번호·흠 종류 짐작을 읽는다", () => {
    const f = new Map<string, string>([["rw_mode", "part"], ["rw_bad", "2,x,3"], ["rw_defect", "색 차이"]]);
    const r = reworkFromForm({ get: (k: string) => f.get(k) ?? null });
    expect(r.badReqs).toEqual([2, 3]);
    expect(r.defectGuess).toBe("색 차이");
  });
});

// 대표 2026-12-14 48도0701: 메모누락N 에 붙은 사유N 은 재접수가 아니다
describe("불량 없이 사유만 있는 메모", () => {
  const M = "메모누락1 : 루프 한판도색 사유1 : 랩핑 노후로 인한 제거 어려움 판매팀 논의완료 12/15 (화) 까지 필히 반납 부탁드립니다.";
  it("사유를 재접수 까닭으로 보지 않는다", () => {
    const m = reworkMemo(M);
    expect(m.bad).toEqual([]);
    expect(m.why).toEqual([]);
    expect(reasonFromMemo(m)).toBeNull();
  });
  it("불량이 있으면 사유를 그대로 읽는다", () => {
    expect(reworkMemo("불량1 : 루프 - 한판도색 사유1 : 먼지 많음").why).toHaveLength(1);
  });
});
