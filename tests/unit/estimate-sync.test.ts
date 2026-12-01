import { describe, expect, it } from "vitest";
import { diagnosisDiff, estimateRoles, type LineDraft } from "@/modules/repair/estimate-rules";

const base = { payer: "general" as const, partCode: null, qty: 1, unitWon: 0, laborMinutes: 0, laborWon: 0 };
const want = (damageId: string, category: LineDraft["category"], laborCode: string | null, name: string): LineDraft => ({ ...base, damageId, category, laborCode, name });
const line = (id: string, damageId: string | null, category: string, laborCode: string | null, name = id) => ({ id, damageId, category, laborCode, name });

describe("진단을 고친 뒤 견적 줄 맞추기", () => {
  it("판금→교환으로 바뀌면 판금 줄은 빼고 탈부착·부품 줄을 더하며, 도장 줄(단가 고친 것)은 그대로 둔다", () => {
    const lines = [line("a", "d1", "sheet", "SHT-door"), line("b", "d1", "paint", "PNT-door"), line("m", null, "etc", null, "손으로 넣은 청소")];
    const { remove, add } = diagnosisDiff(lines, [want("d1", "detach", "RR-door", "탈부착"), want("d1", "part", null, "도어 부품(앞문)"), want("d1", "paint", "PNT-door", "도장")], new Set(["d1"]));
    expect(remove.map((l) => l.id)).toEqual(["a"]);
    expect(add.map((l) => l.category)).toEqual(["detach", "part"]);
  });

  it("진단에서 지운 부위의 줄은 모두 빼고, 손으로 넣은 줄은 남긴다", () => {
    const lines = [line("a", "d1", "sheet", "SHT-door"), line("x", "d2", "etc", "MY-CODE"), line("m", null, "etc", null)];
    const { remove, add } = diagnosisDiff(lines, [want("d1", "sheet", "SHT-door", "판금")], new Set(["d1"]));
    expect(remove.map((l) => l.id)).toEqual(["x"]);
    expect(add).toEqual([]);
  });

  it("부품 줄은 이름을 고쳐도 같은 줄로 본다(다시 더하지 않음)", () => {
    const lines = [line("p", "d1", "part", null, "범퍼 커버 86511-AA000")];
    const { remove, add } = diagnosisDiff(lines, [want("d1", "part", null, "범퍼 부품(앞범퍼)")], new Set(["d1"]));
    expect(remove).toEqual([]);
    expect(add).toEqual([]);
  });

  it("진단 부위에 걸린 줄이라도 기준표 자동 코드가 아니면(손으로 고른 공임) 남긴다", () => {
    const lines = [line("k", "d1", "etc", "WASH")];
    expect(diagnosisDiff(lines, [want("d1", "sheet", "SHT-door", "판금")], new Set(["d1"])).remove).toEqual([]);
  });
});

describe("견적 칸 차수 구분", () => {
  it("보관된 차수는 archived, 승인 견적은 current, 승인 뒤 새 차수는 change", () => {
    expect(estimateRoles([{ id: "c", rev: 3, status: "draft" }, { id: "b", rev: 2, status: "accepted" }, { id: "a", rev: 1, status: "void" }])).toEqual({ c: "change", b: "current", a: "archived" });
  });
  it("승인 전이면 최근 차수가 current", () => {
    expect(estimateRoles([{ id: "b", rev: 2, status: "draft" }, { id: "a", rev: 1, status: "void" }])).toEqual({ b: "current", a: "archived" });
  });
});
