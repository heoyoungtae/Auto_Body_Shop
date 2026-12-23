// 근태·휴가·연장근로 신청서(F-11-04, STD-11 4절)와 재직증명서 발급 신청.
// 신청은 전자결재 문서로 올리고(별도 표 없음), 연차 사용량·주 연장근로는 확정·진행 중 문서에서 센다.
import { isLegal5 } from "./headcount";
import { can } from "@/modules/auth/permissions";
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, approvalDoc, staffProfile, userRole } from "@/db/schema";
import { act, approveAsOwner, createDraft, submit, withdrawAndDiscard, type DocRow } from "@/modules/approval/service";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import { hm, hmText, overlap, seoulHM } from "./punch-rules";
import type { Role } from "@/modules/auth/roles";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { UserError } from "@/modules/platform/errors";
import { seoulDate } from "@/modules/platform/time";
import { loadPolicy } from "@/modules/platform/policy";
import { addDaysIso, smallShopEntitlement, annualEntitlement, businessDaysBetween, hoursBetween, isLeaveKind, LEAVE_KINDS, leaveSummary, weekStart, WEEKLY_OVERTIME_MAX } from "./leave-rules";
import { isBusinessDay } from "@/modules/platform/business-days";
import { josa } from "@/modules/platform/josa";

export class LeaveError extends UserError {}
type Actor = { id: string; roles: Role[] };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const LEAVE_FORM = "F-11-04";
export const CERT_FORM = "HR-CERT";
const LIVE = ["draft", "in_progress", "confirmed", "checked"] as const;
const DONE_STATUS: string[] = ["confirmed", "checked"];
const DONE = ["confirmed", "checked"];

/** after: 사후 신청한 연장근무. orderedBy: 공장장·대표가 지시한 연장근무(직원 동의로 상신) */
export type LeaveData = { leaveKind: string; fromDate: string; toDate: string; fromTime: string; toTime: string; days: number; hours: number; deduct: number; reason: string; after?: boolean; orderedBy?: string; orderedByName?: string; /** 전 직원 근태에서 관리자가 고친 것 */ editedBy?: string; editedByName?: string; /** 이미 들어간 값을 바꿔 대표 승인 필요(대표 2026-12-18) */ needOwner?: boolean };
export const canSeeTeamLeave = (a: Actor) => can(a, "leave.team");

async function hiredOnOf(db: Db, userId: string) {
  const [p] = await db.select({ hiredOn: staffProfile.hiredOn, leftOn: staffProfile.leftOn }).from(staffProfile).where(eq(staffProfile.userId, userId));
  return p ?? null;
}

/** 한 사람의 근태 문서(취소 문서 제외, 살아 있는 것) */
async function liveLeaves(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(approvalDoc)
    .where(and(eq(approvalDoc.formCode, LEAVE_FORM), eq(approvalDoc.drafterId, userId), isNull(approvalDoc.cancelsId), inArray(approvalDoc.status, [...LIVE])));
  return rows.map((d) => ({ doc: d, data: d.data as LeaveData }));
}

/** 연차 현황: 올해(입사일 기준 연차 연도) 생긴 일수·쓴 일수·결재 중·남은 일수 */
export async function leaveBalance(db: Db, userId: string, on = seoulDate()) {
  const p = await hiredOnOf(db, userId);
  if (!p?.hiredOn) return null;
  const pol = await loadPolicy(db, on);
  const legal = await isLegal5(db, on);
  const ent = legal ? annualEntitlement(p.hiredOn, on) : smallShopEntitlement(p.hiredOn, on, pol["leave.small_annual_days"]);
  let used = 0;
  let pending = 0;
  for (const { doc, data } of await liveLeaves(db, userId)) {
    if (!data.deduct || data.fromDate < ent.from || data.fromDate > ent.to) continue;
    if (DONE.includes(doc.status)) used += data.deduct;
    else pending += data.deduct;
  }
  return { hiredOn: p.hiredOn, ...ent, legal, used, pending, remain: ent.days - used - pending };
}

