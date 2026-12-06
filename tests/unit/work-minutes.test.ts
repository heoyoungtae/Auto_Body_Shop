import { describe, expect, it } from "vitest";
import { workMinutes } from "@/modules/repair/work-rules";

const H = { on: true, start: "09:00", end: "18:00", breakStart: "12:00", breakEnd: "13:00" };
const kst = (s: string) => new Date(`${s}+09:00`);

describe("작업 시간: 업무 밖 시간은 빼고 잰다(대표 2026-12-06)", () => {
  it("같은 날 안: 휴게 뺌", () => {
    expect(workMinutes(kst("2026-12-07T10:00:00"), kst("2026-12-07T11:30:00"), H)).toBe(90);
    expect(workMinutes(kst("2026-12-07T11:00:00"), kst("2026-12-07T14:00:00"), H)).toBe(120);
  });
  it("퇴근 전에 못 끝내고 다음 날 끝냄: 밤은 뺌", () => {
    // 17:00~18:00(60) + 다음 날 09:00~10:00(60)
    expect(workMinutes(kst("2026-12-07T17:00:00"), kst("2026-12-08T10:00:00"), H)).toBe(120);
  });
  it("휴무일은 뺌", () => {
    const open = (iso: string) => iso !== "2026-12-08";
    expect(workMinutes(kst("2026-12-07T17:00:00"), kst("2026-12-09T10:00:00"), H, open)).toBe(120);
  });
  it("업무 시간 밖에서만 한 작업(특근)은 실제 걸린 시간", () => {
    expect(workMinutes(kst("2026-12-07T19:00:00"), kst("2026-12-07T20:30:00"), H)).toBe(90);
  });
  it("끄면 시작~끝 그대로", () => {
    expect(workMinutes(kst("2026-12-07T17:00:00"), kst("2026-12-08T10:00:00"), { ...H, on: false })).toBe(17 * 60);
  });
});
