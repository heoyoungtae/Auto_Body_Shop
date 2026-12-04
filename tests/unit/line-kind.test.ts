import { describe, expect, it } from "vitest";
import { partLikeIssues, partLikeLines } from "@/modules/repair/line-kind";

describe("부품 같은 공임 줄(대표 2026-12-04)", () => {
  const items = [
    { id: "t", name: "테일램프(조수석)", tag: "fit" },
    { id: "m", name: "사이드미러 커버", tag: "any" },
    { id: "x", name: "A", tag: "any" },
  ];
  it("작업 낱말 없이 등록 품목 이름과 겹치는 공임·기타 줄만 잡는다", () => {
    const lines = [
      { id: "1", name: "테일램프", category: "etc" },
      { id: "2", name: "테일램프 탈부착", category: "detach" },
      { id: "3", name: "사이드미러 커버", category: "sheet" },
      { id: "4", name: "사이드미러 커버", category: "sheet", laborCode: "DET-mirror" },
      { id: "5", name: "테일램프", category: "part" },
      { id: "6", name: "앞범퍼 도장", category: "paint" },
    ];
    const m = partLikeLines(lines, items);
    expect([...m].map(([k, v]) => [k, v.id])).toEqual([
      ["1", "t"],
      ["3", "m"],
    ]);
    expect(partLikeIssues(lines, items)[0].msg).toContain("부품 줄로 바꾸기");
  });
});
