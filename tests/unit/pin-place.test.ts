import { describe, expect, it } from "vitest";
import { type PinBox, placePins } from "@/modules/repair/pin-place";

const area: PinBox["area"] = [0, 0, 960, 440];
const circle = (x: number, y: number): PinBox => ({ x, y, hw: 13.5, hh: 13.5, area });
const pill = (x: number, y: number): PinBox => ({ x, y, hw: 25, hh: 13.5, area });
const overlaps = (boxes: PinBox[], at: { x: number; y: number }[]) =>
  at.some((a, i) => at.some((b, j) => j > i && Math.abs(a.x - b.x) < boxes[i].hw + boxes[j].hw && Math.abs(a.y - b.y) < boxes[i].hh + boxes[j].hh));

describe("차 그림 배지 자리", () => {
  it("안 겹치면 제자리 그대로", () => {
    expect(placePins([circle(100, 100), pill(200, 100)])).toEqual([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  });
  it("번호와 긴 '차체' 딱지가 겹치지 않는다", () => {
    const b = [circle(780, 320), pill(800, 325)];
    const at = placePins(b);
    expect(at[0]).toEqual({ x: 780, y: 320 });
    expect(overlaps(b, at)).toBe(false);
  });
  it("한자리에 여럿이어도, 가장자리여도 겹치지 않고 그림 안에 있다", () => {
    for (const [x, y] of [[480, 220], [950, 435], [5, 5]]) {
      const b = [circle(x, y), circle(x, y), pill(x, y), circle(x + 4, y), pill(x, y + 6)];
      const at = placePins(b);
      expect(overlaps(b, at)).toBe(false);
      at.slice(1).forEach((p, i) => {
        expect(p.x).toBeGreaterThanOrEqual(b[i + 1].hw);
        expect(p.x).toBeLessThanOrEqual(960 - b[i + 1].hw);
      });
    }
  });
});
