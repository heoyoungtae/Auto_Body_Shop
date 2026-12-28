// 일용근로자 등록·근무 기록·일당 지급·신고 자료(대표 2026-12-23 '추천대로 진행').
// - 등록(인사·급여 › 직원 등록 › 일용근로자): 로그인 계정 없이. 대표·회계 담당(staff.roster).
// - 근무 넣기(인사·급여 › 일용직): 사람·날짜(하루 또는 며칠)·시작·끝 시각·도운 공정. 대표·공장장·회계(leave.team).
//   저장할 때 그날 임금·고용보험·소득세를 계산해 고정한다. 지급한 날은 고치지 않는다.
// - 일용직은 작업 칸을 누르지 않는다. 휴게 뺀 근무시간 전부를 고른 공정의 '보조 시간'으로 작업시간 분석에 넣는다(대표 2026-12-23).
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { bankTx, dailyWork, dailyWorker } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { decrypt, encrypt } from "@/modules/auth/crypto";
import { writeAudit } from "@/modules/platform/audit";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { UserError } from "@/modules/platform/errors";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays, seoulDate } from "@/modules/platform/time";
import { loadPartsTask } from "@/modules/repair/parts-task-store";
import { breaksOf } from "@/modules/repair/work-rules";
import {
  addMonths,
  currentStretch,
  DAILY_HELPS,
  DAILY_PAY_TYPES,
  dailyMusts,
  dailyPay,
  dateRange,
  employerIns,
  fmtRrn,
  hmMin,
  hourlyOf,
  isDailyHelp,
  maskRrn,
  monthCount,
  RRN,
  weeklyHolidayChecks,
  workSpan,
  type DailyPayType,
  type MustPolicy,
} from "./daily-rules";
import { isLegal5 } from "./headcount";

export class DailyError extends UserError {}
type Actor = { id: string; roles: Role[] };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const mustPolicy = (pol: Awaited<ReturnType<typeof loadPolicy>>): MustPolicy => ({
  gapDays: pol["hr.daily_gap_days"],
  regularMonths: pol["hr.daily_regular_months"],
  insDays: pol["hr.daily_ins_days"],
  insHours: pol["hr.daily_ins_hours"],
  pensionPay: pol["ins.daily_pension_pay"],
});
const PHONE = /^0\d{8,10}$/;
const digits = (x: string) => x.replace(/[^\d]/g, "");
const fmtPhone = (x: string) => digits(x).replace(/^(01\d|0\d{1,2})(\d{3,4})(\d{4})$/, "$1-$2-$3");
const dec = (v: string | null) => {
  if (!v) return "";
  try {
    return decrypt(v);
  } catch {
    return "";
  }
};

/** 등록·고치기(대표·회계) */
export const canRegisterDaily = (a: Actor) => can(a, "staff.roster");
/** 근무 넣기·보기(대표·공장장·회계) */
export const canDailyWork = (a: Actor) => can(a, "leave.team") || can(a, "staff.roster");
/** 지급·신고 자료·주민번호 보기(대표·회계) */
export const canDailyPay = (a: Actor) => can(a, "payroll.prepare");

export type DailyWorkerInput = {
  name: string;
  phone: string;
  rrn: string;
  address: string;
  bank: string;
  account: string;
  holder: string;
  hiredOn: string;
  job: string;
  jobCode: string;
  payType: string;
  payAmount: number;
  workStart: string;
  workEnd: string;
  breakStart: string;
  breakEnd: string;
  helps: string[];
  note: string;
  /** 외국인(체류자격 확인 대상) */
  foreigner?: boolean;
  /** 외국인 체류자격 확인한 날 */
  stayCheckedOn?: string;
  /** 근로계약서 서명 받은 날 */
  contractSignedOn?: string;
};

/** 그 사람의 휴게(등록한 점심 + 설정 › 작업·검사 기준의 오전·오후·저녁 휴게) */
async function breaksFor(db: Db, w: { breakStart: string | null; breakEnd: string | null }) {
  const pt = await loadPartsTask(db);
  const s = hmMin(w.breakStart);
  const e = hmMin(w.breakEnd);
  return breaksOf(pt.hours, s != null && e != null && e > s ? { from: s, to: e } : null);
}

async function schedMinutesOf(db: Db, w: { workStart: string; workEnd: string; breakStart: string | null; breakEnd: string | null }) {
  return workSpan(w.workStart, w.workEnd, await breaksFor(db, w))?.minutes ?? 0;
}