/** 근태 신청 검사: 맞으면 결재 문서에 넣을 값과 제목을 돌려준다(본인 신청·공장장 연장 지시가 같이 쓴다) */
async function prepareLeave(
  db: Db,
  userId: string,
  input: { leaveKind: string; fromDate: string; toDate: string; fromTime: string; toTime: string; reason: string },
  now: Date,
  /** 관리자 수정: 지난 날짜·사후 기간 제한 없이(1년 안), 확정된 정정이 있어도 새 정정으로 덮음 */
  manager = false,
  /** 고치는 중인 원래 문서(겹침 검사에서 뺌, 대표 2026-12-20 근태 신청 고치기). 여럿이면 배열 */
  skipId?: string | readonly string[],
): Promise<{ data: LeaveData; title: string }> {
  if (!isLeaveKind(input.leaveKind)) throw new LeaveError("근태 종류를 골라 주세요");
  const k = LEAVE_KINDS[input.leaveKind];
  const today = seoulDate(now);
  const lp = await loadPolicy(db, today);
  const ot = input.leaveKind === "overtime";
  if (!ISO.test(input.fromDate)) throw new LeaveError("날짜를 골라 주세요");
  const toDate = k.unit === "day" ? input.toDate || input.fromDate : input.fromDate;
  if (!ISO.test(toDate) || toDate < input.fromDate) throw new LeaveError("끝나는 날이 시작일보다 앞섭니다");
  // 연장근무: 미리 신청이 원칙. 급하게 생긴 것은 정책값 날수(처음 7일) 안 사후 신청('사후' 표시, 승인자가 인정 여부를 정함)
  let after = false;
  if (manager) {
    if (input.fromDate < addDaysIso(today, -366)) throw new LeaveError("1년 안의 날짜만 고칠 수 있습니다");
    after = ot && input.fromDate <= today;
  } else if (ot) {
    if (input.fromDate < addDaysIso(today, -lp["leave.overtime_after_days"])) throw new LeaveError(`연장근무는 미리 신청합니다. 급하게 한 연장은 ${lp["leave.overtime_after_days"]}일 안에만 사후 신청할 수 있습니다`);
    after = input.fromDate < today || (input.fromDate === today && input.fromTime !== "" && input.fromTime < seoulHM(now));
  } else if (k.ahead && input.fromDate < today) throw new LeaveError(`${k.label}${josa(k.label, "은")} 미리 신청합니다. 지난 날짜는 공장장에게 말하고 '결근'이나 '병가'로 사후 신고하세요`);
  if (!manager && !k.ahead && input.fromDate < addDaysIso(today, -lp["leave.late_report_days"])) throw new LeaveError(`사후 신고는 ${lp["leave.late_report_days"]}일 안에 합니다`);
  if (input.leaveKind === "late" || input.leaveKind === "absent" || input.leaveKind === "punch_fix") {
    if (input.fromDate > today) throw new LeaveError(`${k.label}${josa(k.label, "은")} 일이 생긴 뒤에 신고합니다`);
  }
  if (toDate > addDaysIso(today, 366)) throw new LeaveError("1년 안의 날짜만 신청할 수 있습니다");
  if (!input.reason.trim()) throw new LeaveError("사유를 적어 주세요");

  const prof = await hiredOnOf(db, userId);
  if (prof?.leftOn) throw new LeaveError("퇴직 처리된 직원입니다");
  const cal = await loadShopCalendar(db);
  let days = 0;
  let hours = 0;
  let fromTime = "";
  let toTime = "";
  if (k.unit === "day") {
    days = businessDaysBetween(input.fromDate, toDate, cal);
    if (!days) throw new LeaveError("고른 기간이 모두 쉬는 날입니다. 영업일을 골라 주세요");
  } else if (k.unit === "half") {
    if (!isBusinessDay(cal, input.fromDate)) throw new LeaveError("쉬는 날에는 반차를 쓰지 않습니다");
    days = 0.5;
  } else {
    const h = hoursBetween(input.fromTime, input.toTime);
    if (h == null) throw new LeaveError(input.leaveKind === "punch_fix" ? "출근(시작)·퇴근(끝) 시각을 확인해 주세요(퇴근이 출근보다 뒤)" : "시작·끝 시각을 확인해 주세요(끝이 시작보다 뒤)");
    // 시간은 분 단위로 정확히(30분 반올림 없이) 남긴다. 연장·지각·조퇴·외출은 그 사이 휴게(점심·저녁 등, 근로계약서 점심 우선)를 뺀
    // 실제 인정 시간으로 남긴다(대표 2026-12-20 "목록과 실제가 달라도 괜찮다는 거냐?": 18:00~20:30 = 2시간). 출퇴근 정정은 시각만 쓴다
    const s0 = hm(input.fromTime)!;
    const e0 = hm(input.toTime)!;
    const rest = input.leaveKind === "punch_fix" ? 0 : (await import("./punch").then((m) => m.scheduleOf(db, userId, input.fromDate))).brks.reduce((t, b) => t + overlap({ from: s0, to: e0 }, b), 0);
    if (input.leaveKind !== "punch_fix" && e0 - s0 - rest <= 0) throw new LeaveError("고른 시간이 모두 휴게 시간입니다. 시작·끝 시각을 확인해 주세요");
    hours = Math.round(((e0 - s0 - rest) / 60) * 100) / 100;
    if (hours > 8 && !ot && input.leaveKind !== "punch_fix") throw new LeaveError("8시간이 넘으면 연차·결근으로 신청하세요");
    fromTime = input.fromTime;
    toTime = input.toTime;
  }

  const skips = skipId == null ? [] : typeof skipId === "string" ? [skipId] : skipId;
  const mine = (await liveLeaves(db, userId)).filter((r) => !skips.includes(r.doc.id));
  // 만들기만 되고 결재에 못 올라간 문서(예전 올리기 오류)는 그 문서에서 올리거나 버리게 알려 준다
  const stuck = (d: DocRow) => (d.status === "draft" && !(d.data as LeaveData).orderedBy ? ". 아직 결재에 올리지 못한 문서입니다. 그 문서를 열어 '올리기' 또는 '버리기'를 누르세요" : "");
  // 같은 날 겹치는 휴가(하루·반나절)
  if (k.unit !== "time") {
    const clash = mine.find(({ data }) => LEAVE_KINDS[data.leaveKind as keyof typeof LEAVE_KINDS]?.unit !== "time" && data.fromDate <= toDate && input.fromDate <= data.toDate && !(k.unit === "half" && data.leaveKind.startsWith("half") && data.leaveKind !== input.leaveKind));
    if (clash) throw new LeaveError(`이미 신청한 근태와 날짜가 겹칩니다: ${clash.doc.docNo} ${leaveSummary(clash.data)}${stuck(clash.doc)}`);
  }
  if (input.leaveKind === "punch_fix") {
    const dup = mine.find(({ doc, data }) => data.leaveKind === "punch_fix" && data.fromDate === input.fromDate && !(manager && DONE_STATUS.includes(doc.status)));
    if (dup && manager) throw new LeaveError(`그날 결재 중인 출퇴근 정정이 있습니다: ${dup.doc.docNo}. 그 문서를 승인하거나 반려한 뒤 고치세요`);
    if (dup) throw new LeaveError(`그날 출퇴근 정정이 이미 있습니다: ${dup.doc.docNo}${stuck(dup.doc) || ". 바꾸려면 그 문서를 취소하고 새로 올리세요"}`);
  }
  if (ot) {
    const s = hm(fromTime)!;
    const e = hm(toTime)!;
    const dup = mine.find(({ data }) => data.leaveKind === "overtime" && data.fromDate === input.fromDate && overlap({ from: s, to: e }, { from: hm(data.fromTime) ?? 0, to: hm(data.toTime) ?? 0 }) > 0);
    if (dup) throw new LeaveError(`그 시각에 이미 연장근무 신청이 있습니다: ${dup.doc.docNo} ${leaveSummary(dup.data)}`);
  }
  const deduct = k.unit === "half" ? k.deduct : k.deduct * days;
  if (k.deduct) {
    if (!prof?.hiredOn) throw new LeaveError("근로자 명부에 입사일이 없어 연차를 계산할 수 없습니다. 회계 담당에게 명부 작성을 요청하세요");
    const b = (await leaveBalance(db, userId, input.fromDate))!;
    if (b.firstYear && input.fromDate > b.to) throw new LeaveError("입사 1년 안에 생긴 연차는 1년이 되기 전에 씁니다");
    if (deduct > b.remain) throw new LeaveError(`남은 연차가 ${b.remain}일입니다(생김 ${b.days} · 씀 ${b.used} · 결재 중 ${b.pending}). ${deduct}일을 쓸 수 없습니다`);
  }
  // 주 12시간 한도: 설정(정책값 '연장근무 주 12시간 넘으면 막기', 처음 끔 — 대표 2026-12-20)을 켰을 때만 막는다
  if (ot && lp["leave.weekly_ot_cap"] === 1) {
    const ws = weekStart(input.fromDate);
    const we = addDaysIso(ws, 6);
    const sum = mine.filter(({ data }) => data.leaveKind === "overtime" && data.fromDate >= ws && data.fromDate <= we).reduce((a, { data }) => a + data.hours, 0);
    if (sum + hours > WEEKLY_OVERTIME_MAX) throw new LeaveError(`그 주(${ws}~) 연장근무가 이미 ${sum}시간입니다. 주 ${WEEKLY_OVERTIME_MAX}시간을 넘을 수 없습니다(근로기준법 제53조, 취업규칙 제15조)`);
  }
  if (input.leaveKind === "sick" && days >= lp["leave.sick_proof_days"] && !/진단|소견|병원/.test(input.reason)) {
    throw new LeaveError(`병가 ${lp["leave.sick_proof_days"]}일 이상은 진단서를 냅니다. 사유에 '진단서 제출 예정' 등을 적어 주세요`);
  }

  const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, userId));
  const data: LeaveData = { leaveKind: input.leaveKind, fromDate: input.fromDate, toDate, fromTime, toTime, days, hours, deduct, reason: input.reason.trim(), ...(after ? { after: true } : {}) };
  return { data, title: `${u?.name ?? ""} ${leaveSummary(data)}` };
}

