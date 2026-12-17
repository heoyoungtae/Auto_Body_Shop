// 업체 거래보고(거래 장부) 엑셀로 지난 매입 넣기(대표 2026-12-15 "이 내용 품목 등록하고 해당 날짜로 발주서 작성과 입고된 것으로").
// 1) 올리기: 파일을 보관하고 확인 화면으로 간다(아직 아무것도 만들지 않음)
// 2) 확인: 날짜별 합계가 업체 장부와 맞는지, 품명마다 우리 품목(같은 품목·새 품목)과 구분·계정·관리 방식을 고른다
// 3) 넣기: 새 품목 등록 → 날짜마다 발주서 한 장(그 날짜 번호) → 그 날짜로 승인·발주·입고 검수까지 끝낸 것으로 → 채무(외상매입금 등)는 입고일 기준
// 지난 일을 적는 것이라 승인 요청·발주 알림·입고 알림은 보내지 않는다. 같은 업체·같은 날짜를 이미 넣었으면 그날은 건너뛴다(다시 올려도 두 번 안 생김).
// 이미 지출 결의로 낸 날짜(대표 2026-12-15 "이미 지출결의가 있었던 것을 걸러내야"): 같은 업체(또는 받는 이 이름)의 결의를 찾아
// 날짜마다 '넣기(낼 돈 생김) / 품목·입고만(그 결의로 냄, 낼 돈 안 만듦) / 건너뜀'을 고른다. 금액·날짜가 맞는 결의는 미리 골라 둔다.
import { and, eq, inArray, isNull, like, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { approvalDoc, expense, purchaseLine, purchaseOrder, stockItem, supplier, supplierPrice } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { readSheet, SheetError, sheetFormat, sheetHasMacro } from "@/modules/bank/sheet-read";
import { EXP_CATEGORIES, expStatus, isExpCategory } from "@/modules/money/rules";
import { syncPayables } from "@/modules/money/payable";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { loadPolicy } from "@/modules/platform/policy";
import { readStored, storeFile } from "@/modules/platform/storage";
import { addDays, seoulDate } from "@/modules/platform/time";
import { loadMoneyBasis } from "./money-basis-store";
import { createOrder, receiveOrder } from "./order";
import { matchLines, normName, similarity } from "./quote-rules";
import { isStockKind, isTrackMode, recommendTrack, STOCK_UNITS } from "./rules";
import { saveItem, trackOpts } from "./stock";
import { dayTotals, guessTradeUnit, guessTradeUse, readTradeGrid, type TradeIssue, type TradeRead } from "./trade-rules";
import { josa } from "@/modules/platform/josa";

export class TradeError extends UserError {}
type Actor = { id: string; roles: Role[]; branchId?: string };
const DIR = "trade-reports";
const MAX_BYTES = 15 * 1024 * 1024;
/** 발주서 메모 머리. 같은 업체·날짜를 이미 넣었는지 이 글로 알아본다 */
export const TRADE_NOTE = "거래보고로 넣은 지난 매입";
const noteOf = (date: string) => `${TRADE_NOTE} ${date}`;
/** 그날 정오(서울)로 적는다 */
const dayAt = (date: string) => new Date(`${date}T12:00:00+09:00`);

function mustOwner(actor: Actor) {
  // 지난 날짜로 승인·입고까지 한 번에 적으므로 대표만 한다
  if (!actor.roles.includes("owner")) throw new TradeError("지난 매입 넣기는 대표가 합니다");
}

/** 올린 파일을 확인하고 보관한다 → 보관 경로(확인 화면 주소에 씀) */
export async function storeTradeReport(actor: Actor, file: { name: string; bytes: Uint8Array } | null) {
  mustOwner(actor);
  if (!file || !file.bytes.length) throw new TradeError("업체 거래보고 엑셀 파일을 골라 주세요");
  if (file.bytes.length > MAX_BYTES) throw new TradeError("파일은 15MB 까지입니다");
  const format = sheetFormat(file.bytes);
  if (!format || format === "html") throw new TradeError("엑셀(xlsx·xls)이나 CSV 파일만 올립니다. 파일 이름만 바꾼 파일은 받지 않습니다");
  if (sheetHasMacro(file.bytes)) throw new TradeError("매크로가 든 엑셀입니다. 엑셀에서 '다른 이름으로 저장 › Excel 통합 문서(*.xlsx)'로 저장해 다시 올려 주세요");
  const read = parse(file.bytes, `f.${format}`);
  if (!read.days.length) throw new TradeError("매입 줄을 찾지 못했습니다. '날짜·적요(품명)·수량·단가' 머리줄이 있는 업체 거래보고(거래 장부) 엑셀인지 보세요");
  return storeFile(DIR, file.bytes, format);
}

function parse(bytes: Uint8Array, name: string): TradeRead {
  try {
    return readTradeGrid(readSheet(bytes, name));
  } catch (e) {
    throw new TradeError(e instanceof SheetError ? e.message : "파일을 읽지 못했습니다. 엑셀(xlsx·xls)이나 CSV 인지 확인해 주세요");
  }
}

async function readKept(path: string): Promise<TradeRead> {
  if (!new RegExp(`^${DIR}/[\\w-]+\\.(xlsx|xls|csv)$`).test(path)) throw new TradeError("올린 파일을 찾을 수 없습니다. 다시 올려 주세요");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readStored(path));
  } catch {
    throw new TradeError("올린 파일을 찾을 수 없습니다. 다시 올려 주세요");
  }
  return parse(bytes, path);
}

