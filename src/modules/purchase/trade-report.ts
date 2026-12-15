// 업체 거래보고(거래 장부) 엑셀로 지난 매입 넣기(대표 2026-12-15 "이 내용 품목 등록하고 해당 날짜로 발주서 작성과 입고된 것으로").
// 1) 올리기: 파일을 보관하고 확인 화면으로 간다(아직 아무것도 만들지 않음)
// 2) 확인: 날짜별 합계가 업체 장부와 맞는지, 품명마다 우리 품목(같은 품목·새 품목)과 구분·계정·관리 방식을 고른다
// 3) 넣기: 새 품목 등록 → 날짜마다 발주서 한 장(그 날짜 번호) → 그 날짜로 승인·발주·입고 검수까지 끝낸 것으로 → 채무(외상매입금 등)는 입고일 기준
// 지난 일을 적는 것이라 승인 요청·발주 알림·입고 알림은 보내지 않는다. 같은 업체·같은 날짜를 이미 넣었으면 그날은 건너뛴다(다시 올려도 두 번 안 생김).
import { and, eq, inArray, like, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { purchaseLine, purchaseOrder, stockItem, supplier, supplierPrice } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { readSheet, SheetError, sheetFormat, sheetHasMacro } from "@/modules/bank/sheet-read";
import { EXP_CATEGORIES, isExpCategory } from "@/modules/money/rules";
import { syncPayables } from "@/modules/money/payable";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { loadPolicy } from "@/modules/platform/policy";
import { readStored, storeFile } from "@/modules/platform/storage";
import { seoulDate } from "@/modules/platform/time";
import { loadMoneyBasis } from "./money-basis-store";
import { createOrder, receiveOrder } from "./order";
import { matchLines, normName } from "./quote-rules";
import { isStockKind, isTrackMode, recommendTrack, STOCK_UNITS } from "./rules";
import { saveItem } from "./stock";
import { dayTotals, guessTradeUnit, guessTradeUse, readTradeGrid, type TradeRead } from "./trade-rules";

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
  match: "same" | "similar" | "new";
  itemId: string | null;
  candidates: { id: string; name: string }[];
  kind: string;
  expCategory: string;
  trackMode: string;
  unit: string;
};

export type TradeDayRow = { date: string; lines: number; supply: number; vat: number; total: number; readTotalWon: number | null; doneNo: string | null };

