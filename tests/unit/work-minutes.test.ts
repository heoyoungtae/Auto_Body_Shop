import { describe, expect, it } from "vitest";
import { attendanceMinutes, workMinutes } from "@/modules/repair/work-rules";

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

describe("작업 시간: 작업자 출퇴근으로 잰다(대표 2026-12-06)", () => {
  const m = (h: number, mm = 0) => h * 60 + mm;
  it("일찍 퇴근한 날은 퇴근까지만, 다음 날은 출근부터", () => {
    const days = new Map([
      ["2026-12-07", { from: m(8, 30), to: m(16) }],
      ["2026-12-08", { from: m(8), to: null }],
    ]);
    // 15:00~16:00(60) + 다음 날 08:00~10:00(120)
    expect(attendanceMinutes(kst("2026-12-07T15:00:00"), kst("2026-12-08T10:00:00"), H, (d) => days.get(d))).toBe(180);
  });
  it("연장 근무(퇴근 늦게)는 센다, 계약서 휴게로 뺀다", () => {
    const days = new Map([["2026-12-07", { from: m(9), to: m(20), brk: { from: m(12, 30), to: m(13, 30) } }]]);
    // 12:00~20:00 = 480 - 휴게 60
    expect(attendanceMinutes(kst("2026-12-07T12:00:00"), kst("2026-12-07T20:00:00"), H, (d) => days.get(d))).toBe(420);
  });
  it("출퇴근 기록 없는 날은 설정 업무 시간, 휴무일은 뺌", () => {
    const days = new Map([["2026-12-09", { from: m(9), to: null }]]);
    const open = (iso: string) => iso !== "2026-12-08";
    // 07일 17:00~18:00(60, 기록 없음) + 08일 휴무 + 09일 09:00~10:00(60)
    expect(attendanceMinutes(kst("2026-12-07T17:00:00"), kst("2026-12-09T10:00:00"), H, (d) => days.get(d), open)).toBe(120);
  });
  it("퇴근 안 찍은 지난날은 설정 업무 끝까지", () => {
    const days = new Map([["2026-12-07", { from: m(9), to: null }], ["2026-12-08", { from: m(9), to: null }]]);
    expect(attendanceMinutes(kst("2026-12-07T17:00:00"), kst("2026-12-08T10:00:00"), H, (d) => days.get(d))).toBe(120);
  });
  it("자정 넘긴 근무", () => {
    const days = new Map([["2026-12-07", { from: m(9), to: m(25) }]]);
    // 23:00~01:00
    expect(attendanceMinutes(kst("2026-12-07T23:00:00"), kst("2026-12-08T01:00:00"), H, (d) => days.get(d))).toBe(120);
  });
  it("퇴근 뒤에만 한 작업은 설정 방식으로", () => {
    const days = new Map([["2026-12-07", { from: m(9), to: m(18) }]]);
    expect(attendanceMinutes(kst("2026-12-07T19:00:00"), kst("2026-12-07T20:00:00"), H, (d) => days.get(d))).toBe(60);
  });
});

describe("휴게 여러 개·겹친 칸 나누기(대표 2026-12-17)", async () => {
  const { attendanceMinutes, breaksOf, sharedMinutes } = await import("@/modules/repair/work-rules");
  const H2 = { on: true, start: "09:00", end: "18:00", breakStart: "12:00", breakEnd: "13:00", amStart: "", amEnd: "", pmStart: "15:00", pmEnd: "15:10", dinnerStart: "18:00", dinnerEnd: "18:30" };
  const k = (s: string) => new Date(`${s}+09:00`);
  it("점심·오후 휴게·저녁(연장 때만)을 뺀다", () => {
    expect(breaksOf(H2)).toHaveLength(3);
    // 9시 출근 20시 퇴근: 11시간 − 점심 60 − 오후 10 − 저녁 30
    const day = () => ({ from: 9 * 60, to: 20 * 60 });
    expect(attendanceMinutes(k("2026-12-16T09:00:00"), k("2026-12-16T20:00:00"), H2, day)).toBe(660 - 100);
    // 18시 퇴근이면 저녁은 안 빠짐
    const d18 = () => ({ from: 9 * 60, to: 18 * 60 });
    expect(attendanceMinutes(k("2026-12-16T09:00:00"), k("2026-12-16T18:00:00"), H2, d18)).toBe(540 - 70);
  });
  it("한 사람이 겹쳐 한 칸은 겹친 동안을 표준 비율로 나눠 합이 실제 시간을 넘지 않는다", () => {
    const now = k("2026-12-16T11:00:00");
    const wallMin = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60000);
    // A: 9~11, B: 10~11(같은 표준) → A = 60 + 30, B = 30
    const m = sharedMinutes(
      [
        { id: "A", start: k("2026-12-16T09:00:00"), end: null, std: 30 },
        { id: "B", start: k("2026-12-16T10:00:00"), end: null, std: 30 },
      ],
      ["A", "B"],
      now,
      wallMin,
      () => 0,
    );
    expect(m.get("A")).toBe(90);
    expect(m.get("B")).toBe(30);
    // 이미 끝난 다른 칸 C(9~10, 표준 60)와 겹친 A의 앞 1시간은 A:C = 30:60 → 20분
    const m2 = sharedMinutes(
      [
        { id: "A", start: k("2026-12-16T09:00:00"), end: null, std: 30 },
        { id: "C", start: k("2026-12-16T09:00:00"), end: k("2026-12-16T10:00:00"), std: 60 },
      ],
      ["A"],
      now,
      wallMin,
      () => 0,
    );
    expect(m2.get("A")).toBe(80);
  });
});
