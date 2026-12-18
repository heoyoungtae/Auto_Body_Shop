import { describe, expect, it } from "vitest";
import { erlangC, forecastWeeks, histogram, needPeople, regression, splitLabor, staffVerdict, stats, whatIf } from "@/modules/report/worktime-stats";

describe("작업시간 분석 도구(대표 2026-12-17)", () => {
  it("평균·중앙값·표준편차·사분위 튐", () => {
    const s = stats([10, 12, 11, 13, 9, 60])!;
    expect(s.n).toBe(6);
    expect(s.median).toBe(11.5);
    expect(Math.round(s.mean)).toBe(19);
    expect(s.outliers).toBe(1);
    expect(stats([])).toBeNull();
    expect(stats([5])!.sd).toBe(0);
  });
  it("분포 칸 합 = 건수, 정규분포 곡선 합 ≈ 건수", () => {
    const xs = Array.from({ length: 200 }, (_, i) => 60 + ((i * 37) % 41) - 20);
    const h = histogram(xs)!;
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(200);
    expect(h.normal.reduce((a, b) => a + b, 0)).toBeGreaterThan(150);
    expect(h.pos(h.edges[0])).toBe(0);
  });
  it("추세선과 예측", () => {
    const r = regression([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])!;
    expect(r.b).toBeCloseTo(2);
    expect(r.r).toBeCloseTo(1);
    const f = forecastWeeks([10, 10, 10, 10], 2);
    expect(f.values).toEqual([10, 10]);
    expect(forecastWeeks([], 3).values).toEqual([0, 0, 0]);
  });
  it("공임은 그 줄이 든 칸에 똑같이 나눈다", () => {
    const m = splitLabor([{ id: "a", lineIds: ["L1"] }, { id: "b", lineIds: ["L1", "L2"] }], new Map([["L1", 100], ["L2", 50]]));
    expect(m.get("a")).toBe(50);
    expect(m.get("b")).toBe(100);
  });
  it("인원 모의: 사람이 늘면 가동률·대기가 준다, 감당 못 하면 대기 없음(null)", () => {
    expect(erlangC(1, 0.5)).toBeCloseTo(0.5);
    expect(erlangC(2, 3)).toBeNull();
    const a = whatIf(3, 100, 40, 2);
    const b = whatIf(4, 100, 40, 2);
    expect(a.util!).toBeGreaterThan(b.util!);
    expect(a.waitH!).toBeGreaterThan(b.waitH!);
    expect(whatIf(2, 100, 40, 2).waitH).toBeNull();
    expect(needPeople(85, 40)).toBeCloseTo(2.5);
  });
  it("인력 판정", () => {
    expect(staffVerdict({ util: 90, waitMed: 5, backlogDays: 0 }).tone).toBe("danger");
    expect(staffVerdict({ util: 90, waitMed: 1, backlogDays: 0 }).tone).toBe("warn");
    expect(staffVerdict({ util: 50, waitMed: 0, backlogDays: 0 }).text).toMatch(/여유/);
    expect(staffVerdict({ util: null, waitMed: null, backlogDays: null }).tone).toBe("neutral");
  });
});
