// 출퇴근 기록과 연장근무 인정(사용자 결정 2026-11-11): 공업사 인터넷에서만 버튼, 승인 ∩ 실제만 인정,
// 승인 없는 초과는 사후 신청, 공장장 지시 + 직원 동의, 출퇴근 정정, 급여 반영
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notification } from "@/db/schema";
import { act, createDraft, getDoc } from "@/modules/approval/service";
import { DEFAULT_CALENDAR } from "@/modules/platform/business-days";
import { answerOrder, approveWaitingOrders, orderOvertime, pendingOrders, requestLeave } from "@/modules/staff/attendance";
import { actualDays, dayStatus, loadPunchConfig, missingDays, noteTvIp, punchIn, punchOut, punchTodos, resetPunchCaches, savePunchConfig } from "@/modules/staff/punch";
import { ipAllowed, recognizedMinutes, unapprovedMinutes, v6Prefix64, validIpRule } from "@/modules/staff/punch-rules";
import { summarizeAttendance } from "@/modules/staff/payroll-rules";
import { loadPartsTask, savePartsTask } from "@/modules/repair/parts-task-store";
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
/** 2026-11-10(화) 서울 시각 */
const at = (hm: string, day = "2026-11-10") => new Date(`${day}T${hm}:00+09:00`);
const SHOP = "211.234.10.5";

describe("출퇴근 규칙", () => {
  it("IPv6 앞 64비트", () => {
    expect(v6Prefix64("2001:db8:aa:bb::1")).toBe("2001:db8:aa:bb");
    expect(v6Prefix64("2001:0db8:00aa:00bb:1:2:3:4")).toBe("2001:db8:aa:bb");
    expect(v6Prefix64("::1")).toBe("0:0:0:0");
    expect(v6Prefix64("211.234.10.5")).toBeNull();
  });
  it("인터넷 주소: 하나·대역·IPv6, 형식 검사", () => {
    expect(ipAllowed("211.234.10.5", ["211.234.10.5"])).toBe(true);
    expect(ipAllowed("::ffff:211.234.10.77", ["211.234.10.0/24"])).toBe(true);
    expect(ipAllowed("211.234.11.1", ["211.234.10.0/24"])).toBe(false);
    expect(ipAllowed(null, ["211.234.10.5"])).toBe(false);
    expect(validIpRule("211.234.10.0/24")).toBe(true);
    expect(validIpRule("2001:db8::1")).toBe(true);
    expect(validIpRule("집")).toBe(false);
  });
  it("인정 시간은 승인 ∩ 실제(분 단위), 승인 없는 시간은 정해진 퇴근 뒤 승인 밖", () => {
    expect(recognizedMinutes({ fromTime: "18:00", toTime: "20:00" }, { from: 540, to: 1150 })).toBe(70); // 19:10 퇴근
    expect(recognizedMinutes({ fromTime: "18:00", toTime: "20:00" }, null)).toBe(0);
    expect(unapprovedMinutes({ from: 540, to: 1260 }, 1080, true, [{ from: 1080, to: 1200 }])).toBe(60); // 21:00 퇴근, 승인 20:00까지
    expect(unapprovedMinutes({ from: 600, to: 840 }, 1080, false, [])).toBe(240); // 쉬는 날 10~14시
    const a = summarizeAttendance([{ leaveKind: "overtime", fromDate: "2026-11-10", toDate: "2026-11-10", fromTime: "18:00", toTime: "23:00", days: 0, hours: 5 }], "2026-11", DEFAULT_CALENDAR, () => ({ from: 540, to: 1350 }));
    expect(a).toMatchObject({ overtime: 4.5, night: 0.5, otApproved: 5 }); // 22:30 퇴근
  });
});