export type TradeItemRow = {
  key: string;
  name: string;
  /** 이 파일에서 몇 번·얼마에 샀나 */
  times: number;
  lastUnitWon: number;
  /** 이 파일에서 업체가 값 없이 준 횟수(금액 0원) */
  freeTimes: number;
  /** 유효기간 관리 품목이 후보에 있나(있으면 유효기간 칸을 보인다) */
  expiryIds: string[];
  /** 이 업체 품명과 짝이 맞은 우리 발주 줄의 품목이 여럿이면 같은 부품이 겹쳐 등록된 것(합치기 권함, 대표 2026-12-18) */
  merge: { id: string; name: string; docNos: string[]; active: boolean }[];
  match: "same" | "similar" | "new";
  itemId: string | null;
  candidates: { id: string; name: string }[];
  kind: string;
  expCategory: string;
  trackMode: string;
  unit: string;
};

/** action: add 넣기(낼 돈 생김) · skip 건너뜀 · 그 밖은 이미 낸 지출 결의 id(품목·입고만) */
export type TradeDayRow = { /** 앱에 이미 입력된 이 업체 발주(이 화면 밖)와 품명·수량이 같은 줄 수와 그 발주 번호 */ dupLines: number; dupNos: string[]; date: string; lines: number; supply: number; vat: number; total: number; readTotalWon: number | null; doneNo: string | null; action: string; /** 품명(key)마다 그날 공급가·줄 수(체크를 바꿀 때 합계 다시 셈) */ byItem: Record<string, { supply: number; lines: number }> };

