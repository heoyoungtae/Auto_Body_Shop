import { describe, expect, it } from "vitest";
import { sideText } from "@/modules/repair/side-words";
import { cellsIn, partsIn } from "@/modules/repair/damage-text";
import { partLabel, VIEW_LABEL } from "@/modules/repair/body-map";

describe("좌우 표기 = 운전석·조수석(대표 2026-12-03)", () => {
  it("부위 이름·면 이름은 운전석·조수석으로 보인다(부위 id 는 그대로)", () => {
    expect(partLabel("l_f_door")).toBe("운전석 앞도어");
    expect(partLabel("r_quarter")).toBe("조수석 뒤펜더(쿼터)");
    expect(partLabel("r_mirror")).toBe("조수석 사이드미러");
    expect(VIEW_LABEL.left).toBe("운전석 쪽 옆");
  });
  it("예전 견적 줄 이름도 보일 때 바뀐다", () => {
    expect(sideText("왼쪽 앞도어 판금")).toBe("운전석 앞도어 판금");
    expect(sideText("오른쪽 뒤펜더(쿼터) 도장")).toBe("조수석 뒤펜더(쿼터) 도장");
    expect(sideText("좌측 앞휀다 판금")).toBe("운전석 앞휀다 판금");
    expect(sideText("우 앞도어 도색")).toBe("조수석 앞도어 도색");
    expect(sideText("프론트 도어 LH")).toBe("프론트 도어 운전석");
    expect(sideText("헤드램프(R)")).toBe("헤드램프(조수석)");
    expect(sideText("앞범퍼(가운데 차 오른쪽) 긁힘")).toBe("앞범퍼(가운데 조수석 쪽) 긁힘");
    expect(sideText("왼쪽 A필러 판금")).toBe("운전석 A필러 판금");
  });
  it("좌우와 상관없는 말은 그대로", () => {
    for (const s of ["우레탄 범퍼", "좌석 시트 클리닝", "좌우 범퍼 도장", "앞범퍼 교환", "87650-RH1A00", ""]) expect(sideText(s)).toBe(s);
  });
  it("글 읽기는 좌·우·L·R·운전석·조수석 모두 알아듣는다", () => {
    for (const s of ["왼쪽 앞도어", "좌측 앞도어", "좌 앞도어", "운전석 앞도어", "운 앞도어", "LH 앞도어"]) expect(partsIn(s).parts, s).toEqual(["l_f_door"]);
    for (const s of ["오른쪽 앞도어", "우측 앞도어", "우 앞도어", "조수석 앞도어", "조 앞도어", "RH 앞도어"]) expect(partsIn(s).parts, s).toEqual(["r_f_door"]);
  });
  it("예전 칸 이름(오른쪽 앞·가운데 차 왼쪽)도 지금 칸 이름과 같게 읽는다", () => {
    expect(cellsIn("오른쪽 앞", "hood")).toEqual(cellsIn("조수석 쪽 앞", "hood"));
    expect(cellsIn("가운데 차 왼쪽", "r_bumper")).toEqual(cellsIn("가운데 운전석 쪽", "r_bumper"));
    expect(cellsIn("조수석 쪽 앞", "hood")).not.toBeNull();
  });
});
