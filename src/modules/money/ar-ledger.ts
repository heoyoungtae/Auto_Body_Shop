// 매출처 거래처 원장 조회(대표 2026-12-04 "거래처 원장은 검색조건 조회를 통해 목록을 형성하고 출력").
// 조건: 거래처(한 곳·전체)·기간·보기(원장/차량별/청구서별)·상태·차량번호·전표 번호. 원장 보기는 이월 → 매출(거래명세서)·청구·입금 → 잔액.
// 매입처 원장도 같은 모양으로 맞춘다(대표 결정: 매출처·매입처는 화면을 따로, 조회·인쇄 틀은 같게).
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, payment } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";
import { creditLines, type CreditLine } from "./credit";
import { tradeDocNoText } from "./ledger-rules";
import { syncTradeDocs, tradeDocList } from "./trade-doc";
import { billDrafts } from "./bill-draft";
import { tradeDoc } from "@/db/schema";

export const LEDGER_VIEWS = { ledger: "원장", cars: "차량별", docs: "거래명세서별", bills: "청구서별" } as const;
export type LedgerView = keyof typeof LEDGER_VIEWS;
export const LEDGER_STATES = { all: "전체", unbilled: "청구 전", open: "받을 돈 남음", late: "받을 날 지남", paid: "다 받음" } as const;
export type LedgerState = keyof typeof LEDGER_STATES;

