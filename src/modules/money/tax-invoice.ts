// 업체 청구서 뒤 전자세금계산서(대표 결정 2026-12-05 "청구 발행 + 홈택스 엑셀") — DB를 읽는 쪽.
// - 언제: 설정 › 거래처 청구 '세금계산서 발행 때'(처음: 업체 확인을 받으면 바로). 확인이 안 와도 '늦어도 다음 달 ○일'(처음 9일)에 낸다.
//   법정 기한(다음 달 10일)을 넘기면 늦음. 확인 전에 낸 뒤 이의가 오면 수정세금계산서(작성일자 = 고친 날, 가산세 없음).
// - 어떻게: 앱이 홈택스 일괄발급 엑셀을 만든다 → 홈택스에 올려 발급 → 홈택스 매출 세금계산서 엑셀을 앱에 올리면
//   (통장·홈택스 맞추기) 사업자번호·공급가액·세액이 같은 청구서에 승인번호가 저절로 들어간다. 손으로 적어도 된다.
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, payment } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { loadBizReg } from "@/modules/platform/biz-reg";
import { UserError } from "@/modules/platform/errors";
import { loadShopInfo, shopAddressLine } from "@/modules/platform/shop";
import { seoulDate } from "@/modules/platform/time";
import { confirmStatuses, isConfirmed, type ConfirmStatus } from "./ar-confirm";
import { billView, creditLines } from "./credit";
import { loadLedgerBasis } from "./ledger-basis-store";
import { customerLedgerRule, periodText, type LedgerBasis } from "./ledger-rules";
import { hometaxXlsx, invoiceMarkOf, invoiceNos, invoiceParts, MARK_LABEL, missingParty, type HometaxInvoice, type InvoicePart, type TaxParty } from "./tax-invoice-rules";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: Role[] };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** 청구서 한 장의 세금계산서 상태 */
export type BillInvoice = {
  parts: (InvoicePart & { no: string | null })[];
  mark: "receipt" | "charge";
  /** 모든 장에 승인번호가 있다 */
  done: boolean;
  /** 낼 수 있게 된 날(업체 확인·청구서 발행). 아직이면 null */
  readyOn: string | null;
  /** 왜 아직인지·언제 내는지 한 줄 */
  why: string;
  /** 업체 확인 상태(청구서마다 확인하는 업체만) */
  confirm: ConfirmStatus | null;
};

type BillLike = { id: string; ym: string; periodTo: string | null; issuedOn: string; taxInvoiceNo: string | null };
type CustLike = { billPeriod?: string | null; tradeForm?: string | null; payBy?: string | null; confirmBy?: string | null };

/** 청구서·줄·확인 상태로 세금계산서 상태를 계산한다(DB 없음, 시험용) */
export function billInvoiceOf(b: BillLike, c: CustLike, lines: { deliveredOn: string; supplyWon: number; vatWon: number }[], paidAll: boolean, basis: LedgerBasis, confirm: ConfirmStatus | null): BillInvoice {
  const nos = invoiceNos(b.taxInvoiceNo);
  const parts = invoiceParts(lines, b, basis.invoiceLastDay).map((p, i) => ({ ...p, no: nos[i] && nos[i] !== "-" ? nos[i] : null }));
  const mark = invoiceMarkOf(basis.invoiceMark, paidAll);
  const done = parts.every((p) => p.no);
  const byBill = basis.invoiceWhen === "confirm" && customerLedgerRule(c, basis).confirmBy === "bill";
  let readyOn: string | null = b.issuedOn;
  let why = "청구서를 발행했으니 냅니다";
  if (byBill) {
    const s = confirm?.state ?? "none";
    if (isConfirmed(s)) {
      readyOn = confirm?.at ? seoulDate(confirm.at) : confirm?.sentAt ? addDays(seoulDate(confirm.sentAt), basis.confirmDays) : b.issuedOn;
      why = s === "ok" ? "업체가 확인했으니 냅니다" : "답이 없어 확인으로 봤으니 냅니다";
    } else {
      readyOn = null;
      why = s === "dispute" ? "업체가 이의를 냈습니다. 고친 뒤 내거나, 기한이 되면 내고 수정세금계산서로 고칩니다" : s === "waiting" ? "업체 확인을 기다립니다" : "업체에 확인 링크를 아직 안 보냈습니다";
    }
  }
  return { parts, mark, done, readyOn, why, confirm };
}

/** 오늘 기준 할 일 때: late 법정 기한 지남 · today 낼 때 됨 · soon 아직 */
export function invoiceWhen(inv: BillInvoice, today: string): "late" | "today" | "soon" {
  const open = inv.parts.filter((p) => !p.no);
  if (!open.length) return "soon";
  if (open.some((p) => today > p.legalDue)) return "late";
  if (inv.readyOn || open.some((p) => today >= p.ownDue)) return "today";
  return "soon";
}

