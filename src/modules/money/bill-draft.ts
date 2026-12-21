// 기간별 자동 청구서(대표 2026-12-04 "청구서는 정해진 청구 기간별로 자동 생성하고 발행을 통해 전표번호와 함께 확정").
// 청구 안 한 외상 출고를 업체의 청구 기간(설정 › 거래처 청구)으로 저절로 모은다: 기간 중에는 '작성 중', 기간이 끝나면 '발행 대기'.
// 발행하면 그때 청구서 번호(BL)·받을 날이 정해지고 묶인 거래명세서는 잠긴다. 다툼 있는 차는 '빼기'로 다음 기간에 넘긴다.
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, payment, repairStatement, tradeDoc } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { addBusinessDays } from "@/modules/platform/business-days";
import { createBill, creditLines, type CreditLine } from "./credit";
import { billDueDate } from "./credit-rules";
import { billShareRoles } from "./share";
import { loadLedgerBasis } from "./ledger-basis-store";
import { billPeriodLabel, billPeriodOf, billSendDeadline, customerLedgerRule, periodText, tradeDocNoText } from "./ledger-rules";
import { daysBetween } from "./rules";
import { syncTradeDocs } from "./trade-doc";

type Actor = { id: string; roles: Role[] };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

export type BillDraft = {
  from: string;
  to: string;
  /** open 임시(발행할 날 전) · ready 발행 대기(발행할 날부터) */
  state: "open" | "ready";
  /** 발행할 날: 청구 기간이 끝난 다음 첫 영업일(매월 기간이면 다음 달 첫 영업일, 대표 2026-12-09). 영업일은 설정 › 영업일·휴무일 */
  issueOn: string;
  lines: (CreditLine & { tradeDocNo: string | null })[];
  docs: { id: string | null; docNo: string | null; tradeOn: string; count: number; totalWon: number }[];
  supplyWon: number;
  partsWon: number;
  laborWon: number;
  vatWon: number;
  totalWon: number;
  /** 지금 발행하면 받을 날(결제 조건, 은행 쉬는 날 미루기 전) */
  dueOn: string;
  /** 발행할 날에서 며칠 지났나 */
  waitDays: number;
};

/** 업체 하나의 작성 중·발행 대기 청구서(번호 없음). 오래된 기간 먼저 */
export async function billDrafts(db: Db, customerId: string, now = new Date()) {
  const today = seoulDate(now);
  await syncTradeDocs(db, customerId, now);
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  if (!c) throw new UserError("없는 고객입니다");
  const rule = customerLedgerRule(c, await loadLedgerBasis(db));
  const open = (await creditLines(db, customerId)).filter((l) => !l.billId && l.remain > 0);
  const docIds = [...new Set(open.map((l) => l.tradeDocId).filter((x): x is string => !!x))];
  const docs = docIds.length ? await db.select().from(tradeDoc).where(inArray(tradeDoc.id, docIds)) : [];
  const cal = await loadShopCalendar(db);
  const groups = new Map<string, BillDraft>();
  for (const l of open) {
    const p = billPeriodOf(l.billDeferOn ?? l.deliveredOn, rule.period);
    const k = `${p.from}|${p.to}`;
    const d = docs.find((x) => x.id === l.tradeDocId);
    let g = groups.get(k);
    if (!g) {
      const issueOn = addBusinessDays(p.to, 1, cal);
      g = { from: p.from, to: p.to, state: issueOn <= today ? "ready" : "open", issueOn, lines: [], docs: [], supplyWon: 0, partsWon: 0, laborWon: 0, vatWon: 0, totalWon: 0, dueOn: billDueDate(p.to.slice(0, 7), today, c.payTerm, c.payDay), waitDays: issueOn <= today ? daysBetween(issueOn, today) : 0 };
      groups.set(k, g);
    }
    g.lines.push({ ...l, tradeDocNo: d ? tradeDocNoText(d) : null });
    g.supplyWon += l.supplyWon;
    g.partsWon += l.partsWon;
    g.laborWon += l.laborWon;
    g.vatWon += l.vatWon;
    g.totalWon += l.totalWon;
    const doc = g.docs.find((x) => x.id === (d?.id ?? null) && x.tradeOn === (d?.tradeOn ?? l.deliveredOn));
    if (doc) {
      doc.count++;
      doc.totalWon += l.totalWon;
    } else g.docs.push({ id: d?.id ?? null, docNo: d ? tradeDocNoText(d) : null, tradeOn: d?.tradeOn ?? l.deliveredOn, count: 1, totalWon: l.totalWon });
  }
  const drafts = [...groups.values()].sort((a, b) => a.from.localeCompare(b.from));
  for (const g of drafts) g.docs.sort((a, b) => a.tradeOn.localeCompare(b.tradeOn));
  return { customer: c, rule, periodLabel: billPeriodLabel(rule.period), drafts };
}

