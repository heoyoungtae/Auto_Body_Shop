// 작업자용 견적표 관제 공정(대표 2026-12-07)
import { describe, expect, it } from "vitest";
import { rscReadable, sheetRsc, type SheetStep } from "@/modules/repair/sheet-rsc";

const st = (id: string, seq: number, part: string | null, process: string, lineRoots: string[], extra: Partial<SheetStep> = {}): SheetStep => ({ id, seq, part, process, lineRoots, endedAt: null, rscTaskId: 1, ...extra });

describe("작업자용 견적표 관제 공정", () => {
  const steps = [
    st("a1", 1, "앞범퍼", "detach", ["L1"]),
    st("b1", 2, "차체", "detach", ["L1", "L3"], { stat: "follow" }),
    st("a2", 3, "앞범퍼", "putty", ["L2"]),
    st("a3", 4, "앞범퍼", "paint", ["L2"], { endedAt: new Date() }),
    st("a4", 5, "앞범퍼", "assemble", ["L1"]),
    st("b2", 6, "차체", "assemble", ["L1", "L3"], { stat: "follow" }),
    st("c1", 7, "도어캐치", "detach", ["L3"]),
    st("c2", 8, "도어캐치", "paint", ["L4"]),
    st("x1", 9, null, "calibrate", ["Lzz"]),
    st("r1", 10, null, "rework", ["L1"]),
  ];
  const m = sheetRsc(
    [
      { key: "d1", seq: 1, roots: ["L1", "L2"] },
      { key: "d2", seq: 2, roots: ["L3", "L4"] },
      { key: "loose", seq: null, roots: [] },
    ],
    steps,
  );

  it("번호마다 파츠별 한 줄, 관제 이름·끝남·진행만", () => {
    const d1 = m.get("d1")!;
    expect(d1.groups.map((g) => g.part)).toEqual(["앞범퍼", "차체"]);
    expect(d1.groups[0].tasks.map((t) => `${t.done ? "✓" : "○"}${t.name}`)).toEqual(["○탈착", "○샌딩", "✓조색/도장", "○부착"]);
    expect(d1.groups[1].tasks).toEqual([
      { name: "탈착", done: false, tag: "진행만" },
      { name: "부착", done: false, tag: "진행만" },
    ]);
    expect(d1.sameAs).toEqual([]);
  });

  it("앞 번호에 적은 칸은 다시 적지 않고 '① 칸과 함께'", () => {
    const d2 = m.get("d2")!;
    expect(d2.groups.map((g) => g.part)).toEqual(["도어캐치"]);
    expect(d2.groups[0].tasks.map((t) => t.name)).toEqual(["탈착", "조색/도장"]);
    expect(d2.sameAs).toEqual([1]);
  });

  it("어느 번호에도 안 걸린 칸은 그 밖의 작업에, 재작업은 뺌", () => {
    expect(m.get("loose")!.groups).toEqual([{ part: null, tasks: [{ name: "센서·카메라 보정", done: false }] }]);
  });

  it("관제와 짝지은 칸이 없으면 읽지 못한 것", () => {
    expect(rscReadable([{ rscTaskId: null }])).toBe(false);
    expect(rscReadable(steps)).toBe(true);
  });
});
