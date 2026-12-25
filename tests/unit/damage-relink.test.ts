import { describe, expect, it } from "vitest";
import { canRelinkStatus, partsMoved } from "@/modules/repair/damage-relink";
import { DEFAULT_PARTS_TASK } from "@/modules/repair/parts-task";

describe("번호 잇기만 고치기(대표 2026-12-25)", () => {
  it("사이드실 좌우를 바꿔도 파츠(차체)는 그대로", () => {
    expect(partsMoved([{ name: "운전석 사이드실 판금,언더코팅" }, { name: "운전석 사이드실 도장" }], "r_sill", "l_sill", DEFAULT_PARTS_TASK)).toEqual([]);
  });
  it("차체 → 앞범퍼처럼 파츠가 바뀌면 그 줄을 돌려준다(막음)", () => {
    expect(partsMoved([{ name: "앞 도장" }], "hood", "f_bumper", DEFAULT_PARTS_TASK)).toEqual(["앞 도장"]);
  });
  it("견적·작업·검사 단계에서만", () => {
    expect(["estimating", "working", "inspecting"].every(canRelinkStatus)).toBe(true);
    expect(["checked", "delivered", "intake", "cancelled"].some(canRelinkStatus)).toBe(false);
  });
});
