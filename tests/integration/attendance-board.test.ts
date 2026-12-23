// 전 직원 근태 한눈에(대표 2026-12-18): 날짜×직원 표 계산과 관리자 고치기(기록은 그대로, 정정 문서로 바로 승인)
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { approvalDoc, notification, staffProfile, workDay, workOrder, workStep } from "@/db/schema";
import { managerEditDay, removeLeave } from "@/modules/staff/attendance";
import { act } from "@/modules/approval/service";
import { attendanceBoard, boardWorked, cellPressTimes } from "@/modules/staff/attendance-board";
import { actualDays, workerDays } from "@/modules/staff/punch";
import { recognizedMinutes, recognizedSpan } from "@/modules/staff/punch-rules";
import { DEFAULT_WORK_HOURS, scheduledDay } from "@/modules/repair/parts-task";
import { seedShop, testDb } from "./db";
import { approvedRepair } from "./flow";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
  for (const id of [ids.tech1, ids.manager]) await db.insert(staffProfile).values({ userId: id, hiredOn: "2026-01-02" } as never).onConflictDoNothing();
});
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const pm = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+09:00`);
const NOW = at("2026-11-20", "10:00");

describe("휴일 출근(대표 2026-12-19)", () => {
  it("토요일 출근도 영업일처럼 09:00부터 세어 공정 칸 시간이 0이 아니다", async () => {
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-21", inAt: at("2026-11-21", "07:50"), outAt: at("2026-11-21", "15:00") });
    expect((await workerDays(db, ids.tech1, "2026-11-21", "2026-11-21")).get("2026-11-21")).toMatchObject({ from: 540, to: 900 });
  });
});

describe("근태 표", () => {
  it("휴게를 빼고 근무 시간을 세고, 기록 빠진 날·지각을 잡는다", async () => {
    expect(boardWorked({ from: 540, to: 1080 }, [{ from: 720, to: 780 }])).toBe(480);
    // 연장도 승인 구간 안의 휴게(저녁 18:00~18:30)를 뺀다: 18~20시 승인, 20시 퇴근 → 1시간 30분
    expect(recognizedMinutes({ fromTime: "18:00", toTime: "20:00" }, { from: 540, to: 1200 }, [{ from: 1080, to: 1110 }])).toBe(90);
    const S = { start: 540, end: 1080 };
    expect(recognizedSpan({ from: 530, to: 1080 }, S, true)).toEqual({ from: 540, to: 1080 }); // 이른 출근 뺌
    expect(recognizedSpan({ from: 480, to: 1080 }, S, true, [{ from: 480, to: 540 }])).toEqual({ from: 480, to: 1080 }); // 08시 시작 연장 승인
    expect(recognizedSpan({ from: 540, to: 1230 }, S, true)).toEqual({ from: 540, to: 1080 }); // 승인 없이 20:30까지 → 18:00까지만
    expect(recognizedSpan({ from: 540, to: 1230 }, S, true, [{ from: 1110, to: 1200 }])).toEqual({ from: 540, to: 1200 }); // 18:30~20:00 승인
    expect(recognizedSpan({ from: 480, to: 900 }, S, false)).toBeNull(); // 쉬는 날 신청 없이 일함
    expect(recognizedSpan({ from: 480, to: 900 }, S, false, [{ from: 540, to: 780 }])).toEqual({ from: 540, to: 780 });
    // 휴일 출근을 영업일처럼(대표 2026-12-19, 처음 값): 쉬는 날도 정해진 시간으로 본다
    expect(scheduledDay(false, DEFAULT_WORK_HOURS)).toBe(true);
    expect(scheduledDay(false, { holidayWork: "approved" })).toBe(false);
    expect(scheduledDay(true, { holidayWork: "approved" })).toBe(true);
    await db.insert(workDay).values([
      { userId: ids.tech1, day: "2026-11-16", inAt: at("2026-11-16", "09:20"), outAt: at("2026-11-16", "18:00") },
      { userId: ids.tech1, day: "2026-11-18", inAt: at("2026-11-18", "08:50"), outAt: at("2026-11-18", "18:10") },
    ]);
    const b = (await attendanceBoard(db, owner(), "2026-11-01", "2026-11-30", NOW))!;
    const r = b.rows.find((x) => x.id === ids.tech1)!;
    const c16 = r.cells[15];
    expect(c16).toMatchObject({ kind: "work", inText: "09:20", late: 20, lateOk: false });
    expect(r.cells[16]).toMatchObject({ kind: "miss", noshow: true }); // 17일(화) 근태 신청 없이 기록 없음 = 결근
    expect(r.sum.absent).toBe(2); // 17·19일
    expect(r.cells[13].kind).toBe("rest"); // 14일(토)
    expect(r.sum.days).toBe(2);
    // 일찍 와도 09:00부터, 점심 12~13시·저녁 18:00~18:30 중 있던 10분을 뺀다(대표 2026-12-18): 09:00~18:10 − 70분
    expect(r.cells[17]).toMatchObject({ inText: "08:50", work: 480 });
    expect(r.cells[17].otDay).toBe(false); // 승인 연장 없음 = 연장 해당일 아님(바탕색 없음)
    expect((await workerDays(db, ids.tech1, "2026-11-18", "2026-11-18")).get("2026-11-18")!.from).toBe(540); // 공정 칸 시간도 09:00부터
    expect(b.basis.hours).toMatchObject({ start: "09:00", end: "18:00", dinnerStart: "18:00", dinnerEnd: "18:30" });
    expect(b.basis.people.find((p) => p.id === ids.tech1)).toMatchObject({ start: "09:00", end: "18:00", lunch: "12:00~13:00", hasContract: false });
    const w = (await attendanceBoard(db, owner(), "2026-11-16", "2026-11-22", NOW))!; // 주 보기
    expect(w.days.map((d) => d.d)).toEqual([16, 17, 18, 19, 20, 21, 22]);
    expect(await attendanceBoard(db, tech(), "2026-11-01", "2026-11-30", NOW)).toBeNull(); // 기술자는 못 봄
  });

  it("관리자 고치기: 원래 기록은 그대로, 정정 문서가 바로 승인되어 표·계산에 들어가고 직원에게 알림", async () => {
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-18", inAt: at("2026-11-18", "08:50"), outAt: at("2026-11-18", "18:10") });
    await expect(managerEditDay(db, tech(), { userId: ids.tech1, day: "2026-11-18", leaveKind: "punch_fix", fromTime: "08:30", toTime: "18:00", reason: "x" }, NOW)).rejects.toThrow(/공장장·대표/);
    // 이미 찍힌 시각을 공장장이 바꾸면 대표 승인(대표 2026-12-18)
    const r = await managerEditDay(db, pm(), { userId: ids.tech1, day: "2026-11-18", leaveKind: "punch_fix", fromTime: "08:30", toTime: "19:00", reason: "현장 확인" }, NOW);
    expect(r).toMatchObject({ done: false, needOwner: true });
    await expect(act(db, r.doc.id, ids.manager, "approve", null, NOW)).rejects.toThrow();
    const ok = await act(db, r.doc.id, ids.owner, "approve", null, NOW);
    expect(ok.status).toBe("confirmed");
    // 안 찍힌 것(퇴근 없음·출퇴근 모두 없음)은 공장장이 바로 넣는다
    await db.insert(workDay).values({ userId: ids.tech1, day: "2026-11-19", inAt: at("2026-11-19", "08:55") });
    expect((await managerEditDay(db, pm(), { userId: ids.tech1, day: "2026-11-19", leaveKind: "punch_fix", fromTime: "08:55", toTime: "18:00", reason: "퇴근 못 찍음" }, NOW)).done).toBe(true);
    expect((await managerEditDay(db, pm(), { userId: ids.tech1, day: "2026-11-16", leaveKind: "punch_fix", fromTime: "09:00", toTime: "18:00", reason: "둘 다 못 찍음" }, NOW)).done).toBe(true);
    expect((await managerEditDay(db, pm(), { userId: ids.tech1, day: "2026-11-19", leaveKind: "punch_fix", fromTime: "08:55", toTime: "18:30", reason: "다시" }, NOW)).needOwner).toBe(true); // 넣은 값 바꾸기
    const a = (await actualDays(db, "2026-11-18", "2026-11-18", [ids.tech1])).get(`${ids.tech1}|2026-11-18`)!;
    expect(a).toMatchObject({ fixed: true, span: { from: 510, to: 1140 } });
    const [row] = await db.select().from(workDay).where(eq(workDay.userId, ids.tech1));
    expect(row.inAt.toISOString()).toBe(at("2026-11-18", "08:50").toISOString()); // 버튼 기록은 안 바뀜
    // 다시 고치면 나중 것이 이긴다
    await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-18", leaveKind: "punch_fix", fromTime: "08:40", toTime: "18:30", reason: "다시 확인" }, NOW);
    const a2 = (await actualDays(db, "2026-11-18", "2026-11-18", [ids.tech1])).get(`${ids.tech1}|2026-11-18`)!;
    expect(a2.span).toEqual({ from: 520, to: 1110 });
    const ns = await db.select().from(notification).where(eq(notification.userId, ids.tech1));
    expect(ns.some((n) => n.title.includes("근태 수정"))).toBe(true);
    // 지난 날 결근으로(대표는 공장장 단계도 대신 승인)
    const r2 = await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-17", leaveKind: "absent", fromTime: "", toTime: "", reason: "무단 결근" }, NOW);
    expect(r2.done).toBe(true);
    const b = (await attendanceBoard(db, owner(), "2026-11-01", "2026-11-30", NOW))!;
    expect(b.rows.find((x) => x.id === ids.tech1)!.cells[16]).toMatchObject({ kind: "leave", leaveKind: "absent" });
  });
});

describe("근태 신청 넣기·고치기·지우기(대표 2026-12-20)", () => {
  it("대표가 확정된 근태를 지우면 취소되고, 공장장이 지우면 대표 승인을 기다린다. 결재 중 문서는 반려", async () => {
    const r = await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-17", toDate: "2026-11-18", leaveKind: "annual", fromTime: "", toTime: "", reason: "연차" }, NOW);
    expect(r.done).toBe(true);
    await expect(removeLeave(db, tech(), r.doc.id, "잘못", NOW)).rejects.toThrow(/공장장·대표/);
    await expect(removeLeave(db, owner(), r.doc.id, " ", NOW)).rejects.toThrow(/사유/);
    const byPm = await removeLeave(db, pm(), r.doc.id, "잘못 넣음", NOW);
    expect(byPm).toMatchObject({ done: false, needOwner: true });
    await act(db, byPm.doc.id, ids.owner, "approve", null, NOW);
    const [gone] = await db.select().from(approvalDoc).where(eq(approvalDoc.id, r.doc.id));
    expect(gone.status).toBe("cancelled");
    // 이틀짜리를 고쳐 넣을 때 자기 자신과 겹친다고 막지 않는다(replaces)
    const r2 = await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-19", leaveKind: "annual", fromTime: "", toTime: "", reason: "연차" }, NOW);
    const r3 = await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-19", toDate: "2026-11-20", leaveKind: "annual", fromTime: "", toTime: "", reason: "연차 이틀", replaces: r2.doc.id }, NOW);
    expect(r3.done).toBe(true);
    expect((await removeLeave(db, owner(), r2.doc.id, "고침", NOW)).done).toBe(true);
    const b = (await attendanceBoard(db, owner(), "2026-11-01", "2026-11-30", NOW))!;
    const row = b.rows.find((x) => x.id === ids.tech1)!;
    expect(row.cells[16].kind).not.toBe("leave"); // 17일 연차 지움
    expect(row.cells[19]).toMatchObject({ kind: "leave", leaveKind: "annual" }); // 20일 새 연차
  });
});

describe("출퇴근·공정 칸 대비(대표 2026-12-20)", () => {
  it("그날 처음 시작·마지막 끝낸 시각을 사람별로 모은다(부품 칸·관제 자동 끝 빼고)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, at("2026-11-02", "09:00"));
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-0009", repairOrderId: roId, estimateId, status: "working", createdAt: at("2026-11-02", "09:00") }).returning();
    const c = (seq: number, process: string, s: string, e: string, extra = {}) => ({ workOrderId: wo.id, seq, process, startedAt: at("2026-11-18", s), startedBy: ids.tech1, endedAt: at("2026-11-18", e), endedBy: ids.tech1, ...extra });
    await db.insert(workStep).values([c(1, "sheet", "09:10", "11:00"), c(2, "paint", "13:00", "18:40"), c(3, "parts", "08:00", "20:00"), c(4, "paint", "10:00", "21:00", { rscAuto: true })]);
    const m = await cellPressTimes(db, "2026-11-18", "2026-11-18");
    expect(m.get(`${ids.tech1}|2026-11-18`)).toEqual({ first: 550, last: 1120 });
  });
});

describe("연장근무 취소 전결(대표 2026-12-23 \"대표 승인없이 전결처리\")", () => {
  it("공장장이 결재 화면에서 직원 연장을 취소하면 대표 승인 없이 바로 취소되고, 예전에 대표에게 간 취소 문서도 전결로 끝낸다", async () => {
    const { cancelOvertimeDirect, overtimeCancelDirectTick } = await import("@/modules/staff/attendance");
    const { requestCancel } = await import("@/modules/approval/service");
    const ot = () => managerEditDay(db, pm(), { userId: ids.tech1, day: "2026-11-18", leaveKind: "overtime", fromTime: "18:30", toTime: "20:30", reason: "납기" }, NOW);
    const a = await ot();
    expect(a.done).toBe(true);
    const c = (await cancelOvertimeDirect(db, pm(), a.doc.id, "입력 오류", NOW))!;
    expect(c.status).toBe("confirmed");
    expect((await db.select().from(approvalDoc).where(eq(approvalDoc.id, a.doc.id)))[0].status).toBe("cancelled");
    // 연장 아닌 문서는 원래대로(null)
    const ann = await managerEditDay(db, owner(), { userId: ids.tech1, day: "2026-11-19", leaveKind: "annual", fromTime: "", toTime: "", reason: "연차" }, NOW);
    expect(await cancelOvertimeDirect(db, pm(), ann.doc.id, "x", NOW)).toBeNull();
    // 예전 길: 공장장 이름으로 올라가 대표 승인 대기 → 1분 보고가 전결로 끝냄
    const b = await ot();
    const stuck = await requestCancel(db, b.doc.id, ids.manager, "입력 오류", NOW);
    expect(stuck.status).toBe("in_progress");
    expect(await overtimeCancelDirectTick(db, NOW)).toBe(1);
    expect((await db.select().from(approvalDoc).where(eq(approvalDoc.id, stuck.id)))[0].status).toBe("discarded");
    expect((await db.select().from(approvalDoc).where(eq(approvalDoc.id, b.doc.id)))[0].status).toBe("cancelled");
    expect(await overtimeCancelDirectTick(db, NOW)).toBe(0);
  });
});