/** 일용근로자 등록·고치기 */
export async function saveDailyWorker(db: Db, actor: Actor, input: DailyWorkerInput, id?: string, now = new Date()) {
  if (!canRegisterDaily(actor)) throw new DailyError("일용근로자 등록은 대표·회계 담당이 합니다");
  const name = input.name.trim();
  if (!name) throw new DailyError("이름을 적어 주세요");
  if (!PHONE.test(digits(input.phone))) throw new DailyError("휴대폰 번호를 확인해 주세요. 예: 010-1234-5678");
  const before = id ? (await db.select().from(dailyWorker).where(eq(dailyWorker.id, id)))[0] : undefined;
  if (id && !before) throw new DailyError("없는 일용근로자입니다");
  // 주민번호: 고칠 때 비워 두면 그대로 둔다(화면엔 가린 값만 보임)
  const rrnIn = input.rrn.trim();
  if (!rrnIn && !before?.rrnEnc) throw new DailyError("주민등록번호(외국인은 외국인등록번호)를 적어 주세요. 근로내용확인신고·원천징수에 필요합니다");
  if (rrnIn && !RRN.test(rrnIn.replace(/\s/g, ""))) throw new DailyError("주민등록번호는 13자리입니다. 예: 900101-1234567");
  if (!(input.payType in DAILY_PAY_TYPES)) throw new DailyError("일당제·시급제를 골라 주세요");
  if (!Number.isFinite(input.payAmount) || input.payAmount <= 0) throw new DailyError(input.payType === "hourly" ? "시급을 적어 주세요" : "일당을 적어 주세요");
  const sched = await schedMinutesOf(db, input);
  if (sched <= 0) throw new DailyError("기본 근무시간을 확인해 주세요(끝이 시작보다 늦어야 합니다)");
  if ((input.breakStart || input.breakEnd) && !(hmMin(input.breakStart) != null && hmMin(input.breakEnd) != null && hmMin(input.breakEnd)! > hmMin(input.breakStart)!)) throw new DailyError("휴게 시작·끝을 확인해 주세요");
  const pol = await loadPolicy(db);
  const hourly = hourlyOf(input.payType as DailyPayType, input.payAmount, sched);
  if (hourly < pol["wage.minimum_hourly"])
    throw new DailyError(
      `시간당 ${hourly.toLocaleString("ko-KR")}원으로 최저임금 ${pol["wage.minimum_hourly"].toLocaleString("ko-KR")}원보다 적습니다(최저임금법 제6조)${input.payType === "daily" ? `. 하루 ${Math.round((sched / 60) * 10) / 10}시간이면 일당 ${Math.ceil((pol["wage.minimum_hourly"] * sched) / 60).toLocaleString("ko-KR")}원 이상이어야 합니다` : ""}`,
    );
  if (!ISO.test(input.hiredOn)) throw new DailyError("입사일을 골라 주세요");
  const helps = [...new Set(input.helps.filter(isDailyHelp))];
  if (!helps.length) throw new DailyError("기본 보조 공정(탈부착·판금·샌딩·도장)을 하나 이상 골라 주세요");
  const bank = input.account.trim() ? { bank: input.bank.trim(), account: input.account.trim(), holder: input.holder.trim() || name } : null;
  if (bank && !bank.bank) throw new DailyError("입금 은행을 적어 주세요");
  const values = {
    name,
    phoneEnc: encrypt(fmtPhone(input.phone), "sensitive"),
    rrnEnc: rrnIn ? encrypt(fmtRrn(rrnIn.replace(/\s/g, "")), "sensitive") : before!.rrnEnc,
    addressEnc: input.address.trim() ? encrypt(input.address.trim(), "sensitive") : null,
    bankEnc: bank ? encrypt(JSON.stringify(bank), "sensitive") : null,
    hiredOn: input.hiredOn,
    job: input.job.trim() || "작업 보조",
    jobCode: input.jobCode.trim() || null,
    payType: input.payType,
    payAmount: Math.round(input.payAmount),
    workStart: input.workStart,
    workEnd: input.workEnd,
    breakStart: input.breakStart || null,
    breakEnd: input.breakEnd || null,
    helps,
    note: input.note.trim() || null,
    foreigner: !!input.foreigner,
    stayCheckedOn: input.foreigner && ISO.test(input.stayCheckedOn ?? "") ? input.stayCheckedOn! : null,
    contractSignedOn: ISO.test(input.contractSignedOn ?? "") ? input.contractSignedOn! : null,
    updatedBy: actor.id,
    updatedAt: now,
  };
  let wid = id;
  if (id) await db.update(dailyWorker).set(values).where(eq(dailyWorker.id, id));
  else [{ id: wid }] = await db.insert(dailyWorker).values({ ...values, createdBy: actor.id }).returning({ id: dailyWorker.id });
  // 개인정보는 감사 기록에 남기지 않는다
  await writeAudit(db, { actorId: actor.id, action: id ? "daily.worker_edit" : "daily.worker_add", entityType: "daily_worker", entityId: wid!, after: { name, payType: values.payType, payAmount: values.payAmount, workStart: values.workStart, workEnd: values.workEnd, helps } });
  return wid!;
}