/** 근태 신청: 검사하고 결재 문서를 만들어 바로 상신한다 */
export async function requestLeave(
  db: Db,
  actor: Actor,
  input: { leaveKind: string; fromDate: string; toDate: string; fromTime: string; toTime: string; reason: string },
  now = new Date(),
): Promise<DocRow> {
  const { data, title } = await prepareLeave(db, actor.id, input, now);
  const doc = await createDraft(db, { formCode: LEAVE_FORM, title, data, drafterId: actor.id }, now);
  await submit(db, doc.id, actor.id, now);
  return doc;
}

// ── 전 직원 근태에서 관리자가 고치기(대표 2026-12-18 "근태 관리는 수정도 가능하게") ─────────────
// 출퇴근 기록(work_day)은 그대로 두고, 그 직원 이름의 근태 신청서(출퇴근 정정·연차·결근 등)를 만들어 고친 사람이 바로 승인한다.
// 직원에게 알림이 가고, 결재 문서에 누가 왜 고쳤는지 남는다. 계산(표·급여)은 확정된 문서 값을 먼저 쓴다

export const EDIT_KINDS = ["punch_fix", "annual", "half_am", "half_pm", "sick", "family", "absent", "late", "early", "overtime"] as const;

export async function managerEditDay(
  db: Db,
  actor: Actor,
  input: { userId: string; day: string; leaveKind: string; fromTime: string; toTime: string; reason: string; /** 하루 단위 근태(연차·병가 등)의 끝 날(없으면 그날) */ toDate?: string; /** 이 문서를 고쳐 바꾸는 것(겹침 검사에서 뺌) */ replaces?: string },
  now = new Date(),
) {
  if (!can(actor, "leave.approve")) throw new LeaveError("근태 고치기는 공장장·대표가 합니다");
  if (!(EDIT_KINDS as readonly string[]).includes(input.leaveKind)) throw new LeaveError("고칠 종류를 골라 주세요");
  if (input.day > seoulDate(now) && ["punch_fix", "absent", "late", "early"].includes(input.leaveKind)) throw new LeaveError("지나지 않은 날의 출퇴근·결근·지각·조퇴는 고칠 수 없습니다");
  const { data, title } = await prepareLeave(db, input.userId, { leaveKind: input.leaveKind, fromDate: input.day, toDate: input.toDate || input.day, fromTime: input.fromTime, toTime: input.toTime, reason: input.reason }, now, true, input.replaces);
  const [me] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id));
  // 안 찍힌 것(출근·퇴근·둘 다)만 공장장이 넣는다. 이미 찍힌(들어간) 값을 바꾸는 것은 대표 승인(대표 2026-12-18)
  const isOwner = actor.roles.includes("owner");
  const needOwner = !isOwner && input.leaveKind !== "overtime" && (await changesEntered(db, input.userId, input.day, input.leaveKind, data.fromTime, data.toTime));
  const d: LeaveData = { ...data, editedBy: actor.id, editedByName: me?.name ?? "", ...(needOwner ? { needOwner: true } : {}) };
  const doc = await createDraft(db, { formCode: LEAVE_FORM, title: `${title} (${d.editedByName} 고침)`, data: d, drafterId: input.userId }, now);
  await submit(db, doc.id, input.userId, now);
  const note = `관리자 수정(${d.editedByName}): ${d.reason}`;
  if (needOwner) {
    await notifyRole(db, "owner", `근태 고치기 승인 요청: ${leaveSummary(d)} — ${d.editedByName}. 사유: ${d.reason}`, `att-edit-owner-${doc.id}`, `/approvals/${doc.id}`);
    return { doc, done: false, needOwner: true };
  }
  let done = false;
  try {
    const r = await act(db, doc.id, actor.id, "approve", note, now);
    done = r.status === "confirmed" || r.status === "checked";
  } catch {
    if (actor.roles.includes("owner")) {
      const r = await approveAsOwner(db, doc.id, actor.id, note, now);
      done = r.status === "confirmed" || r.status === "checked";
    }
  }
  if (input.userId !== actor.id) await notifyUser(db, input.userId, `근태 수정: ${leaveSummary(d)} — ${d.editedByName}${done ? "" : "(결재 중)"}. 사유: ${d.reason}`, `att-edit-${doc.id}`, "/attendance");
  return { doc, done, needOwner: false };
}

