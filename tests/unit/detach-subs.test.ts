// 손상 부위도 세부 부위 괄호(대표 2026-12-17)
import { describe, expect, it } from "vitest";
import { methodSplit, perSubText, subTarget, subsByDamage } from "@/modules/repair/detach-subs";
import { workOfLine } from "@/modules/repair/works";

const L = (damageId: string, category: string, laborCode: string, name: string) => ({ damageId, category, laborCode, name });

describe("세부 부위 읽기", () => {
  it("줄 이름에서 부위·좌우·작업 낱말을 뺀 나머지", () => {
    expect(subTarget("조수석 앞도어 캐치/트림/미러 탈부착", "r_f_door")).toBe("캐치/트림/미러");
    expect(subTarget("조수석 헤드램프 탈부착·재조립", "r_f_fender")).toBe("헤드램프");
    expect(subTarget("리어램프(양쪽) 탈부착·재조립", "r_bumper")).toBe("리어램프 양쪽");
  });
  it("부위 자체 줄·다른 이름(우휀다)은 빈 글", () => {
    expect(subTarget("조수석 앞도어 도장", "r_f_door")).toBe("");
    expect(subTarget("뒷범퍼 탈부착·재조립", "r_bumper")).toBe("");
    expect(subTarget("우휀다 판금", "r_f_fender")).toBe("");
    expect(subTarget("앞범퍼(가니시) 도장", "f_bumper", "가니시")).toBe("");
  });
  it("세부 부위에만 하는 작업만 괄호 대상, 부위 통째 작업은 빠짐", () => {
    const m = subsByDamage(
      [{ id: "a", part: "r_f_door" }, { id: "b", part: "r_bumper" }, { id: "c", part: "r_sill" }],
      [
        L("a", "detach", "SET-catch-trim-mirror", "조수석 앞도어 캐치/트림/미러 탈부착"),
        L("a", "sheet", "SHT-door", "조수석 앞도어 판금"),
        L("a", "paint", "PNT-door", "조수석 앞도어 도장"),
        L("b", "detach", "RI-bumper", "뒷범퍼 탈부착·재조립"),
        L("b", "detach", "RI-taillamp", "리어램프(양쪽) 탈부착·재조립"),
        L("c", "paint", "PNT-sill", "조수석 사이드실 도장"),
      ],
    );
    expect(m.get("a")).toEqual({ subs: ["캐치/트림/미러"], subOnly: ["detach"], onSub: ["detach"], perSub: [["detach"]] });
    expect(m.get("b")).toEqual({ subs: ["리어램프 양쪽"], subOnly: [], onSub: ["detach"], perSub: [["detach"]] });
    expect(m.has("c")).toBe(false);
  });
});

describe("작업장 견적 항목 창의 수리 방법(견적) 규칙(대표 2026-12-17)", () => {
  it("부위 작업·(세부 부위 작업): 뒷도어 캐치/트림 탈부착, 뒤펜더 도장하려고 리어램프 탈부착", () => {
    const ds = [
      { id: "a", part: "f_bumper" },
      { id: "b", part: "r_r_door" },
      { id: "c", part: "l_quarter" },
    ];
    const lines = [
      { damageId: "a", category: "detach", name: "앞범퍼 탈부착", laborCode: "RI-bumper" },
      { damageId: "a", category: "paint", name: "앞범퍼 도장", laborCode: "PNT-bumper" },
      { damageId: "b", category: "detach", name: "조수석 뒷도어 캐치/트림 탈부착", laborCode: "SET-catch-trim" },
      { damageId: "b", category: "sheet", name: "조수석 뒷도어 판금", laborCode: "SHT-door" },
      { damageId: "b", category: "paint", name: "조수석 뒷도어 도장", laborCode: "PNT-door" },
      { damageId: "c", category: "detach", name: "리어램프(양쪽) 탈부착·재조립", laborCode: "RI-taillamp" },
      { damageId: "c", category: "sheet", name: "운전석 뒤펜더 판금", laborCode: "SHT-quarter" },
      { damageId: "c", category: "paint", name: "운전석 뒤펜더(쿼터) 도장", laborCode: "PNT-quarter" },
    ];
    const m = subsByDamage(ds, lines);
    expect(m.has("a")).toBe(false);
    expect(methodSplit(["detach", "paint"], m.get("a"))).toEqual({ main: ["detach", "paint"], bit: [] });
    expect(methodSplit(["detach", "sheet", "paint"], m.get("b"))).toEqual({ main: ["sheet", "paint"], bit: ["detach"] });
    expect(methodSplit(["detach", "sheet", "paint"], m.get("c"))).toEqual({ main: ["sheet", "paint"], bit: ["detach"] });
  });
});

describe("ES-2612-0248·0233 (대표 2026-12-17)", () => {
  it("줄 앞 차 이름은 세부 부위가 아님", () => {
    const car = ["테슬라", "모델 3 1세대", null, "테슬라 모델 3 1세대"];
    expect(subTarget("테슬라 모델 3 1세대 트렁크 테슬라 마크", "trunk", null, car)).toBe("테슬라 마크");
    expect(subTarget("테슬라 모델 3 1세대 듀얼 모터 엠블럼", "trunk", null, car)).toBe("듀얼 모터 엠블럼");
    expect(subTarget("트렁크 테일램프 탈부착", "trunk", null, car)).toBe("테일램프");
    expect(subTarget("GV80 FL JX1 앞범퍼 하단 중앙 크롬몰딩", "f_bumper", "스키드플레이트", ["제네시스", "GV80"])).toBe("하단 중앙 크롬몰딩");
  });
  it("이름이 탈부착이면 구분이 범퍼 오버홀이어도 탈부착", () => {
    expect(workOfLine({ category: "bumper", laborCode: null, name: "앞범퍼 탈부착" })).toBe("detach");
    expect(workOfLine({ category: "etc", laborCode: "", name: "운전석 사이드미러,트림 탈부착" })).toBe("detach");
    expect(workOfLine({ category: "detach", laborCode: "RR-bumper", name: "앞범퍼 탈부착(교환)" })).toBe(null);
    expect(workOfLine({ category: "part", laborCode: null, name: "탈부착 클립" })).toBe("replace");
  });
});

describe("괄호 안 세부 부위마다 하나(대표 2026-12-17 '세 개면 세 개로')", () => {
  it("테일램프·테슬라 마크·듀얼 모터 엠블럼 → 탈부착·교환·교환", () => {
    const m = subsByDamage(
      [{ id: "t", part: "trunk" }],
      [
        L("t", "detach", "RI-taillamp", "트렁크 테일램프 탈부착"),
        L("t", "paint", "PNT-trunk", "트렁크·테일게이트 도장"),
        L("t", "part", "", "테슬라 모델 3 1세대 트렁크 테슬라 마크"),
        L("t", "part", "", "테슬라 모델 3 1세대 듀얼 모터 엠블럼"),
      ],
      ["테슬라 모델 3 1세대"],
    );
    const info = m.get("t")!;
    expect(info.subs).toEqual(["테일램프", "테슬라 마크", "듀얼 모터 엠블럼"]);
    expect(perSubText(info.perSub, (w) => ({ detach: "탈부착", replace: "교환" })[w as string] ?? w)).toBe("탈부착·교환·교환");
  });
});
