import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { cellMinutes } from "@/modules/repair/cell-minutes";

const H = { on: true, start: "09:00", end: "18:00", breakStart: "12:00", breakEnd: "13:00" };
const at = (s: string) => new Date(`${s}+09:00`);

describe("공정 칸 시간 = 작업 시간(대표 2026-12-17)", () => {
  it("끝난 칸은 저장한 작업 시간, 없으면 시작~끝", async () => {
    const m = await cellMinutes({} as Db, [
      { id: "a", startedAt: at("2026-12-15T17:00:00"), endedAt: at("2026-12-16T10:00:00"), assignee: "u", actualMinutes: 120 },
      { id: "b", startedAt: at("2026-12-16T09:00:00"), endedAt: at("2026-12-16T09:30:00"), assignee: "u" },
      { id: "c", startedAt: null, endedAt: at("2026-12-16T09:30:00"), assignee: null },
    ], H, () => true);
    expect(m.get("a")).toBe(120);
    expect(m.get("b")).toBe(30);
    expect(m.has("c")).toBe(false);
  });
  it("담당 없는 작업 중 칸은 업무 시간만(밤·점심 뺌)", async () => {
    const m = await cellMinutes({} as Db, [{ id: "x", startedAt: at("2026-12-15T17:00:00"), endedAt: null, assignee: null }], H, () => true, at("2026-12-16T14:00:00"));
    // 15일 17~18시 60분 + 16일 9~12시 180분 + 13~14시 60분
    expect(m.get("x")).toBe(300);
  });
  it("부품 칸은 발주(시작)~입고(끝) 달력 시간 그대로(대표 2026-12-17)", async () => {
    const m = await cellMinutes({} as Db, [
      { id: "p1", process: "parts", startedAt: at("2026-12-15T17:00:00"), endedAt: at("2026-12-16T17:47:00"), assignee: "u", actualMinutes: 30 },
      { id: "p2", process: "parts", startedAt: at("2026-12-16T09:00:00"), endedAt: null, assignee: "u" },
    ], H, () => true, at("2026-12-16T15:00:00"));
    expect(m.get("p1")).toBe(24 * 60 + 47);
    expect(m.get("p2")).toBe(360);
  });
});

describe("초 단위 작업 시간(대표 2026-12-20)", () => {
  it("초 값이 저장된 분과 맞으면 초 단위, 아니면 분 그대로", async () => {
    const { exactMinutes } = await import("@/modules/repair/work-rules");
    expect(exactMinutes({ actualMinutes: 16, actualSeconds: 950 })).toBeCloseTo(950 / 60, 6); // 15분 50초
    expect(exactMinutes({ actualMinutes: 30, actualSeconds: 950 })).toBe(30); // 다른 곳에서 분만 바뀐 칸
    expect(exactMinutes({ actualMinutes: 12, actualSeconds: null })).toBe(12);
    expect(exactMinutes({ actualMinutes: null, actualSeconds: 950 })).toBeNull();
  });
});