/**
 * 근태 신청 지우기(대표 2026-12-20 "근태신청 CRUD 가능하게"): 공장장·대표가 전 직원 근태에서 한 건을 없앤다.
 * 결재 중이면 반려, 작성 중·반려면 버림, 확정이면 취소 문서를 올린다. 확정된 근태 취소는 이미 들어간 값을 바꾸는 것이라
 * 대표가 하면 바로, 공장장이 하면 대표 승인(연장은 공장장도 바로 — 지시 권한과 같음). 직원에게 알린다
 */
export async function removeLeave(db: Db, actor: Actor, docId: string, reason: string, now = new Date(), /** 직원 알림 안 보냄(고치기에서 새 문서 알림이 대신함) */ quiet = false): Promise<{ done: boolean; needOwner: boolean; doc: DocRow }> {
  if (!can(actor, "leave.approve")) throw new LeaveError("근태 지우기는 공장장·대표가 합니다");
  const { getDoc, requestCancel } = await import("@/modules/approval/service");
  const doc = await getDoc(db, docId);
  if (doc.formCode !== LEAVE_FORM || doc.cancelsId) throw new LeaveError("근태 신청 문서가 아닙니다");
  if (!reason.trim()) throw new LeaveError("사유를 적어 주세요");
  const d = doc.data as LeaveData;
  const [me] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id));
  const tell = (t: string) => (!quiet && doc.drafterId && doc.drafterId !== actor.id ? notifyUser(db, doc.drafterId, `근태 ${t}: ${leaveSummary(d)} — ${me?.name ?? ""}. 사유: ${reason.trim()}`, `att-del-${doc.id}`, "/attendance") : Promise.resolve());
  const isOwner = actor.roles.includes("owner");
  if (doc.status === "draft" || doc.status === "rejected") {
    const r = await withdrawAndDiscard(db, doc.id, doc.drafterId ?? actor.id, now);
    return { done: true, needOwner: false, doc: r };
  }
  if (doc.status === "in_progress") {
    const r = await act(db, doc.id, actor.id, "reject", `지움: ${reason.trim()}`, now).catch(async (e) => {
      if (!isOwner) throw e;
      // 대표는 결재선과 상관없이 반려
      const { rejectAsOwner } = await import("@/modules/approval/service");
      return rejectAsOwner(db, doc.id, actor.id, `지움: ${reason.trim()}`, now);
    });
    await tell("지움(반려)");
    return { done: true, needOwner: false, doc: r };
  }
  if (doc.status !== "confirmed" && doc.status !== "checked") throw new LeaveError("이미 취소되었거나 버린 문서입니다");
  // 연장 취소는 지시와 같이 직원 이름으로 올리고 지운 사람이 승인한다(공장장 이름으로 올리면 결재선이 대표로 가서 안 지워짐, 2026-12-21)
  const c = await requestCancel(db, doc.id, d.leaveKind === "overtime" && doc.drafterId ? doc.drafterId : actor.id, reason.trim(), now);
  if (!isOwner && d.leaveKind !== "overtime") {
    await notifyRole(db, "owner", `근태 지우기 승인 요청: ${leaveSummary(d)} — ${me?.name ?? ""}. 사유: ${reason.trim()}`, `att-del-owner-${c.id}`, `/approvals/${c.id}`);
    return { done: false, needOwner: true, doc: c };
  }
  let done = false;
  try {
    const r = await act(db, c.id, actor.id, "approve", `지움: ${reason.trim()}`, now);
    done = r.status === "confirmed" || r.status === "checked";
  } catch {
    if (isOwner) {
      const r = await approveAsOwner(db, c.id, actor.id, `지움: ${reason.trim()}`, now);
      done = r.status === "confirmed" || r.status === "checked";
    }
  }
  await tell(done ? "지움" : "지우기 결재 중");
  return { done, needOwner: false, doc: c };
}