/** 청구서 하나의 세금계산서 상태 */
export async function billInvoice(db: Db, billId: string, now = new Date()) {
  const v = await billView(db, billId);
  const basis = await loadLedgerBasis(db);
  const confirm = (await confirmStatuses(db, "bill", [v.b.id], now)).get(v.b.id) ?? null;
  return { v, basis, inv: billInvoiceOf(v.b, v.c, v.lines, v.remain <= 0, basis, confirm) };
}

/** 세금계산서를 아직 다 안 낸 월 합계 청구서(취소 안 됨) */
async function openInvoiceBills(db: Db, now: Date) {
  const rows = await db.select({ b: arBill, c: customer }).from(arBill).innerJoin(customer, eq(customer.id, arBill.customerId)).where(isNull(arBill.cancelledAt));
  const basis = await loadLedgerBasis(db);
  const live = rows.filter(({ c }) => c.invoiceMode === "monthly");
  if (!live.length) return { basis, list: [] as { b: typeof arBill.$inferSelect; c: typeof customer.$inferSelect; inv: BillInvoice; remain: number }[] };
  const lines = await creditLines(db);
  const conf = await confirmStatuses(db, "bill", live.map((x) => x.b.id), now);
  const paid = new Map<string, number>();
  for (const p of await db.select({ billId: payment.billId, amt: payment.amountWon }).from(payment).where(inArray(payment.billId, live.map((x) => x.b.id)))) if (p.billId) paid.set(p.billId, (paid.get(p.billId) ?? 0) + p.amt);
  const list = live
    .map(({ b, c }) => {
      const ls = lines.filter((l) => l.billId === b.id);
      const remain = b.totalWon - (paid.get(b.id) ?? 0);
      return { b, c, remain, inv: billInvoiceOf(b, c, ls, remain <= 0, basis, conf.get(b.id) ?? null) };
    })
    .filter((x) => !x.inv.done);
  return { basis, list };
}

/** 내 할 일: 세금계산서 낼 것(회계·대표) */
export async function invoiceTodos(db: Db, actor: Actor, today: string, now = new Date()) {
  type T = { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string };
  if (!can(actor, "money.close_month")) return [] as T[];
  const { list } = await openInvoiceBills(db, now);
  return list.map(({ b, c, inv }): T => {
    const open = inv.parts.filter((p) => !p.no);
    const when = invoiceWhen(inv, today);
    const first = open[0];
    return {
      key: `bill-tax-${b.id}`,
      when,
      what: `세금계산서 발행(${MARK_LABEL[inv.mark]}): ${c.name} ${b.docNo} ${won(open.reduce((s, p) => s + p.totalWon, 0))}${open.length > 1 ? ` · ${open.length}장` : ""}`,
      detail: when === "late" ? `법정 기한 ${first.legalDue}${josa(first.legalDue, "이")} 지났습니다(지연발급 가산세 1%). 바로 발행하세요` : `${inv.why} · 작성일자 ${first.writeDate} · 늦어도 ${first.ownDue}(법정 ${first.legalDue})`,
      href: `/money/accounts/bills/${b.id}`,
      action: "홈택스 엑셀",
    };
  });
}

/** 공급자 칸(설정 › 사업장 정보·사업자등록증) */
async function supplierParty(db: Db): Promise<TaxParty> {
  const [shop, reg] = await Promise.all([loadShopInfo(db), loadBizReg(db)]);
  return { bizNo: shop.bizNo, name: shop.name, ceo: shop.ceo, address: shopAddressLine(shop), bizType: reg.bizType, bizItem: reg.bizItem, email: reg.invoiceEmail };
}
const buyerParty = (c: typeof customer.$inferSelect): TaxParty => ({ bizNo: c.bizNo ?? "", name: c.name, ceo: c.ceoName ?? "", address: c.bizAddress ?? "", bizType: c.bizType ?? "", bizItem: c.bizItem ?? "", email: c.taxEmail ?? "" });

