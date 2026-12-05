// 거래처 청구 기준 저장·불러오기(app_config 'ledger.basis', 대표 2026-12-04 "모든 규칙은 설정에서").
// 기본값(청구 기간·양식·자동 발행·발행 대기 알림)과 업체별 덮어쓰기(customer.bill_period·trade_form). 바꿀 때마다 이력을 남기고 한 줄씩 되돌린다.
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, customer } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { AP_CHECK_TERMS, billPeriodLabel, CONFIRM_BY, INVOICE_LEGAL_DAY, INVOICE_MARKS, INVOICE_WHEN, isInvoiceDay, isInvoiceMark, isInvoiceWhen, isConfirmBy, customerLedgerRule, DEFAULT_LEDGER_BASIS, isPayBy, isSendDay, isTradeForm, normLedgerBasis, parseBillPeriod, PAY_BY, TRADE_FORMS, type LedgerBasis } from "./ledger-rules";

const KEY = "ledger.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
type CustBefore = { id: string; name: string; billPeriod: string | null; tradeForm: string | null; payBy?: string | null; confirmBy?: string | null };
export type LedgerHistory = { at: string; by: string; what: string; before: Partial<LedgerBasis>; cust?: CustBefore };
type Stored = LedgerBasis & { history: LedgerHistory[] };

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is LedgerHistory => !!h && typeof h === "object" && typeof (h as LedgerHistory).at === "string");
  return { ...normLedgerBasis(d), history };
}

/** 지금 거래처 청구 기준(저장한 것이 없으면 처음 값) */
export async function loadLedgerBasis(db: Db): Promise<LedgerBasis> {
  const { history: _h, ...basis } = await loadStored(db);
  void _h;
  return basis;
}

export async function ledgerBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

/** 업체 고객마다 실제로 쓰는 청구 기간·양식 */
export async function ledgerCustomers(db: Db) {
  const basis = await loadLedgerBasis(db);
  const cs = await db.select({ id: customer.id, name: customer.name, portal: customer.portal, payTerm: customer.payTerm, payDay: customer.payDay, billPeriod: customer.billPeriod, tradeForm: customer.tradeForm, payBy: customer.payBy, confirmBy: customer.confirmBy }).from(customer).where(eq(customer.kind, "business")).orderBy(asc(customer.name));
  return cs.map((c) => ({ ...c, rule: customerLedgerRule(c, basis) }));
}

export const canEditLedgerBasis = (actor: Actor) => can(actor, "settings.edit") || can(actor, "money.close_month");
const mustEdit = (actor: Actor) => {
  if (!canEditLedgerBasis(actor)) throw new UserError("거래처 청구 기준은 회계 담당·대표가 바꿉니다");
};

async function writeHistory(db: Db, actor: Actor, data: LedgerBasis, entry: Omit<LedgerHistory, "at" | "by">, now: Date) {
  const d = await loadStored(db);
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const stored: Stored = { ...data, history: [...d.history, { at, by: actor.id, ...entry }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: KEY, data: stored, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: stored, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "ledger.basis", entityType: "app_config", entityId: KEY, before: entry.cust ?? entry.before, after: { what: entry.what } });
}