/**
 * 결재 화면 '취소'로 연장근무(지시·신청)를 취소할 때(대표 2026-12-23 "대표 승인없이 전결처리"):
 * 공장장·대표가 누르면 전 직원 근태 지우기와 같이 직원 이름으로 올려 누른 사람이 바로 승인한다(전결 규정 '연장·휴일 근로' = 공장장).
 * 예전에는 누른 사람 이름으로 올라가 '공장장 본인 건'으로 잘못 보고 대표 승인을 기다렸다. 그 밖의 문서는 null(원래 취소 결재)
 */
export async function cancelOvertimeDirect(db: Db, actor: Actor, docId: string, reason: string, now = new Date()): Promise<DocRow | null> {
  const [doc] = await db.select().from(approvalDoc).where(eq(approvalDoc.id, docId));
  if (!doc || doc.formCode !== LEAVE_FORM || doc.cancelsId || (doc.data as LeaveData)?.leaveKind !== "overtime") return null;
  if (!can(actor, "leave.approve") || doc.drafterId === actor.id) return null;
  const r = await removeLeave(db, actor, docId, reason, now);
  const [after] = await db.select().from(approvalDoc).where(eq(approvalDoc.id, r.doc.id));
  return after ?? r.doc;
}

/**
 * 공장장·대표 이름으로 올라가 대표 승인을 기다리는 연장근무 취소 문서를 전결로 끝낸다(대표 2026-12-23, LV-2612-0212).
 * 잘못 올라간 취소 문서는 회수·버리고, 같은 사유로 직원 이름 취소를 올려 올린 사람이 승인한다. 1분 보고마다(대상이 있을 때만)
 */
export async function overtimeCancelDirectTick(db: Db, now = new Date()) {
  const rows = await db.select().from(approvalDoc).where(and(eq(approvalDoc.formCode, LEAVE_FORM), eq(approvalDoc.status, "in_progress"), isNotNull(approvalDoc.cancelsId)));
  let n = 0;
  for (const c of rows) {
    if (!c.drafterId) continue;
    const [target] = await db.select().from(approvalDoc).where(eq(approvalDoc.id, c.cancelsId as string));
    if (!target || (target.data as LeaveData)?.leaveKind !== "overtime" || target.drafterId === c.drafterId) continue;
    if (target.status !== "confirmed" && target.status !== "checked") continue;
    const roles = (await db.select({ role: userRole.role }).from(userRole).where(eq(userRole.userId, c.drafterId))).map((r) => r.role as Role);
    const actor = { id: c.drafterId, roles };
    if (!can(actor, "leave.approve")) continue;
    // 아직 아무도 승인하지 않은 것만(회수할 수 있을 때)
    const steps = (c.steps ?? []) as { kind: string; doneBy?: string[] }[];
    if (steps.some((s) => s.kind !== "draft" && (s.doneBy?.length ?? 0) > 0)) continue;
    try {
      await withdrawAndDiscard(db, c.id, c.drafterId, now);
      const reason = String((c.data as { reason?: string })?.reason ?? "").trim() || "취소";
      await removeLeave(db, actor, target.id, reason, now);
      n++;
    } catch {
      // 다음 보고 때 다시 본다
    }
  }
  return n;
}

/**
 * 이미 들어간 근태를 바꾸는가(대표 2026-12-18 "안 찍힌 것은 출근 또는 퇴근 또는 출퇴근 모두"):
 * 출퇴근 정정은 찍힌(또는 정정 확정된) 출근·퇴근 시각과 다르게 넣으면 바꿈. 다른 종류(연차·결근 등)는 그날 출퇴근 기록이나
 * 확정된 근태 문서(연장 빼고)가 있으면 바꿈
 */
