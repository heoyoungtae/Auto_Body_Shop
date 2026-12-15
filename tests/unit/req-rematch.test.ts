import { describe, expect, it } from "vitest";
import { markLines, pickDamage, type DamageCand, type RematchLine } from "@/modules/repair/req-rematch";

const d = (id: string, seq: number, part: string, names: string[], reqNos: number[] = [], subPart: string | null = null): DamageCand => ({ id, seq, part, subPart, reqNos, lines: names.map((name) => ({ name })) });
const line = (no: number, text: string, over: Partial<RematchLine> = {}): RematchLine => ({ no, type: "", text, read: text, skip: false, method: null, items: [], ...over });

describe("견적 승인 뒤 바뀐 요청 다시 맞추기(대표 2026-12-15)", () => {
  it("180조6020: 가니쉬 교체 요청은 '가니쉬 교환' 견적 줄이 있는 진단 줄로", () => {
    const ds = [d("d1", 1, "r_f_door", ["앞도어 도장", "가니쉬 교환"], [1]), d("d2", 2, "r_sill", ["사이드스커트 도장"], [2])];
    expect(pickDamage([{ part: "r_f_door", sub: "가니쉬" }], "replace", ds)).toEqual({ id: "d1", tied: 1 });
  });
  it("후보가 둘이면 작업까지 맞는 줄 → 요청 안 붙은 줄 → 부위 차례", () => {
    const ds = [d("a", 1, "hood", ["후드 도장"], [1]), d("b", 2, "hood", ["후드 판금"])];
    expect(pickDamage([{ part: "hood" }], "paint", ds).id).toBe("a");
    const same = [d("a", 1, "hood", ["후드 도장"], [1]), d("b", 2, "hood", ["후드 도장"])];
    expect(pickDamage([{ part: "hood" }], "paint", same)).toEqual({ id: "b", tied: 2 });
  });
  it("견적 줄이 없거나 부위를 못 찾으면 붙이지 않음", () => {
    expect(pickDamage([{ part: "roof" }], "paint", [d("a", 1, "hood", ["후드 도장"])]).id).toBeNull();
    expect(pickDamage([{ part: "hood" }], "paint", [d("a", 1, "hood", [])]).id).toBeNull();
    expect(pickDamage([], "paint", [d("a", 1, "hood", ["후드 도장"])]).id).toBeNull();
  });
  it("새 요청은 결과보고서에 보이게, 빠진 요청은 내리고 다시 생기면 되살림", () => {
    const lines = [line(1, "앞도어 도장", { ext: "h1" }), line(2, "사이드스커트 도장", { ext: "h2" }), line(3, "가니쉬 교체", { ext: "h3", skip: true })];
    const r = markLines(lines, [{ content: "가니쉬 교체", hashId: "h3" }], ["h1", "h3"], "T");
    expect(r.plus).toEqual([3]);
    expect(r.minus).toEqual([2]);
    expect(r.lines[2]).toMatchObject({ late: "T", skip: false });
    expect(r.lines[1].gone).toBe("T");
    const again = markLines(r.lines, [{ content: "가니쉬 교체", hashId: "h3" }], ["h1", "h2", "h3"], "U");
    expect(again.plus).toEqual([]);
    expect(again.back).toEqual([2]);
    expect(again.lines[1].gone).toBeUndefined();
  });
  it("사람이 정리한 새 요청 줄(닫음·넣음)은 그대로, 상품화 목록이 비면 빠짐을 판단하지 않음", () => {
    const lines = [line(3, "가니쉬 교체", { ext: "h3", skip: true, kept: true })];
    const r = markLines(lines, [{ content: "가니쉬 교체", hashId: "h3" }], [], "T");
    expect(r.lines[0]).toMatchObject({ skip: true, late: "T" });
    expect(r.minus).toEqual([]);
  });
});
