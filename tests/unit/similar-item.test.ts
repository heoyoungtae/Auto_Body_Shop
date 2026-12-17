import { describe, expect, it } from "vitest";
import { similarItems } from "@/modules/purchase/similar-item";
import { DEFAULT_ALIASES } from "@/modules/repair/sub-alias";

const W = DEFAULT_ALIASES.words;
const items = [
  { id: "a", name: "캐스퍼 트렁크 마크", tag: "fit" as const },
  { id: "b", name: "K7 조수석 앞도어 가니시", tag: "fit" as const },
  { id: "c", name: "아반떼 트렁크 마크", tag: "other" as const },
  { id: "d", name: "범퍼 클립", tag: "any" as const },
  { id: "e", name: "앞범퍼", tag: "fit" as const },
];

describe("간편 등록 전 비슷한 이름 품목", () => {
  it("이 차종·범용 안에서 이름이 조금 다른 같은 부품을 찾는다", () => {
    expect(similarItems("트렁크 마크", items, W).map((x) => x.id)).toEqual(["a"]);
    expect(similarItems("K7 조수석 앞도어 가니쉬", items, W).map((x) => x.id)).toEqual(["b"]);
    expect(similarItems("범퍼클립", items, W).map((x) => x.id)).toEqual(["d"]);
  });
  it("다른 차종 품목·전혀 다른 이름은 내지 않는다", () => {
    expect(similarItems("아반떼 트렁크 마크", items, W).map((x) => x.id)).not.toContain("c");
    expect(similarItems("사이드미러 커버", items, W)).toEqual([]);
    expect(similarItems("앞", items, W)).toEqual([]);
  });
});
