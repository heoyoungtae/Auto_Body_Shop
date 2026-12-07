import { describe, expect, it } from "vitest";
import { boardJam, levelOf, waitSince, waitText } from "@/modules/repair/board-jam";
import { DEFAULT_JAM } from "@/modules/repair/parts-task";

const T = (h: number) => new Date(Date.UTC(2026, 11, 7, h));
const cell = (id: string, process: string, part: string | null, s?: number, e?: number) => ({ id, process, part, startedAt: s == null ? null : T(s), endedAt: e == null ? null : T(e) });
const mins = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60000);

describe("작업 보드 정체 구간", () => {
  const car = {
    createdAt: T(0),
    cells: [
      cell("d1", "detach", "앞범퍼", 1, 2),
      cell("p1", "putty", "앞범퍼"),
      cell("a1", "assemble", "앞범퍼"),
      cell("d2", "detach", "차체"),
      cell("o1", "outsource", null),
    ],
  };
  it("앞 작업이 끝난 칸만 기다림, 그때부터 셈", () => {
    expect(waitSince(car, car.cells[1])).toEqual(T(2));
    expect(waitSince(car, car.cells[2])).toBeNull(); // 샌딩이 남음
    expect(waitSince(car, car.cells[3])).toEqual(T(0)); // 첫 작업은 지시서 만든 때부터
    expect(waitSince(car, car.cells[0])).toBeNull(); // 끝남
  });
  it("열마다 단계: 시간 또는 칸 수", () => {
    const { byTask, wait } = boardJam([car], ["detach", "putty", "assemble"], DEFAULT_JAM, T(5), mins);
    expect(wait.get("p1")).toBe(180);
    expect(byTask.putty).toEqual({ level: "warn", cells: 1, maxMin: 180 });
    expect(byTask.detach).toEqual({ level: "jam", cells: 1, maxMin: 300 });
    expect(byTask.assemble.level).toBe("ok");
  });
  it("칸 수 기준", () => {
    expect(levelOf(10, 3, DEFAULT_JAM)).toBe("warn");
    expect(levelOf(10, 5, DEFAULT_JAM)).toBe("jam");
    expect(levelOf(10, 5, { ...DEFAULT_JAM, jamCells: 0, warnCells: 0 })).toBe("ok");
  });
  it("시간 글", () => {
    expect(waitText(40)).toBe("40분");
    expect(waitText(120)).toBe("2시간");
    expect(waitText(95)).toBe("1시간 35분");
  });
});