/** 기본값 저장 */
export async function saveLedgerBasis(db: Db, actor: Actor, input: Partial<LedgerBasis>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadLedgerBasis(db);
  if (input.period !== undefined && !parseBillPeriod(input.period)) throw new UserError("청구 기간을 골라 주세요(○일 마감은 1~28일)");
  if (input.form !== undefined && !isTradeForm(input.form)) throw new UserError("거래명세서 양식을 골라 주세요");
  if (input.remindDays !== undefined && !(input.remindDays >= 0 && input.remindDays <= 30)) throw new UserError("발행 대기 알림은 0~30일입니다");
  if (input.sendDay !== undefined && !isSendDay(input.sendDay)) throw new UserError("청구서 전달 기한은 다음 달 1~28일입니다");
  if (input.confirmBy !== undefined && !isConfirmBy(input.confirmBy)) throw new UserError("업체 확인 단위를 골라 주세요");
  if (input.confirmDays !== undefined && !(input.confirmDays >= 0 && input.confirmDays <= 60)) throw new UserError("확인으로 보는 날수는 0~60일입니다(0 = 보지 않음)");
  if (input.confirmLinkDays !== undefined && !(input.confirmLinkDays >= 1 && input.confirmLinkDays <= 90)) throw new UserError("확인 링크 기간은 1~90일입니다");
  if (input.invoiceMark !== undefined && !isInvoiceMark(input.invoiceMark)) throw new UserError("세금계산서 표시를 골라 주세요");
  if (input.invoiceWhen !== undefined && !isInvoiceWhen(input.invoiceWhen)) throw new UserError("세금계산서 발행 때를 골라 주세요");
  if (input.invoiceLastDay !== undefined && !isInvoiceDay(input.invoiceLastDay)) throw new UserError(`세금계산서 '늦어도'는 다음 달 1~${INVOICE_LEGAL_DAY}일입니다(법정 기한 ${INVOICE_LEGAL_DAY}일을 넘길 수 없음)`);
  const next = normLedgerBasis({ ...cur, ...input });
  const before: Partial<LedgerBasis> = {};
  const what: string[] = [];
  if (next.period !== cur.period) {
    before.period = cur.period;
    what.push(`청구 기간 ${billPeriodLabel(parseBillPeriod(next.period)!)}`);
  }
  if (next.form !== cur.form) {
    before.form = cur.form;
    what.push(`양식 ${TRADE_FORMS[next.form]}`);
  }
  if (next.autoIssue !== cur.autoIssue) {
    before.autoIssue = cur.autoIssue;
    what.push(`자동 발행 ${next.autoIssue ? "함" : "안 함"}`);
  }
  if (next.remindDays !== cur.remindDays) {
    before.remindDays = cur.remindDays;
    what.push(`발행 대기 알림 ${next.remindDays}일`);
  }
  if (next.sendDay !== cur.sendDay) {
    before.sendDay = cur.sendDay;
    what.push(`청구서 전달 기한 다음 달 ${next.sendDay}일`);
  }
  if (next.payBy !== cur.payBy) {
    before.payBy = cur.payBy;
    what.push(`외상 수납 ${PAY_BY[next.payBy]}`);
  }
  if (next.daySub !== cur.daySub) {
    before.daySub = cur.daySub;
    what.push(`청구서 일자별 소계 ${next.daySub ? "넣음" : "안 넣음"}`);
  }
  if (next.apCheck.join() !== cur.apCheck.join()) {
    before.apCheck = cur.apCheck;
    what.push(`매입처 청구서 대조 ${next.apCheck.length ? next.apCheck.map((k) => AP_CHECK_TERMS[k as keyof typeof AP_CHECK_TERMS]).join("·") : "안 함"}`);
  }
  if (next.confirmBy !== cur.confirmBy) {
    before.confirmBy = cur.confirmBy;
    what.push(`업체 확인 ${CONFIRM_BY[next.confirmBy]}`);
  }
  if (next.confirmDays !== cur.confirmDays) {
    before.confirmDays = cur.confirmDays;
    what.push(next.confirmDays ? `답 없으면 ${next.confirmDays}일 뒤 확인으로 봄` : "답 없어도 확인으로 보지 않음");
  }
  if (next.confirmLinkDays !== cur.confirmLinkDays) {
    before.confirmLinkDays = cur.confirmLinkDays;
    what.push(`확인 링크 ${next.confirmLinkDays}일`);
  }
  if (next.invoiceMark !== cur.invoiceMark) {
    before.invoiceMark = cur.invoiceMark;
    what.push(`세금계산서 표시 ${INVOICE_MARKS[next.invoiceMark]}`);
  }
  if (next.invoiceWhen !== cur.invoiceWhen) {
    before.invoiceWhen = cur.invoiceWhen;
    what.push(`세금계산서 발행 ${INVOICE_WHEN[next.invoiceWhen]}`);
  }
  if (next.invoiceLastDay !== cur.invoiceLastDay) {
    before.invoiceLastDay = cur.invoiceLastDay;
    what.push(`세금계산서 늦어도 다음 달 ${next.invoiceLastDay}일`);
  }
  if (!what.length) throw new UserError("바뀐 것이 없습니다");
  await writeHistory(db, actor, next, { what: `기본값: ${what.join(", ")}`, before }, now);
  return next;
}