async function changesEntered(db: Db, userId: string, day: string, kind: string, fromTime?: string, toTime?: string) {
  const { actualDays, docsOn } = await import("./punch");
  const a = (await actualDays(db, day, day, [userId])).get(`${userId}|${day}`);
  const inT = a?.span ? hmText(a.span.from) : a?.inAt ? seoulHM(a.inAt) : null;
  const outT = a?.span ? hmText(a.span.to) : a?.outAt ? seoulHM(a.outAt) : null;
  if (kind === "punch_fix") return (!!inT && inT !== fromTime) || (!!outT && outT !== toTime);
  if (inT || outT) return true;
  const docs = await docsOn(db, [userId], day, day);
  return docs.some((r) => r.done && r.data.leaveKind !== "overtime");
}

// ── 공장장의 연장근무 지시 ─────────────
// 대표 2026-12-19 "지시는 직원 동의 없이 진행": 지시하면 직원 동의를 기다리지 않고 바로 올려 승인한다(직원에게는 알림만).
// 예전에는 직원이 동의해야 상신됐다(answerOrder). 그때 남은 '동의 대기' 지시는 approveWaitingOrders 가 한 번 승인한다.

/** 지시 문서를 올리고 지시한 사람이 승인한다. 지시한 사람이 그 단계 담당이 아니면 대표 권한으로, 그것도 안 되면 결재선대로 기다린다 */
async function confirmOrder(db: Db, doc: DocRow, data: LeaveData, roles: readonly string[], now: Date) {
  if (doc.status === "draft") await submit(db, doc.id, doc.drafterId!, now);
  try {
    const r = await act(db, doc.id, data.orderedBy!, "approve", "지시한 연장근무", now);
    return r.status === "confirmed" || r.status === "checked";
  } catch {
    if (!roles.includes("owner")) return false;
    try {
      const r = await approveAsOwner(db, doc.id, data.orderedBy!, "지시한 연장근무", now);
      return r.status === "confirmed" || r.status === "checked";
    } catch {
      return false;
    }
  }
}

/** 공장장(또는 대표)이 직원에게 연장근무를 지시한다. 바로 올려 승인한다(직원 동의 없이, 대표 2026-12-19) */
export async function orderOvertime(
  db: Db,
  actor: Actor,
  input: { userId: string; fromDate: string; fromTime: string; toTime: string; reason: string },
  now = new Date(),
) {
  if (!can(actor, "leave.approve")) throw new LeaveError("연장근무 지시는 공장장·대표가 합니다");
  // 그 시각에 이미 연장근무(지시·신청)가 있으면 막지 않고 고친다(대표 2026-12-21 "이미 있으면 고치기 적용한다").
  // 새 지시를 넣고 겹친 원래 것은 취소한다(근태 신청 ✎ 고치기와 같은 방식). 시각·사유가 같으면 그대로 둔다
  const s0 = hm(input.fromTime);
  const e0 = hm(input.toTime);
  const olds =
    s0 != null && e0 != null && e0 > s0
      ? (await liveLeaves(db, input.userId)).filter(({ data }) => data.leaveKind === "overtime" && data.fromDate === input.fromDate && overlap({ from: s0, to: e0 }, { from: hm(data.fromTime) ?? 0, to: hm(data.toTime) ?? 0 }) > 0)
      : [];
  const same = olds.find(({ doc, data }) => olds.length === 1 && data.fromTime === input.fromTime && data.toTime === input.toTime && data.reason === input.reason.trim() && DONE_STATUS.includes(doc.status));
  if (same) return { ...same.doc, done: true, unchanged: true, replaced: [] as string[] };
  // 지난 시각도 지시할 수 있다(대표 2026-12-20 "바꿔라"): 이미 일한 시간을 공장장·대표가 지시로 넣음. 관리자 수정과 같이 1년 안
  const { data } = await prepareLeave(db, input.userId, { ...input, leaveKind: "overtime", toDate: "" }, now, true, olds.map((o) => o.doc.id));
  delete data.after;
  const [me, who] = await Promise.all([
    db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id)).then((r) => r[0]),
    db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, input.userId)).then((r) => r[0]),
  ]);
  const d: LeaveData = { ...data, orderedBy: actor.id, orderedByName: me?.name ?? "" };
  const title = `${who?.name ?? ""} ${leaveSummary(d)}`;
  const doc = await createDraft(db, { formCode: LEAVE_FORM, title, data: d, drafterId: input.userId }, now);
  const done = await confirmOrder(db, doc, d, actor.roles, now);
  // 본인에게 지시하면 알림은 보내지 않는다. 공장장 본인 연장은 결재선대로 대표 승인을 기다린다(대표 본인은 바로 승인)
  // 겹친 원래 연장근무는 취소한다(연장은 공장장도 바로 취소 — removeLeave). 직원 알림은 아래 한 번만
  const replaced: string[] = [];
  for (const o of olds) {
    await removeLeave(db, actor, o.doc.id, `고침 → ${doc.docNo}`, now, true);
    replaced.push(o.doc.docNo ?? "");
  }
  const fix = replaced.length ? ` — 원래 ${replaced.join(", ")} 고침` : "";
  if (input.userId !== actor.id) await notifyUser(db, input.userId, `연장근무 지시${replaced.length ? " 고침" : ""}: ${leaveSummary(d)} (${d.orderedByName})${done ? "" : " — 결재 중"}${fix}`, `ot-order-${doc.id}`, "/attendance");
  return { ...doc, done, unchanged: false, replaced };
}

