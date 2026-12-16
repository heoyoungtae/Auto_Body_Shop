// 거래명세서(업체가 정한 양식, 대표 결정 2026-12-02 A안): 업체 외상 화면에서 고른 외상 출고 건을 한 장(10대씩)에 싣는다.
// 양식은 테크베이가 바꾼 새 양식(대표 2026-12-02 '헤이딜러_거래명세서 양식 도색'): 업체명·청구일자·수신, 총 청구금액(VAT 포함),
// 순번·출고일자·차종·차량번호·공급가액·세액·합계·정비 및 수리 작업내용, 그리고 항목별 금액
// (도색·판금·복원·범퍼 오버홀·탈부착(부위별)·부분도색(소형 부품 도색 포함)·부품(또는 기타)·합계), 합계.
// 항목별 금액은 정비명세서 내역(견적 줄의 항목 구분, 공급가액)을 구분별로 더한 값이고, 항목별 합계는 공급가액과 같다.
// 새로 적는 칸은 없다(중복 입력 금지): 출고일·금액·작업내용은 정비명세서, 차종은 테크베이 주문, 머리 칸은 업체 고객에 한 번 적어 둔 값.
// - 작업내용 = 견적 내용(정비명세서 내역 줄 이름, 부품 줄은 '(부품)' 병기, 사용자 2026-12-09). 내역이 없을 때만
//   테크베이 주문의 작업 요청 줄(메모·외장 색·[기능 정비] 줄은 넣지 않음).
// - 손으로 고친 작업내용은 정비명세서 줄(repair_statement.trade_work)에 기억한다. 비우면 다시 견적 내용.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, customer, portalOrder, repairOrder, repairStatement, tradeDoc } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { loadShopInfo } from "@/modules/platform/shop";
import { seoulDate } from "@/modules/platform/time";
import { techbayStatus } from "@/modules/partner/service";
import { normCategory, type LineCategory } from "@/modules/repair/estimate-rules";
import { creditLines } from "./credit";
import { sideText } from "@/modules/repair/side-words";
import { josa } from "@/modules/platform/josa";

export class TradeError extends UserError {}
type Actor = { id: string; roles: Role[] };

/** 양식 한 장에 싣는 차 수(대표 양식 10줄) */
export const TRADE_ROWS = 10;
/** 작업내용 줄 수·글자 상한 */
const MAX_WORK = 1000;

/** 새 양식의 항목별 금액 칸(왼쪽부터). 부품·기타는 한 칸(양식 '부품(또는 기타)') */
export const TRADE_COLS = [
  { key: "paint", label: "도색" },
  { key: "sheet", label: "판금" },
  { key: "restore", label: "복원" },
  { key: "bumper", label: "범퍼 오버홀" },
  { key: "detach", label: "탈부착\n(부위별)" },
  { key: "spot", label: "부분도색\n(소형 부품 도색 포함)" },
  { key: "other", label: "부품\n(또는 기타)" },
] as const;
export type TradeCol = (typeof TRADE_COLS)[number]["key"];
export type TradeAmounts = Record<TradeCol, number>;
const colOf = (c: LineCategory): TradeCol => (c === "part" || c === "etc" ? "other" : c);
export const emptyAmounts = (): TradeAmounts => ({ paint: 0, sheet: 0, restore: 0, bumper: 0, detach: 0, spot: 0, other: 0 });

/**
 * 정비명세서 내역 → 항목별 금액(공급가액). 줄 금액 = 수량 × 단가 + 공임.
 * 예전 구분(외주)은 기타로, 줄 합이 공급가액과 다르면(옛 기록·끝전) 차이를 '부품(또는 기타)'에 넣어 항목별 합계 = 공급가액이 되게 한다.
 */
export function tradeAmounts(snapshot: unknown, supplyWon: number): TradeAmounts {
  const out = emptyAmounts();
  const lines = (snapshot as { lines?: { category?: string; qty?: number; unitWon?: number; laborWon?: number }[] } | null)?.lines ?? [];
  for (const l of Array.isArray(lines) ? lines : []) {
    const won = (Number(l?.qty) || 0) * (Number(l?.unitWon) || 0) + (Number(l?.laborWon) || 0);
    if (won) out[colOf(normCategory(l?.category))] += won;
  }
  const sum = Object.values(out).reduce((a, b) => a + b, 0);
  if (sum !== supplyWon) out.other += supplyWon - sum;
  return out;
}