describe("출근·퇴근", () => {
  it("공업사 인터넷에서만 누르고, 늦은 출근·승인 없는 연장을 잡아 사후 신청으로 이어 준다", async () => {
    await expect(savePunchConfig(db, tech(), SHOP)).rejects.toThrow(/대표/);
    await expect(savePunchConfig(db, owner(), "집 와이파이")).rejects.toThrow(/형식/);
    await savePunchConfig(db, owner(), SHOP);
    await expect(punchIn(db, tech(), "1.2.3.4", at("09:05"))).rejects.toThrow(/공업사 인터넷/);
    const st = await punchIn(db, tech(), SHOP, at("09:12"));
    expect(st).toMatchObject({ inText: "09:12", late: 12, open: true, schedule: { start: "09:00", end: "18:00", fromContract: false } });
    await expect(punchIn(db, tech(), SHOP, at("09:30"))).rejects.toThrow(/이미/);
    expect((await punchTodos(db, tech(), at("10:00"))).map((t) => t.key)).toContain("punch-late");
    // 지각 신고를 올리면 더 묻지 않는다
    await requestLeave(db, tech(), { leaveKind: "late", fromDate: "2026-11-10", toDate: "", fromTime: "09:00", toTime: "09:12", reason: "차 막힘" }, at("10:00"));
    expect((await dayStatus(db, ids.tech1, "2026-11-10", at("10:00"))).late).toBe(0);

    // 승인 18:00~19:00, 실제 퇴근 20:10 → 인정 30분(저녁 휴게 18:00~18:30 뺌), 승인 없음 70분(> 30분) → 공장장 알림, 사후 신청 칸
    const ot = await requestLeave(db, tech(), { leaveKind: "overtime", fromDate: "2026-11-10", toDate: "", fromTime: "18:00", toTime: "19:00", reason: "출고" }, at("11:00"));
    await act(db, ot.id, ids.manager, "approve", null, at("11:10"));
    const out = await punchOut(db, tech(), SHOP, at("20:10"));
    expect(out).toMatchObject({ outText: "20:10", recognized: 30, unapproved: 70, overstay: true, afterFrom: "19:00", afterTo: "20:10" });
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.manager));
    expect(notes.some((n) => n.title.includes("승인 없이 늦게 남음"))).toBe(true);
    await expect(punchOut(db, tech(), SHOP, at("20:20"))).rejects.toThrow(/이미/);
    // 사후 신청: '사후' 표시. 공장장이 반려(불인정)하면 수당에 안 들어간다
    const after = await requestLeave(db, tech(), { leaveKind: "overtime", fromDate: "2026-11-10", toDate: "", fromTime: out.afterFrom, toTime: out.afterTo!, reason: "도장 마무리" }, at("20:15"));
    expect(after.data).toMatchObject({ after: true, hours: 1.17 });
    expect(after.title).toContain("사후");
    expect((await dayStatus(db, ids.tech1, "2026-11-10", at("20:20"))).overstay).toBe(false); // 결재 중이면 묻지 않음
    await act(db, after.id, ids.manager, "approve", null, at("20:30"));
    expect((await dayStatus(db, ids.tech1, "2026-11-10", at("20:40"))).recognized).toBe(100); // 30분 + 70분(저녁 휴게는 한 번만 뺌)
  });

  it("쉬는 날 출근은 설정대로(처음 값 영업일처럼, '승인만'이면 승인 없을 때 표시), 빠진 날은 앱 기록 시각으로 정정을 권한다", async () => {
    await punchIn(db, tech(), null, at("09:00", "2026-11-09")); // 주소 미등록이면 어디서나
    const sat = await punchIn(db, tech(), null, at("10:00", "2026-11-14"));
    expect(sat).toMatchObject({ business: false, holidayWork: false }); // 대표 2026-12-19: 휴일 출근도 영업일처럼 셈
    const cur = await loadPartsTask(db);
    await savePartsTask(db, owner(), { ...cur, hours: { ...cur.hours, holidayWork: "approved" } }, at("10:01", "2026-11-14"));
    expect(await dayStatus(db, ids.tech1, "2026-11-14", at("10:02", "2026-11-14"))).toMatchObject({ business: false, holidayWork: true });
    // 11-10(화) 출근 안 누름, 11-11(수)은 출근만
    await punchIn(db, tech(), null, at("08:55", "2026-11-11"));
    const miss = await missingDays(db, ids.tech1, at("09:00", "2026-11-16"));
    expect(miss.map((m) => [m.day, m.kind])).toEqual([
      ["2026-11-09", "noOut"],
      ["2026-11-10", "none"],
      ["2026-11-11", "noOut"],
      ["2026-11-12", "none"],
      ["2026-11-13", "none"],
      ["2026-11-14", "noOut"],
    ]);
    // 정정이 확정되면 그 값을 쓴다
    const fix = await requestLeave(db, tech(), { leaveKind: "punch_fix", fromDate: "2026-11-11", toDate: "", fromTime: "08:55", toTime: "19:30", reason: "퇴근 버튼을 못 누름" }, at("09:00", "2026-11-16"));
    await expect(requestLeave(db, tech(), { leaveKind: "punch_fix", fromDate: "2026-11-11", toDate: "", fromTime: "09:00", toTime: "19:00", reason: "다시" }, at("09:00", "2026-11-16"))).rejects.toThrow(/이미/);
    await act(db, fix.id, ids.manager, "approve", null, at("09:10", "2026-11-16"));
    const a = await actualDays(db, "2026-11-11", "2026-11-11", [ids.tech1]);
    expect(a.get(`${ids.tech1}|2026-11-11`)).toMatchObject({ span: { from: 535, to: 1170 }, fixed: true });
    expect((await missingDays(db, ids.tech1, at("09:00", "2026-11-16"))).map((m) => m.day)).not.toContain("2026-11-11");
  });
});