/** 예전 방식(직원 동의)으로 '동의 대기'에 남은 지시를 승인한다(대표 2026-12-19). 승인한 수 */
export async function approveWaitingOrders(db: Db, now = new Date()) {
  const rows = await db
    .select()
    .from(approvalDoc)
    .where(and(eq(approvalDoc.formCode, LEAVE_FORM), eq(approvalDoc.status, "draft"), isNull(approvalDoc.cancelsId)));
  let n = 0;
  for (const doc of rows) {
    const data = doc.data as LeaveData;
    if (!data?.orderedBy || !doc.drafterId) continue;
    const roles = (await db.select({ role: userRole.role }).from(userRole).where(eq(userRole.userId, data.orderedBy))).map((r) => r.role);
    if (await confirmOrder(db, doc, data, roles, now)) n++;
  }
  return n;
}

/** 받은 연장근무 지시(아직 답하지 않은 것) */
export async function pendingOrders(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(approvalDoc)
    .where(and(eq(approvalDoc.formCode, LEAVE_FORM), eq(approvalDoc.drafterId, userId), eq(approvalDoc.status, "draft"), isNull(approvalDoc.cancelsId)));
  return rows.map((d) => ({ doc: d, data: d.data as LeaveData })).filter((r) => r.data.orderedBy);
}

/** 직원이 지시에 답한다. 동의 → 상신(지시한 사람이 결재 담당이면 바로 승인), 거절 → 버리고 지시한 사람에게 알림 */
export async function answerOrder(db: Db, actor: Actor, docId: string, agree: boolean, note: string, now = new Date()) {
  const [doc] = await db.select().from(approvalDoc).where(eq(approvalDoc.id, docId));
  const data = doc?.data as LeaveData | undefined;
  if (!doc || doc.formCode !== LEAVE_FORM || !data?.orderedBy) throw new LeaveError("없는 연장근무 지시입니다");
  if (doc.drafterId !== actor.id) throw new LeaveError("지시받은 본인만 답할 수 있습니다");
  if (doc.status !== "draft") throw new LeaveError("이미 답한 지시입니다");
  if (!agree) {
    if (!note.trim()) throw new LeaveError("거절하는 이유를 적어 주세요");
    await withdrawAndDiscard(db, doc.id, actor.id, now);
    await notifyUser(db, data.orderedBy, `연장근무 지시 거절: ${doc.title} — ${note.trim()}`, `ot-no-${doc.id}`, "/staff/attendance");
    return "declined" as const;
  }
  if (data.fromDate < seoulDate(now) || (data.fromDate === seoulDate(now) && data.fromTime < seoulHM(now)))
    throw new LeaveError("지시한 시각이 지났습니다. 이미 일했으면 '연장근무'를 사후 신청하세요");
  await submit(db, doc.id, actor.id, now);
  try {
    await act(db, doc.id, data.orderedBy, "approve", "지시한 연장근무(본인 동의)", now);
    return "approved" as const;
  } catch {
    return "submitted" as const; // 지시한 사람이 이 단계 담당이 아니면 결재선대로 기다린다
  }
}

/** 근태 목록: 본인 것, 또는(대표·공장장·회계) 모두. 기간은 시작일 기준 */
export async function listLeaves(db: Db, actor: Actor, opts: { all?: boolean; from?: string; to?: string } = {}) {
  const all = opts.all && canSeeTeamLeave(actor);
  const rows = await db
    .select({ doc: approvalDoc, name: appUser.name })
    .from(approvalDoc)
    .leftJoin(appUser, eq(appUser.id, approvalDoc.drafterId))
    .where(and(eq(approvalDoc.formCode, LEAVE_FORM), isNull(approvalDoc.cancelsId), all ? undefined : eq(approvalDoc.drafterId, actor.id)))
    .orderBy(desc(approvalDoc.createdAt))
    .limit(300);
  return rows
    .map((r) => ({ ...r, data: r.doc.data as LeaveData }))
    .filter((r) => (!opts.from || r.data.toDate >= opts.from) && (!opts.to || r.data.fromDate <= opts.to));
}

// ── 재직증명서 ─────────────────────────────────────────────

export type CertData = { purpose: string; submitTo: string; copies: number };
export const CERT_PURPOSES = ["금융기관 제출", "관공서 제출", "비자·출입국", "학교 제출", "개인 보관"];

export async function requestCertificate(db: Db, actor: Actor, input: { purpose: string; submitTo: string; copies: number }, now = new Date()) {
  const prof = await hiredOnOf(db, actor.id);
  if (!prof?.hiredOn) throw new LeaveError("근로자 명부에 입사일이 없어 재직증명서를 만들 수 없습니다. 회계 담당에게 명부 작성을 요청하세요");
  if (prof.leftOn) throw new LeaveError("퇴직한 직원은 경력증명서로 발급합니다(대표에게 요청)");
  if (!input.purpose.trim()) throw new LeaveError("용도를 적어 주세요");
  if (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > 5) throw new LeaveError("부수는 1~5부입니다");
  const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id));
  const data: CertData = { purpose: input.purpose.trim(), submitTo: input.submitTo.trim(), copies: input.copies };
  const doc = await createDraft(db, { formCode: CERT_FORM, title: `재직증명서 ${u?.name ?? ""} (${data.purpose})`, data, drafterId: actor.id }, now);
  await submit(db, doc.id, actor.id, now);
  return doc;
}