/** 발행: 그 기간의 청구서를 번호(BL)·받을 날과 함께 확정한다. actor 가 없으면 자동 발행 */
export async function issueDraft(db: Db, actor: Actor | null, customerId: string, from: string, to: string, note = "", now = new Date()) {
  if (actor && !can(actor, "money.close_month")) throw new UserError("청구서 발행은 회계 담당·대표가 합니다");
  const { drafts } = await billDrafts(db, customerId, now);
  const d = drafts.find((x) => x.from === from && x.to === to);
  if (!d) throw new UserError("그 기간에 발행할 청구서가 없습니다(이미 발행했거나 차를 모두 뺐습니다). 화면을 새로 고쳐 주세요");
  return createBill(db, actor, customerId, d.lines.map((l) => l.statementId), note, now, { from, to });
}

/** 빼기: 이 차를 다음 청구 기간으로 넘긴다(사유 필수). 되돌리면 출고일 기간으로 돌아간다 */
export async function deferBillLine(db: Db, actor: Actor, customerId: string, statementId: string, reason: string, now = new Date()) {
  if (!can(actor, "money.close_month")) throw new UserError("청구서에서 빼기는 회계 담당·대표가 합니다");
  if (!reason.trim()) throw new UserError("뺀 까닭을 적어 주세요(예: 업체와 금액 다툼, 재작업 중)");
  const { drafts } = await billDrafts(db, customerId, now);
  const d = drafts.find((x) => x.lines.some((l) => l.statementId === statementId));
  const l = d?.lines.find((x) => x.statementId === statementId);
  if (!d || !l) throw new UserError("청구 전인 이 업체의 차가 아닙니다");
  const on = nextDay(d.to);
  await db.update(repairStatement).set({ billDeferOn: on, billDeferNote: reason.trim() }).where(eq(repairStatement.id, statementId));
  await writeAudit(db, { actorId: actor.id, action: "bill.defer", entityType: "repair_statement", entityId: l.statementNo, after: { to: on, reason: reason.trim(), plate: l.plateNo } });
  return { on, plateNo: l.plateNo };
}

export async function undeferBillLine(db: Db, actor: Actor, statementId: string) {
  if (!can(actor, "money.close_month")) throw new UserError("회계 담당·대표가 합니다");
  const [s] = await db.select().from(repairStatement).where(and(eq(repairStatement.id, statementId)));
  if (!s?.billDeferOn) throw new UserError("넘긴 차가 아닙니다");
  if (s.billId) throw new UserError("이미 청구서에 들어갔습니다");
  await db.update(repairStatement).set({ billDeferOn: null, billDeferNote: null }).where(eq(repairStatement.id, statementId));
  await writeAudit(db, { actorId: actor.id, action: "bill.undefer", entityType: "repair_statement", entityId: s.docNo });
}