describe("서버(미니 PC)와 같은 공업사 인터넷", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("클라우드 서버에서는 켤 수 없고, 미니 PC 에서는 서버의 지금 공인 IP 를 따라간다", async () => {
    await savePunchConfig(db, owner(), "", true);
    await punchIn(db, tech(), "9.9.9.9", at("09:00")); // SERVER_ON_SITE 가 없으면 무시되어 어디서나
    vi.stubEnv("SERVER_ON_SITE", "1");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(`fl=1\nip=${String(url).includes("[") ? "2001:db8:aa:bb::1" : SHOP}\nts=1\n`)));
    await savePunchConfig(db, owner(), "", true);
    await expect(punchOut(db, tech(), "9.9.9.9", at("18:00"))).rejects.toThrow(/공업사 인터넷/);
    await expect(punchOut(db, tech(), "2001:db8:aa:cc::7", at("18:00"))).rejects.toThrow(/공업사 인터넷/);
    await punchOut(db, tech(), "2001:db8:aa:bb:1234::9", at("18:00")); // 같은 회선의 IPv6 휴대폰
    // 국내 직접 접속: 공유기 안쪽 주소로 들어온 와이파이 기기
    await expect(punchIn(db, pm(), "172.30.1.23", at("09:00"))).rejects.toThrow(/공업사 인터넷/);
    vi.stubEnv("SERVER_LAN_CIDR", "172.30.1.0/24");
    await punchIn(db, pm(), "172.30.1.23", at("09:00"));
  });
});

describe("공업사 TV 현황판과 같은 인터넷(서버가 대표 자택에 있을 때)", () => {
  beforeEach(() => resetPunchCaches());
  afterEach(() => vi.unstubAllGlobals());
  it("TV 링크 현황판이 10분쯤 꾸준히 접속한 주소를 공업사 주소로 따라가고, 잠깐 연 주소·서버 자신·내부망은 잡지 않는다", async () => {
    const HOME = "61.70.1.2";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`fl=1\nip=${HOME}\nts=1\n`)));
    await savePunchConfig(db, owner(), "", false, true);
    // 아직 현황판 주소가 없으면 어디서나(설정 화면이 경고)
    await punchIn(db, tech(), "9.9.9.9", at("09:00"));
    const t0 = Date.parse("2026-11-12T00:00:00Z");
    for (let i = 0; i < 5; i++) await noteTvIp(db, "8.8.4.4", t0 + i * 30_000); // 휴대폰으로 잠깐
    for (let i = 0; i < 30; i++) await noteTvIp(db, HOME, t0 + i * 30_000); // 자택 서버 화면
    for (let i = 0; i < 30; i++) await noteTvIp(db, "172.30.1.5", t0 + i * 30_000);
    expect((await loadPunchConfig(db)).tv.v4).toBe("");
    for (let i = 0; i < 20; i++) await noteTvIp(db, SHOP, t0 + i * 30_000);
    const c = await loadPunchConfig(db);
    expect(c).toMatchObject({ sameAsTv: true, tv: { v4: SHOP } });
    await punchIn(db, pm(), SHOP, at("09:00"));
    await expect(punchIn(db, { id: ids.tech2, roles: ["technician"] }, "8.8.4.4", at("09:00"))).rejects.toThrow(/공업사 인터넷/);
    // 인터넷 회사가 공업사 주소를 바꾸면 현황판을 따라 바뀐다
    for (let i = 0; i < 20; i++) await noteTvIp(db, "121.1.2.3", t0 + 3_600_000 + i * 30_000);
    expect((await loadPunchConfig(db)).tv.v4).toBe("121.1.2.3");
    await punchIn(db, { id: ids.tech2, roles: ["technician"] }, "121.1.2.3", at("09:00"));
    // 대표가 다시 저장해도 배운 주소는 남는다
    await savePunchConfig(db, owner(), "", false, true);
    expect((await loadPunchConfig(db)).tv.v4).toBe("121.1.2.3");
  });
});