/** 꼭 할 일 끝냄 표시: 근로계약서 서명 받음·외국인 체류자격 확인함(그날 날짜로) */
export async function markDailyMust(db: Db, actor: Actor, id: string, what: "contract" | "stay", on: string) {
  if (!canRegisterDaily(actor)) throw new DailyError("대표·회계 담당이 합니다");
  if (!ISO.test(on)) throw new DailyError("날짜를 확인해 주세요");
  const [w] = await db.select({ id: dailyWorker.id, foreigner: dailyWorker.foreigner }).from(dailyWorker).where(eq(dailyWorker.id, id));
  if (!w) throw new DailyError("없는 일용근로자입니다");
  if (what === "stay" && !w.foreigner) throw new DailyError("외국인으로 등록한 사람만 체류자격을 확인합니다");
  await db
    .update(dailyWorker)
    .set(what === "contract" ? { contractSignedOn: on, updatedBy: actor.id, updatedAt: new Date() } : { stayCheckedOn: on, updatedBy: actor.id, updatedAt: new Date() })
    .where(eq(dailyWorker.id, id));
  await writeAudit(db, { actorId: actor.id, action: what === "contract" ? "daily.contract_signed" : "daily.stay_checked", entityType: "daily_worker", entityId: id, after: { on } });
}

/** 더 부르지 않음 / 다시 부름(기록은 그대로) */
export async function setDailyActive(db: Db, actor: Actor, id: string, active: boolean) {
  if (!canRegisterDaily(actor)) throw new DailyError("대표·회계 담당이 합니다");
  await db.update(dailyWorker).set({ active, updatedBy: actor.id, updatedAt: new Date() }).where(eq(dailyWorker.id, id));
  await writeAudit(db, { actorId: actor.id, action: active ? "daily.worker_on" : "daily.worker_off", entityType: "daily_worker", entityId: id });
}

export type DailyWorkerView = Awaited<ReturnType<typeof listDailyWorkers>>[number];
/** 목록: 주민번호는 가려서, 계좌는 지급하는 사람만 */
export async function listDailyWorkers(db: Db, actor: Actor) {
  if (!canDailyWork(actor)) throw new DailyError("대표·공장장·회계 담당이 봅니다");
  const rows = await db.select().from(dailyWorker).orderBy(desc(dailyWorker.active), asc(dailyWorker.name));
  const pay = canDailyPay(actor);
  const seen = canRegisterDaily(actor);
  const works = rows.length ? await db.select({ workerId: dailyWork.workerId, workDate: dailyWork.workDate }).from(dailyWork).where(inArray(dailyWork.workerId, rows.map((r) => r.id))) : [];
  return rows.map((r) => {
    const dates = works.filter((w) => w.workerId === r.id).map((w) => w.workDate).sort();
    let bank: { bank: string; account: string; holder: string } | null = null;
    if (pay && r.bankEnc) {
      try {
        bank = JSON.parse(dec(r.bankEnc));
      } catch {
        bank = null;
      }
    }
    return {
      id: r.id,
      name: r.name,
      phone: seen || pay ? dec(r.phoneEnc) : "",
      rrnMasked: seen || pay ? maskRrn(dec(r.rrnEnc)) : "",
      address: seen ? dec(r.addressEnc) : "",
      bank,
      hiredOn: r.hiredOn ?? "",
      job: r.job,
      jobCode: r.jobCode ?? "",
      payType: r.payType as DailyPayType,
      payAmount: r.payAmount,
      workStart: r.workStart,
      workEnd: r.workEnd,
      breakStart: r.breakStart ?? "",
      breakEnd: r.breakEnd ?? "",
      helps: r.helps,
      note: r.note ?? "",
      foreigner: r.foreigner,
      stayCheckedOn: r.stayCheckedOn ?? "",
      contractSignedOn: r.contractSignedOn ?? "",
      active: r.active,
      firstOn: dates[0] ?? null,
      lastOn: dates[dates.length - 1] ?? null,
      days: dates.length,
    };
  });
}

export type DailyWorkInput = { workerId: string; from: string; to: string; workStart: string; workEnd: string; helps: string[]; note: string };

