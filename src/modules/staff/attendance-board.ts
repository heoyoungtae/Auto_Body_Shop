// 전 직원 근태 한눈에(대표 2026-12-18 "전 직원 근태관리 한눈에", "개인 회사 뒤섞여 있네"):
// 한 달 날짜 × 직원 표. 칸마다 출근·퇴근(정정 반영)·근무 시간(휴게 뺌)·연장(승인 ∩ 실제)·지각·조퇴·휴가·결근·기록 빠짐·정정 결재 중.
// 기록은 고치지 않는다(정정은 결재). 계산은 출퇴근 화면·급여와 같은 규칙(punch-rules.ts)을 쓴다.
import { and, desc, eq, gte, inArray, lt, min, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, staffDocument, staffProfile, userRole, workDay, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { isTabletOnly, type Role } from "@/modules/auth/roles";
import { closedReason, weeklyOffOnly, type ShopCalendar } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays, seoulDate } from "@/modules/platform/time";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { scheduledDay } from "@/modules/repair/parts-task";
import type { ContractTerms } from "./contract-rules";
import { LEAVE_KINDS, type LeaveKind } from "./leave-rules";
import { actualDays, breaksForTerms, docsOn, scheduleFor } from "./punch";
import { hm, hmText, lateEarly, overlap, recognizedMinutes, seoulHM, unapprovedMinutes, recognizedSpan, payActual, type Span } from "./punch-rules";

type Actor = { id: string; roles: readonly Role[] };

/** 칸 하나(직원 × 날짜) */
export type BoardCell = {
  /** work 일함 · leave 종일 휴가/결근 · miss 기록 빠짐 · rest 쉬는 날 · wait 오늘 아직 · future 앞날 · none 입사 전/퇴직 뒤 */
  kind: "work" | "leave" | "miss" | "rest" | "wait" | "future" | "none" | "pre";
  inText?: string;
  outText?: string;
  /** 근태 신청 없이 빠진 날 = 결근(대표 2026-12-18). kind miss 와 같이 쓴다 */
  noshow?: boolean;
  /** 퇴근 전(근무 중, 또는 지난날인데 퇴근 기록 없음) */
  open?: boolean;
  /** 확정된 출퇴근 정정 값으로 셈 */
  fixed?: boolean;
  /** 근무 분(휴게 뺌) */
  work?: number;
  /** 인정 연장 분(승인 ∩ 실제) */
  ot?: number;
  /** 승인 없이 남은 분(정책값 넘은 것만) */
  over?: number;
  /** 지각 분과 신고 여부 */
  late?: number;
  lateOk?: boolean;
  early?: number;
  earlyOk?: boolean;
  /** 종일·반나절 근태 이름(연차·오전 반차 등) */
  leave?: string;
  leaveKind?: LeaveKind;
  /** 결재 중인 근태(아직 승인 전) */
  pending?: boolean;
  /** 출퇴근 정정 결재 중 */
  fixPending?: boolean;
  /** 쉬는 날 근무인데 연장 신청 없음 */
  holidayWork?: boolean;
  /** 연장 해당일: 승인 연장이 인정됐거나, 쉬는 날 인정 근무(대표 2026-12-20 "연장해당일을 색을 넣어라") */
  otDay?: boolean;
};

export type BoardDay = { iso: string; d: number; dow: number; open: boolean; why: string | null; today: boolean };
export type BoardSum = { days: number; work: number; ot: number; over: number; late: number; early: number; absent: number; miss: number; leaveDays: number; fixPending: number };
export type BoardRow = { id: string; name: string; cells: BoardCell[]; sum: BoardSum };

const FULL: LeaveKind[] = ["annual", "sick", "family", "absent"];
const HALF: LeaveKind[] = ["half_am", "half_pm"];
const SHORT: Partial<Record<LeaveKind, string>> = { annual: "연", sick: "병", family: "경", absent: "결", half_am: "반", half_pm: "반" };
export const leaveShort = (k?: LeaveKind) => (k ? (SHORT[k] ?? "") : "");

/** 근무 분: 인정 구간(recognizedSpan)에서 그 안에 든 휴게(근로계약서 점심, 없으면 설정 점심 + 설정 오전·오후·저녁 휴게)를 뺀다 */
export const boardWorked = (span: Span, brks: Span[]) => Math.max(0, span.to - span.from - brks.reduce((t, b) => t + overlap(span, b), 0));

/** 최대 며칠까지 한 표로 보나(기간 보기) */
export const BOARD_MAX_DAYS = 93;

