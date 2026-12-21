import { describe, expect, it } from "vitest";
import { spDonePlan, spDoneTime } from "@/modules/repair/techbay-auto-out";

describe("상품화 완료 차 남은 칸 닫기(대표 2026-12-21 266소4055)", () => {
  it("완료 시각: 상품화 앱 완료 시각 → 밖 완료 시각 → 처음 본 시각", () => {
    expect(spDoneTime({ live: { status: "reception_completed", readAt: "2026-12-21T10:00:00Z" } })).toBeNull();
    expect(spDoneTime({ live: { status: "completed", doneAt: "2026-12-21 19:40:00", doneSeen: "2026-12-21T10:52:00Z" } })?.toISOString()).toBe("2026-12-21T10:40:00.000Z");
    expect(spDoneTime({ live: { status: "completed", readAt: "2026-12-21T10:52:48.045Z" }, outside: { completedAt: "2026-12-02 13:57:18" } })?.toISOString()).toBe("2026-12-02T04:57:18.000Z");
    expect(spDoneTime({ live: { status: "completed", readAt: "2026-12-21T10:52:48.045Z" } })?.toISOString()).toBe("2026-12-21T10:52:48.045Z");
  });
  it("관제 칸은 두고, 사람이 시작한 칸은 대신 끝냄·아니면 회사 처리", () => {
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
    );
    expect(plan.map((x) => x.id)).toEqual(["parts", "asm", "mine"]);
    expect(plan.find((x) => x.id === "parts")).toMatchObject({ startedAt: t0, endedAt: done, byPerson: false });
    expect(plan.find((x) => x.id === "asm")).toMatchObject({ startedAt: done, endedAt: done, byPerson: false });
    expect(plan.find((x) => x.id === "mine")).toMatchObject({ endedAt: done, byPerson: true });
  });
  it("관제 칸은 관제가 닫았을 때만 그 시각으로(출고 자동 완료 포함), 아직이면 기다림", () => {
    const done = new Date("2026-12-21T10:52:00Z");
    const out = new Date("2026-12-21T10:50:00Z");
    const t0 = new Date("2026-12-21T09:00:00Z");
    const plan = spDonePlan(
      [
        { id: "a", rscTaskId: 1, startedAt: t0, endedAt: null, assignee: "u1" },
        { id: "b", rscTaskId: 2, startedAt: null, endedAt: null, assignee: null },
        { id: "c", rscTaskId: 3, startedAt: null, endedAt: null, assignee: null },
      ],
      done,
      new Map([[1, out], [2, out]]),
    );
    expect(plan.map((x) => x.id)).toEqual(["a", "b"]);
    expect(plan[0]).toMatchObject({ startedAt: t0, endedAt: out, byPerson: true });
    expect(plan[1]).toMatchObject({ startedAt: out, endedAt: out, byPerson: false });
  });
});