/** 근무 넣기: 하루 또는 며칠(같은 시간). 이미 넣은 날은 지급 전이면 새 값으로 바꾼다 */
export async function addDailyWork(db: Db, actor: Actor, input: DailyWorkInput, now = new Date()) {
  if (!canDailyWork(actor)) throw new DailyError("일용직 근무는 대표·공장장·회계 담당이 넣습니다");
  const [w] = await db.select().from(dailyWorker).where(eq(dailyWorker.id, input.workerId));
  if (!w) throw new DailyError("일용근로자를 골라 주세요");
  if (!ISO.test(input.from)) throw new DailyError("일한 날을 골라 주세요");
  const to = ISO.test(input.to) ? input.to : input.from;
  if (to < input.from) throw new DailyError("끝 날이 첫 날보다 앞섭니다");
  const days = dateRange(input.from, to);
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 864e5 >= 31) throw new DailyError("한 번에 31일까지 넣습니다");
  if (input.from > addDays(seoulDate(now), 31)) throw new DailyError("한 달 넘게 뒤의 날은 넣지 않습니다");
  const helps = [...new Set(input.helps.filter(isDailyHelp))];
  if (!helps.length) throw new DailyError("도운 공정(탈부착·판금·샌딩·도장)을 하나 이상 골라 주세요");
  const brks = await breaksFor(db, w);
  const span = workSpan(input.workStart, input.workEnd, brks);
  if (!span || span.minutes <= 0) throw new DailyError("시작·끝 시각을 확인해 주세요(끝이 시작보다 늦어야 합니다)");
  const sched = workSpan(w.workStart, w.workEnd, brks)?.minutes ?? span.minutes;
  const exist = await db.select().from(dailyWork).where(and(eq(dailyWork.workerId, w.id), inArray(dailyWork.workDate, days)));
  const paid = exist.filter((e) => e.paidAt);
  if (paid.length) throw new DailyError(`${paid.map((e) => e.workDate.slice(5)).join(", ")}은 이미 지급해서 고칠 수 없습니다. 그 날을 빼고 넣어 주세요`);
  const pol = await loadPolicy(db, input.from);
  const taxPol = {
    deduct: pol["tax.daily_deduct"],
    rate: pol["tax.daily_rate"],
    credit: pol["tax.daily_credit"],
    smallSkip: pol["tax.small_skip"],
    employmentRate: pol["ins.employment_rate"],
    insByCompany: pol["pay.ins_by_company"] === 1,
  };
  for (const d of days) {
    const legal5 = await isLegal5(db, d);
    const p = dailyPay({ payType: w.payType as DailyPayType, payAmount: w.payAmount, minutes: span.minutes, schedMinutes: sched, legal5, otHourPay: pol["pay.ot_hour_pay"] }, taxPol);
    const values = {
      workerId: w.id,
      workDate: d,
      workStart: input.workStart,
      workEnd: input.workEnd,
      breakMinutes: span.breakMinutes,
      minutes: span.minutes,
      schedMinutes: sched,
      helps,
      payType: w.payType,
      payAmount: w.payAmount,
      basePay: p.basePay,
      otMinutes: p.otMinutes,
      otPay: p.otPay,
      gross: p.gross,
      insEmployment: p.insEmployment,
      insByCompany: p.insByCompany,
      insEmployer: employerIns(p.gross, pol),
      taxable: p.taxable,
      incomeTax: p.incomeTax,
      localTax: p.localTax,
      net: p.net,
      legal5,
      note: input.note.trim() || null,
      updatedAt: now,
    };
    await db
      .insert(dailyWork)
      .values({ ...values, createdBy: actor.id })
      .onConflictDoUpdate({ target: [dailyWork.workerId, dailyWork.workDate], set: values });
  }
  await writeAudit(db, { actorId: actor.id, action: "daily.work", entityType: "daily_worker", entityId: w.id, after: { from: input.from, to, start: input.workStart, end: input.workEnd, helps, days: days.length } });
  return { days: days.length, replaced: exist.length };
}

/** 근무 지우기(지급 전만) */
export async function removeDailyWork(db: Db, actor: Actor, id: string) {
  if (!canDailyWork(actor)) throw new DailyError("대표·공장장·회계 담당이 합니다");
  const [r] = await db.select().from(dailyWork).where(eq(dailyWork.id, id));
  if (!r) throw new DailyError("없는 근무 기록입니다");
  if (r.paidAt) throw new DailyError("지급한 날은 지울 수 없습니다");
  await db.delete(dailyWork).where(eq(dailyWork.id, id));
  await writeAudit(db, { actorId: actor.id, action: "daily.work_remove", entityType: "daily_worker", entityId: r.workerId, after: { date: r.workDate } });
}