/** 기간 표(주·월·기간, 대표 2026-12-18 "주/월/기간으로"). 직원 근태 전체 보기 권한(대표·공장장·회계)만 */
export async function attendanceBoard(db: Db, actor: Actor, from: string, to: string, now = new Date()) {
  if (!can(actor, "leave.team")) return null;
  if (to < from) [from, to] = [to, from];
  if (to > addDays(from, BOARD_MAX_DAYS - 1)) to = addDays(from, BOARD_MAX_DAYS - 1);
  const today = seoulDate(now);
  const nowMin = hm(seoulHM(now))!;
  const [cal, pol, pt, people, roles] = await Promise.all([
    loadShopCalendar(db),
    loadPolicy(db, today),
    loadPartsTask(db),
    db
      .select({ id: appUser.id, name: appUser.name, active: appUser.active, hiredOn: staffProfile.hiredOn, leftOn: staffProfile.leftOn })
      .from(appUser)
      .leftJoin(staffProfile, eq(staffProfile.userId, appUser.id))
      .orderBy(appUser.name),
    db.select({ userId: userRole.userId, role: userRole.role }).from(userRole),
  ]);
  const roleOf = new Map<string, string[]>();
  for (const r of roles) roleOf.set(r.userId, [...(roleOf.get(r.userId) ?? []), r.role]);
  // 사람만(작업장 태블릿 같은 기기 계정은 뺌). 이 달에 재직한 사람. 그만둔 계정도 이 달에 일했으면 보인다
  const staff = people.filter((u) => !isTabletOnly(roleOf.get(u.id) ?? []) && (!u.hiredOn || u.hiredOn <= to) && (!u.leftOn || u.leftOn >= from) && (u.active || !!u.leftOn));
  const ids = staff.map((u) => u.id);
  const [actual, docs, contracts, firsts] = await Promise.all([
    actualDays(db, from, to, ids),
    docsOn(db, ids, from, to),
    ids.length
      ? db
          .select({ userId: staffDocument.userId, terms: staffDocument.terms })
          .from(staffDocument)
          .where(and(inArray(staffDocument.userId, ids), eq(staffDocument.kind, "contract"), eq(staffDocument.status, "signed")))
          .orderBy(desc(staffDocument.signedAt))
      : Promise.resolve([]),
    // 처음 출근을 누른 날. 그 앞(앱으로 출퇴근을 찍기 전)은 '기록 빠짐'으로 묻지 않는다(출퇴근 정정과 같은 기준)
    ids.length ? db.select({ userId: workDay.userId, day: min(workDay.day) }).from(workDay).where(inArray(workDay.userId, ids)).groupBy(workDay.userId) : Promise.resolve([]),
  ]);
  const firstOf = new Map(firsts.map((f) => [f.userId, f.day]));
  const overstayMin = pol["work.overstay_minutes"];
  const days: BoardDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const why = closedReason(cal as ShopCalendar, d);
    days.push({ iso: d, d: Number(d.slice(8)), dow: new Date(`${d}T00:00:00Z`).getUTCDay(), open: why == null, why, today: d === today });
  }
  const termsOf = (uid: string, day: string) =>
    contracts
      .filter((c) => c.userId === uid)
      .map((c) => c.terms as unknown as ContractTerms)
      .find((t) => t?.startOn <= day && (!t.endOn || t.endOn >= day));

  const rows: BoardRow[] = staff.map((u) => {
    const mine = docs.filter((r) => r.doc.drafterId === u.id);
    const sum: BoardSum = { days: 0, work: 0, ot: 0, over: 0, late: 0, early: 0, absent: 0, miss: 0, leaveDays: 0, fixPending: 0 };
    const cells = days.map((day): BoardCell => {
      if ((u.hiredOn && u.hiredOn > day.iso) || (u.leftOn && u.leftOn < day.iso)) return { kind: "none" };
      const on = mine.filter((r) => r.data.fromDate <= day.iso && r.data.toDate >= day.iso);
      const full = on.find((r) => FULL.includes(r.data.leaveKind as LeaveKind));
      const half = on.find((r) => HALF.includes(r.data.leaveKind as LeaveKind));
      const has = (k: string[]) => on.some((r) => k.includes(r.data.leaveKind));
      const fixPending = on.some((r) => r.data.leaveKind === "punch_fix" && r.data.fromDate === day.iso && !r.done);
      if (fixPending) sum.fixPending++;
      const t = termsOf(u.id, day.iso);
      const sch = scheduleFor(pt.hours, t);
      const brks = breaksForTerms(pt.hours, t);
      const a = actual.get(`${u.id}|${day.iso}`);
      const leaveOf = (r: (typeof on)[number]) => ({ leave: LEAVE_KINDS[r.data.leaveKind as LeaveKind]?.label ?? r.data.leaveKind, leaveKind: r.data.leaveKind as LeaveKind, pending: !r.done });
      if (full && !a) {
        if (day.open && day.iso <= today) {
          if (full.data.leaveKind === "absent") sum.absent++;
          else if (full.data.leaveKind === "annual") sum.leaveDays++;
        }
        return { kind: "leave", ...leaveOf(full) };
      }
      if (day.iso > today) return half ? { kind: "future", ...leaveOf(half) } : { kind: day.open ? "future" : "rest" };
      if (!a) {
        if (!day.open) return { kind: "rest" };
        const first = firstOf.get(u.id);
        if (!first || day.iso < first) return { kind: "pre" };
        if (day.iso === today && (half || nowMin < sch.end)) return half ? { kind: "wait", ...leaveOf(half) } : { kind: "wait" };
        // 근태 신청 없이 빠진 날 = 결근(대표 2026-12-18). 그날 근태 문서(결재 중 포함)·정정 결재 중이면 결근으로 세지 않음
        if (!fixPending && !on.length) {
          sum.absent++;
          return { kind: "miss", noshow: true };
        }
        sum.miss++;
        return { kind: "miss", fixPending };
      }
      // 일한 날
      const span: Span | null = a.span ?? (a.open && a.inAt ? { from: hm(seoulHM(a.inAt))!, to: day.iso === today ? Math.max(nowMin, hm(seoulHM(a.inAt))!) : hm(seoulHM(a.inAt))! } : null);
      const ots = on.filter((r) => r.data.leaveKind === "overtime" && r.data.fromDate === day.iso);
      const okOts = ots.filter((r) => r.done);
      // 임금 기준(대표 2026-12-21): 지시한 연장은 지시 끝보다 일찍 퇴근해도 지시 시간 전체(설정 '연장 지시 인정')
      const paidSpan = payActual(a.span ?? null, okOts.map((r) => r.data), pt.hours.otOrderFull !== false);
      const ot = okOts.reduce((x, r) => x + recognizedMinutes(r.data, paidSpan, brks), 0);
      const otReal = okOts.reduce((x, r) => x + recognizedMinutes(r.data, a.span ?? null, brks), 0);
      // 휴일 출근을 영업일처럼 셀지(설정 '휴일 출근', 대표 2026-12-19)
      const counted = scheduledDay(day.open, pt.hours);
      const un = unapprovedMinutes(span, sch.end, counted, ots.map((r) => ({ from: hm(r.data.fromTime)!, to: hm(r.data.toTime)! })));
      const le = span && day.open ? lateEarly(span, sch.start, sch.end) : { late: 0, early: 0 };
      // 영업일은 시작 시각 전에 와도 시작 시각부터 센다(그 전 승인 연장이 있으면 그 시작부터)
      // 인정 근무(대표 2026-12-18): 정해진 시작~끝(승인 연장까지), 이른 출근·승인 없는 연장·신청 없는 휴일 근무는 넣지 않음. 휴게 뺌
      const okSpans = okOts.map((r) => ({ from: hm(r.data.fromTime) ?? 0, to: hm(r.data.toTime) ?? 0 }));
      const rs = a.span ? recognizedSpan(a.span, sch, counted, okSpans) : null;
      const work = (rs ? boardWorked(rs, brks) : 0) + (ot - otReal);
      // 토요일 등 휴무일 '기본급 포함'(대표 2026-12-21)이면 연장 지시·승인이 있을 때만 연장 해당일
      const baseDay = !day.open && (pt.hours.offDayPay ?? "base") === "base" && weeklyOffOnly(cal as ShopCalendar, day.iso);
      const cell: BoardCell = {
        kind: "work",
        inText: span ? hmText(span.from) : undefined,
        outText: a.span ? hmText(a.span.to) : undefined,
        open: a.open,
        fixed: a.fixed,
        work,
        ot,
        over: un > overstayMin ? un : 0,
        late: le.late,
        lateOk: has(["late", "half_am", "punch_fix"]),
        early: a.span ? le.early : 0,
        earlyOk: has(["early", "half_pm", "punch_fix"]),
        fixPending,
        holidayWork: !counted && !ots.length,
        otDay: ot > 0 || (!day.open && !baseDay && work > 0),
        ...(half ? leaveOf(half) : {}),
      };
      sum.days++;
      sum.work += work;
      sum.ot += ot;
      sum.over += cell.over ?? 0;
      if (cell.late) sum.late++;
      if (cell.early) sum.early++;
      if (half && half.done) sum.leaveDays += 0.5;
      if (a.open && day.iso < today) sum.miss++;
      return cell;
    });
    return { id: u.id, name: u.name, cells, sum };
  });

  // 오늘 띠: 재직 인원·출근·근무 중·휴가·지각·기록 없음
  const ti = days.findIndex((d) => d.today);
  const todayBand =
    ti < 0
      ? null
      : (() => {
          const cs = rows.map((r) => r.cells[ti]).filter((c) => c.kind !== "none");
          return {
            staff: cs.length,
            in: cs.filter((c) => c.kind === "work").length,
            working: cs.filter((c) => c.kind === "work" && c.open).length,
            leave: cs.filter((c) => c.kind === "leave" || (c.kind !== "work" && c.leave)).length,
            late: cs.filter((c) => c.late && !c.lateOk).length,
            none: cs.filter((c) => c.kind === "wait" && !c.leave).length,
          };
        })();
  // 근무 조건(대표 2026-12-18 "개인별 근무조건을 볼 수 있게"): 회사 기준(설정) + 직원마다 그날(오늘, 지난 기간이면 끝 날) 쓰는 값
  const asOf = to < today ? to : today;
  const H = pt.hours;
  const brText = (a?: string, b?: string) => (a && b ? `${a}~${b}` : "");
  const basis = {
    hours: H,
    people: staff.map((u) => {
      const t = termsOf(u.id, asOf);
      const sch = scheduleFor(H, t);
      const own = !!(t?.breakStart && t?.breakEnd && t.breakEnd > t.breakStart);
      const start = hmText(sch.start);
      const end = hmText(sch.end);
      const lunch = own ? brText(t!.breakStart, t!.breakEnd) : brText(H.breakStart, H.breakEnd);
      return {
        id: u.id,
        name: u.name,
        hasContract: !!t,
        start,
        end,
        timeFromContract: sch.fromContract,
        lunch,
        lunchFromContract: own,
        workDays: t?.workDays ?? null,
        fixedOtHours: t?.fixedOtHours ?? 0,
        differs: sch.fromContract && (start !== H.start || end !== H.end) ? true : own && lunch !== brText(H.breakStart, H.breakEnd),
      };
    }),
  };
  return { from, to, today, nowText: hmText(nowMin), days, rows, todayBand, basis };
}
export type AttendanceBoard = NonNullable<Awaited<ReturnType<typeof attendanceBoard>>>;