export async function listCertificates(db: Db, actor: Actor) {
  const all = can(actor, "cert.all");
  return db
    .select({ doc: approvalDoc, name: appUser.name })
    .from(approvalDoc)
    .leftJoin(appUser, eq(appUser.id, approvalDoc.drafterId))
    .where(and(eq(approvalDoc.formCode, CERT_FORM), isNull(approvalDoc.cancelsId), all ? undefined : eq(approvalDoc.drafterId, actor.id)))
    .orderBy(desc(approvalDoc.createdAt))
    .limit(100);
}

/** 인쇄용: 확정된 신청서만, 본인·대표·회계만 */
export async function certificateView(db: Db, actor: Actor, docId: string) {
  const [d] = await db.select().from(approvalDoc).where(and(eq(approvalDoc.id, docId), eq(approvalDoc.formCode, CERT_FORM)));
  if (!d) throw new LeaveError("없는 신청서입니다");
  const staff = can(actor, "cert.all");
  if (d.drafterId !== actor.id && !staff) throw new LeaveError("본인과 대표·회계 담당만 볼 수 있습니다");
  if (!DONE.includes(d.status) || !d.confirmedAt) throw new LeaveError("대표 승인 뒤에 인쇄할 수 있습니다");
  return { doc: d, data: d.data as CertData, issuedOn: seoulDate(d.confirmedAt) };
}

// ── 지난 토요일 연장 소급 지우기(대표 2026-12-21) ─────────────
// "토요일 근무는 별도 연장지시가 없는 한 기본급여에 포함", "기존 토요일 근무를 연장근로에서 빼고 지시도 삭제하라".
// 새 버전 뒤 한 번: 오늘 전 토요일 등 휴무일(일요일 아닌 정기 쉬는 요일)의 연장근무(지시·신청) 문서를 대표 이름으로 지운다
// (확정 = 취소 문서, 결재 중 = 반려, 임시 = 버림 — removeLeave 와 같음). 지운 문서 목록은 app_config 에 남긴다. 직원 알림은 보내지 않는다

export const SAT_OT_RETRO_KEY = "staff.sat_ot_retro";
export type SatOtRetro = { doneAt: string; docs: { id: string; docNo: string | null; name: string | null; day: string; from: string; to: string; ordered: boolean; status: string }[] };

export async function satOtRetroTick(db: Db, now = new Date()) {
  const { appConfig } = await import("@/db/schema");
  const [done] = await db.select({ key: appConfig.key }).from(appConfig).where(eq(appConfig.key, SAT_OT_RETRO_KEY));
  if (done) return 0;
  const [owner] = await db
    .select({ id: appUser.id })
    .from(userRole)
    .innerJoin(appUser, eq(appUser.id, userRole.userId))
    .where(and(eq(userRole.role, "owner"), eq(appUser.active, true)))
    .orderBy(appUser.createdAt);
  if (!owner) return 0;
  // 먼저 자리를 잡아 두 번 돌지 않게 한다(1분 보고가 겹쳐도 한 번)
  const claimed = await db.insert(appConfig).values({ key: SAT_OT_RETRO_KEY, data: { doneAt: null, docs: [] }, updatedAt: now }).onConflictDoNothing().returning({ key: appConfig.key });
  if (!claimed.length) return 0;
  const roles = (await db.select({ role: userRole.role }).from(userRole).where(eq(userRole.userId, owner.id))).map((r) => r.role as Role);
  const actor = { id: owner.id, roles };
  const { weeklyOffOnly } = await import("@/modules/platform/business-days");
  const cal = await loadShopCalendar(db);
  const today = seoulDate(now);
  const rows = await db
    .select({ doc: approvalDoc, name: appUser.name })
    .from(approvalDoc)
    .leftJoin(appUser, eq(appUser.id, approvalDoc.drafterId))
    .where(and(eq(approvalDoc.formCode, LEAVE_FORM), isNull(approvalDoc.cancelsId), inArray(approvalDoc.status, ["draft", "in_progress", "confirmed", "checked"])));
  const out: SatOtRetro["docs"] = [];
  for (const r of rows) {
    const d = r.doc.data as LeaveData;
    if (d?.leaveKind !== "overtime" || !(d.fromDate < today) || !weeklyOffOnly(cal, d.fromDate)) continue;
    try {
      await removeLeave(db, actor, r.doc.id, "토요일 근무는 기본급 포함(대표 2026-12-21 소급)", now, true);
      out.push({ id: r.doc.id, docNo: r.doc.docNo, name: r.name, day: d.fromDate, from: d.fromTime, to: d.toTime, ordered: !!d.orderedBy, status: r.doc.status });
    } catch {
      // 이미 취소된 문서 등은 건너뜀
    }
  }
  const data: SatOtRetro = { doneAt: now.toISOString(), docs: out };
  await db.update(appConfig).set({ data, updatedAt: now }).where(eq(appConfig.key, SAT_OT_RETRO_KEY));
  return out.length;
}