/** 확인 화면 */
export async function previewTradeReport(db: Db, path: string, supplierId: string | null, now = new Date()) {
  const read = await readKept(path);
  const sups = await db.select({ id: supplier.id, name: supplier.name, status: supplier.status }).from(supplier);
  // 업체: 고른 업체 > 파일 위쪽 업체 이름과 같은 이름
  const sup = (supplierId && sups.find((s) => s.id === supplierId)) || (read.supplierName ? sups.find((s) => normName(s.name) === normName(read.supplierName!)) : undefined) || null;
  const items = await db.select({ id: stockItem.id, name: stockItem.name, spec: stockItem.spec, active: stockItem.active, kind: stockItem.kind, expiryTracked: stockItem.expiryTracked }).from(stockItem);
  const prices = sup ? await db.select({ itemId: supplierPrice.itemId, supName: supplierPrice.supName }).from(supplierPrice).where(eq(supplierPrice.supplierId, sup.id)) : [];
  // 품명마다 한 줄(여러 날 산 같은 품명은 하나)
  // 단가: 돈 내고 산 마지막 단가, 값 없이만 받았으면 표에 적힌 단가
  const byKey = new Map<string, { name: string; times: number; lastUnitWon: number; paid: boolean; freeTimes: number }>();
  for (const d of read.days)
    for (const l of d.lines) {
      const k = normName(l.name);
      const x = byKey.get(k) ?? { name: l.name, times: 0, lastUnitWon: l.listWon, paid: false, freeTimes: 0 };
      x.times++;
      if (l.free) x.freeTimes++;
      else {
        x.lastUnitWon = l.unitWon;
        x.paid = true;
      }
      if (!x.paid) x.lastUnitWon = l.listWon;
      byKey.set(k, x);
    }
  const list = [...byKey.entries()];
  const m = matchLines(list.map(([, x]) => ({ supName: x.name, spec: null, unitWon: x.lastUnitWon })), items, prices);
  const p = await loadPolicy(db, seoulDate(now));
  const tw = (await loadMoneyBasis(db)).tradeWords;
  const rows: TradeItemRow[] = list.map(([key, x], i) => {
    const use = guessTradeUse(x.name, tw);
    const rec = recommendTrack({ kind: "consumable", unitWon: x.lastUnitWon }, trackOpts(p)).mode;
    const match = m[i].match === "dup" ? "new" : m[i].match;
    return {
      key,
      name: x.name,
      times: x.times,
      lastUnitWon: x.lastUnitWon,
      freeTimes: x.freeTimes,
      expiryIds: [],
      merge: [],
      match,
      itemId: m[i].itemId,
      candidates: m[i].candidates.map((c) => ({ id: c.id, name: c.name + (c.spec ? ` ${c.spec}` : "") })),
      kind: "consumable",
      // 공구는 설비·공구 계정·산 날 비용, 핀·피스·테이프 같은 소모품은 작업 소모품 계정, 신나·서페이서·조색 원색 같은 도장 재료는 도료 계정(구분은 소모품)
      expCategory: use === "tool" ? "equipment" : use === "paint" ? "paint" : "consumable",
      trackMode: use === "tool" ? "none" : rec,
      unit: guessTradeUnit(x.name),
    };
  });
  // 짝 맞추기(대표 2026-12-18): 업체 품명 → 짝이 맞은 우리 발주 줄의 품목. 하나면 그 품목, 여럿이면 합치기 권함
  const pairs = sup && read.days.length ? await pairTradeLines(db, sup.id, read, p["stock.trade_pair_days"]) : new Map<string, Pair>();
  const pairedOf = new Map<string, Map<string, { name: string; docNos: Set<string>; active: boolean }>>();
  for (const [ref, x] of pairs) {
    const k = normName(ref.split("\u0000")[2]);
    const m2 = pairedOf.get(k) ?? new Map();
    const it = m2.get(x.itemId) ?? { name: x.itemName, docNos: new Set<string>(), active: x.itemActive };
    it.docNos.add(x.docNo);
    m2.set(x.itemId, it);
    pairedOf.set(k, m2);
  }
  for (const r of rows) {
    const m2 = pairedOf.get(r.key);
    if (!m2) continue;
    const live = [...m2.entries()].filter(([, v]) => v.active);
    if (live.length === 1 && r.match !== "same") {
      r.itemId = live[0][0];
      r.match = "same";
      r.candidates = [{ id: live[0][0], name: live[0][1].name }, ...r.candidates.filter((c) => c.id !== live[0][0])];
    }
    if (live.length >= 2) {
      r.merge = live.map(([id, v]) => ({ id, name: v.name, docNos: [...v.docNos], active: v.active })).sort((a, b) => b.docNos.length - a.docNos.length);
      // 넣을 때는 짝이 가장 많은 품목으로(합치기 전이라도 새 품목은 만들지 않음)
      r.itemId = r.merge[0].id;
      r.match = "same";
      r.candidates = [...r.merge.map((m) => ({ id: m.id, name: m.name })), ...r.candidates.filter((c) => !r.merge.some((m) => m.id === c.id))];
    }
  }
  const sameName = new Map(items.map((i) => [i.id, i.name]));
  for (const r of rows) if (r.itemId) r.candidates = [{ id: r.itemId, name: sameName.get(r.itemId) ?? r.name }, ...r.candidates.filter((c) => c.id !== r.itemId)];
  const expiry = new Set(items.filter((i) => i.expiryTracked).map((i) => i.id));
  for (const r of rows) r.expiryIds = r.candidates.map((c) => c.id).filter((id) => expiry.has(id));
  const done = sup ? await doneDays(db, sup.id) : new Map<string, string>();
  const days: TradeDayRow[] = read.days.map((d) => {
    const byItem: TradeDayRow["byItem"] = {};
    for (const l of d.lines) {
      const k = normName(l.name);
      byItem[k] ??= { supply: 0, lines: 0 };
      byItem[k].supply += l.qty * l.unitWon;
      byItem[k].lines++;
    }
    return { date: d.date, lines: d.lines.length, ...dayTotals(d), readTotalWon: d.readTotalWon, doneNo: done.get(d.date) ?? null, action: "add", byItem, dupLines: 0, dupNos: [] };
  });
  // 기입력 중복: 이 업체로 앱에 이미 적은 발주서(이 화면으로 넣은 것 빼고, 취소 빼고)의 줄과 날짜(3일 안)·품명·수량이 같은 줄
  const dupIssues: TradeIssue[] = [];
  if (sup && read.days.length) {
    const pos = await enteredOrders(db, sup.id, addDays(read.days[0].date, -3), addDays(read.days[read.days.length - 1].date, 3));
    const used = new Set<string>([...pairs.values()].map((x) => x.lineId));
    for (const [i, d] of read.days.entries()) {
      const row = days[i];
      if (row.doneNo) continue;
      const names: string[] = [];
      for (const [li, l] of d.lines.entries()) {
        const pr = pairs.get(lineRef(d.date, li, l.name));
        if (pr) {
          used.add(pr.lineId);
          row.dupLines++;
          if (!row.dupNos.includes(pr.docNo)) row.dupNos.push(pr.docNo);
          names.push(l.name);
          continue;
        }
        const hit = pos.find((x) => !used.has(x.lineId) && Math.abs(dayDiff(x.on, d.date)) <= 3 && x.qty === l.qty && (alike(x.key, normName(l.name)) || (!!x.itemKey && alike(x.itemKey, normName(l.name)))));
        if (!hit) continue;
        used.add(hit.lineId);
        row.dupLines++;
        if (!row.dupNos.includes(hit.docNo)) row.dupNos.push(hit.docNo);
        names.push(l.name);
      }
      if (!row.dupLines) continue;
      // 그날 줄이 모두 이미 입력돼 있으면 처음부터 '건너뜀'
      if (row.dupLines === d.lines.length) row.action = "skip";
      dupIssues.push({ date: d.date, name: null, msg: `${row.dupLines}줄이 이미 입력된 발주 ${row.dupNos.join(", ")}${josa(row.dupNos[row.dupNos.length - 1], "과")} 같은 거래입니다${row.dupLines === d.lines.length ? "(모두 같아 '건너뜀'으로 둠)" : ""}: ${names.join(", ")}` });
    }
  }
  const expenses = sup && read.days.length ? await paidExpenses(db, sup, read.days[0].date, read.days[read.days.length - 1].date) : [];
  // 금액이 같고(10원 안) 날짜가 가까운(15일 안) 결의는 그 날짜에 미리 골라 둔다. 한 결의는 한 날짜에만
  const used = new Set<string>();
  for (const d of days) {
    if (d.doneNo) continue;
    const hit = expenses
      .filter((e) => !used.has(e.id) && Math.abs(e.amountWon - d.total) <= 10 && Math.abs(dayDiff(e.on, d.date)) <= 15)
      .sort((a, b) => Math.abs(dayDiff(a.on, d.date)) - Math.abs(dayDiff(b.on, d.date)))[0];
    if (hit) {
      d.action = hit.id;
      used.add(hit.id);
    }
  }
  // 확인할 것: 줄 금액·세액 + 날짜별 합계 · 전체 합계가 업체 장부와 다른 곳
  const issues: TradeIssue[] = [...dupIssues, ...read.issues];
  for (const d of days) if (d.readTotalWon != null && Math.abs(d.readTotalWon - d.total) > 10) issues.push({ date: d.date, name: null, msg: `그날 합계 ${won(d.total)}${josa(won(d.total), "이")} 업체 장부 ${won(d.readTotalWon)}${josa(won(d.readTotalWon), "과")} ${won(Math.abs(d.readTotalWon - d.total))} 다릅니다` });
  const allSupply = days.reduce((a, d) => a + d.supply, 0);
  if (read.readSupplyWon != null && read.readSupplyWon !== allSupply) issues.push({ date: "전체", name: null, msg: `줄을 모두 더한 공급가 ${won(allSupply)}${josa(won(allSupply), "이")} 업체 전체 합계 ${won(read.readSupplyWon)}${josa(won(read.readSupplyWon), "과")} ${won(Math.abs(read.readSupplyWon - allSupply))} 다릅니다. 이 파일에 없는 거래가 업체 장부에 있는지 업체에 확인하세요` });
  const freeLines = read.days.flatMap((d) => d.lines.filter((l) => l.free).map((l) => l.name));
  return { read, supplier: sup, items: rows, days, expenses, issues, freeLines };
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

export type PaidExpense = { id: string; docNo: string; on: string; amountWon: number; purpose: string; payeeName: string; status: string };

/**
 * 이 업체로 이미 쓴 지출 결의(발주서·지급 결의가 아닌 결의서 자체가 근거인 것). 업체가 이어져 있거나 받는 이 이름이 같은 것.
 * 기간: 첫 날짜 15일 전 ~ 끝 날짜 45일 뒤(증빙 날짜, 없으면 결의한 날). 취소·반려는 뺀다
 */
async function paidExpenses(db: Db, sup: { id: string; name: string }, from: string, to: string): Promise<PaidExpense[]> {
  const rows = await db
    .select({ e: expense, docStatus: approvalDoc.status })
    .from(expense)
    .innerJoin(approvalDoc, eq(approvalDoc.id, expense.approvalDocId))
    .where(eq(expense.sourceKind, "none"));
  const name = normName(sup.name);
  const lo = addDays(from, -15);
  const hi = addDays(to, 45);
  return rows
    .map(({ e, docStatus }) => ({ e, st: expStatus(docStatus, e.paidAt, e.cancelledAt), on: e.evidenceOn ?? seoulDate(e.createdAt) }))
    .filter(({ e, st, on }) => st !== "cancelled" && st !== "rejected" && (e.supplierId === sup.id || (!!name && normName(e.payeeName).includes(name))) && on >= lo && on <= hi)
    .sort((a, b) => a.on.localeCompare(b.on))
    .map(({ e, st, on }) => ({ id: e.id, docNo: e.docNo, on, amountWon: e.amountWon, purpose: e.purpose, payeeName: e.payeeName, status: st }));
}

/** 품명이 같거나 한쪽이 다른 쪽 앞부분(용량·규격을 붙인 것)이면 같은 물건으로 본다 */
const alike = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** 이 업체로 앱에 이미 적은 발주서 줄(이 화면으로 넣은 것·취소 빼고). on = 입고일(없으면 발주일·작성일) */
async function enteredOrders(db: Db, supplierId: string, from: string, to: string) {
  const rows = await db
    .select({ id: purchaseLine.id, docNo: purchaseOrder.docNo, note: purchaseOrder.note, receivedAt: purchaseOrder.receivedAt, sentAt: purchaseOrder.sentAt, createdAt: purchaseOrder.createdAt, name: purchaseLine.name, qty: purchaseLine.qty, itemName: stockItem.name })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .leftJoin(stockItem, eq(stockItem.id, purchaseLine.stockItemId))
    .where(and(eq(purchaseOrder.supplierId, supplierId), ne(purchaseOrder.status, "cancelled")));
  return rows
    .filter((r) => !r.note?.startsWith(TRADE_NOTE))
    .map((r) => ({ lineId: r.id, docNo: r.docNo, on: seoulDate(r.receivedAt ?? r.sentAt ?? r.createdAt), qty: r.qty, key: normName(r.name), itemKey: r.itemName ? normName(r.itemName) : null }))
    .filter((r) => r.on >= from && r.on <= to);
}

type Pair = { lineId: string; docNo: string; itemId: string; itemName: string; itemActive: boolean; sure: boolean };
/** 명세서 줄 하나를 가리키는 열쇠(날짜·줄 차례·품명) */
const lineRef = (date: string, i: number, name: string) => `${date}\u0000${i}\u0000${name}`;

/**
 * 거래명세서 줄 ↔ 우리 발주 줄 짝 맞추기(대표 2026-12-18).
 * 같은 업체·같은 수량·같은 단가(10원 안)이고, 명세서 날짜가 우리 발주일과 같거나 days 일 안으로 뒤인 줄(앞서면 뺌).
 * 후보가 여럿이면 입고일이 명세서 날짜와 같은 것 → 발주일이 가까운 것 → 이름이 비슷한 것. 한 발주 줄은 한 번만.
 * 품목이 이어진 줄만(작성 중·취소·이 화면으로 넣은 발주서 빼고). 맨 앞 둘이 끝까지 갈리지 않으면 짝으로 보지 않는다(직원이 고름)
 */
export async function pairTradeLines(db: Db, supplierId: string, read: TradeRead, days: number): Promise<Map<string, Pair>> {
  const from = addDays(read.days[0].date, -days);
  const to = read.days[read.days.length - 1].date;
  const rows = await db
    .select({ id: purchaseLine.id, qty: purchaseLine.qty, unitWon: purchaseLine.unitWon, name: purchaseLine.name, itemId: purchaseLine.stockItemId, docNo: purchaseOrder.docNo, note: purchaseOrder.note, status: purchaseOrder.status, sentAt: purchaseOrder.sentAt, createdAt: purchaseOrder.createdAt, receivedAt: purchaseOrder.receivedAt, itemName: stockItem.name, itemActive: stockItem.active })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .innerJoin(stockItem, eq(stockItem.id, purchaseLine.stockItemId))
    .where(and(eq(purchaseOrder.supplierId, supplierId), ne(purchaseOrder.status, "cancelled"), ne(purchaseOrder.status, "draft")));
  const ours = rows
    .filter((r) => !r.note?.startsWith(TRADE_NOTE))
    .map((r) => ({ ...r, orderOn: seoulDate(r.sentAt ?? r.createdAt), recvOn: r.receivedAt ? seoulDate(r.receivedAt) : null }))
    .filter((r) => r.orderOn >= from && r.orderOn <= to);
  const out = new Map<string, Pair>();
  const used = new Set<string>();
  for (const d of read.days)
    for (const [i, l] of d.lines.entries()) {
      const score = (r: (typeof ours)[number]) => [r.recvOn === d.date ? 0 : 1, dayDiff(d.date, r.orderOn), -similarity(r.name, l.name)] as const;
      const cands = ours
        .filter((r) => !used.has(r.id) && r.qty === l.qty && Math.abs(r.unitWon - l.unitWon) <= 10 && r.orderOn <= d.date && dayDiff(d.date, r.orderOn) <= days)
        .map((r) => ({ r, s: score(r) }))
        .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.s[2] - b.s[2]);
      if (!cands.length) continue;
      const [a, b] = cands;
      const tie = !!b && b.r.itemId !== a.r.itemId && a.s[0] === b.s[0] && a.s[1] === b.s[1] && Math.abs(a.s[2] - b.s[2]) < 0.05;
      if (tie) continue;
      used.add(a.r.id);
      out.set(lineRef(d.date, i, l.name), { lineId: a.r.id, docNo: a.r.docNo, itemId: a.r.itemId!, itemName: a.r.itemName, itemActive: a.r.itemActive, sure: a.s[0] === 0 });
    }
  return out;
}

