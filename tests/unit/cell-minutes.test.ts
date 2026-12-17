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
});