/** 확인 화면 */
export async function previewTradeReport(db: Db, path: string, supplierId: string | null, now = new Date()) {
  const read = await readKept(path);
  const sups = await db.select({ id: supplier.id, name: supplier.name, status: supplier.status }).from(supplier);
  // 업체: 고른 업체 > 파일 위쪽 업체 이름과 같은 이름
  const sup = (supplierId && sups.find((s) => s.id === supplierId)) || (read.supplierName ? sups.find((s) => normName(s.name) === normName(read.supplierName!)) : undefined) || null;
  const items = await db.select({ id: stockItem.id, name: stockItem.name, spec: stockItem.spec, active: stockItem.active, kind: stockItem.kind }).from(stockItem);
  const prices = sup ? await db.select({ itemId: supplierPrice.itemId, supName: supplierPrice.supName }).from(supplierPrice).where(eq(supplierPrice.supplierId, sup.id)) : [];
  // 품명마다 한 줄(여러 날 산 같은 품명은 하나)
  const byKey = new Map<string, { name: string; times: number; lastUnitWon: number }>();
  for (const d of read.days)
    for (const l of d.lines) {
      const k = normName(l.name);
      const x = byKey.get(k);
      if (x) {
        x.times++;
        if (!l.free) x.lastUnitWon = l.unitWon;
      } else byKey.set(k, { name: l.name, times: 1, lastUnitWon: l.unitWon });
    }
  const list = [...byKey.entries()];
  const m = matchLines(list.map(([, x]) => ({ supName: x.name, spec: null, unitWon: x.lastUnitWon })), items, prices);
  const p = await loadPolicy(db, seoulDate(now));
  const rows: TradeItemRow[] = list.map(([key, x], i) => {
    const use = guessTradeUse(x.name);
    const rec = recommendTrack({ kind: "consumable", unitWon: x.lastUnitWon }, { low: p["stock.track_low"], high: p["stock.track_high"] }).mode;
    const match = m[i].match === "dup" ? "new" : m[i].match;
    return {
      key,
      name: x.name,
      times: x.times,
      lastUnitWon: x.lastUnitWon,
      match,
      itemId: m[i].itemId,
      candidates: m[i].candidates.map((c) => ({ id: c.id, name: c.name + (c.spec ? ` ${c.spec}` : "") })),
      kind: "consumable",
      // 공구는 설비·공구 계정·산 날 비용, 핀·피스·테이프 같은 소모품은 작업 소모품 계정·추천 관리 방식
      expCategory: use === "tool" ? "equipment" : "consumable",
      trackMode: use === "tool" ? "none" : rec,
      unit: guessTradeUnit(x.name),
    };
  });
  const sameName = new Map(items.map((i) => [i.id, i.name]));
  for (const r of rows) if (r.itemId) r.candidates = [{ id: r.itemId, name: sameName.get(r.itemId) ?? r.name }, ...r.candidates.filter((c) => c.id !== r.itemId)];
  const done = sup ? await doneDays(db, sup.id) : new Map<string, string>();
  const days: TradeDayRow[] = read.days.map((d) => ({ date: d.date, lines: d.lines.length, ...dayTotals(d), readTotalWon: d.readTotalWon, doneNo: done.get(d.date) ?? null }));
  return { read, supplier: sup, items: rows, days };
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

export type TradeChoice = { key: string; itemId: string; name: string; kind: string; expCategory: string; trackMode: string; unit: string };

/** 넣기. 돌려주는 값: 새 품목 수·만든 발주서 번호·건너뛴 날짜 */
export async function commitTradeReport(db: Db, actor: Actor, input: { path: string; supplierId: string; choices: TradeChoice[] }, now = new Date()) {
  mustOwner(actor);
  const read = await readKept(input.path);
  const [sup] = input.supplierId ? await db.select().from(supplier).where(eq(supplier.id, input.supplierId)) : [];
  if (!sup) throw new TradeError("매입 업체를 골라 주세요. 없으면 협력업체에서 먼저 등록합니다");
  if (sup.status === "stopped" || sup.status === "rejected") throw new TradeError(`${sup.name}은(는) 거래하지 않는 업체입니다`);
  const byKey = new Map(input.choices.map((c) => [c.key, c]));
  const firstDate = new Map<string, { date: string; unitWon: number }>();
  for (const d of read.days) for (const l of d.lines) if (!firstDate.has(normName(l.name))) firstDate.set(normName(l.name), { date: d.date, unitWon: l.unitWon });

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
      if (!it.active || it.windDown) throw new TradeError(`${at}: ${it.name}은(는) 사용 중지(예정) 품목입니다. '새 품목'으로 넣거나 품목을 다시 쓰게 바꾸세요`);
      if (it.expiryTracked) throw new TradeError(`${at}: ${it.name}은(는) 유효기간 관리 품목이라 지난 입고로 넣지 않습니다. 발주·입고 화면에서 유효기간과 함께 넣으세요`);
    } else {
      if (!c.name.trim()) throw new TradeError(`${at}: 품명을 적어 주세요`);
      if (!isStockKind(c.kind) || c.kind === "car_part" || c.kind === "paint") throw new TradeError(`${at}: 구분은 소모품·상비 부품 중에서 고릅니다(도료는 유효기간과 함께 입고 화면에서)`);
      if (!isExpCategory(c.expCategory)) throw new TradeError(`${at}: 지출 계정을 골라 주세요`);
      if (!isTrackMode(c.trackMode)) throw new TradeError(`${at}: 관리 방식을 골라 주세요`);
      if (!(STOCK_UNITS as readonly string[]).includes(c.unit)) throw new TradeError(`${at}: 단위를 골라 주세요`);
    }
  }

  const done = await doneDays(db, sup.id);
  const todo = read.days.filter((d) => !done.has(d.date));
  if (!todo.length) throw new TradeError(`이 파일의 날짜는 모두 이미 넣었습니다(${[...done.values()].join(", ")})`);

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
  for (const d of todo) {
    const at = dayAt(d.date);
    const id = await createOrder(
      db,
      actor,
      { kind: "stock", supplierId: sup.id, dueOn: d.date, note: noteOf(d.date), lines: d.lines.map((l) => ({ name: l.name, qty: l.qty, unitWon: l.unitWon, stockItemId: itemOf.get(normName(l.name))!, note: l.free ? "서비스(무상)" : undefined })) },
      at,
    );
    await db
      .update(purchaseOrder)
      .set({ status: "sent", approverRole: "owner", submittedAt: at, approvedBy: actor.id, approvedAt: at, sentAt: at, sentBy: actor.id, sentVia: "visit", updatedAt: at })
      .where(eq(purchaseOrder.id, id));
    const lines = await db.select({ id: purchaseLine.id, qty: purchaseLine.qty }).from(purchaseLine).where(eq(purchaseLine.orderId, id));
    await receiveOrder(db, actor, id, { lines: lines.map((l) => ({ lineId: l.id, ok: l.qty, bad: 0 })), checks, badNote: "", needNc: false }, at);
    const [o] = await db.select({ docNo: purchaseOrder.docNo }).from(purchaseOrder).where(eq(purchaseOrder.id, id));
    made.push(o.docNo);
  }
  // 3) 채무: 입고일 기준(마감한 달이면 오늘), 업체 결제 조건대로 지급 예정일
  await syncPayables(db, now);
  await writeAudit(db, { actorId: actor.id, action: "purchase.trade_import", entityType: "purchase_order", entityId: made.join(", "), after: { supplier: sup.name, days: todo.map((d) => d.date), added, skipped: [...done.keys()] } });
  return { added, made, skippedDays: read.days.filter((d) => done.has(d.date)).map((d) => d.date) };
}

/** 계정 고르기 칸 */
export const TRADE_EXP_OPTIONS = Object.entries(EXP_CATEGORIES).map(([value, label]) => ({ value, label }));
