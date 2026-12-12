import { describe, expect, it } from "vitest";
import { tiltAngle, uprightTurn } from "@/modules/platform/upright";

describe("찍을 때 사진 바로 세우기", () => {
  it("휴대폰 자세를 기울기로 읽는다", () => {
    expect(tiltAngle(90, 0)).toBe(0); // 세로로 듦
    expect(tiltAngle(0, -90)).toBe(90); // 위쪽이 왼쪽으로 가게 눕힘
    expect(tiltAngle(0, 90)).toBe(270); // 위쪽이 오른쪽으로
    expect(tiltAngle(-90, 0)).toBe(180); // 거꾸로
    expect(tiltAngle(180, 80)).toBe(90); // 뒤로 젖혀 각도가 넘어가도 같은 자세
    expect(tiltAngle(5, 3)).toBeNull(); // 평평하게 눕힘
    expect(tiltAngle(null, null)).toBeNull();
  });
  it("화면이 안 돌았는데 가로로 들면 사진을 돌린다", () => {
    expect(uprightTurn(90, 0)).toBe(270); // 시계 반대로 90°
    expect(uprightTurn(270, 0)).toBe(90);
    expect(uprightTurn(90, 90)).toBe(0); // 화면도 돌았으면 그대로
    expect(uprightTurn(0, 0)).toBe(0);
    expect(uprightTurn(null, 0)).toBe(0); // 기울기를 모르면 그대로
  });
});