/** 홈택스 일괄발급 엑셀. billIds 가 비면 '낼 때 된 것' 모두(늦음·오늘). 법정 필수 칸이 비면 막고 무엇이 빈지 알린다 */
export async function hometaxFile(db: Db, actor: Actor, billIds: string[], now = new Date()) {
  if (!can(actor, "money.close_month")) throw new UserError("세금계산서는 회계 담당·대표가 냅니다");
  const today = seoulDate(now);
  const { list } = await openInvoiceBills(db, now);
  const pick = billIds.length ? list.filter((x) => billIds.includes(x.b.id)) : list.filter((x) => invoiceWhen(x.inv, today) !== "soon");
  if (!pick.length) throw new UserError(billIds.length ? "이 청구서는 세금계산서를 이미 모두 냈습니다(승인번호가 적혀 있음)" : "지금 낼 세금계산서가 없습니다");
  const sup = await supplierParty(db);
  const miss = new Set(missingParty(sup, "공급자"));
  const out: HometaxInvoice[] = [];
  for (const { b, c, inv } of pick) {
    const buy = buyerParty(c);
    for (const m of missingParty(buy, "공급받는자")) miss.add(`${c.name}: ${m}`);
    for (const part of inv.parts.filter((p) => !p.no)) {
      if (part.supplyWon <= 0) continue;
      out.push({ sup, buy, part, mark: inv.mark, item: `차량 외관 수리(판금·도장) ${part.count}대`, memo: `청구서 ${b.docNo} (${periodText(b.periodFrom ?? `${b.ym}-01`, b.periodTo ?? part.writeDate)})` });
    }
  }
  if (miss.size) throw new UserError(`세금계산서 필수 칸이 비었습니다: ${[...miss].join(", ")}. 공급자는 설정 › 사업장 정보, 공급받는자는 고객 화면 업체 정보에서 채워 주세요`);
  if (!out.length) throw new UserError("금액이 있는 세금계산서가 없습니다");
  await writeAudit(db, { actorId: actor.id, action: "bill.hometax_xlsx", entityType: "ar_bill", entityId: pick.map((x) => x.b.docNo).join(","), after: { n: out.length } });
  const name = pick.length === 1 ? `홈택스_세금계산서_${pick[0].c.name}_${pick[0].b.docNo}.xlsx` : `홈택스_세금계산서_${today.replaceAll("-", "")}_${out.length}건.xlsx`;
  return { buf: hometaxXlsx(out), fileName: name.replace(/[\\/:*?"<>|]/g, "_"), n: out.length };
}

/** 통장·홈택스 맞추기 후보: 홈택스 매출 세금계산서 한 줄과 사업자번호·공급가액·세액이 같은 청구서의 아직 번호 없는 장 */
export async function billsAwaitingInvoice(db: Db, now = new Date()) {
  const { list } = await openInvoiceBills(db, now);
  return list.flatMap(({ b, c, inv }) =>
    inv.parts
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => !p.no)
      .map(({ p, i }) => ({ id: b.id, docNo: b.docNo, name: c.name, bizNo: (c.bizNo ?? "").replace(/\D/g, ""), part: i, ym: p.ym, supplyWon: p.supplyWon, vatWon: p.vatWon, writeDate: p.writeDate })),
  );
}

/** 승인번호를 청구서의 그 장에 넣는다(홈택스 엑셀 맞추기·손으로 적기). 이미 적은 입금 전표에도 증빙 번호를 붙인다 */
export async function putInvoiceNo(db: Db, billId: string, part: number, no: string, on: string, actorId: string | null) {
  const [b] = await db.select().from(arBill).where(eq(arBill.id, billId));
  if (!b || b.cancelledAt) return;
  const nos = invoiceNos(b.taxInvoiceNo);
  if (nos.some((x) => x.replace(/\D/g, "") === no.replace(/\D/g, ""))) return;
  while (nos.length < part) nos.push("-");
  nos[part] = no;
  const joined = nos.join(", ");
  await db.update(arBill).set({ taxInvoiceNo: joined, taxInvoiceOn: b.taxInvoiceOn && b.taxInvoiceOn > on ? b.taxInvoiceOn : on }).where(eq(arBill.id, billId));
  await db.update(payment).set({ receiptNo: nos[0] }).where(and(eq(payment.billId, billId), isNull(payment.receiptNo)));
  await writeAudit(db, { actorId, action: "bill.invoice", entityType: "ar_bill", entityId: b.docNo, after: { no, part, on, from: actorId ? "hand" : "hometax" } });
}

/** 홈택스 줄 연결을 풀면 그 승인번호도 청구서에서 뺀다 */
export async function dropInvoiceNo(db: Db, billId: string, no: string) {
  const [b] = await db.select().from(arBill).where(eq(arBill.id, billId));
  if (!b) return;
  const d = no.replace(/\D/g, "");
  const nos = invoiceNos(b.taxInvoiceNo).map((x) => (x.replace(/\D/g, "") === d ? "-" : x));
  while (nos.length && nos.at(-1) === "-") nos.pop();
  await db.update(arBill).set({ taxInvoiceNo: nos.length ? nos.join(", ") : null, taxInvoiceOn: nos.length ? b.taxInvoiceOn : null }).where(eq(arBill.id, billId));
}
