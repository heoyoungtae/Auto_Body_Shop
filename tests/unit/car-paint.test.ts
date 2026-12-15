import { describe, expect, it } from "vitest";
import { bandOf, inkOf, luminance, tireOf } from "@/modules/repair/car-paint";
import { carOf, viewDefsOf, BODY_TYPES } from "@/modules/repair/body-map";
import { ART_MASK } from "@/modules/repair/car-art-mask";

describe("차 그림 차 색 칠하기", () => {
  it("차 밝기 3단계로 설정의 선 색", () => {
    expect(bandOf("#FFFFFF")).toBe("light");
    expect(bandOf("#F4F4F2")).toBe("light");
    expect(bandOf("#BCBAB9")).toBe("mid");
    expect(bandOf("#1B1C1E")).toBe("dark");
    expect(bandOf("#B3202A")).toBe("dark");
    expect(inkOf("#FFFFFF")).toBe("#262626");
    expect(
      inkOf("#1B1C1E", { light: "#000000", mid: "#111111", dark: "#ffffff" }),
    ).toBe("#ffffff");
    expect(luminance(inkOf("#1B1C1E"))).toBeGreaterThan(0.5);
    expect(tireOf("#FFFFFF")).toBe("#C9CDD2");
    expect(tireOf("#1B1C1E")).toBe("#2B2E33");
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