export type TradeRow = {
  statementId: string;
  roId: string;
  roNo: string;
  billNo: string | null;
  deliveredOn: string;
  carName: string;
  kind: string;
  plateNo: string;
  supplyWon: number;
  vatWon: number;
  totalWon: number;
  /** 항목별 금액(공급가액, 합 = supplyWon) */
  amounts: TradeAmounts;
  work: string[];
  /** 자동으로 채운 작업내용(손으로 고치기 전) */
  autoWork: string[];
  edited: boolean;
  /** 작업내용을 어디서 불러왔는지 */
  workFrom: "techbay" | "statement" | "edited";
  /** 거래명세서가 확정됨(출고일 지남): 고치려면 까닭을 적는다 */
  confirmed: boolean;
};
export type TradeView = {
  customer: { id: string; name: string; portal: string | null };
  head: { from: string; to: string; kind: string; date: string; fromAuto: boolean; toAuto: boolean; kindAuto: boolean };
  billId: string | null;
  billNo: string | null;
  rows: TradeRow[];
  supply: number;
  vat: number;
  total: number;
  /** 항목별 금액 합 */
  amounts: TradeAmounts;
};

/** 2026-12-05 → 2026.12.05 (대표 양식 날짜 모양) */
export const dotDate = (iso: string) => iso.replaceAll("-", ".");

const isFuncFix = (type: string) => /기능\s*정비/.test(type);

/** 테크베이 작업 요청 줄 → 작업내용 줄. [기능 정비]는 빼고, 같은 줄은 한 번만 */
export function techbayWork(items: unknown): string[] {
  const out: string[] = [];
  for (const it of Array.isArray(items) ? items : []) {
    const type = String((it as { type?: unknown })?.type ?? "");
    const content = String((it as { content?: unknown })?.content ?? "").replace(/\s+/g, " ").trim();
    if (!content || isFuncFix(type) || out.includes(content)) continue;
    out.push(content);
  }
  return out;
}

/**
 * 정비명세서 정비 내역(견적 줄 이름) → 작업내용 줄(사용자 2026-12-09 "견적내용으로 변경").
 * 부품 줄은 이름에 '부품'이 없으면 '(부품)'을 붙인다. 같은 줄은 한 번만
 */
export function statementWork(snapshot: unknown): string[] {
  const lines = ((snapshot as { lines?: { name?: string; category?: string }[] } | null)?.lines ?? []).filter((l) => l?.name);
  const out = lines.map((l) => {
    const name = sideText(String(l.name)).replace(/\s+/g, " ").trim();
    return name && l.category === "part" && !name.includes("부품") ? `${name} (부품)` : name;
  });
  return [...new Set(out.filter(Boolean))];
}

/** 손으로 고친 글 → 줄. 빈 줄·앞뒤 '-'·'•'는 정리 */
export function splitWork(text: string | null | undefined): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((s) => s.replace(/^\s*[-•·]\s*/, "").trim())
    .filter(Boolean);
}

/** 테크베이 차종 글: 받은 그대로가 있으면 그것, 아니면 제조사+차종 */
function techbayCar(payload: Record<string, unknown> | null | undefined): string {
  if (!payload) return "";
  const raw = String(payload.carName ?? "").trim();
  if (raw) return raw;
  return [payload.make, payload.model].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
}

/** 한 장(10대)씩 나누기. 빈 목록도 빈 양식 한 장 */
export function tradePages<T>(rows: T[], per = TRADE_ROWS): T[][] {
  if (!rows.length) return [[]];
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += per) out.push(rows.slice(i, i + per));
  return out;
}

/**
 * 거래명세서 자료. by.billId 면 그 청구서에 묶인 건, 아니면 by.statementIds(비면 청구 안 한 외상 전부).
 * 청구일자: 청구서면 청구서 발행일, 아니면 오늘.
 */
