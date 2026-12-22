import { describe, expect, it } from "vitest";
import { outDoneTime, spDonePlan, spDoneTime } from "@/modules/repair/techbay-auto-out";

describe("상품화 완료 차 남은 칸 닫기(대표 2026-12-21 266소4055)", () => {
  it("완료 시각: 상품화 앱 완료 시각 → 밖 완료 시각 → 처음 본 시각", () => {
    expect(spDoneTime({ live: { status: "reception_completed", readAt: "2026-12-21T10:00:00Z" } })).toBeNull();
    expect(spDoneTime({ live: { status: "completed", doneAt: "2026-12-21 19:40:00", doneSeen: "2026-12-21T10:52:00Z" } })?.toISOString()).toBe("2026-12-21T10:40:00.000Z");
    expect(spDoneTime({ live: { status: "completed", readAt: "2026-12-21T10:52:48.045Z" }, outside: { completedAt: "2026-12-02 13:57:18" } })?.toISOString()).toBe("2026-12-02T04:57:18.000Z");
    expect(spDoneTime({ live: { status: "completed", readAt: "2026-12-21T10:52:48.045Z" } })?.toISOString()).toBe("2026-12-21T10:52:48.045Z");
  });
  it("관제 칸은 두고, 사람이 시작만 누른 칸은 시작 그대로·끝은 회사 계정, 아니면 회사 계정(대표 2026-12-22)", () => {
    const done = new Date("2026-12-21T10:52:00Z");
    const t0 = new Date("2026-12-20T23:37:00Z");
    const plan = spDonePlan(
      [
        { id: "rsc", rscTaskId: 5, startedAt: null, endedAt: null, assignee: null },
        { id: "parts", rscTaskId: null, startedAt: t0, endedAt: null, assignee: null },
        { id: "asm", rscTaskId: null, startedAt: null, endedAt: null, assignee: null },
        { id: "mine", rscTaskId: null, startedAt: t0, endedAt: null, assignee: "u1" },
        { id: "end", rscTaskId: null, startedAt: t0, endedAt: t0, assignee: "u1" },
      ],
      done,
      new Map(),
      () => null,
      "co",
    );
    expect(plan.map((x) => x.id)).toEqual(["parts", "asm", "mine"]);
    expect(plan.find((x) => x.id === "parts")).toMatchObject({ startedAt: t0, endedAt: done, how: "company", worker: "co", endedBy: "co" });
    expect(plan.find((x) => x.id === "asm")).toMatchObject({ startedAt: done, endedAt: done, how: "company", worker: "co" });
    expect(plan.find((x) => x.id === "mine")).toMatchObject({ startedAt: t0, endedAt: done, how: "ours", worker: "u1", endedBy: "co" });
  });
  it("관제 칸: 관제 값(작업자 있으면 그 사람), 관제 작업자 없으면 회사 처리, 아직 안 닫았으면 기다림", () => {
    const done = new Date("2026-12-21T10:52:00Z");
    const out = new Date("2026-12-21T10:50:00Z");
    const t0 = new Date("2026-12-21T09:00:00Z");
    const plan = spDonePlan(
      [
        { id: "a", rscTaskId: 1, startedAt: t0, endedAt: null, assignee: "u1" },
        { id: "b", rscTaskId: 2, startedAt: null, endedAt: null, assignee: null },
        { id: "c", rscTaskId: 3, startedAt: null, endedAt: null, assignee: null },
        { id: "d", rscTaskId: 4, startedAt: null, endedAt: null, assignee: null },
      ],
      done,
      new Map([
        [1, { at: out, start: null, worker: "김은주" }],
        [2, { at: out, start: null, worker: null }],
        [4, { at: out, start: t0, worker: "김은주" }],
      ]),
      (n) => (n === "김은주" ? "u-kim" : null),
      "co",
      out,
    );
    expect(plan.map((x) => x.id)).toEqual(["a", "b", "d"]);
    // 우리 앱에서 시작만 누른 칸: 시작·작업자 그대로, 끝 = 관제 완료 시각·관제 작업자
    expect(plan[0]).toMatchObject({ startedAt: t0, endedAt: out, how: "ours", worker: "u1", endedBy: "u-kim" });
    // 관제 출고 자동 완료(작업자 없음): 회사 계정, 관제 출고 시각으로 시작·끝
    expect(plan[1]).toMatchObject({ startedAt: out, endedAt: out, how: "company", worker: "co" });
    // 관제가 작업자 이름으로 끝냄: 관제 값
    expect(plan[2]).toMatchObject({ startedAt: t0, endedAt: out, how: "rsc", worker: "u-kim" });
  });

  it("앱에만 칸은 관제 출고 시각으로 시작·끝(상품화 완료보다 관제 출고를 먼저)", () => {
    const sp = new Date("2026-12-21T10:52:00Z");
    const out = new Date("2026-12-21T10:52:30Z");
    const plan = spDonePlan([{ id: "x", rscTaskId: null, startedAt: null, endedAt: null, assignee: null }], sp, new Map(), () => null, "co", out);
    expect(plan[0]).toMatchObject({ startedAt: out, endedAt: out, how: "company", worker: "co" });
  });

  it("끝난 때: 상품화 완료·관제 출고 중 먼저 본 것, 지시서보다 앞선 것은 안 씀(대표 2026-12-21 관제 출고 10초)", () => {
    const wo = new Date("2026-12-21T01:00:00Z");
    const sp = new Date("2026-12-21T10:52:48Z");
    const out = new Date("2026-12-21T10:53:20Z");
    expect(outDoneTime(null, out, wo)).toEqual(out);
    expect(outDoneTime(sp, out, wo)).toEqual(sp);
    expect(outDoneTime(null, null, wo)).toBeNull();
    // 재입고: 앞 수리의 상품화 완료는 새 지시서와 상관없음
    expect(outDoneTime(new Date("2026-12-20T00:00:00Z"), null, wo)).toBeNull();
    expect(outDoneTime(new Date("2026-12-20T00:00:00Z"), out, wo)).toEqual(out);
  });
});