/**
 * 출퇴근·공정 칸 대비(대표 2026-12-20 "출퇴근 공정시간 대비표", "작업자/날짜 거르기"): 사람·날마다 본인이 칸 '시작'을 처음 누른 시각과
 * '끝'을 마지막으로 누른 시각(서울 분). 부품 칸·관제가 저절로 끝낸 칸은 뺀다. 근태 표의 출퇴근(정정 반영)과 나란히 본다
 */
export async function cellPressTimes(db: Db, from: string, to: string): Promise<Map<string, { first: number | null; last: number | null }>> {
  const start = new Date(`${from}T00:00:00+09:00`);
  const end = new Date(`${addDays(to, 1)}T00:00:00+09:00`);
  const out = new Map<string, { first: number | null; last: number | null }>();
  const at = (uid: string, d: Date) => {
    const k = `${uid}|${seoulDate(d)}`;
    if (!out.has(k)) out.set(k, { first: null, last: null });
    return out.get(k)!;
  };
  const mins = (d: Date) => hm(seoulHM(d))!;
  const starts = await db
    .select({ who: workStep.startedBy, t: workStep.startedAt })
    .from(workStep)
    .where(and(gte(workStep.startedAt, start), lt(workStep.startedAt, end), ne(workStep.process, "parts")));
  for (const r of starts) {
    if (!r.who || !r.t) continue;
    const x = at(r.who, r.t);
    const m = mins(r.t);
    if (x.first == null || m < x.first) x.first = m;
  }
  const ends = await db
    .select({ who: workStep.endedBy, t: workStep.endedAt, auto: workStep.rscAuto })
    .from(workStep)
    .where(and(gte(workStep.endedAt, start), lt(workStep.endedAt, end), ne(workStep.process, "parts")));
  for (const r of ends) {
    if (!r.who || !r.t || r.auto) continue;
    const x = at(r.who, r.t);
    const m = mins(r.t);
    if (x.last == null || m > x.last) x.last = m;
  }
  return out;
}