export async function tradeStatement(db: Db, customerId: string, by: { billId?: string | null; statementIds?: string[]; tradeDocId?: string | null }, now = new Date()): Promise<TradeView> {
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  if (!c) throw new TradeError("없는 업체입니다");
  const all = await creditLines(db, customerId);
  let bill: typeof arBill.$inferSelect | undefined;
  let lines = all;
  let tradeOn: string | null = null;
  if (by.tradeDocId) {
    const [d] = await db.select().from(tradeDoc).where(and(eq(tradeDoc.id, by.tradeDocId), eq(tradeDoc.customerId, customerId)));
    if (!d) throw new TradeError("이 업체의 거래명세서가 아닙니다");
    tradeOn = d.tradeOn;
    lines = all.filter((l) => l.tradeDocId === d.id);
  } else if (by.billId) {
    [bill] = await db.select().from(arBill).where(and(eq(arBill.id, by.billId), eq(arBill.customerId, customerId)));
    if (!bill) throw new TradeError("이 업체의 청구서가 아닙니다");
    lines = all.filter((l) => l.billId === bill!.id);
  } else if (by.statementIds?.length) {
    const ids = new Set(by.statementIds);
    lines = all.filter((l) => ids.has(l.statementId));
  } else {
    lines = all.filter((l) => !l.billId && l.remain > 0);
  }

  // 정비명세서(고친 작업내용·명세서 내역) · 테크베이 주문(수리 건 → 상담 → 업체 주문)
  const stIds = lines.map((l) => l.statementId);
  const sts = stIds.length ? await db.select({ id: repairStatement.id, snapshot: repairStatement.snapshot, tradeWork: repairStatement.tradeWork }).from(repairStatement).where(inArray(repairStatement.id, stIds)) : [];
  const ros = lines.length ? await db.select({ id: repairOrder.id, cs: repairOrder.consultationId }).from(repairOrder).where(inArray(repairOrder.id, lines.map((l) => l.roId))) : [];
  const csIds = ros.map((r) => r.cs).filter((x): x is string => !!x);
  const orders = csIds.length ? await db.select({ cs: portalOrder.consultationId, payload: portalOrder.payload }).from(portalOrder).where(inArray(portalOrder.consultationId, csIds)) : [];

  const docIds = [...new Set(lines.map((l) => l.tradeDocId).filter((x): x is string => !!x))];
  const tds = docIds.length ? await db.select({ id: tradeDoc.id, tradeOn: tradeDoc.tradeOn, confirmedAt: tradeDoc.confirmedAt }).from(tradeDoc).where(inArray(tradeDoc.id, docIds)) : [];
  const today = seoulDate(now);
  const kindAuto = !c.tradeKind?.trim();
  const kind = c.tradeKind?.trim() || c.name;
  const rows: TradeRow[] = lines.map((l) => {
    const st = sts.find((s) => s.id === l.statementId);
    const cs = ros.find((r) => r.id === l.roId)?.cs;
    const order = orders.find((o) => o.cs === cs);
    const snap = (st?.snapshot ?? {}) as { carName?: string };
    const fromOrder = order ? techbayWork(order.payload.items) : [];
    // 작업내용은 견적(정비명세서 내역)으로. 내역이 없을 때만 테크베이 요청 글
    const fromEstimate = statementWork(st?.snapshot);
    const autoWork = fromEstimate.length ? fromEstimate : fromOrder;
    const own = st?.tradeWork?.trim() ? splitWork(st.tradeWork) : null;
    // 확정 때 굳힌 글은 자동 글과 같으면 '고침'으로 보지 않는다
    const edited = !!own && own.join("\n") !== autoWork.join("\n");
    return {
      statementId: l.statementId,
      roId: l.roId,
      roNo: l.roNo,
      billNo: l.billNo,
      deliveredOn: l.deliveredOn,
      carName: techbayCar(order?.payload) || String(snap.carName ?? ""),
      kind,
      plateNo: l.plateNo,
      supplyWon: l.supplyWon,
      vatWon: l.vatWon,
      totalWon: l.totalWon,
      amounts: tradeAmounts(st?.snapshot, l.supplyWon),
      work: own ?? autoWork,
      autoWork,
      edited,
      workFrom: edited ? "edited" : fromEstimate.length ? "statement" : fromOrder.length ? "techbay" : "statement",
      confirmed: tds.some((d) => d.id === l.tradeDocId && (!!d.confirmedAt || d.tradeOn < today)),
    };
  });

  // 업체명: 적어 둔 값 > 테크베이 업체(테크베이에 등록된 우리 이름) > 사업장 이름
  let from = c.tradeFrom?.trim() ?? "";
  const fromAuto = !from;
  if (!from && c.portal === "techbay") {
    try {
      from = (await techbayStatus(db)).shop;
    } catch {
      from = "";
    }
  }
  if (!from) from = (await loadShopInfo(db)).name;
  const toAuto = !c.tradeTo?.trim();
  return {
    customer: { id: c.id, name: c.name, portal: c.portal },
    head: { from, to: c.tradeTo?.trim() || c.name, kind, date: dotDate(tradeOn ?? bill?.issuedOn ?? seoulDate(now)), fromAuto, toAuto, kindAuto },
    billId: bill?.id ?? null,
    billNo: bill?.docNo ?? null,
    rows,
    supply: rows.reduce((s, r) => s + r.supplyWon, 0),
    vat: rows.reduce((s, r) => s + r.vatWon, 0),
    total: rows.reduce((s, r) => s + r.totalWon, 0),
    amounts: sumAmounts(rows),
  };
}

/** 여러 대의 항목별 금액 합 */
export function sumAmounts(rows: { amounts: TradeAmounts }[]): TradeAmounts {
  const out = emptyAmounts();
  for (const r of rows) for (const k of Object.keys(out) as TradeCol[]) out[k] += r.amounts[k];
  return out;
}

