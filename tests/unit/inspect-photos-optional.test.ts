import { describe, expect, it } from "vitest";
import { itemsFor, judge } from "@/modules/repair/inspect-rules";
import { defaultPolicy } from "@/modules/platform/policy";

// 최종 검사 작업 후 사진은 선택(대표 2026-12-02): 정책값 0이면 묻지 않고, 1 이상이면 그 장수가 필요
describe("작업 후 사진", () => {
  const procs = ["detach", "assemble"];
  const lim = { gapMm: 1, filmMin: 80, filmMax: 300 };
  it("처음 값은 0(선택)", () => {
    expect(defaultPolicy()["inspect.after_photos"]).toBe(0);
  });
  it("0이면 사진 없이 합격", () => {
    const passed = itemsFor(procs, false, true).map((i) => i.key);
    expect(passed).not.toContain("photos");
    expect(judge(procs, { passed, gapMm: 0.5, filmUm: [], failNote: "" }, 0, { ...lim, photos: 0 }).pass).toBe(true);
  });
  it("1 이상으로 올리면 그 장수가 필요", () => {
    const passed = itemsFor(procs).map((i) => i.key);
    const r = judge(procs, { passed, gapMm: 0.5, filmUm: [], failNote: "" }, 2, { ...lim, photos: 4 });
    expect(r.fails.map((f) => f.key)).toEqual(["photos"]);
    expect(judge(procs, { passed, gapMm: 0.5, filmUm: [], failNote: "" }, 4, { ...lim, photos: 4 }).pass).toBe(true);
  });
});
