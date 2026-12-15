import { describe, expect, it } from "vitest";
import { basisMode, fillOnly, fixPlan } from "@/modules/partner/rsc-follow-rules";
import { rscLooksDone } from "@/modules/repair/tablet-rsc";

const now = new Date("2026-12-15T05:00:00Z");
const ago = (m: number) => new Date(now.getTime() - m * 60_000);
const empty = { startedAt: null, endedAt: null, assignee: null };

describe("우리 앱 기준 관제 맞추기(대표 2026-12-15)", () => {
  it("상품화 먼저 완료 = 빈 칸 채우기, 진행 중 = 관제 맞추기, 우리 공정만 끝 = 그대로, 끄면 예전처럼", () => {
    const on = { appBasis: true, fillDone: true };
    expect(basisMode(on, { spDone: true, woDone: false })).toBe("fill");
    expect(basisMode(on, { spDone: false, woDone: false })).toBe("fix");
    expect(basisMode(on, { spDone: false, woDone: true })).toBe("keep");
    expect(basisMode({ appBasis: true, fillDone: false }, { spDone: true, woDone: true })).toBe("keep");
    expect(basisMode({ appBasis: false, fillDone: true }, { spDone: false, woDone: false })).toBe("follow");
  });
  it("빈 칸만 채움", () => {
    expect(fillOnly(empty, { start: ago(60), end: ago(30) }, "u1")).toEqual({ startedAt: ago(60), startedBy: "u1", endedAt: ago(30), endedBy: "u1", assignee: "u1" });
    expect(fillOnly({ startedAt: ago(90), endedAt: ago(10), assignee: "u2" }, { start: ago(60), end: ago(30) }, "u1")).toEqual({});
  });
  it("관제에서만 끝·시작 → 취소, 다른 사람이 잡음 → 작업자 되돌림, 5분 안은 기다림", () => {
    const g = 5 * 60_000;
    expect(fixPlan(empty, { end: ago(30), start: ago(60), auto: false }, "u1", now, g)).toEqual({ kind: "cancelComplete", alsoStart: true });
    expect(fixPlan({ ...empty, startedAt: ago(70) }, { end: ago(30), auto: false }, "u1", now, g)).toEqual({ kind: "cancelComplete", alsoStart: false });
    expect(fixPlan(empty, { end: ago(2), auto: false }, "u1", now, g).kind).toBe("wait");
    expect(fixPlan(empty, { start: ago(30), auto: false }, "u1", now, g).kind).toBe("cancelStart");
    expect(fixPlan({ startedAt: ago(40), endedAt: null, assignee: "me" }, { start: ago(30), auto: false, follow: true }, "other", now, g).kind).toBe("reassign");
    expect(fixPlan({ startedAt: ago(40), endedAt: null, assignee: "me" }, { auto: false, reset: true }, null, now, g).kind).toBe("none");
    expect(fixPlan(empty, { end: ago(30), auto: true }, null, now, g).kind).toBe("none");
  });
  it("보낸 뒤 다시 읽어 확인", () => {
    expect(rscLooksDone({ claimed: true, workStartedAt: ago(1), completedAt: null }, "start")).toBe(true);
    expect(rscLooksDone({ workStartedAt: null, completedAt: null }, "finish")).toBe(false);
    expect(rscLooksDone({ workStartedAt: null, completedAt: null }, "unstart")).toBe(true);
    expect(rscLooksDone(undefined, "start")).toBe(false);
  });
});