function mustView(actor: Actor) {
  if (!can(actor, "money.view")) throw new TradeError("거래명세서는 상담원·공장장·회계 담당·대표가 씁니다");
}

/** 머리 칸(업체명·수신·구분)을 업체 고객에 적어 둔다. 비우면 자동 */
export async function saveTradeHead(db: Db, actor: Actor, customerId: string, input: { from: string; to: string; kind: string }) {
  mustView(actor);
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  if (!c) throw new TradeError("없는 업체입니다");
  const clean = (s: string) => {
    const t = s.replace(/\s+/g, " ").trim();
    if (t.length > 60) throw new TradeError("머리 칸은 60자까지 적습니다");
    return t || null;
  };
  const next = { tradeFrom: clean(input.from), tradeTo: clean(input.to), tradeKind: clean(input.kind) };
  await db.update(customer).set({ ...next, updatedAt: new Date() }).where(eq(customer.id, customerId));
  await writeAudit(db, { actorId: actor.id, action: "trade.head", entityType: "customer", entityId: c.name, before: { from: c.tradeFrom, to: c.tradeTo, kind: c.tradeKind }, after: next });
}

/** 작업내용 고치기(정비명세서마다). 빈 글이면 견적 내용으로 되돌린다 */
export async function saveTradeWork(db: Db, actor: Actor, customerId: string, works: { statementId: string; text: string }[], reason = "", now = new Date()) {
  mustView(actor);
  const mine = new Map((await creditLines(db, customerId)).map((l) => [l.statementId, l]));
  const view = await tradeStatement(db, customerId, { statementIds: works.map((w) => w.statementId) }, now);
  // 확정된 거래명세서(출고일 지남)는 까닭을 적어야 고치고, 고침본(-1)이 된다. 청구서가 발행된 것은 못 고친다
  const today = seoulDate(now);
  const docIds = [...new Set([...mine.values()].map((l) => l.tradeDocId).filter((x): x is string => !!x))];
  const docs = docIds.length ? await db.select().from(tradeDoc).where(inArray(tradeDoc.id, docIds)) : [];
  const confirmedDoc = (sid: string) => {
    const d = docs.find((x) => x.id === mine.get(sid)?.tradeDocId);
    return d && (d.confirmedAt || d.tradeOn < today) ? d : null;
  };
  const plan: { w: (typeof works)[number]; l: NonNullable<ReturnType<typeof mine.get>>; value: string | null; before: string | null }[] = [];
  for (const w of works) {
    const l = mine.get(w.statementId);
    if (!l) throw new TradeError("이 업체의 외상 출고 건이 아닌 것이 있습니다");
    const lines = splitWork(w.text);
    if (lines.join("\n").length > MAX_WORK) throw new TradeError(`${l.roNo} 작업내용이 너무 깁니다(${MAX_WORK}자까지)`);
    const row = view.rows.find((r) => r.statementId === w.statementId);
    const auto = row?.autoWork.join("\n") ?? "";
    const shown = row?.work.join("\n") ?? "";
    // 확정 전: 자동 글과 같으면 고친 것으로 두지 않는다(나중에 주문 글이 바뀌면 따라가게). 확정 뒤: 글을 그대로 굳혀 둔다
    const frozen = !!confirmedDoc(w.statementId);
    const want = lines.length ? lines.join("\n") : auto;
    if (want === shown) continue;
    if (frozen && l.billId) throw new TradeError(`${l.plateNo}: 청구서 ${l.billNo}${josa(l.billNo, "이")} 발행된 거래명세서라 고칠 수 없습니다. 청구서를 취소한 뒤 고치세요`);
    const value = !frozen && want === auto ? null : want;
    plan.push({ w, l, value, before: row?.edited ? shown : null });
  }
  const revDocs = plan.map((p) => confirmedDoc(p.w.statementId)?.id).filter((x): x is string => !!x);
  if (revDocs.length && !reason.trim()) {
    const nos = [...new Set(revDocs)].map((id) => docs.find((d) => d.id === id)!.docNo).join(", ");
    throw new TradeError(`확정된 거래명세서(${nos})를 고칩니다. 고친 까닭을 적어 주세요(고침본 번호로 다시 나옵니다)`);
  }
  for (const p of plan) {
    await db.update(repairStatement).set({ tradeWork: p.value }).where(eq(repairStatement.id, p.w.statementId));
    await writeAudit(db, { actorId: actor.id, action: "trade.work", entityType: "repair_statement", entityId: p.l.statementNo, before: { work: p.before }, after: { work: p.value, reason: reason.trim() || undefined } });
  }
  const { reviseTradeDocs } = await import("./trade-doc-confirm");
  const revised = await reviseTradeDocs(db, actor.id, revDocs, reason.trim(), now);
  return { changed: plan.length, revised };
}
