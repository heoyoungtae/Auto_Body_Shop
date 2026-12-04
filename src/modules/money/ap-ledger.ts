// 매입처 원장 조회(대표 2026-12-04 "매출처·매입처 원장은 따로, 조회·인쇄 틀은 같게", 메뉴 회계 › 거래처 원장).
// 조건: 매입처(한 곳·전체)·기간·보기(원장/건별/지급별)·상태·찾기(발주·외주 번호·계산서 번호·결의 번호).
// 원장 보기는 이월 → 매입(채무가 생긴 날, 외상매입금·미지급금·선입금) · 지급(지급 결의를 낸 날) → 잔액. 계산은 협력업체 화면 원장(supplierLedger)과 같다.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { approvalDoc, customer, expense, supplier } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import { listPayables, syncPayables, type PayableRow } from "./payable";
import { expStatus } from "./rules";

export const AP_VIEWS = { ledger: "원장", items: "건별", pays: "지급별" } as const;
export type ApView = keyof typeof AP_VIEWS;
export const AP_STATES = { all: "전체", open: "결의 전", settling: "결의·지급 중", late: "기한 지남", paid: "지급 끝" } as const;
export type ApState = keyof typeof AP_STATES;
/** 채무 종류(회계 계정) */
export const AP_KIND: Record<string, string> = { trade: "외상매입금", other: "미지급금", prepay: "선입금" };