describe("연장근무 지시", () => {
  it("공장장이 지시하면 직원 동의 없이 바로 승인(대표 2026-12-19), 예전 동의 대기 지시도 승인", async () => {
    await expect(orderOvertime(db, tech(), { userId: ids.tech2, fromDate: "2026-11-10", fromTime: "18:00", toTime: "20:00", reason: "x" }, at("10:00"))).rejects.toThrow(/공장장/);
    const d = await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-10", fromTime: "18:00", toTime: "20:00", reason: "보험 차량 출고" }, at("10:00"));
    expect((await getDoc(db, d.id)).status).toBe("confirmed");
    // 목록·급여가 같은 시간: 18:00~20:00에서 저녁 휴게 18:00~18:30을 뺀 1.5시간(대표 2026-12-20)
    expect((await getDoc(db, d.id)).data).toMatchObject({ hours: 1.5 });
    expect((await getDoc(db, d.id)).title).toContain("(1.5시간)");
    expect(await pendingOrders(db, ids.tech1)).toEqual([]);
    const notes = await db.select().from(notification).where(eq(notification.userId, ids.tech1));
    expect(notes.some((n) => n.title.includes("연장근무 지시"))).toBe(true);
    // 예전 방식으로 남은 '동의 대기' 지시
    const old = await createDraft(db, { formCode: "F-11-04", title: "연장근무 지시(예전)", data: { leaveKind: "overtime", fromDate: "2026-11-11", toDate: "2026-11-11", fromTime: "18:00", toTime: "19:00", days: 0, hours: 1, deduct: 0, reason: "정리", orderedBy: ids.manager, orderedByName: "공장장" }, drafterId: ids.tech1 }, at("10:00"));
    expect(answerOrder).toBeTypeOf("function");
    expect(await approveWaitingOrders(db, at("10:05"))).toBe(1);
    expect((await getDoc(db, old.id)).status).toBe("confirmed");
    expect(await approveWaitingOrders(db, at("10:06"))).toBe(0);
    // 지시하는 사람 본인도 고를 수 있다(대표 2026-12-20)
    const self = await orderOvertime(db, pm(), { userId: ids.manager, fromDate: "2026-11-10", fromTime: "18:30", toTime: "19:30", reason: "본인" }, at("10:00"));
    expect((await getDoc(db, self.id)).drafterId).toBe(ids.manager);
    // 지난 시각도 지시할 수 있다(대표 2026-12-20): '사후'가 아니라 '지시', 바로 승인
    const past = await orderOvertime(db, pm(), { userId: ids.tech1, fromDate: "2026-11-09", fromTime: "18:30", toTime: "20:00", reason: "x" }, at("10:00"));
    expect((await getDoc(db, past.id)).status).toBe("confirmed");
    expect((await getDoc(db, past.id)).title).toContain("지시");
    expect((await getDoc(db, past.id)).data).not.toHaveProperty("after");
  });

  it("그 시각에 이미 연장근무가 있으면 막지 않고 고친다(대표 2026-12-21)", async () => {
    const a = await orderOvertime(db, pm(), { userId: ids.tech2, fromDate: "2026-11-12", fromTime: "18:30", toTime: "21:00", reason: "차량 납기 맞추기" }, at("10:00"));
    expect((await getDoc(db, a.id)).status).toBe("confirmed");
    // 같은 시각·사유면 그대로 둔다
    const same = await orderOvertime(db, pm(), { userId: ids.tech2, fromDate: "2026-11-12", fromTime: "18:30", toTime: "21:00", reason: "차량 납기 맞추기" }, at("10:01"));
    expect(same.unchanged).toBe(true);
    expect(same.id).toBe(a.id);
    // 겹치는 시각으로 다시 지시하면 새 지시로 고치고 원래 것은 취소
    const b = await orderOvertime(db, pm(), { userId: ids.tech2, fromDate: "2026-11-12", fromTime: "18:30", toTime: "21:30", reason: "차량 납기 맞추기" }, at("10:02"));
    expect(b.unchanged).toBe(false);
    expect(b.replaced).toEqual([a.docNo]);
    expect((await getDoc(db, b.id)).status).toBe("confirmed");
    expect((await getDoc(db, b.id)).data).toMatchObject({ fromTime: "18:30", toTime: "21:30", hours: 3 });
    expect((await getDoc(db, a.id)).status).toBe("cancelled");
    // 다시 고쳐도 막히지 않는다
    const c = await orderOvertime(db, pm(), { userId: ids.tech2, fromDate: "2026-11-12", fromTime: "19:00", toTime: "20:00", reason: "줄임" }, at("10:03"));
    expect(c.replaced).toEqual([b.docNo]);
  });
});