/** 지급 기록(여러 날 한꺼번에) */
export const DAILY_PAY_METHODS = { transfer: "계좌 이체", cash: "현금" } as const;
export type DailyPayMethod = keyof typeof DAILY_PAY_METHODS;

export async function markDailyPaid(db: Db, actor: Actor, ids: string[], now = new Date(), method: DailyPayMethod = "transfer") {
  if (!canDailyPay(actor)) throw new DailyError("일당 지급 기록은 대표·회계 담당이 합니다");
  if (!ids.length) throw new DailyError("지급한 날을 골라 주세요");
  const rows = await db.select().from(dailyWork).where(and(inArray(dailyWork.id, ids), isNull(dailyWork.paidAt)));
  if (!rows.length) throw new DailyError("이미 지급했거나 없는 기록입니다");
  if (!(method in DAILY_PAY_METHODS)) throw new DailyError("지급 방법(계좌 이체·현금)을 골라 주세요");
  await db.update(dailyWork).set({ paidAt: now, paidBy: actor.id, payMethod: method, updatedAt: now }).where(inArray(dailyWork.id, rows.map((r) => r.id)));
  for (const wid of new Set(rows.map((r) => r.workerId)))
    await writeAudit(db, { actorId: actor.id, action: "daily.paid", entityType: "daily_worker", entityId: wid, after: { days: rows.filter((r) => r.workerId === wid).map((r) => r.workDate), net: rows.filter((r) => r.workerId === wid).reduce((t, r) => t + r.net, 0), method } });
  return rows.length;
}

export type DailyWorkRow = typeof dailyWork.$inferSelect & { name: string };
/** 기간 근무 기록(사람 이름 붙임) */
export async function dailyWorksIn(db: Db, from: string, to: string, workerId?: string): Promise<DailyWorkRow[]> {
  const rows = await db
    .select({ w: dailyWork, name: dailyWorker.name })
    .from(dailyWork)
    .innerJoin(dailyWorker, eq(dailyWorker.id, dailyWork.workerId))
    .where(and(gte(dailyWork.workDate, from), lte(dailyWork.workDate, to), workerId ? eq(dailyWork.workerId, workerId) : undefined))
    .orderBy(asc(dailyWork.workDate), asc(dailyWorker.name));
  return rows.map((r) => ({ ...r.w, name: r.name }));
}

const monthEnd = (ym: string) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;

/** 한 달 화면: 근무 기록·사람별 합계·주휴 확인·가입 확인 */
export async function dailyMonth(db: Db, actor: Actor, ym: string) {
  if (!canDailyWork(actor)) throw new DailyError("대표·공장장·회계 담당이 봅니다");
  const from = `${ym}-01`;
  const to = monthEnd(ym);
  const [rows, cal] = await Promise.all([dailyWorksIn(db, from, to), loadShopCalendar(db)]);
  const people = new Map<string, { workerId: string; name: string; days: number; minutes: number; gross: number; incomeTax: number; localTax: number; ins: number; net: number; unpaid: number }>();
  for (const r of rows) {
    const p = people.get(r.workerId) ?? { workerId: r.workerId, name: r.name, days: 0, minutes: 0, gross: 0, incomeTax: 0, localTax: 0, ins: 0, net: 0, unpaid: 0 };
    p.days++;
    p.minutes += r.minutes;
    p.gross += r.gross;
    p.incomeTax += r.incomeTax;
    p.localTax += r.localTax;
    p.ins += r.insEmployment;
    p.net += r.net;
    if (!r.paidAt) p.unpaid += r.net;
    people.set(r.workerId, p);
  }
  const holiday = [...people.keys()].flatMap((wid) =>
    weeklyHolidayChecks(
      rows.filter((r) => r.workerId === wid).map((r) => ({ workDate: r.workDate, minutes: r.minutes, hourly: hourlyOf(r.payType as DailyPayType, r.payAmount, r.schedMinutes) })),
      (d) => isBusinessDay(cal, d),
    ).map((h) => ({ ...h, workerId: wid, name: people.get(wid)!.name })),
  );
  return { rows, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, "ko")), holiday, pay: canDailyPay(actor) };
}

/**
 * 근로내용확인신고(고용·산재, 다음 달 15일까지)·일용근로소득 지급명세서(다음 달 말일) 작성 자료.
 * 신고서 국세청 칸(지급액·비과세·소득세·지방소득세)까지 채워 내면 지급명세서를 낸 것으로 본다(소득세법 시행령 제213조 ④).
 * 공단 전자신고(EDI) 올리기 양식과 칸 차례는 확인하지 않았다 — 이 자료를 보고 옮겨 적는다.
 */