export type ApQuery = { supplierId: string | null; from: string; to: string; view: ApView; state: ApState; q: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** 화면 주소의 조건을 바로잡는다(기본: 이번 달, 원장, 전체) */
export function normApQuery(p: Record<string, string | undefined>, today: string): ApQuery {
  const from = ISO.test(p.from ?? "") ? p.from! : `${today.slice(0, 7)}-01`;
  const to = ISO.test(p.to ?? "") ? p.to! : today;
  return {
    supplierId: p.s && /^[0-9a-f-]{36}$/.test(p.s) ? p.s : null,
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    view: (p.view ?? "") in AP_VIEWS ? (p.view as ApView) : "ledger",
    state: (p.state ?? "") in AP_STATES ? (p.state as ApState) : "all",
    q: (p.q ?? "").trim().slice(0, 30),
  };
}

export type ApEntry = { on: string; kind: "carry" | "buy" | "pay"; no: string | null; href: string | null; memo: string; buy: number; pay: number; balance: number };
export type ApBlock = { supplierId: string; name: string; bizNo: string | null; carry: number; entries: ApEntry[]; buy: number; pay: number; balance: number };
export const AP_ENTRY_LABEL: Record<ApEntry["kind"], string> = { carry: "이월", buy: "매입", pay: "지급" };

const noSpace = (s: string) => s.replace(/\s/g, "").toLowerCase();
const has = (q: string, ...xs: (string | null | undefined)[]) => !q || xs.some((x) => noSpace(x ?? "").includes(noSpace(q)));
const srcHref = (x: PayableRow) => (x.sourceKind === "po" ? `/purchases/${x.sourceId}` : `/outsource/${x.sourceId}`);
const srcLabel = (x: PayableRow) => `${x.sourceKind === "po" ? "발주서" : "외주"} ${x.sourceNo}`;

function stateOk(x: PayableRow, s: ApState, today: string) {
  if (s === "open") return x.status === "open";
  if (s === "settling") return x.status !== "open" && x.status !== "paid";
  if (s === "late") return x.status !== "paid" && x.dueOn < today;
  if (s === "paid") return x.status === "paid";
  return true;
}

/** 조회: 업체마다 원장 덩어리(원장 보기)와 건별·지급별 줄 */
export async function apLedger(db: Db, q: ApQuery, now = new Date()) {
  const today = seoulDate(now);
  await syncPayables(db, now);
  const all = (await listPayables(db, q.supplierId ?? undefined)).filter((x) => !!x.supplierId);
  const sids = q.supplierId ? [q.supplierId] : [...new Set(all.map((x) => x.supplierId!))];
  const sups = sids.length ? await db.select({ id: supplier.id, name: supplier.name, bizNo: supplier.bizNo }).from(supplier).where(inArray(supplier.id, sids)).orderBy(asc(supplier.name)) : [];
  // 지급: 지급 결의(settle)로 낸 것
  const exps = sids.length
    ? await db
        .select({ e: expense, docStatus: approvalDoc.status })
        .from(expense)
        .innerJoin(approvalDoc, eq(approvalDoc.id, expense.approvalDocId))
        .where(and(inArray(expense.supplierId, sids), eq(expense.sourceKind, "settle")))
    : [];
  const paid = exps.filter(({ e, docStatus }) => expStatus(docStatus, e.paidAt, e.cancelledAt) === "paid" && !!e.paidOn).map(({ e }) => e);

  const blocks: ApBlock[] = [];
  for (const s of sups) {
    const mine = all.filter((x) => x.supplierId === s.id);
    const pays = paid.filter((e) => e.supplierId === s.id);
    const carry = mine.filter((x) => x.accruedOn < q.from).reduce((a, x) => a + x.amountWon, 0) - pays.filter((e) => e.paidOn! < q.from).reduce((a, e) => a + e.amountWon, 0);
    const ev: Omit<ApEntry, "balance">[] = [];
    for (const x of mine.filter((x) => x.accruedOn >= q.from && x.accruedOn <= q.to))
      ev.push({ on: x.accruedOn, kind: "buy", no: x.sourceNo, href: srcHref(x), memo: `${AP_KIND[x.kind] ?? x.kind}${x.kind === "prepay" ? "(발주 승인)" : x.sourceKind === "po" ? " 입고" : " 외주"}${x.invoiceNo ? ` · 계산서 ${x.invoiceNo}` : ""}`, buy: x.amountWon, pay: 0 });
    for (const e of pays.filter((e) => e.paidOn! >= q.from && e.paidOn! <= q.to)) ev.push({ on: e.paidOn!, kind: "pay", no: e.docNo, href: `/money/expenses/${e.id}`, memo: `지급${e.paidTo ? ` → ${e.paidTo}` : ""}`, buy: 0, pay: e.amountWon });
    ev.sort((a, b) => a.on.localeCompare(b.on) || (a.kind === "buy" ? 0 : 1) - (b.kind === "buy" ? 0 : 1));
    let bal = carry;
    const entries: ApEntry[] = [{ on: q.from, kind: "carry", no: null, href: null, memo: "전기 이월", buy: 0, pay: 0, balance: carry }];
    for (const e of ev) entries.push({ ...e, balance: (bal += e.buy - e.pay) });
    if (!q.supplierId && !carry && !ev.length) continue;
    blocks.push({
      supplierId: s.id,
      name: s.name,
      bizNo: s.bizNo,
      carry,
      entries: q.q ? entries.filter((e) => e.kind === "carry" || has(q.q, e.no, e.memo)) : entries,
      buy: ev.reduce((a, e) => a + e.buy, 0),
      pay: ev.reduce((a, e) => a + e.pay, 0),
      balance: bal,
    });
  }

  const name = (id: string | null) => sups.find((s) => s.id === id)?.name ?? "";
  const items = all
    .filter((x) => x.accruedOn >= q.from && x.accruedOn <= q.to && stateOk(x, q.state, today) && has(q.q, x.sourceNo, x.invoiceNo, x.settleNo))
    .map((x) => ({ ...x, supplierName: name(x.supplierId), href: srcHref(x), label: srcLabel(x) }))
    .sort((a, b) => a.accruedOn.localeCompare(b.accruedOn));

  const payRows = exps
    .map(({ e, docStatus }) => ({ e, st: expStatus(docStatus, e.paidAt, e.cancelledAt) }))
    .filter(({ e, st }) => st !== "cancelled" && st !== "rejected" && st !== "draft")
    .map(({ e, st }) => ({ id: e.id, docNo: e.docNo, on: e.paidOn ?? seoulDate(e.createdAt), paid: st === "paid", amountWon: e.amountWon, supplierName: name(e.supplierId), count: all.filter((x) => x.settleExpenseId === e.id).length, paidTo: e.paidTo }))
    .filter((p) => p.on >= q.from && p.on <= q.to && has(q.q, p.docNo))
    .filter((p) => (q.state === "all" ? true : q.state === "paid" ? p.paid : q.state === "settling" ? !p.paid : false))
    .sort((a, b) => a.on.localeCompare(b.on));

  return { today, suppliers: sups, blocks, items, pays: payRows, total: { carry: blocks.reduce((a, b) => a + b.carry, 0), buy: blocks.reduce((a, b) => a + b.buy, 0), pay: blocks.reduce((a, b) => a + b.pay, 0), balance: blocks.reduce((a, b) => a + b.balance, 0) } };
}
export type ApLedger = Awaited<ReturnType<typeof apLedger>>;

/** 매입처 고르기 목록: 채무가 한 번이라도 생긴 협력업체 */
export async function apSuppliers(db: Db) {
  const rows = (await listPayables(db)).filter((x) => !!x.supplierId);
  const ids = [...new Set(rows.map((x) => x.supplierId!))];
  return ids.length ? await db.select({ id: supplier.id, name: supplier.name }).from(supplier).where(inArray(supplier.id, ids)).orderBy(asc(supplier.name)) : [];
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
/** 양쪽 거래 업체(대표 2026-12-04: 머리에 한 줄 표시·링크, 상계 안 함): 사업자번호가 같은 매입처·매출처 */
export async function counterpartOf(db: Db, side: "customer" | "supplier", bizNo: string | null | undefined) {
  const b = digits(bizNo);
  if (b.length !== 10) return null;
  if (side === "customer") {
    const rows = await db.select({ id: supplier.id, name: supplier.name, bizNo: supplier.bizNo }).from(supplier);
    const s = rows.find((x) => digits(x.bizNo) === b);
    return s ? { name: s.name, href: `/money/payables/${s.id}`, label: "매입처 원장" } : null;
  }
  const rows = await db.select({ id: customer.id, name: customer.name, bizNo: customer.bizNo }).from(customer).where(eq(customer.kind, "business"));
  const c = rows.find((x) => digits(x.bizNo) === b);
  return c ? { name: c.name, href: `/money/accounts/${c.id}`, label: "매출처 원장" } : null;
}
