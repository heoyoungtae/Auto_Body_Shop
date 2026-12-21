// 임금 기준 두 가지(대표 2026-12-21): ① 연장 지시는 지시 끝보다 일찍 퇴근해도 지시 시간 전체 인정
// ② 토요일 근무는 따로 연장 지시가 없으면 기본급에 포함(연장 아님), 지난 토요일 연장(지시·신청)은 지움. 공정 작업시간은 그대로
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { getDoc } from "@/modules/approval/service";
import { DEFAULT_CALENDAR, weeklyOffOnly } from "@/modules/platform/business-days";
import { orderOvertime, satOtRetroTick } from "@/modules/staff/attendance";
import { dayStatus, docsOn, punchIn, punchOut, savePunchConfig, workerDays } from "@/modules/staff/punch";
import { payActual } from "@/modules/staff/punch-rules";
import { summarizeAttendance } from "@/modules/staff/payroll-rules";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { DEFAULT_WORK_HOURS } from "@/modules/repair/parts-task";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const pm = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const at = (hm: string, day = "2026-11-10") => new Date(`${day}T${hm}:00+09:00`);
const SHOP = "211.234.10.5";
const lunch = [{ from: 720, to: 780 }];
const dinner = [{ from: 1080, to: 1110 }];

describe("설정 처음 값", () => {
  it("토요일 = 기본급 포함, 연장 지시 = 지시 시간 전체", async () => {
    expect(DEFAULT_WORK_HOURS).toMatchObject({ offDayPay: "base", otOrderFull: true });
    expect((await loadPartsTask(db)).hours).toMatchObject({ offDayPay: "base", otOrderFull: true });
  });
});

describe("급여 계산", () => {
  it("토요일 기본급 포함: 지시 없는 출근은 0, 지시한 시간만 연장근로", () => {
    const sat = (day: string) => (day === "2026-11-07" ? { from: 540, to: 1020 } : null);
    const base = (day: string) => (weeklyOffOnly(DEFAULT_CALENDAR, day) ? null : { from: 540, to: 1080 });
    const satOff = (day: string) => !weeklyOffOnly(DEFAULT_CALENDAR, day);
    expect(summarizeAttendance([], "2026-11", DEFAULT_CALENDAR, sat, () => lunch, base, satOff)).toMatchObject({ holiday: 0, overtime: 0 });
    const order = { leaveKind: "overtime", fromDate: "2026-11-07", toDate: "2026-11-07", fromTime: "09:00", toTime: "13:00", days: 0, hours: 3, orderedBy: "x" };
    expect(summarizeAttendance([order], "2026-11", DEFAULT_CALENDAR, sat, () => lunch, base, satOff)).toMatchObject({ holiday: 0, overtime: 3 });
    // 일요일은 그대로 휴일근로
    const sun = (day: string) => (day === "2026-11-08" ? { from: 540, to: 1080 } : null);
    expect(summarizeAttendance([], "2026-11", DEFAULT_CALENDAR, sun, () => lunch, base, satOff)).toMatchObject({ holiday: 8 });
  });

  it("연장 지시: 일찍 퇴근해도 지시 끝까지(설정이 켜져 있을 때), 신청은 실제만", () => {
    const day = (d: string) => (d === "2026-11-10" ? { from: 540, to: 1170 } : null); // 19:30 퇴근
    const order = { leaveKind: "overtime", fromDate: "2026-11-10", toDate: "2026-11-10", fromTime: "18:30", toTime: "20:30", days: 0, hours: 2, orderedBy: "x" };
    expect(summarizeAttendance([order], "2026-11", DEFAULT_CALENDAR, day, () => dinner, undefined, undefined, true).overtime).toBe(2);
    expect(summarizeAttendance([order], "2026-11", DEFAULT_CALENDAR, day, () => dinner, undefined, undefined, false).overtime).toBe(1);
    const asked = { ...order, orderedBy: undefined };
    expect(summarizeAttendance([asked], "2026-11", DEFAULT_CALENDAR, day, () => dinner, undefined, undefined, true).overtime).toBe(1);
    // 출근하지 않은 날은 인정하지 않음
    expect(summarizeAttendance([order], "2026-11", DEFAULT_CALENDAR, () => null, () => dinner, undefined, undefined, true).overtime).toBe(0);
  });

  it("payActual: 지시 끝까지 퇴근을 늘려 본다", () => {
    expect(payActual({ from: 540, to: 1170 }, [{ fromTime: "18:30", toTime: "20:30", orderedBy: "x" }], true)).toEqual({ from: 540, to: 1230 });
    expect(payActual({ from: 540, to: 1170 }, [{ fromTime: "18:30", toTime: "20:30" }], true)).toEqual({ from: 540, to: 1170 });
    expect(payActual({ from: 540, to: 1170 }, [{ fromTime: "18:30", toTime: "20:30", orderedBy: "x" }], false)).toEqual({ from: 540, to: 1170 });
    expect(payActual(null, [{ fromTime: "18:30", toTime: "20:30", orderedBy: "x" }], true)).toBeNull();
  });
});

describe("내 출퇴근·공정 작업시간", () => {
  it("일찍 퇴근해도 지시 시간 전체 인정, 공정 작업시간은 실제 퇴근까지", async () => {
    await savePunchConfig(db, owner(), SHOP);
    await punchIn(db, tech(), SHOP, at("08:55"));
    await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-10", fromTime: "18:30", toTime: "20:30", reason: "차량 납기 맞추기" }, at("10:00"));
    await punchOut(db, tech(), SHOP, at("19:30"));
    expect((await dayStatus(db, ids.tech1, "2026-11-10", at("21:00"))).recognized).toBe(120);
    const w = await workerDays(db, ids.tech1, "2026-11-10", "2026-11-10");
    expect(w.get("2026-11-10")).toMatchObject({ to: 1170 });
  });
});

describe("지난 토요일 연장 지우기(소급)", () => {
  it("오늘 전 토요일 연장만 한 번 지운다", async () => {
    const sat = await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-07", fromTime: "09:00", toTime: "16:00", reason: "x" }, at("10:00"));
    const wd = await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-09", fromTime: "18:30", toTime: "20:00", reason: "x" }, at("10:00"));
    const next = await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-14", fromTime: "09:00", toTime: "13:00", reason: "x" }, at("10:00"));
    expect((await getDoc(db, sat.id)).status).toBe("confirmed");
    expect(await satOtRetroTick(db, at("10:05"))).toBe(1);
    const live = (await docsOn(db, [ids.tech1], "2026-11-01", "2026-11-30")).filter((r) => r.data.leaveKind === "overtime").map((r) => r.doc.id);
    expect(live).not.toContain(sat.id);
    expect(live).toContain(wd.id);
    expect(live).toContain(next.id);
    expect(await satOtRetroTick(db, at("10:06"))).toBe(0);
  });
});