export async function dailyReport(db: Db, actor: Actor, ym: string) {
  if (!canDailyPay(actor)) throw new DailyError("신고 자료는 대표·회계 담당이 봅니다");
  const rows = await dailyWorksIn(db, `${ym}-01`, monthEnd(ym));
  const ids = [...new Set(rows.map((r) => r.workerId))];
  const workers = ids.length ? await db.select().from(dailyWorker).where(inArray(dailyWorker.id, ids)) : [];
  await writeAudit(db, { actorId: actor.id, action: "daily.report", entityType: "daily_worker", entityId: null, after: { ym, people: ids.length } });
  return workers
    .map((w) => {
      const mine = rows.filter((r) => r.workerId === w.id);
      const minutes = mine.reduce((t, r) => t + r.minutes, 0);
      return {
        name: w.name,
        rrn: dec(w.rrnEnc),
        jobCode: w.jobCode ?? "",
        dates: mine.map((r) => Number(r.workDate.slice(8))),
        days: mine.length,
        avgHours: mine.length ? Math.round((minutes / 60 / mine.length) * 10) / 10 : 0,
        /** 보수총액(고용보험 보수 = 과세 근로소득) */
        insPay: mine.reduce((t, r) => t + r.taxable, 0),
        /** 임금총액(근로기준법 임금) */
        wage: mine.reduce((t, r) => t + r.gross, 0),
        /** 국세청: 지급액(과세)·비과세·소득세·지방소득세 */
        taxable: mine.reduce((t, r) => t + r.taxable, 0),
        taxfree: 0,
        incomeTax: mine.reduce((t, r) => t + r.incomeTax, 0),
        localTax: mine.reduce((t, r) => t + r.localTax, 0),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/**
 * 지급한 일용직 임금을 사람·지급일로 묶는다(장부·입출금·통장 잇기·월 마감·보고서가 같이 쓴다).
 * id = 근로자 id:지급일. 회사 몫 보험료가 비어 있는 예전 기록은 지금 설정 요율로 센다.
 */
export async function dailyPaidGroups(db: Db, from: string, to: string) {
  const rows = await db
    .select({ w: dailyWork, name: dailyWorker.name })
    .from(dailyWork)
    .innerJoin(dailyWorker, eq(dailyWorker.id, dailyWork.workerId))
    .where(and(isNotNull(dailyWork.paidAt), gte(dailyWork.paidAt, new Date(`${from}T00:00:00+09:00`)), lte(dailyWork.paidAt, new Date(`${to}T23:59:59.999+09:00`))));
  if (!rows.length) return [];
  const pol = rows.some((r) => r.w.insEmployer == null) ? await loadPolicy(db) : null;
  const by = new Map<string, { id: string; workerId: string; name: string; on: string; method: DailyPayMethod; days: string[]; gross: number; insCo: number; ins: number; tax: number; local: number; employer: number; net: number }>();
  for (const { w, name } of rows) {
    const on = seoulDate(w.paidAt!);
    const method = (w.payMethod === "cash" ? "cash" : "transfer") as DailyPayMethod;
    const id = `${w.workerId}:${on}${method === "cash" ? ":cash" : ""}`;
    const g = by.get(id) ?? { id, workerId: w.workerId, name, on, method, days: [], gross: 0, insCo: 0, ins: 0, tax: 0, local: 0, employer: 0, net: 0 };
    g.days.push(w.workDate);
    g.gross += w.gross;
    g.ins += w.insEmployment;
    if (w.insByCompany) g.insCo += w.insEmployment;
    g.tax += w.incomeTax;
    g.local += w.localTax;
    g.employer += w.insEmployer ?? employerIns(w.gross, pol!);
    g.net += w.net;
    by.set(id, g);
  }
  return [...by.values()].sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name, "ko"));
}
export type DailyPaidGroup = Awaited<ReturnType<typeof dailyPaidGroups>>[number];

/** 지급 취소(잘못 누름): 지급일을 지운다. 장부·통장 잇기에서도 빠진다 */
export async function unmarkDailyPaid(db: Db, actor: Actor, id: string) {
  if (!canDailyPay(actor)) throw new DailyError("일당 지급 기록은 대표·회계 담당이 합니다");
  const [r] = await db.select().from(dailyWork).where(eq(dailyWork.id, id));
  if (!r?.paidAt) throw new DailyError("지급 표시가 없는 기록입니다");
  await db.update(dailyWork).set({ paidAt: null, paidBy: null, updatedAt: new Date() }).where(eq(dailyWork.id, id));
  // 이 묶음(사람·지급일)에 이어 둔 통장 출금은 풀어 둔다(금액이 바뀌므로 다시 맞춘다)
  const gid = `${r.workerId}:${seoulDate(r.paidAt)}${r.payMethod === "cash" ? ":cash" : ""}`;
  await db.update(bankTx).set({ matchKind: null, matchId: null, matchNo: null, matchNote: null, matchedAuto: false, matchedBy: null, matchedAt: null }).where(and(eq(bankTx.matchKind, "daily"), eq(bankTx.matchId, gid)));
  await writeAudit(db, { actorId: actor.id, action: "daily.unpaid", entityType: "daily_worker", entityId: r.workerId, after: { day: r.workDate, paidOn: seoulDate(r.paidAt) } });
}

/** 작업시간 분석용: 기간 일용직 근무(휴게 뺀 분·도운 공정) */
export async function dailyHelpRows(db: Db, from: string, to: string) {
  const rows = await db
    .select({ workDate: dailyWork.workDate, minutes: dailyWork.minutes, helps: dailyWork.helps, workerId: dailyWork.workerId, gross: dailyWork.gross, insEmployment: dailyWork.insEmployment, insByCompany: dailyWork.insByCompany, insEmployer: dailyWork.insEmployer })
    .from(dailyWork)
    .where(and(gte(dailyWork.workDate, from), lte(dailyWork.workDate, to)));
  const pol = rows.some((r) => r.insEmployer == null) ? await loadPolicy(db) : null;
  // 회사가 실제로 쓴 돈: 임금 + 회사가 낸 근로자 몫 고용보험 + 회사 몫 고용·산재보험
  return rows.map((r) => ({ ...r, cost: r.gross + (r.insByCompany ? r.insEmployment : 0) + (r.insEmployer ?? employerIns(r.gross, pol!)) }));
}

type Todo = { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string };

/** 할 일: 지급 안 한 일당·신고 기한·계속 고용 한도·국민연금·건강보험 가입 확인 */
export async function dailyTodos(db: Db, actor: Actor, today: string): Promise<Todo[]> {
  const out: Todo[] = [];
  if (!canDailyPay(actor)) return out;
  const pol = await loadPolicy(db, today);
  const since = addMonths(today, -6);
  const rows = await db.select({ id: dailyWork.id, workerId: dailyWork.workerId, workDate: dailyWork.workDate, minutes: dailyWork.minutes, gross: dailyWork.gross, net: dailyWork.net, paidAt: dailyWork.paidAt, name: dailyWorker.name }).from(dailyWork).innerJoin(dailyWorker, eq(dailyWorker.id, dailyWork.workerId)).where(gte(dailyWork.workDate, since));
  if (!rows.length) return out;
  const unpaid = rows.filter((r) => !r.paidAt && r.workDate < today);
  if (unpaid.length)
    out.push({
      key: `daily-unpaid-${unpaid.length}-${unpaid[0].workDate}`,
      when: unpaid.some((r) => r.workDate < addDays(today, -7)) ? "late" : "today",
      what: `일용직 일당 지급 기록 ${unpaid.length}일`,
      detail: `${[...new Set(unpaid.map((r) => r.name))].join("·")} · 실지급 ${unpaid.reduce((t, r) => t + r.net, 0).toLocaleString("ko-KR")}원`,
      href: `/staff/daily?ym=${unpaid[0].workDate.slice(0, 7)}`,
      action: "지급 기록",
    });
  // 지난달 일한 사람이 있으면: 원천세 10일·근로내용확인신고 15일·지급명세서 말일(이번 달 15일까지 띄움)
  const prev = addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  if (rows.some((r) => r.workDate.startsWith(prev)) && Number(today.slice(8)) <= 15)
    out.push({
      key: `daily-report-${prev}`,
      when: Number(today.slice(8)) >= 10 ? "today" : "soon",
      what: `${prev} 일용직 원천세(10일)·근로내용확인신고(15일)`,
      detail: "신고서 국세청 칸까지 채우면 일용근로소득 지급명세서를 따로 내지 않아도 됩니다",
      href: `/staff/daily/report?ym=${prev}`,
      action: "신고 자료",
    });
  // 반드시: 일한 날이 있는데 근로계약서 서명 기록이 없거나, 외국인 체류자격 확인 기록이 없으면
  const wids = [...new Set(rows.map((r) => r.workerId))];
  const ws = await db.select({ id: dailyWorker.id, name: dailyWorker.name, contractSignedOn: dailyWorker.contractSignedOn, foreigner: dailyWorker.foreigner, stayCheckedOn: dailyWorker.stayCheckedOn }).from(dailyWorker).where(inArray(dailyWorker.id, wids));
  for (const w of ws) {
    if (!w.contractSignedOn)
      out.push({
        key: `daily-contract-${w.id}`,
        when: "late",
        what: `${w.name} 일용직 근로계약서 서명 기록 없음`,
        detail: "일하기 전에 근로계약서를 써서 한 부 줘야 합니다(근로기준법 제17조, 어기면 500만 원 이하 벌금). 인쇄해 서명 받고 '서명 받음'을 누릅니다",
        href: `/staff/daily/${w.id}`,
        action: "열기",
      });
    if (w.foreigner && !w.stayCheckedOn)
      out.push({
        key: `daily-stay-${w.id}`,
        when: "late",
        what: `${w.name} 외국인 체류자격 확인 기록 없음`,
        detail: "취업할 수 있는 체류자격인지 외국인등록증으로 확인합니다(출입국관리법 제18조, 어기면 3년 이하 징역 또는 3천만 원 이하 벌금)",
        href: `/staff/daily/${w.id}`,
        action: "열기",
      });
  }
  const byWorker = new Map<string, typeof rows>();
  for (const r of rows) byWorker.set(r.workerId, [...(byWorker.get(r.workerId) ?? []), r]);
  const months = pol["hr.daily_regular_months"];
  for (const [wid, mine] of byWorker) {
    const name = mine[0].name;
    const st = currentStretch(
      mine.map((r) => r.workDate),
      pol["hr.daily_gap_days"],
    );
    if (!st || st.to < addDays(today, -pol["hr.daily_gap_days"])) continue;
    const limit = addMonths(st.from, months);
    if (today >= addDays(limit, -14))
      out.push({
        key: `daily-regular-${wid}-${st.from}`,
        when: today >= limit ? "late" : "soon",
        what: `${name} 일용 계속 고용 ${months}개월 ${today >= limit ? "넘음" : "다가옴"}`,
        detail: `${st.from}부터 이어서 일함(${st.days}일). ${months}개월 넘게 계속 고용하면 일반 근로자로 원천징수·연말정산합니다. 계속 쓸지 정해 근로계약서를 새로 씁니다`,
        href: `/staff/daily/${wid}`,
        action: "확인",
      });
    // 1개월 넘게 이어서 일하고 그 달 8일 이상(또는 60시간·220만 원 이상) → 국민연금·건강보험 가입 확인
    if (addMonths(st.from, 1) <= st.to) {
      for (const ym of [prev, today.slice(0, 7)]) {
        const m = monthCount(mine, ym);
        const pay = mine.filter((r) => r.workDate.startsWith(ym)).reduce((t, r) => t + r.gross, 0);
        const hit = m.days >= pol["hr.daily_ins_days"] || m.minutes >= pol["hr.daily_ins_hours"] * 60 || (pol["ins.daily_pension_pay"] > 0 && pay >= pol["ins.daily_pension_pay"]);
        if (!hit) continue;
        out.push({
          key: `daily-ins-${wid}-${ym}`,
          when: "today",
          what: `${name} ${ym} 국민연금·건강보험 가입 확인`,
          detail: `1개월 넘게 이어서 일함, ${ym} ${m.days}일·${Math.round(m.minutes / 60)}시간·${pay.toLocaleString("ko-KR")}원. 가입 대상이면 사업장 가입 신고를 합니다(앱은 보험료를 떼지 않음)`,
          href: `/staff/daily/${wid}`,
          action: "확인",
        });
        break;
      }
    }
  }
  return out;
}

/** 한 사람 화면: 등록 내용·근무 기록·지금 이어지는 고용 기간 */
export async function dailyWorkerDetail(db: Db, actor: Actor, id: string) {
  const list = await listDailyWorkers(db, actor);
  const w = list.find((x) => x.id === id);
  if (!w) throw new DailyError("없는 일용근로자입니다");
  const pol = await loadPolicy(db);
  const works = await db.select().from(dailyWork).where(eq(dailyWork.workerId, id)).orderBy(desc(dailyWork.workDate)).limit(400);
  const st = currentStretch(
    works.map((r) => r.workDate),
    pol["hr.daily_gap_days"],
  );
  const musts = dailyMusts(w, works, mustPolicy(pol), seoulDate());
  return { w, works, musts, stretch: st, limit: st ? addMonths(st.from, pol["hr.daily_regular_months"]) : null, months: pol["hr.daily_regular_months"], helps: DAILY_HELPS };
}