export type LedgerQuery = { customerId: string | null; from: string; to: string; view: LedgerView; state: LedgerState; q: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** 화면 주소의 조건을 바로잡는다(기본: 이번 달, 원장, 전체) */
export function normLedgerQuery(p: Record<string, string | undefined>, today: string): LedgerQuery {
  const from = ISO.test(p.from ?? "") ? p.from! : `${today.slice(0, 7)}-01`;
  const to = ISO.test(p.to ?? "") ? p.to! : today;
  return {
    customerId: p.c && /^[0-9a-f-]{36}$/.test(p.c) ? p.c : null,
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    view: (p.view ?? "") in LEDGER_VIEWS ? (p.view as LedgerView) : "ledger",
    state: (p.state ?? "") in LEDGER_STATES ? (p.state as LedgerState) : "all",
    q: (p.q ?? "").trim().slice(0, 30),
  };
}

/** sale = 합계(공급가액 + 부가세). supply·vat 는 매출 줄만(사용자 2026-12-09 "공급가액 부가세 열 추가"). parts·labor = 공급가액을 부품비·공임으로(대표 2026-12-21 "부품비와 공임을 공급가액 앞에") */
export type LedgerEntry = { on: string; kind: "carry" | "sale" | "bill" | "pay"; no: string | null; href: string | null; memo: string; parts: number; labor: number; supply: number; vat: number; sale: number; pay: number; balance: number };
export type LedgerBlock = { customerId: string; name: string; bizNo: string | null; carry: number; entries: LedgerEntry[]; parts: number; labor: number; supply: number; vat: number; sale: number; pay: number; balance: number; /** 기간 안 거래명세서 대수(0원 포함) */ cars: number; /** 그중 0원(무상 보증) 대수 */ freeCars: number };

const noSpace = (s: string) => s.replace(/\s/g, "").toLowerCase();
function matchLine(l: CreditLine, q: string, tradeNo: string | null) {
  if (!q) return true;
  const k = noSpace(q);
  return [l.plateNo, l.roNo, l.statementNo, l.billNo ?? "", tradeNo ?? ""].some((x) => noSpace(x).includes(k));
}
function stateOk(l: CreditLine, s: LedgerState, today: string) {
  if (s === "unbilled") return !l.billId && l.remain > 0;
  if (s === "open") return l.remain > 0;
  if (s === "late") return l.remain > 0 && l.dueOn < today;
  if (s === "paid") return l.remain <= 0;
  return true;
}

/** 조회: 업체마다 원장 덩어리(원장 보기)와 차량별·청구서별 줄 */
export async function arLedger(db: Db, q: LedgerQuery, now = new Date()) {
  const today = seoulDate(now);
  await syncTradeDocs(db, q.customerId ?? undefined, now);
  const cs = await db.select({ id: customer.id, name: customer.name, bizNo: customer.bizNo }).from(customer).where(q.customerId ? eq(customer.id, q.customerId) : eq(customer.kind, "business")).orderBy(asc(customer.name));
  const all = await creditLines(db, q.customerId ?? undefined);
  const docs = all.length ? await db.select().from(tradeDoc).where(inArray(tradeDoc.id, [...new Set(all.map((l) => l.tradeDocId).filter((x): x is string => !!x))].concat(["00000000-0000-0000-0000-000000000000"]))) : [];
  const docNo = (id: string | null) => {
    const d = docs.find((x) => x.id === id);
    return d ? tradeDocNoText(d) : null;
  };
  const pays = all.length
    ? await db
        .select({ ro: payment.repairOrderId, amt: payment.amountWon, on: payment.receivedOn, docNo: payment.docNo, billId: payment.billId, method: payment.method })
        .from(payment)
        .where(and(inArray(payment.repairOrderId, [...new Set(all.map((l) => l.roId))]), eq(payment.payer, "customer")))
        .orderBy(asc(payment.receivedOn), asc(payment.docNo))
    : [];
  const bills = await db.select().from(arBill).where(q.customerId ? eq(arBill.customerId, q.customerId) : undefined).orderBy(asc(arBill.issuedOn), asc(arBill.docNo));
  const billNo = new Map(bills.map((b) => [b.id, b.docNo]));

  const blocks: LedgerBlock[] = [];
  for (const c of cs) {
    const lines = all.filter((l) => l.customerId === c.id);
    const roIds = new Set(lines.map((l) => l.roId));
    const myPays = pays.filter((p) => roIds.has(p.ro));
    const carry = lines.filter((l) => l.deliveredOn < q.from).reduce((s, l) => s + l.totalWon, 0) - myPays.filter((p) => p.on < q.from).reduce((s, p) => s + p.amt, 0);
    const ev: Omit<LedgerEntry, "balance">[] = [];
    // 매출: 거래명세서 한 장씩
    const inRange = lines.filter((l) => l.deliveredOn >= q.from && l.deliveredOn <= q.to);
    const byDoc = new Map<string, CreditLine[]>();
    for (const l of inRange) byDoc.set(l.tradeDocId ?? `st:${l.statementId}`, [...(byDoc.get(l.tradeDocId ?? `st:${l.statementId}`) ?? []), l]);
    for (const [k, ls] of byDoc) {
      const no = k.startsWith("st:") ? ls[0].statementNo : docNo(k);
      ev.push({ on: ls[0].deliveredOn, kind: "sale", no, href: k.startsWith("st:") ? `/money/ro/${ls[0].roId}` : `/money/accounts/trade-docs/${k}`, memo: `${ls.length}대 · ${ls[0].plateNo}${ls.length > 1 ? " 외" : ""}`, parts: ls.reduce((s, l) => s + l.partsWon, 0), labor: ls.reduce((s, l) => s + l.laborWon, 0), supply: ls.reduce((s, l) => s + l.supplyWon, 0), vat: ls.reduce((s, l) => s + l.vatWon, 0), sale: ls.reduce((s, l) => s + l.totalWon, 0), pay: 0 });
    }
    // 청구(금액은 잔액에 넣지 않음, 알림 줄)
    for (const b of bills.filter((x) => x.customerId === c.id && x.issuedOn >= q.from && x.issuedOn <= q.to && !x.cancelledAt))
      ev.push({ on: b.issuedOn, kind: "bill", no: b.docNo, href: `/money/accounts/bills/${b.id}`, memo: `청구 ${b.totalWon.toLocaleString("ko-KR")}원 · 받을 날 ${b.dueOn}`, parts: 0, labor: 0, supply: 0, vat: 0, sale: 0, pay: 0 });
    // 입금: 같은 날·같은 청구서 입금은 한 줄로
    const pg = new Map<string, typeof myPays>();
    for (const p of myPays.filter((x) => x.on >= q.from && x.on <= q.to)) pg.set(`${p.on}|${p.billId ?? p.docNo}`, [...(pg.get(`${p.on}|${p.billId ?? p.docNo}`) ?? []), p]);
    for (const [, ps] of pg) {
      const bn = ps[0].billId ? billNo.get(ps[0].billId) : null;
      ev.push({ on: ps[0].on, kind: "pay", no: ps[0].docNo, href: ps[0].billId ? `/money/accounts/bills/${ps[0].billId}` : null, memo: bn ? `${bn} 입금${ps.length > 1 ? `(전표 ${ps.length}장)` : ""}` : "입금", parts: 0, labor: 0, supply: 0, vat: 0, sale: 0, pay: ps.reduce((s, p) => s + p.amt, 0) });
    }
    const order = { carry: 0, sale: 1, bill: 2, pay: 3 } as const;
    ev.sort((a, b) => a.on.localeCompare(b.on) || order[a.kind] - order[b.kind]);
    let bal = carry;
    const entries: LedgerEntry[] = [{ on: q.from, kind: "carry", no: null, href: null, memo: "전기 이월", parts: 0, labor: 0, supply: 0, vat: 0, sale: 0, pay: 0, balance: carry }];
    for (const e of ev) {
      bal += e.sale - e.pay;
      entries.push({ ...e, balance: bal });
    }
    const parts = ev.reduce((s, e) => s + e.parts, 0);
    const labor = ev.reduce((s, e) => s + e.labor, 0);
    const supply = ev.reduce((s, e) => s + e.supply, 0);
    const vat = ev.reduce((s, e) => s + e.vat, 0);
    const sale = ev.reduce((s, e) => s + e.sale, 0);
    const pay = ev.reduce((s, e) => s + e.pay, 0);
    if (!q.customerId && !carry && !ev.length) continue;
    blocks.push({ customerId: c.id, name: c.name, bizNo: c.bizNo, carry, entries: q.q ? entries.filter((e) => e.kind === "carry" || noSpace(`${e.no ?? ""}${e.memo}`).includes(noSpace(q.q))) : entries, parts, labor, supply, vat, sale, pay, balance: bal, ...ledgerCarCount(inRange) });
  }

  const cars = all
    .filter((l) => l.deliveredOn >= q.from && l.deliveredOn <= q.to && stateOk(l, q.state, today) && matchLine(l, q.q, docNo(l.tradeDocId)))
    .map((l) => ({ ...l, tradeDocNo: docNo(l.tradeDocId), customerName: cs.find((c) => c.id === l.customerId)?.name ?? "" }))
    .sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt));

  const billRows = bills
    .filter((b) => b.issuedOn >= q.from && b.issuedOn <= q.to)
    .map((b) => {
      const ls = all.filter((l) => l.billId === b.id);
      const paid = ls.reduce((s, l) => s + l.paid, 0);
      // 부품비·공임: 묶인 정비명세서 부품비 합, 공임 = 청구서 공급가액 - 부품비(취소한 청구서는 묶인 차가 풀려 0)
      const partsWon = b.cancelledAt ? 0 : ls.reduce((s, l) => s + l.partsWon, 0);
      const laborWon = b.cancelledAt ? 0 : b.supplyWon - partsWon;
      return { ...b, customerName: cs.find((c) => c.id === b.customerId)?.name ?? "", partsWon, laborWon, count: ls.length, paid: b.cancelledAt ? 0 : paid, remain: b.cancelledAt ? 0 : b.totalWon - paid };
    })
    .filter((b) => {
      if (q.q && !noSpace(b.docNo).includes(noSpace(q.q))) return false;
      if (q.state === "all") return true;
      if (b.cancelledAt) return false;
      if (q.state === "unbilled") return false;
      if (q.state === "open") return b.remain > 0;
      if (q.state === "late") return b.remain > 0 && b.dueOn < today;
      return b.remain <= 0;
    });

  // 발행 전 임시 청구서(대표 2026-12-09 "이번 달 기간 내 발행 전 임시 청구서를 목록에 넣어 확인"): 청구서별 보기 맨 위에 보기만.
  // 청구 기간이 조회 기간과 겹치면 넣는다. 상태 '전체'·'청구 전'일 때만. 원장 잔액·합계에는 넣지 않는다(출고 때 이미 매출)
  const draftRows: DraftRow[] = [];
  if (q.view === "bills" && (q.state === "all" || q.state === "unbilled")) {
    // 발행일 칸 = 발행할 날(청구 기간이 끝난 다음 첫 영업일, 대표 2026-12-09). 그날부터 임시 → 발행 대기
    const ids = q.customerId ? [q.customerId] : [...new Set(all.filter((l) => !l.billId && l.remain > 0).map((l) => l.customerId))];
    for (const id of ids) {
      const { drafts } = await billDrafts(db, id, now);
      for (const d of drafts) {
        if (d.from > q.to || d.to < q.from) continue;
        if (q.q && !d.lines.some((l) => matchLine(l, q.q, l.tradeDocNo))) continue;
        draftRows.push({ customerId: id, customerName: cs.find((c) => c.id === id)?.name ?? "", from: d.from, to: d.to, state: d.state, issueOn: d.issueOn, waitDays: d.waitDays, count: d.lines.length, partsWon: d.partsWon, laborWon: d.laborWon, supplyWon: d.supplyWon, vatWon: d.vatWon, totalWon: d.totalWon, dueOn: d.dueOn });
      }
    }
    draftRows.sort((a, b) => b.from.localeCompare(a.from) || a.customerName.localeCompare(b.customerName));
  }

  // 거래명세서별(업체·출고일마다 1장): 기간 안 출고일, 상태는 청구 전만 가려 봄
  const docIds = q.customerId ? [q.customerId] : [...new Set(all.map((l) => l.customerId))];
  const docRows =
    q.view === "docs"
      ? (await Promise.all(docIds.map(async (id) => (await tradeDocList(db, id, { from: q.from, to: q.to }, now)).map((d) => ({ ...d, customerName: cs.find((c) => c.id === id)?.name ?? "" })))))
          .flat()
          .filter((d) => (!q.q || noSpace(`${d.noText}${d.billNo ?? ""}`).includes(noSpace(q.q))) && (q.state !== "unbilled" || !d.billId))
          .sort((a, b) => a.tradeOn.localeCompare(b.tradeOn) || a.noText.localeCompare(b.noText))
      : [];

  return { today, customers: cs, blocks, cars, docs: docRows, bills: billRows, drafts: draftRows, total: { carry: blocks.reduce((s, b) => s + b.carry, 0), parts: blocks.reduce((s, b) => s + b.parts, 0), labor: blocks.reduce((s, b) => s + b.labor, 0), supply: blocks.reduce((s, b) => s + b.supply, 0), vat: blocks.reduce((s, b) => s + b.vat, 0), sale: blocks.reduce((s, b) => s + b.sale, 0), pay: blocks.reduce((s, b) => s + b.pay, 0), balance: blocks.reduce((s, b) => s + b.balance, 0) } };
}
/** 청구서별 보기의 발행 전 임시 청구서 한 줄(번호 없음) */
/** 원장 기간 합계 대수: 거래명세서에 오른 차 모두, 그중 0원(무상 보증) 따로(대표 2026-12-15 "원장 기간합계에 117대 (무상보증 6대)") */
export function ledgerCarCount(ls: { totalWon: number }[]) {
  return { cars: ls.length, freeCars: ls.filter((l) => l.totalWon === 0).length };
}
export const ledgerCarText = (b: { cars: number; freeCars: number }) => (b.cars ? `${b.cars}대${b.freeCars ? ` (무상보증 ${b.freeCars}대)` : ""}` : "");

export type DraftRow = { customerId: string; customerName: string; from: string; to: string; state: "open" | "ready"; /** 발행 예정일: 기간 끝 다음 첫 영업일 */ issueOn: string; waitDays: number; count: number; partsWon: number; laborWon: number; supplyWon: number; vatWon: number; totalWon: number; dueOn: string };
export const DRAFT_STATE_LABEL = { open: "임시", ready: "발행 대기" } as const;
export type ArLedger = Awaited<ReturnType<typeof arLedger>>;

export const KIND_LABEL: Record<LedgerEntry["kind"], string> = { carry: "이월", sale: "매출", bill: "청구", pay: "입금" };
