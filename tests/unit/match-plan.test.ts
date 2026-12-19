import { describe, expect, it } from "vitest";
import { matchPlan } from "@/modules/repair/parts-task-store";

describe("계획 칸 맞대기", () => {
  it("규칙이 바뀌어 다른 파츠로 간 칸은 같은 줄·작업을 이미 끝낸 앱만 칸이 맡는다(372거3960 엠블럼 부품)", () => {
    const plan = {
      cells: [
        { part: "차체", rscPart: 1, process: "paint" as const, lineIds: ["p"], stdMinutes: 0 },
        { part: "차체", rscPart: 1, process: "parts" as const, lineIds: ["e1", "e2"], stdMinutes: 0 },
      ],
      partOfTask: new Map([[100, 1]]),
    };
    const done = new Date();
    const steps = [
      { id: "a", part: "차체", process: "paint", rscTaskId: 100, rscLocal: false, lineIds: ["p"] },
      { id: "b", part: "기타 부품", process: "parts", rscTaskId: null, rscLocal: true, lineIds: ["e1"], startedAt: done, endedAt: done },
    ];
    const m = matchPlan(plan, steps);
    expect(m.missing).toEqual([]);
    expect(m.stale).toEqual([]);
    // 시작 전이면 지금 규칙 파츠로 새로 만들고 옛 칸은 뺀다
    const fresh = matchPlan(plan, [steps[0], { ...steps[1], startedAt: null, endedAt: null }]);
    expect(fresh.missing.map((c) => `${c.part}|${c.process}`)).toEqual(["차체|parts"]);
    expect(fresh.stale.map((s) => s.id)).toEqual(["b"]);
  });
});