/** 업체 하나의 청구 기간·양식(빈 값 = 기본값 따름) */
export async function saveCustomerLedger(db: Db, actor: Actor, customerId: string, input: { billPeriod: string; tradeForm: string; payBy?: string; confirmBy?: string }, now = new Date()) {
  mustEdit(actor);
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  if (!c || c.kind !== "business") throw new UserError("업체 고객이 아닙니다");
  const bp = input.billPeriod.trim();
  const tf = input.tradeForm.trim();
  if (bp && !parseBillPeriod(bp)) throw new UserError("청구 기간을 골라 주세요(○일 마감은 1~28일)");
  if (tf && !isTradeForm(tf)) throw new UserError("거래명세서 양식을 골라 주세요");
  const pb = input.payBy === undefined ? (c.payBy ?? "") : input.payBy.trim();
  if (pb && !isPayBy(pb)) throw new UserError("수납 단위를 골라 주세요");
  const cb = input.confirmBy === undefined ? (c.confirmBy ?? "") : input.confirmBy.trim();
  if (cb && !isConfirmBy(cb)) throw new UserError("업체 확인 단위를 골라 주세요");
  const confirmBy = cb || null;
  const billPeriod = bp || null;
  const tradeForm = tf || null;
  const payBy = pb || null;
  if (billPeriod === c.billPeriod && tradeForm === c.tradeForm && payBy === c.payBy && confirmBy === c.confirmBy) throw new UserError("바뀐 것이 없습니다");
  await db.update(customer).set({ billPeriod, tradeForm, payBy, confirmBy, updatedAt: now }).where(eq(customer.id, customerId));
  const what = [
    billPeriod !== c.billPeriod ? `청구 기간 ${billPeriod ? billPeriodLabel(parseBillPeriod(billPeriod)!) : "기본값"}` : "",
    tradeForm !== c.tradeForm ? `양식 ${tradeForm ? TRADE_FORMS[tradeForm as keyof typeof TRADE_FORMS] : "기본값"}` : "",
    payBy !== c.payBy ? `수납 ${payBy ? PAY_BY[payBy as keyof typeof PAY_BY] : "기본값"}` : "",
    confirmBy !== c.confirmBy ? `업체 확인 ${confirmBy ? CONFIRM_BY[confirmBy as keyof typeof CONFIRM_BY] : "기본값"}` : "",
  ].filter(Boolean);
  await writeHistory(db, actor, await loadLedgerBasis(db), { what: `${c.name}: ${what.join(", ")}`, before: {}, cust: { id: c.id, name: c.name, billPeriod: c.billPeriod, tradeForm: c.tradeForm, payBy: c.payBy, confirmBy: c.confirmBy } }, now);
}

/** 이력 한 줄 되돌리기 */
export async function revertLedgerBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  mustEdit(actor);
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  if (h.cust) return saveCustomerLedger(db, actor, h.cust.id, { billPeriod: h.cust.billPeriod ?? "", tradeForm: h.cust.tradeForm ?? "", payBy: h.cust.payBy ?? "", confirmBy: h.cust.confirmBy ?? "" }, now);
  const cur = await loadLedgerBasis(db);
  const next = normLedgerBasis({ ...cur, ...h.before });
  await writeHistory(db, actor, next, { what: `되돌림: ${h.what}`, before: Object.fromEntries(Object.keys(h.before).map((k) => [k, cur[k as keyof LedgerBasis]])) }, now);
}

export const isDefaultLedger = (b: LedgerBasis) => JSON.stringify(b) === JSON.stringify(DEFAULT_LEDGER_BASIS);
