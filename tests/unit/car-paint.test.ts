import { describe, expect, it } from "vitest";
import { inkOf, luminance, tireOf } from "@/modules/repair/car-paint";
import { carOf, viewDefsOf, BODY_TYPES } from "@/modules/repair/body-map";
import { ART_MASK } from "@/modules/repair/car-art-mask";

describe("차 그림 차 색 칠하기", () => {
  it("밝은 차는 차 색을 어둡게, 어두운 차는 밝게 한 선", () => {
    expect(inkOf("#FFFFFF")).toBe("#262626");
    expect(tireOf("#FFFFFF")).toBe("#C9CDD2");
    expect(tireOf("#1B1C1E")).toBe("#2B2E33");
    expect(inkOf("#BCBAB9")).toBe("#1C1C1C");
    expect(luminance(inkOf("#1B1C1E"))).toBeGreaterThan(0.5);
    expect(luminance(inkOf("#B3202A"))).toBeGreaterThan(luminance("#B3202A"));
  });
  it("차량 색 값의 첫 색만, 모양이 틀리면 없음", () => {
    expect(
      carOf({ model: "아반떼", colorHex: ["#bcbab9", "#000000"] }).color,
    ).toBe("#BCBAB9");
    expect(
      carOf({ model: "아반떼", colorHex: ["흰색"] }).color,
    ).toBeUndefined();
    expect(carOf({ model: "아반떼" }).color).toBeUndefined();
  });
  it("모든 차형의 옆·앞·뒤 선화에 유리 자리가 있다", () => {
    for (const b of Object.keys(BODY_TYPES) as (keyof typeof BODY_TYPES)[]) {
      for (const v of viewDefsOf(b)) {
        if (v.view === "top" || v.view === "frame") continue;
        const m = ART_MASK[v.art.img];
        expect(m, `${b} ${v.view} ${v.art.img}`).toBeTruthy();
        if (!/truck-rear/.test(v.art.img))
          expect(m.glass.length, v.art.img).toBeGreaterThan(10);
      }
    }
  });
});