/** 이 업체로 이미 넣은 날짜 → 발주서 번호 */
async function doneDays(db: Db, supplierId: string) {
  const rows = await db
    .select({ note: purchaseOrder.note, docNo: purchaseOrder.docNo })
    .from(purchaseOrder)
    .where(and(eq(purchaseOrder.supplierId, supplierId), ne(purchaseOrder.status, "cancelled"), like(purchaseOrder.note, `${TRADE_NOTE}%`)));
  const out = new Map<string, string>();
  for (const r of rows) {
    const d = r.note?.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
    if (d) out.set(d, r.docNo);
  }
  return out;
}

/** expiresOn: 고른 우리 품목이 유효기간 관리 품목일 때 이번에 받은 것의 유효기간(YYYY-MM-DD) */
export type TradeChoice = { key: string; itemId: string; name: string; kind: string; expCategory: string; trackMode: string; unit: string; expiresOn?: string; /** false 면 이 품명은 넣지 않음(체크 뺌). 없으면 넣음 */ on?: boolean };

/** 넣기. 돌려주는 값: 새 품목 수·만든 발주서 번호·건너뛴 날짜 */
export async function commitTradeReport(db: Db, actor: Actor, input: { path: string; supplierId: string; choices: TradeChoice[]; dayActions?: Record<string, string> }, now = new Date()) {
  mustOwner(actor);
  const read = await readKept(input.path);
  const [sup] = input.supplierId ? await db.select().from(supplier).where(eq(supplier.id, input.supplierId)) : [];
  if (!sup) throw new TradeError("매입 업체를 골라 주세요. 없으면 협력업체에서 먼저 등록합니다");
  if (sup.status === "stopped" || sup.status === "rejected") throw new TradeError(`${sup.name}${josa(sup.name, "은")} 거래하지 않는 업체입니다`);
  const byKey = new Map(input.choices.map((c) => [c.key, c]));
  const done = await doneDays(db, sup.id);
  // 날짜마다 처리: 넣기 · 건너뜀 · 이미 낸 지출 결의(품목·입고만)
  const actOf = (date: string) => input.dayActions?.[date] || "add";
  const expIds = [...new Set(read.days.map((d) => actOf(d.date)).filter((a) => a !== "add" && a !== "skip"))];
  const exps = new Map<string, PaidExpense>();
  if (expIds.length) {
    const cands = read.days.length ? await paidExpenses(db, sup, read.days[0].date, read.days[read.days.length - 1].date) : [];
    for (const id of expIds) {
      const e = cands.find((c) => c.id === id);
      if (!e) throw new TradeError("고른 지출 결의를 찾을 수 없습니다(취소·반려했거나 다른 업체 결의). 화면을 새로 열어 다시 골라 주세요");
      exps.set(id, e);
    }
  }
  // 체크를 뺀 품명은 줄에서 빼고, 남은 줄이 없는 날짜는 넣지 않는다
  const off = new Set(input.choices.filter((c) => c.on === false).map((c) => c.key));
  const offNames = new Map(read.days.map((d) => [d.date, [...new Set(d.lines.filter((l) => off.has(normName(l.name))).map((l) => l.name))]]));
  for (const d of read.days) d.lines = d.lines.filter((l) => !off.has(normName(l.name)));
  const todo = read.days.filter((d) => !done.has(d.date) && actOf(d.date) !== "skip" && d.lines.length > 0);
  if (!todo.length) throw new TradeError(done.size ? `넣을 날짜가 없습니다. 이미 넣은 날짜: ${[...done.values()].join(", ")}` : off.size ? "넣을 것이 없습니다. 품명을 하나 이상 체크해 주세요" : "넣을 날짜가 없습니다. 모두 '건너뜀'입니다");
  // 품목은 넣을 날짜에 나온 품명만
  // 새 품목 단가: 처음 돈 내고 산 단가, 값 없이만 받았으면 표에 적힌 단가
  const firstDate = new Map<string, { date: string; unitWon: number; paid: boolean }>();
  for (const d of todo)
    for (const l of d.lines) {
      const k = normName(l.name);
      const f = firstDate.get(k);
      if (!f) firstDate.set(k, { date: d.date, unitWon: l.free ? l.listWon : l.unitWon, paid: !l.free });
      else if (!f.paid && !l.free) Object.assign(f, { unitWon: l.unitWon, paid: true });
    }

  // 줄 검사(아무것도 만들기 전에)
  const pickIds = input.choices.filter((c) => c.itemId && c.itemId !== "new").map((c) => c.itemId);
  const picked = new Map((pickIds.length ? await db.select().from(stockItem).where(inArray(stockItem.id, pickIds)) : []).map((i) => [i.id, i]));
  for (const k of firstDate.keys()) {
    const c = byKey.get(k);
    if (!c) throw new TradeError("확인하지 않은 품명이 있습니다. 화면을 새로 열어 다시 확인해 주세요");
    const at = `품명 '${c.name}'`;
    if (c.itemId && c.itemId !== "new") {
      const it = picked.get(c.itemId);
      if (!it) throw new TradeError(`${at}: 고른 우리 품목을 찾을 수 없습니다`);
      if (!it.active || it.windDown) throw new TradeError(`${at}: ${it.name}${josa(it.name, "은")} 사용 중지(예정) 품목입니다. '새 품목'으로 넣거나 품목을 다시 쓰게 바꾸세요`);
      // 유효기간 관리 품목은 이번에 받은 것의 유효기간을 적어야 재고(로트)에 들어간다. 받은 날보다 뒤여야 한다
      if (it.expiryTracked) {
        const e = c.expiresOn ?? "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(e)) throw new TradeError(`${at}: ${it.name}${josa(it.name, "은")} 유효기간 관리 품목입니다. 넣을 날짜(${todo.filter((d) => d.lines.some((l) => normName(l.name) === k)).map((d) => d.date.slice(5)).join(", ")})에 산 것이라 품명 표 그 줄의 유효기간 칸을 적거나, 넣지 않으려면 그 줄 체크를 빼 주세요`);
        const first = firstDate.get(k)!.date;
        if (e <= first) throw new TradeError(`${at}: 유효기간(${e})이 받은 날(${first})보다 뒤여야 합니다`);
      }
    } else {
      if (!c.name.trim()) throw new TradeError(`${at}: 품명을 적어 주세요`);
      if (!isStockKind(c.kind) || c.kind === "car_part" || c.kind === "paint") throw new TradeError(`${at}: 구분은 소모품·상비 부품 중에서 고릅니다(도료는 유효기간과 함께 입고 화면에서)`);
      if (!isExpCategory(c.expCategory)) throw new TradeError(`${at}: 지출 계정을 골라 주세요`);
      if (!isTrackMode(c.trackMode)) throw new TradeError(`${at}: 관리 방식을 골라 주세요`);
      if (!(STOCK_UNITS as readonly string[]).includes(c.unit)) throw new TradeError(`${at}: 단위를 골라 주세요`);
    }
  }

  // 1) 새 품목: 처음 산 날짜로 등록(단가는 그날 단가, 부가세 별도)
  const itemOf = new Map<string, string>();
  let added = 0;
  for (const [k, f] of firstDate) {
    const c = byKey.get(k)!;
    if (c.itemId && c.itemId !== "new") {
      itemOf.set(k, c.itemId);
      continue;
    }
    // 같은 화면에서 두 품명을 같은 새 이름으로 바꿨으면 하나로
    const sameNew = [...itemOf.entries()].find(([k2]) => byKey.get(k2)!.itemId === "new" && byKey.get(k2)!.name.trim() === c.name.trim());
    if (sameNew) {
      itemOf.set(k, sameNew[1]);
      continue;
    }
    const id = await saveItem(
      db,
      actor,
      null,
      { name: c.name.trim(), kind: c.kind, spec: "", unit: c.unit, location: "", safetyQty: 0, unitWon: f.unitWon, vatMode: "excluded", expCategory: c.expCategory, expiryTracked: false, supplierId: sup.id, openingQty: 0, trackMode: c.trackMode, price: { source: "manual", supName: c.name.trim() } },
      dayAt(f.date),
    );
    itemOf.set(k, id);
    added++;
  }

  // 2) 날짜마다 발주서 한 장 → 그 날짜로 승인·발주·입고(알림 없이)
  const checks = (await loadMoneyBasis(db)).receipt.map((r) => r.key);
  const made: string[] = [];
  const paidNos: string[] = [];
  for (const d of todo) {
    const at = dayAt(d.date);
    const paid = exps.get(actOf(d.date)) ?? null;
    const id = await createOrder(
      db,
      actor,
      { kind: "stock", supplierId: sup.id, dueOn: d.date, note: noteOf(d.date) + (offNames.get(d.date)?.length ? `\n넣지 않은 품명: ${offNames.get(d.date)!.join(", ")}` : "") + (paid ? `\n지출 결의 ${paid.docNo}(${paid.on} ${paid.amountWon.toLocaleString("ko-KR")}원)로 이미 냄 — 낼 돈 안 만듦` : ""), lines: d.lines.map((l) => ({ name: l.name, qty: l.qty, unitWon: l.unitWon, stockItemId: itemOf.get(normName(l.name))!, note: l.free ? "서비스(무상)" : undefined })) },
      at,
    );
    await db
      .update(purchaseOrder)
      .set({ status: "sent", approverRole: "owner", submittedAt: at, approvedBy: actor.id, approvedAt: at, sentAt: at, sentBy: actor.id, sentVia: "visit", paidByExpenseId: paid?.id ?? null, updatedAt: at })
      .where(eq(purchaseOrder.id, id));
    const lines = await db.select({ id: purchaseLine.id, qty: purchaseLine.qty }).from(purchaseLine).where(eq(purchaseLine.orderId, id));
    const lineRows = await db.select({ id: purchaseLine.id, stockItemId: purchaseLine.stockItemId }).from(purchaseLine).where(eq(purchaseLine.orderId, id));
    const expOf = new Map(lineRows.map((r) => [r.id, r.stockItemId && picked.get(r.stockItemId)?.expiryTracked ? input.choices.find((c) => c.itemId === r.stockItemId)?.expiresOn : undefined]));
    await receiveOrder(db, actor, id, { lines: lines.map((l) => ({ lineId: l.id, ok: l.qty, bad: 0, expiresOn: expOf.get(l.id) })), checks, badNote: "", needNc: false }, at);
    const [o] = await db.select({ docNo: purchaseOrder.docNo }).from(purchaseOrder).where(eq(purchaseOrder.id, id));
    made.push(o.docNo);
    if (paid) paidNos.push(`${o.docNo}→${paid.docNo}`);
  }
  // 업체 품명 기억: 이미 있던 품목에 맞춘 줄은 이 업체 서류에 적힌 품명을 업체 단가표에 남겨 다음 서류를 저절로 맞춘다
  // (대표 2026-12-17 "업체 품명은 거래명세서·청구서를 받을 때 맞춘다". 이미 적힌 업체 품명은 덮지 않음)
  const supNameOf = new Map<string, string>();
  for (const d of todo) for (const l of d.lines) if (!supNameOf.has(normName(l.name))) supNameOf.set(normName(l.name), l.name.trim());
  for (const [k, itemId] of itemOf) {
    const c = byKey.get(k)!;
    const name = supNameOf.get(k);
    if (!c.itemId || c.itemId === "new" || !name) continue;
    await db.update(supplierPrice).set({ supName: name }).where(and(eq(supplierPrice.itemId, itemId), eq(supplierPrice.supplierId, sup.id), isNull(supplierPrice.supName)));
  }
  // 3) 채무: 입고일 기준(마감한 달이면 오늘), 업체 결제 조건대로 지급 예정일
  await syncPayables(db, now);
  await writeAudit(db, { actorId: actor.id, action: "purchase.trade_import", entityType: "purchase_order", entityId: made.join(", "), after: { supplier: sup.name, days: todo.map((d) => d.date), added, skipped: [...done.keys()], paidByExpense: paidNos } });
  return { added, made, paidNos, doneDays: read.days.filter((d) => done.has(d.date)).map((d) => d.date), skippedDays: read.days.filter((d) => !done.has(d.date) && actOf(d.date) === "skip").map((d) => d.date) };
}

/** 계정 고르기 칸 */
export const TRADE_EXP_OPTIONS = Object.entries(EXP_CATEGORIES).map(([value, label]) => ({ value, label }));
