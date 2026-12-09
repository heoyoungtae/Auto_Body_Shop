// 견적 기준(설정 › 견적 기준): 부위 차례·같은 번호 안 차례 고르기(대표 2026-12-04)
import { describe, expect, it } from "vitest";
import { BODY_PARTS } from "@/modules/repair/body-map";
import { areaOf, catRankOf, damagesInPartOrder, DEFAULT_PART_ORDER, moveIn, moveTo, normBasis, normCatOrder, normPartOrder, sideOf } from "@/modules/repair/estimate-basis";
import { orderedLines } from "@/modules/repair/line-damage";

describe("견적 기준", () => {
  it("처음 부위 차례는 앱의 모든 부위를 한 번씩 담는다", () => {
    expect(new Set(DEFAULT_PART_ORDER).size).toBe(DEFAULT_PART_ORDER.length);
    expect([...DEFAULT_PART_ORDER].sort()).toEqual(BODY_PARTS.map((b) => b.id).sort());
    expect(DEFAULT_PART_ORDER.slice(0, 2)).toEqual(["f_bumper", "grille"]);
  });

  it("저장된 차례가 모자라거나 이상하면 고쳐 읽는다(모르는 부위·겹침은 빼고, 빠진 부위는 처음 차례 자리 근처에)", () => {
    const got = normPartOrder(["l_f_door", "nope", "l_f_door", "f_bumper"]);
    expect(got.length).toBe(BODY_PARTS.length);
    expect(got.slice(0, 1)).toEqual(["l_f_door"]);
    expect(got.indexOf("grille")).toBe(got.indexOf("f_bumper") + 1); // 앞범퍼 바로 뒤
    expect(normPartOrder(null)).toEqual(DEFAULT_PART_ORDER);
    expect(normCatOrder(["paint", "x", "paint"])).toEqual(["paint", "detach", "sheet", "spot", "part", "etc"]);
    expect(normBasis({}).catOrder[0]).toBe("detach");
  });

  it("좌우·묶음: 뒷범퍼(r_bumper)는 조수석이 아니라 뒤", () => {
    expect(sideOf("r_bumper")).toBe("하나");
    expect(areaOf("r_bumper")).toBe("rear");
    expect(sideOf("r_f_door")).toBe("조수석");
    expect(areaOf("l_a_pillar")).toBe("frontSide");
  });

  it("처음 차례: 앞에서 뒤로, 같은 자리면 운전석 먼저(대표 2026-12-04)", () => {
    const at = (p: string) => DEFAULT_PART_ORDER.indexOf(p);
    for (const [l, r] of [["l_headlamp", "r_headlamp"], ["l_f_fender", "r_f_fender"], ["l_f_door", "r_f_door"], ["l_quarter", "r_quarter"], ["l_taillamp", "r_taillamp"]]) expect(at(l) + 1).toBe(at(r));
    expect(at("f_bumper")).toBe(0);
    expect(at("r_f_fender")).toBeLessThan(at("l_f_door"));
    expect(at("r_r_door")).toBeLessThan(at("l_quarter"));
    // 겉 부위는 뒷범퍼로 끝나고, 안쪽 골격(2026-12-10)이 그 뒤에 앞에서 뒤로
    expect(at("r_bumper") + 1).toBe(at("radiator_support"));
    expect(DEFAULT_PART_ORDER.at(-1)).toBe("rear_panel");
  });

  it("진단 번호를 부위 차례로(같은 부위는 지금 번호 차례)", () => {
    const ds = [
      { id: "a", part: "l_f_door", seq: 1 },
      { id: "b", part: "f_bumper", seq: 2 },
      { id: "c", part: "f_bumper", seq: 3 },
    ];
    expect(damagesInPartOrder(ds).map((d) => d.id)).toEqual(["b", "c", "a"]);
    expect(damagesInPartOrder(ds, ["l_f_door", "f_bumper"]).map((d) => d.id)).toEqual(["a", "b", "c"]);
  });

  it("같은 번호 안 차례를 바꾸면 정렬이 따른다", () => {
    const lines = [
      { id: "p", seq: 1, damageId: "d", category: "paint" },
      { id: "s", seq: 2, damageId: "d", category: "sheet" },
      { id: "x", seq: 3, damageId: "d", category: "detach" },
    ];
    const ds = [{ id: "d", seq: 1 }];
    expect(orderedLines(lines, ds, true).map((l) => l.id)).toEqual(["x", "s", "p"]);
    expect(orderedLines(lines, ds, true, catRankOf(["paint", "sheet", "detach", "spot", "part", "etc"])).map((l) => l.id)).toEqual(["p", "s", "x"]);
  });

  it("자리 옮기기", () => {
    expect(moveIn(["a", "b", "c"], "c", "up")).toEqual(["a", "c", "b"]);
    expect(moveIn(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
    expect(moveTo(["a", "b", "c"], "c", 1)).toEqual(["c", "a", "b"]);
  });
});
