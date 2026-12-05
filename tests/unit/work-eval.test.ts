// 작업 효율 평가(대표 2026-12-05): 이상 기록 빼기, 기준 시간 대비 속도, 다시 한 작업, 자료 부족, 배점·판정
import { describe, expect, it } from "vitest";
import { EVAL_DEFAULTS, evalIssues, evaluate, flagTasks, type EvTask } from "@/modules/staff/work-eval";

const T0 = Date.parse("2026-11-01T00:00:00Z");
let seq = 1;
const task = (worker: string | null, mins: number, o: Partial<EvTask> & { at?: number } = {}): EvTask => {
  const end = new Date(T0 + (o.at ?? seq * 3600_000));
  const id = seq++;
  return { id, vehicle: o.vehicle ?? id, plate: "12가3456", roId: null, part: o.part ?? 1, partName: o.partName ?? "앞범퍼", task: o.task ?? "탈착", start: o.start === undefined ? new Date(end.getTime() - mins * 60_000) : o.start, end, worker, auto: o.auto ?? false };
};

describe("작업 효율 평가", () => {
  it("이상 기록: 저절로 완료·시작 없음·너무 짧음/긺·몰아 누르기", () => {
    const at = 999 * 3600_000;
    const ts = [task(null, 30, { auto: true }), task("김", 30, { start: null }), task("김", 0.5), task("김", 60 * 11), ...[0, 10, 20, 30].map((s) => task("이", 20, { at: at + s * 1000 }))];
    const f = flagTasks(ts, EVAL_DEFAULTS);
    expect([...f.values()]).toEqual(["출고 때 저절로 완료", "시작 기록 없음", "1분 미만", "10시간 넘음", "몰아 누르기", "몰아 누르기", "몰아 누르기", "몰아 누르기"]);
  });

  it("빠른 사람이 속도 점수가 높고, 다시 한 작업이 있으면 품질이 깎이며, 적으면 자료 부족", () => {
    const o = { ...EVAL_DEFAULTS, minTasks: 10 };
    const fast = Array.from({ length: 12 }, () => task("김빠름", 20));
    const slow = Array.from({ length: 12 }, () => task("이느림", 40));
    // 이느림의 작업 하나를 같은 차·파츠에서 다시 함(김빠름이 나중에 다시)
    const redo = task("김빠름", 20, { vehicle: slow[0].vehicle, part: slow[0].part, task: slow[0].task });
    const few = Array.from({ length: 3 }, () => task("박적음", 30));
    const all = [...fast, ...slow, redo, ...few];
    const { rows } = evaluate(all, all, o);
    const by = Object.fromEntries(rows.map((r) => [r.worker, r]));
    expect(by["김빠름"].scores.speed!).toBeGreaterThan(by["이느림"].scores.speed!);
    expect(by["이느림"].redo).toBe(1);
    expect(by["이느림"].scores.quality!).toBeLessThan(100);
    expect(by["김빠름"].scores.quality).toBe(100);
    expect(by["박적음"].grade).toBe("자료 부족");
    expect(by["박적음"].total).toBeNull();
    expect(["A", "B", "C", "D"]).toContain(by["김빠름"].grade);
    expect(by["김빠름"].total!).toBeGreaterThan(by["이느림"].total!);
  });

  it("기준 점검: 배점 합 100, 판정 A > B > C", () => {
    expect(evalIssues(EVAL_DEFAULTS)).toEqual([]);
    expect(evalIssues({ ...EVAL_DEFAULTS, weights: { ...EVAL_DEFAULTS.weights, quality: 40 } })[0]).toMatch(/110점/);
    expect(evalIssues({ ...EVAL_DEFAULTS, grades: { A: 70, B: 80, C: 50 } }).join()).toMatch(/A > B > C/);
  });
});