/** 매일 작업: 발행할 날이 된 청구서(발행 대기)를 자동 발행(설정에서 켰을 때)하거나, 그날 '발행해야 한다' 알림(회계·대표, 대표 2026-12-09), 정한 날수가 지나면 대표에게 다시 알린다 */
export async function billDailyJob(db: Db, now = new Date()) {
  const basis = await loadLedgerBasis(db);
  const cs = await db.select({ id: customer.id, name: customer.name }).from(customer).where(eq(customer.kind, "business"));
  let issued = 0;
  let reminded = 0;
  let told = 0;
  for (const c of cs) {
    const { drafts } = await billDrafts(db, c.id, now);
    for (const d of drafts.filter((x) => x.state === "ready")) {
      if (basis.autoIssue) {
        const b = await issueDraft(db, null, c.id, d.from, d.to, "자동 발행", now);
        await notifyRole(db, "accounting", `청구서 자동 발행: ${c.name} ${b.docNo} ${won(b.total)} (${periodText(d.from, d.to)})`, `bill-auto-${b.id}`, `/money/accounts/bills/${b.id}`);
        issued++;
      } else {
        const t = `청구서 발행할 날: ${c.name} ${periodText(d.from, d.to)} ${d.lines.length}대 ${won(d.totalWon)}`;
        // 단톡방 올리기 알림(설정 › 테크베이)을 받는 역할은 그 알림 하나로(대표 2026-12-09 겹치지 않게)
        const viaShare = await billShareRoles(db, c.id);
        for (const r of ["accounting", "owner"] as const) if (!viaShare.includes(r)) await notifyRole(db, r, t, `bill-ready-${c.id}-${d.to}`, `/money/accounts/bills/draft?c=${c.id}&from=${d.from}`);
        told++;
      }
      if (!basis.autoIssue && d.waitDays >= basis.remindDays) {
        await notifyRole(db, "owner", `청구서 발행 대기 ${d.waitDays}일: ${c.name} ${periodText(d.from, d.to)} ${won(d.totalWon)}`, `bill-wait-${c.id}-${d.to}`, `/money/accounts/${c.id}`);
        reminded++;
      }
    }
  }
  return `청구서 자동 발행 ${issued}건 · 발행할 날 ${told}건 · 발행 대기 알림 ${reminded}건`;
}

/** 내 할 일: 발행 대기 청구서(발행할 날이 된 것) */
export async function billTodos(db: Db, actor: Actor, today: string) {
  type T = { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string };
  const out: T[] = [];
  if (!can(actor, "money.close_month")) return out;
  const basis = await loadLedgerBasis(db);
  const now = new Date(`${today}T03:00:00Z`);
  const cs = await db.select({ id: customer.id }).from(customer).where(eq(customer.kind, "business"));
  for (const c of cs) {
    const { customer: cu, drafts } = await billDrafts(db, c.id, now);
    for (const d of drafts.filter((x) => x.state === "ready"))
      out.push({
        key: `bill-make-${c.id}-${d.to}`,
        when: d.waitDays >= basis.remindDays || today > billSendDeadline(d.to, basis.sendDay) ? "late" : "today",
        what: `거래처 청구서 발행: ${cu.name} ${d.lines.length}대 ${won(d.totalWon)}`,
        detail: `청구 기간 ${periodText(d.from, d.to)} · 거래명세서 ${d.docs.length}장`,
        href: `/money/accounts/${c.id}`,
        action: "발행",
      });
  }
  // 발행했는데 업체에 아직 전달하지 않은 청구서(전달 기한: 설정 › 거래처 청구)
  const unsent = await db.select({ b: arBill, name: customer.name }).from(arBill).innerJoin(customer, eq(customer.id, arBill.customerId)).where(and(isNull(arBill.sentOn), isNull(arBill.cancelledAt)));
  // 입금이 이미 들어온 청구서는 전달한 것으로 본다
  const paidBills = new Set(unsent.length ? (await db.select({ id: payment.billId }).from(payment).where(inArray(payment.billId, unsent.map((u) => u.b.id)))).map((p) => p.id) : []);
  for (const { b, name } of unsent.filter((u) => !paidBills.has(u.b.id))) {
    const by = billSendDeadline(b.periodTo ?? lastOfYm(b.ym), basis.sendDay);
    out.push({ key: `bill-send-${b.id}`, when: today > by ? "late" : "today", what: `청구서 전달: ${name} ${b.docNo} ${won(b.totalWon)}`, detail: `${by}까지 업체에 전달`, href: `/money/accounts/bills/${b.id}`, action: "전달" });
  }
  return out;
}

const lastOfYm = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

