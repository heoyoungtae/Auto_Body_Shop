// 차량 부품(주문형)과 '등록되지 않은 부품은 쓰지 않는다' 원칙(대표 2026-12-01).
// 견적 부품 줄·발주 줄은 모두 등록 품목(stock_item)에 연결한다. 없으면 간편 등록(이름만, 차종·위치·부품 코드는 수리 건에서)하고
// '보완 필요' 표시를 달아 공장장이 나중에 업체·사진 등을 채운다. 품목에는 맞는 차종(stock_item_fit)과 적용 범위(전용·공용·범용)를 둔다.
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { auditLog, estimate, estimateLine, purchaseLine, purchaseOrder, repairOrder, roDamage, stockItem, stockItemFit, stockMove, supplier, supplierPrice, vehicle } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { partLabel } from "@/modules/repair/body-map";
import { isPartCode, type PartCode } from "@/modules/repair/estimate-rules";
import { recordPrice } from "./price";
import { loadTable } from "@/modules/customer/models";
import { matchCar } from "@/modules/customer/model-rules";
import { isVatMode, splitVat, type VatMode } from "./rules";
import { josa } from "@/modules/platform/josa";
import { fixWords, loadAliases, type WordAlias } from "@/modules/repair/sub-names";

export class CarPartError extends UserError {}
type Actor = { id: string; roles: Role[] };
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * 부품 코드는 법정 서식(자동차관리법 시행규칙 별지 제89호의3 견적서·제89호의2 명세서)의 부품 코드 그대로 쓴다(대표 2026-12-01: "용어나 종류는 법정에 정해져 있으면 그에 따른다").
 * A 신품만 제작사(순정)·부품업체(OEM·애프터마켓)로 한 번 더 나눠 둔다(법정 코드는 둘 다 A). 화면 이름도 법정 용어 그대로
 */
export const PART_SOURCES = { maker: "A 신품 – 제작사(순정)", vendor: "A 신품 – 부품업체(OEM·애프터마켓)", reman: "B 재제조품", used: "C 중고품(재생품 포함)", cert: "D 인증대체부품", import: "F 수입부품" } as const;
export type PartSource = keyof typeof PART_SOURCES;
export const isPartSource = (s: string): s is PartSource => s in PART_SOURCES;
export const SOURCE_PART_CODE: Record<PartSource, PartCode> = { maker: "A", vendor: "A", reman: "B", used: "C", cert: "D", import: "F" };
/** 부품 코드만 알 때의 구분 기본값(간편 등록) */
export const PART_CODE_SOURCE: Record<PartCode, PartSource> = { A: "maker", B: "reman", C: "used", D: "cert", F: "import" };

/** 적용 범위 */
export const FIT_SCOPES = { dedicated: "전용", shared: "공용", universal: "범용" } as const;
export type FitScope = keyof typeof FIT_SCOPES;
export const isFitScope = (s: string): s is FitScope => s in FIT_SCOPES;
export const FIT_SCOPE_HINT: Record<FitScope, string> = {
  dedicated: "한 차종·한 세대에만 맞는 부품(예: 아반떼 CN7 앞범퍼)",
  shared: "여러 차종·세대에 같이 맞는 부품(같은 순정 번호를 쓰는 형제 차종)",
  universal: "차종과 상관없는 규격품(클립·볼트·전구·와이퍼·테이프 등)",
};

type FitKey = { maker?: string | null; model?: string | null; generation?: string | null; modelId?: string | null; flId?: string | null };
/**
 * 맞는 차종 줄로 적용 범위를 판별한다. 줄이 없으면 범용, 모델·세대가 하나면 전용, 둘 이상이면 공용.
 * 사람이 범용으로 정한 품목(manual)은 줄이 있어도 범용으로 둔다
 */
export function judgeScope(fits: FitKey[], manual?: string | null): FitScope {
  if (manual === "universal") return "universal";
  if (!fits.length) return "universal";
  // 차종 표 짝이 있으면 부분변경(없으면 차종)으로, 없으면 글로 견준다
  const keys = new Set(fits.map((f) => (f.flId ? `fl:${f.flId}` : f.modelId ? `m:${f.modelId}` : `${f.maker ?? ""}|${f.model ?? ""}|${f.generation ?? ""}`)));
  return keys.size > 1 ? "shared" : "dedicated";
}

/** 부품번호 비교용: 영문 대문자·숫자만(86511-AA000 = 86511AA000) */
export const normPartNo = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const normName = (s: string) => s.trim().replace(/\s+/g, " ");

export type CarInfo = { maker: string | null; model: string | null; generation: string | null; year: number | null; /** 차종 표 짝(설정 › 차종) */ modelId?: string | null; flId?: string | null };
/** 차종 이름(아반떼 CN7 2021) */
export const carLabel = (c: Partial<CarInfo>) => [c.model || c.maker, c.generation, c.year ? String(c.year) : null].filter(Boolean).join(" ");

/**
 * 맞는 차종 한 줄이 이 차에 맞는가(대표 2026-12-21 '진행', 차종 표 2단계):
 * ① 둘 다 부분변경 짝이 있으면 같은 부분변경이면 맞음(연식 상관없음. 부분변경이 부품 단위, 동력도 나뉨)
 * ② 둘 다 차종(세대) 짝이 있으면 같은 차종 + 연식 범위
 * ③ 아니면 예전처럼 글(제조사·모델·세대)과 연식(비운 칸은 모두 맞음)
 */
export function fitMatches(f: { maker: string | null; model: string | null; generation: string | null; yearFrom: number | null; yearTo: number | null; modelId?: string | null; flId?: string | null }, c: CarInfo) {
  if (f.flId && c.flId) return f.flId === c.flId;
  if (f.modelId && c.modelId) {
    if (f.modelId !== c.modelId) return false;
    return !c.year || ((!f.yearFrom || c.year >= f.yearFrom) && (!f.yearTo || c.year <= f.yearTo));
  }
  if (f.maker && c.maker && f.maker !== c.maker) return false;
  if (f.model && f.model !== c.model) return false;
  if (f.generation && c.generation && f.generation !== c.generation) return false;
  if (c.year && f.yearFrom && c.year < f.yearFrom) return false;
  if (c.year && f.yearTo && c.year > f.yearTo) return false;
  return true;
}

/** 쓸 수 있는 품목으로: 소진 후 중지·중지 품목이면 대체 품목(있으면) */
async function usable(db: Db | Tx, id: string): Promise<string | null> {
  let cur: string | null = id;
  for (let i = 0; cur && i < 5; i++) {
    const [it] = await db.select({ id: stockItem.id, active: stockItem.active, windDown: stockItem.windDown, rep: stockItem.replacedById }).from(stockItem).where(eq(stockItem.id, cur));
    if (!it) return null;
    if (it.active && !it.windDown) return it.id;
    cur = it.rep;
  }
  return null;
}

/**
 * 이미 등록된 품목 찾기(견적·발주·품목 등록 모두 같은 확인, 대표 2026-12-08): 부품번호(4자 이상)가 같은 것 → 이름이 같은 같은 무리의 품목.
 * 무리: 부품(차량 부품·상비 부품) / 도료 / 소모품
 */
export const kindGroup = (kind: string | null | undefined): string[] => (kind === "paint" ? ["paint"] : kind === "consumable" ? ["consumable"] : ["car_part", "part"]);
export async function findPart(db: Db | Tx, input: { partNo?: string | null; name: string; kind?: string | null }): Promise<string | null> {
  const no = normPartNo(input.partNo);
  if (no.length >= 4) {
    const rows = await db
      .select({ id: stockItem.id })
      .from(stockItem)
      .where(sql`upper(regexp_replace(coalesce(${stockItem.partNo}, ''), '[^0-9A-Za-z]', '', 'g')) = ${no}`)
      .orderBy(asc(stockItem.createdAt));
    for (const r of rows) {
      const u = await usable(db, r.id);
      if (u) return u;
    }
  }
  const name = normName(input.name);
  if (!name) return null;
  const rows = await db
    .select({ id: stockItem.id, partNo: stockItem.partNo })
    .from(stockItem)
    .where(and(inArray(stockItem.kind, kindGroup(input.kind)), sql`regexp_replace(trim(${stockItem.name}), '\\s+', ' ', 'g') = ${name}`))
    .orderBy(asc(stockItem.createdAt));
  for (const r of rows) {
    // 부품번호가 서로 다르면 같은 이름이라도 다른 부품
    if (no && r.partNo && normPartNo(r.partNo) !== no) continue;
    const u = await usable(db, r.id);
    if (u) return u;
  }
  // 글자가 달라도 '다른 말 → 표준 말' 표로 바꾸면 같은 이름이면 같은 부품(가니쉬=가니시, 휀더=펜더, 띄어쓰기 무시).
  // 품목 이름을 표준 이름으로 고친 뒤 견적·발주 줄이 예전 말로 들어와도 새 품목을 만들지 않는다(대표 2026-12-17)
  const words = (await loadAliases(db as Db)).words;
  const want = canonName(name, words);
  const all = await db
    .select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo })
    .from(stockItem)
    .where(inArray(stockItem.kind, kindGroup(input.kind)))
    .orderBy(asc(stockItem.createdAt));
  for (const r of all) {
    if (canonName(r.name, words) !== want) continue;
    if (no && r.partNo && normPartNo(r.partNo) !== no) continue;
    const u = await usable(db, r.id);
    if (u) return u;
  }
  return null;
}

/** 견주기용 이름: 표준 말로 바꾸고 띄어쓰기·대소문자 무시 */
export const canonName = (s: string, words: WordAlias[]) => fixWords(normName(s), words).replace(/\s+/g, "").toLowerCase();

/**
 * 맞는 차종 더하기. 같은 제조사·모델·세대 줄이 있으면 그대로(연식 범위만 넓힘). 범용 품목은 더하지 않는다.
 * 줄이 늘면 적용 범위를 다시 판별한다(전용 → 공용)
 */
export async function addFit(db: Db | Tx, itemId: string, car: CarInfo, position?: string | null) {
  if (!car.model && !car.maker) return false;
  const [it] = await db.select({ kind: stockItem.kind, fitScope: stockItem.fitScope }).from(stockItem).where(eq(stockItem.id, itemId));
  if (!it || it.kind !== "car_part" || it.fitScope === "universal") return false;
  const fits = await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, itemId));
  const same = fits.find((f) => (car.flId ? f.flId === car.flId : car.modelId ? f.modelId === car.modelId && !f.flId : !f.modelId && (f.maker ?? null) === car.maker && (f.model ?? null) === car.model && (f.generation ?? null) === car.generation));
  if (same) {
    if (car.year && ((same.yearFrom && car.year < same.yearFrom) || (same.yearTo && car.year > same.yearTo))) {
      await db
        .update(stockItemFit)
        .set({ yearFrom: same.yearFrom && car.year < same.yearFrom ? car.year : same.yearFrom, yearTo: same.yearTo && car.year > same.yearTo ? car.year : same.yearTo })
        .where(eq(stockItemFit.id, same.id));
    }
    if (position && !same.position) await db.update(stockItemFit).set({ position }).where(eq(stockItemFit.id, same.id));
    return false;
  }
  await db.insert(stockItemFit).values({ itemId, maker: car.maker, model: car.model, generation: car.generation, yearFrom: car.year, yearTo: car.year, position: position ?? null, modelId: car.modelId ?? null, flId: car.flId ?? null });
  await db.update(stockItem).set({ fitScope: judgeScope([...fits, car]) }).where(eq(stockItem.id, itemId));
  return true;
}

/**
 * 간편 등록 입력. 견적 화면에서는 거래처·매입가·부가세 방식을 꼭 받는다(대표 2026-12-01: 자동 발주서에 업체·단가가 들어가야 하므로).
 * unitWon 은 vatMode 대로 적은 값. 자동 발주처럼 거래처를 모르는 경로는 비워 두고 '보완 필요'로 남긴다
 */
export type QuickPartInput = {
  name: string;
  partNo?: string | null;
  partCode?: string | null;
  source?: string | null;
  unitWon?: number;
  vatMode?: string | null;
  supplierId?: string | null;
  car?: CarInfo | null;
  position?: string | null;
  universal?: boolean;
  /** 새 품목 등록 하나(대표 2026-12-08): 도료·소모품·상비 부품. 없으면 차량 부품(주문형) */
  kind?: "paint" | "consumable" | "part";
  spec?: string | null;
  unit?: string | null;
};

/**
 * 간편 등록: 이름만 있으면 차량 부품(주문형) 품목을 만든다. 부품번호가 같은 품목이 있으면 새로 만들지 않고 그 품목에 차종을 더한다.
 * 출처(source)는 부품 코드에서(없으면 A 신품 제작사), 적용 범위는 차가 있으면 전용·없거나 범용 체크면 범용. '보완 필요'로 표시한다
 */
export async function quickPart(db: Db | Tx, actorId: string | null, input: QuickPartInput, now = new Date()): Promise<{ id: string; created: boolean }> {
  const name = normName(input.name);
  if (!name) throw new CarPartError("부품 이름을 적어 주세요");
  const found = await findPart(db, { partNo: input.partNo, name, kind: input.kind ?? "car_part" });
  if (found) {
    if (input.car && !input.universal) await addFit(db, found, input.car, input.position);
    return { id: found, created: false };
  }
  const code = input.partCode && isPartCode(input.partCode) ? input.partCode : null;
  const source: PartSource = input.source && isPartSource(input.source) ? input.source : code ? PART_CODE_SOURCE[code] : "maker";
  const vatMode: VatMode = input.vatMode && isVatMode(input.vatMode) ? input.vatMode : "excluded";
  const supply = splitVat(Math.max(0, Math.round(input.unitWon ?? 0)), vatMode).supply;
  if (input.supplierId) {
    const [sp] = await db.select({ status: supplier.status, name: supplier.name }).from(supplier).where(eq(supplier.id, input.supplierId));
    if (!sp) throw new CarPartError("거래처를 찾을 수 없습니다");
    if (sp.status === "stopped" || sp.status === "rejected") throw new CarPartError(`${sp.name}${josa(sp.name, "은")} 거래하지 않는 업체입니다. 다른 거래처를 고르세요`);
  }
  const stockKind = input.kind ?? null;
  const scope: FitScope = stockKind || input.universal || !input.car || (!input.car.model && !input.car.maker) ? "universal" : "dedicated";
  const [it] = await db
    .insert(stockItem)
    .values({
      name,
      kind: stockKind ?? "car_part",
      unit: input.unit?.trim() || "개",
      spec: input.spec?.trim() || null,
      trackMode: "qty",
      partNo: input.partNo?.trim() || null,
      source: stockKind && stockKind !== "part" ? null : source,
      fitScope: scope,
      needsReview: true,
      unitWon: supply,
      vatMode,
      supplierId: input.supplierId || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: stockItem.id });
  if (scope === "dedicated" && input.car) await db.insert(stockItemFit).values({ itemId: it.id, maker: input.car.maker, model: input.car.model, generation: input.car.generation, yearFrom: input.car.year, yearTo: input.car.year, position: input.position ?? null, modelId: input.car.modelId ?? null, flId: input.car.flId ?? null });
  if (supply > 0 && input.supplierId) await recordPrice(db, { itemId: it.id, supplierId: input.supplierId, unitWon: supply, vatMode, source: "manual", by: actorId, at: now });
  await writeAudit(db, { actorId, action: "stock.quick_part", entityType: "stock_item", entityId: it.id, after: { name, partNo: input.partNo ?? null, car: input.car ? carLabel(input.car) : null, scope } });
  return { id: it.id, created: true };
}

/** 수리 건 차량의 차종 */
export async function carOfRo(db: Db | Tx, roId: string | null): Promise<CarInfo | null> {
  if (!roId) return null;
  const [v] = await db
    .select({ maker: vehicle.maker, model: vehicle.model, generation: vehicle.generation, year: vehicle.year, modelId: vehicle.modelId, flId: vehicle.flId })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(eq(repairOrder.id, roId));
  return v ? { maker: v.maker || null, model: v.model || null, generation: v.generation || null, year: v.year ?? null, modelId: v.modelId, flId: v.flId } : null;
}

/**
 * 줄 하나의 등록 품목: 견적 줄에 품목이 있으면 그것 → 부품번호·이름이 같은 품목 → make 면 간편 등록(보완 필요).
 * 찾은 품목에는 이 차종을 맞는 차종으로 더한다
 */
export async function resolveItem(
  db: Db | Tx,
  actorId: string | null,
  l: { stockItemId?: string | null; name: string; partNo: string | null; partCode: string | null; unitWon: number },
  ctx: { car: CarInfo | null; position?: string | null; make: boolean; supplierId?: string | null },
  now = new Date(),
): Promise<{ id: string | null; created: boolean }> {
  const sup = await liveSupplier(db, ctx.supplierId);
  let id = l.stockItemId ? await usable(db, l.stockItemId) : null;
  if (!id) id = await findPart(db, { partNo: l.partNo, name: l.name });
  if (id) {
    if (ctx.car) await addFit(db, id, ctx.car, ctx.position);
    await fillSupplier(db, id, sup);
    return { id, created: false };
  }
  if (!ctx.make) return { id: null, created: false };
  return quickPart(db, actorId, { name: l.name, partNo: l.partNo, partCode: l.partCode, unitWon: l.unitWon, car: ctx.car, position: ctx.position, supplierId: sup }, now);
}

/** 거래하는 업체면 그 번호, 없거나 거래 멈춘 업체면 null */
async function liveSupplier(db: Db | Tx, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const [sp] = await db.select({ status: supplier.status }).from(supplier).where(eq(supplier.id, id));
  return sp && sp.status !== "stopped" && sp.status !== "rejected" ? id : null;
}

/**
 * 품목의 업체(주 거래 업체)가 비어 있으면 이 발주서·견적의 매입처로 채운다. 이미 있으면 그대로 둔다
 * (대표 2026-12-17 "수리건에서 온 발주서라면 왜 매입처가 없었냐" — 품목에 잇기·자동 연결로 생긴 품목의 업체 칸이 비던 빈틈)
 */
async function fillSupplier(db: Db | Tx, itemId: string, supplierId: string | null) {
  if (supplierId) await db.update(stockItem).set({ supplierId }).where(and(eq(stockItem.id, itemId), isNull(stockItem.supplierId)));
}

/** 견적 줄의 손상 부위 이름(앞범퍼 등) */
export async function positionsOf(db: Db | Tx, estLineIds: string[]) {
  if (!estLineIds.length) return new Map<string, { stockItemId: string | null; position: string | null }>();
  const rows = await db
    .select({ id: estimateLine.id, stockItemId: estimateLine.stockItemId, part: roDamage.part })
    .from(estimateLine)
    .leftJoin(roDamage, eq(roDamage.id, estimateLine.damageId))
    .where(inArray(estimateLine.id, estLineIds));
  return new Map(rows.map((r) => [r.id, { stockItemId: r.stockItemId, position: r.part ? partLabel(r.part) : null }]));
}

/**
 * 발주서의 품목 없는 줄을 등록 품목에 잇는다(작성 중·승인 대기 발주서만).
 * 수리 건 발주면 없을 때 간편 등록(보완 필요), 재고 발주(도료·소모품)는 찾기만 한다.
 * 이은 품목은 견적 줄에도 적어 둔다(다음 차수·작업 지시서에서 같은 품목을 쓰게)
 */
export async function linkOrderLines(db: Db | Tx, orderId: string, actorId: string | null, now = new Date()) {
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, orderId));
  if (!o || (o.status !== "draft" && o.status !== "review")) return { linked: 0, created: 0, left: 0 };
  const lines = await db.select().from(purchaseLine).where(and(eq(purchaseLine.orderId, orderId), isNull(purchaseLine.stockItemId))).orderBy(asc(purchaseLine.seq));
  if (!lines.length) return { linked: 0, created: 0, left: 0 };
  const car = o.kind === "repair" ? await carOfRo(db, o.repairOrderId) : null;
  const est = await positionsOf(db, lines.map((l) => l.estimateLineId).filter((x): x is string => !!x));
  let linked = 0;
  let created = 0;
  for (const l of lines) {
    const e = l.estimateLineId ? est.get(l.estimateLineId) : undefined;
    const r = await resolveItem(db, actorId, { ...l, stockItemId: e?.stockItemId }, { car, position: e?.position, make: o.kind === "repair", supplierId: o.supplierId }, now);
    if (!r.id) continue;
    if (r.created) created++;
    await db.update(purchaseLine).set({ stockItemId: r.id }).where(eq(purchaseLine.id, l.id));
    if (l.estimateLineId) await db.update(estimateLine).set({ stockItemId: r.id }).where(and(eq(estimateLine.id, l.estimateLineId), isNull(estimateLine.stockItemId)));
    linked++;
  }
  return { linked, created, left: lines.length - linked };
}

/** 품목이 없는 발주 줄 번호(승인 요청 전 점검) */
export const unlinkedLines = (lines: { name: string; stockItemId: string | null }[]) => lines.map((l, i) => ({ n: i + 1, name: l.name, ok: !!l.stockItemId })).filter((x) => !x.ok);

// ── 지난 기록 정리(새 버전 전에 품목 없이 생긴 발주 줄) ──

/** 작성 중·승인 대기 발주서를 모두 자동 연결 */
export async function autoLinkOpenOrders(db: Db, actor: Actor, now = new Date()) {
  if (!can(actor, "purchase.order")) throw new CarPartError("발주 줄 연결은 공장장·대표가 합니다");
  const rows = await db
    .selectDistinct({ id: purchaseOrder.id })
    .from(purchaseOrder)
    .innerJoin(purchaseLine, eq(purchaseLine.orderId, purchaseOrder.id))
    .where(and(inArray(purchaseOrder.status, ["draft", "review"]), isNull(purchaseLine.stockItemId)));
  const sum = { orders: rows.length, linked: 0, created: 0, left: 0 };
  for (const r of rows) {
    const x = await db.transaction((tx) => linkOrderLines(tx, r.id, actor.id, now));
    sum.linked += x.linked;
    sum.created += x.created;
    sum.left += x.left;
  }
  await writeAudit(db, { actorId: actor.id, action: "stock.link_open", entityType: "purchase_order", entityId: "-", after: sum });
  return sum;
}

/** 이미 보냈거나 입고 끝난 발주서의 품목 없는 줄을 같은 부품(부품번호, 없으면 이름)끼리 묶어서 */
export async function unlinkedPast(db: Db) {
  const rows = await db
    .select({ l: purchaseLine, docNo: purchaseOrder.docNo, status: purchaseOrder.status, kind: purchaseOrder.kind, orderId: purchaseOrder.id, supplierId: purchaseOrder.supplierId, roId: purchaseOrder.repairOrderId, at: purchaseOrder.createdAt })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(isNull(purchaseLine.stockItemId), ne(purchaseOrder.status, "cancelled")))
    .orderBy(asc(purchaseOrder.createdAt), asc(purchaseLine.seq));
  const groups = new Map<string, { key: string; name: string; partNo: string | null; open: number; rows: typeof rows; suggest: string | null }>();
  for (const r of rows) {
    const key = normPartNo(r.l.partNo) || `name:${normName(r.l.name)}`;
    const g = groups.get(key) ?? { key, name: normName(r.l.name), partNo: r.l.partNo, open: 0, rows: [], suggest: null };
    g.rows.push(r);
    if (r.status === "draft" || r.status === "review") g.open++;
    groups.set(key, g);
  }
  for (const g of groups.values()) g.suggest = await findPart(db, { partNo: g.partNo, name: g.name });
  return [...groups.values()];
}

/**
 * 지난 발주 줄 묶음을 품목에 잇는다. itemId 가 없으면 간편 등록으로 새로 만든다(첫 줄의 수리 건 차종).
 * 금액·외상매입금·재고 수량은 바꾸지 않고, 입고된 줄은 그 매입 단가를 업체 단가표·단가 이력에 '지난 기록 정리'로 남긴다
 */
export async function linkPastLines(db: Db, actor: Actor, lineIds: string[], itemId: string | null, now = new Date()) {
  if (!can(actor, "stock.manage")) throw new CarPartError("지난 기록 정리는 공장장·대표가 합니다");
  if (!lineIds.length) throw new CarPartError("이을 줄을 골라 주세요");
  const rows = await db
    .select({ l: purchaseLine, o: purchaseOrder })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(inArray(purchaseLine.id, lineIds), isNull(purchaseLine.stockItemId)))
    .orderBy(asc(purchaseOrder.createdAt));
  if (!rows.length) throw new CarPartError("이미 품목에 이어진 줄입니다");
  return db.transaction(async (tx) => {
    let target = itemId;
    // 품목의 업체는 이 줄들 가운데 가장 나중 발주서의 매입처(거래하는 업체만)
    const sup = await liveSupplier(tx, [...rows].reverse().find((r) => r.o.supplierId)?.o.supplierId);
    if (target) {
      const [it] = await tx.select({ id: stockItem.id }).from(stockItem).where(eq(stockItem.id, target));
      if (!it) throw new CarPartError("품목을 찾을 수 없습니다");
    } else {
      const f = rows[0];
      target = (await quickPart(tx, actor.id, { name: f.l.name, partNo: f.l.partNo, partCode: f.l.partCode, unitWon: f.l.unitWon, car: await carOfRo(tx, f.o.repairOrderId), supplierId: sup }, now)).id;
    }
    await fillSupplier(tx, target!, sup);
    let prices = 0;
    for (const { l, o } of rows) {
      await tx.update(purchaseLine).set({ stockItemId: target }).where(eq(purchaseLine.id, l.id));
      if (l.estimateLineId) await tx.update(estimateLine).set({ stockItemId: target }).where(and(eq(estimateLine.id, l.estimateLineId), isNull(estimateLine.stockItemId)));
      const car = await carOfRo(tx, o.repairOrderId);
      if (car) await addFit(tx, target, car);
      if (l.receivedQty > 0 && l.unitWon > 0) {
        await recordPrice(tx, { itemId: target, supplierId: o.supplierId, unitWon: l.unitWon, vatMode: "excluded", source: "backfill", ref: o.docNo, by: actor.id, at: o.receivedAt ?? o.createdAt });
        prices++;
      }
    }
    await writeAudit(tx, { actorId: actor.id, action: "stock.link_past", entityType: "stock_item", entityId: target!, after: { lines: rows.length, prices, docs: [...new Set(rows.map((r) => r.o.docNo))] } });
    return { itemId: target!, lines: rows.length, prices };
  });
}

/** 맞는 차종 줄 손으로 더하기·빼기(품목 화면) */
export async function saveFit(db: Db, actor: Actor, itemId: string, input: { maker: string; model: string; generation: string; yearFrom: number | null; yearTo: number | null; position: string }) {
  if (!can(actor, "stock.manage")) throw new CarPartError("맞는 차종은 공장장·대표가 정합니다");
  const [it] = await db.select().from(stockItem).where(eq(stockItem.id, itemId));
  if (!it) throw new CarPartError("품목을 찾을 수 없습니다");
  const t = (s: string) => s.trim() || null;
  if (!t(input.maker) && !t(input.model)) throw new CarPartError("제조사나 모델을 적어 주세요");
  if (input.yearFrom && input.yearTo && input.yearFrom > input.yearTo) throw new CarPartError("연식 범위를 확인해 주세요(시작 ≤ 끝)");
  // 손으로 적은 차종도 차종 표에 짝짓는다(동력을 모르면 부분변경은 비움 → 같은 차종 + 연식으로 맞춤)
  const m = matchCar({ maker: t(input.maker), model: t(input.model), generation: t(input.generation), year: input.yearFrom || input.yearTo || null }, await loadTable(db));
  await db.insert(stockItemFit).values({ itemId, maker: t(input.maker), model: t(input.model), generation: t(input.generation), yearFrom: input.yearFrom || null, yearTo: input.yearTo || null, position: t(input.position), modelId: m.modelId, flId: m.modelId ? m.flId : null });
  const fits = await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, itemId));
  await db.update(stockItem).set({ fitScope: judgeScope(fits, it.fitScope) }).where(eq(stockItem.id, itemId));
  await writeAudit(db, { actorId: actor.id, action: "stock.fit_add", entityType: "stock_item", entityId: itemId, after: input });
}

export async function removeFit(db: Db, actor: Actor, fitId: string) {
  if (!can(actor, "stock.manage")) throw new CarPartError("맞는 차종은 공장장·대표가 정합니다");
  const [f] = await db.select().from(stockItemFit).where(eq(stockItemFit.id, fitId));
  if (!f) return;
  await db.delete(stockItemFit).where(eq(stockItemFit.id, fitId));
  const [it] = await db.select({ fitScope: stockItem.fitScope }).from(stockItem).where(eq(stockItem.id, f.itemId));
  const fits = await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, f.itemId));
  await db.update(stockItem).set({ fitScope: fits.length ? judgeScope(fits, it?.fitScope) : it?.fitScope === "universal" ? "universal" : "dedicated" }).where(eq(stockItem.id, f.itemId));
  await writeAudit(db, { actorId: actor.id, action: "stock.fit_remove", entityType: "stock_item", entityId: f.itemId, before: { model: f.model, generation: f.generation } });
}

export async function fitsOf(db: Db, itemId: string) {
  return db.select().from(stockItemFit).where(eq(stockItemFit.itemId, itemId)).orderBy(asc(stockItemFit.createdAt));
}

/** 발주·견적 줄에서 고를 품목 목록(쓰는 품목만). 부품(차량 부품·상비 부품)을 앞에 */
export async function itemPickList(db: Db) {
  const rows = await db
    .select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo, kind: stockItem.kind, spec: stockItem.spec, needsReview: stockItem.needsReview })
    .from(stockItem)
    .where(and(eq(stockItem.active, true), eq(stockItem.windDown, false)))
    .orderBy(asc(stockItem.name));
  const partFirst = (k: string) => (k === "car_part" || k === "part" ? 0 : 1);
  return rows.sort((a, b) => partFirst(a.kind) - partFirst(b.kind));
}

/** 부품 단가 기본값: 업체 단가표(품목 주 거래처) → 품목 매입가(최근 매입가·이동평균), 거기에 부품 이윤율(정책값, 처음 0%) */
export function partSaleWon(cost: number, marginPct: number) {
  return Math.max(0, Math.round(cost * (1 + Math.max(0, marginPct) / 100)));
}

export type EstPartOpt = {
  id: string;
  name: string;
  partNo: string | null;
  code: PartCode | null;
  /** fit: 이 차종 전용·공용, any: 범용, other: 다른 차종 전용·차종 미정 */
  tag: "fit" | "any" | "other";
  scope: string | null;
  cars: string;
  unitWon: number;
  supplier: string | null;
  needsReview: boolean;
  /** 주문 업체 후보(대표 2026-12-08: 견적 부품 줄에서 업체를 고른다): 단가표·품목 거래처·주문했던 업체, 지난번 주문 업체 먼저 */
  sups: { id: string; name: string; unitWon: number | null; lastOn: string | null }[];
  /** 쓸 수 있는 재고 = 재고 수량 − 다른 수리 건 견적이 잡아 둔 수량(줄 수량보다 적으면 자동 발주가 들어감) */
  stockQty: number;
  /** 다른 수리 건 견적이 잡아 둔 수량 */
  heldQty: number;
};

/**
 * 견적 부품 찾기 목록. 수리 건 차종에 맞는 품목(전용 → 공용) → 범용 → 나머지 순서.
 * 단가는 업체 단가표 → 품목 매입가에 이윤율을 더한 값
 */
export async function estimatePartList(db: Db, roId: string, marginPct: number): Promise<EstPartOpt[]> {
  const car = await carOfRo(db, roId);
  const rows = await db
    .select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo, source: stockItem.source, scope: stockItem.fitScope, unitWon: stockItem.unitWon, supplierId: stockItem.supplierId, supName: supplier.name, needsReview: stockItem.needsReview, kind: stockItem.kind, qty: stockItem.qty })
    .from(stockItem)
    .leftJoin(supplier, eq(supplier.id, stockItem.supplierId))
    .where(and(inArray(stockItem.kind, ["car_part", "part"]), eq(stockItem.active, true), eq(stockItem.windDown, false)))
    .orderBy(asc(stockItem.name));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const fits = await db.select().from(stockItemFit).where(inArray(stockItemFit.itemId, ids));
  const prices = await db.select({ itemId: supplierPrice.itemId, supplierId: supplierPrice.supplierId, unitWon: supplierPrice.unitWon }).from(supplierPrice).where(inArray(supplierPrice.itemId, ids));
  // 업체마다 이 품목을 마지막으로 주문한 날(작성 중·취소 발주서 빼고)
  const lastOrders = await db
    .select({ itemId: purchaseLine.stockItemId, supplierId: purchaseOrder.supplierId, at: sql<string>`to_char(max(coalesce(${purchaseOrder.sentAt}, ${purchaseOrder.createdAt})) at time zone 'Asia/Seoul', 'YYYY-MM-DD')` })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(inArray(purchaseLine.stockItemId, ids), ne(purchaseOrder.status, "cancelled"), ne(purchaseOrder.status, "draft")))
    .groupBy(purchaseLine.stockItemId, purchaseOrder.supplierId);
  const supIds = [...new Set([...prices.map((p) => p.supplierId), ...rows.map((r) => r.supplierId), ...lastOrders.map((o) => o.supplierId)].filter((x): x is string => !!x))];
  const sups = supIds.length ? await db.select({ id: supplier.id, name: supplier.name, status: supplier.status }).from(supplier).where(inArray(supplier.id, supIds)) : [];
  const supName = new Map(sups.filter((x) => x.status !== "stopped" && x.status !== "rejected").map((x) => [x.id, x.name]));
  const candidates = (r: (typeof rows)[number]): EstPartOpt["sups"] => {
    const m = new Map<string, EstPartOpt["sups"][number]>();
    const add = (sid: string | null) => {
      if (!sid || m.has(sid) || !supName.has(sid)) return;
      const pr = prices.find((p) => p.itemId === r.id && p.supplierId === sid);
      const lo = lastOrders.find((o) => o.itemId === r.id && o.supplierId === sid);
      m.set(sid, { id: sid, name: supName.get(sid)!, unitWon: pr ? partSaleWon(pr.unitWon, marginPct) : sid === r.supplierId && r.unitWon ? partSaleWon(r.unitWon, marginPct) : null, lastOn: lo?.at ?? null });
    };
    add(r.supplierId);
    for (const p of prices) if (p.itemId === r.id) add(p.supplierId);
    for (const o of lastOrders) if (o.itemId === r.id) add(o.supplierId);
    return [...m.values()].sort((a, b) => (b.lastOn ?? "").localeCompare(a.lastOn ?? "") || a.name.localeCompare(b.name, "ko"));
  };
  const frees = await freeStock(db, ids, roId);
  const byItem = new Map<string, typeof fits>();
  for (const f of fits) byItem.set(f.itemId, [...(byItem.get(f.itemId) ?? []), f]);
  const rank = { fit: 0, any: 1, other: 2 } as const;
  const scopeRank = (s: string | null) => (s === "dedicated" ? 0 : s === "shared" ? 1 : 2);
  return rows
    .map((r) => {
      const fs = byItem.get(r.id) ?? [];
      const universal = r.scope === "universal" || (r.kind === "part" && !fs.length);
      const tag: EstPartOpt["tag"] = car && fs.some((f) => fitMatches(f, car)) ? "fit" : universal ? "any" : "other";
      const sp = r.supplierId ? prices.find((p) => p.itemId === r.id && p.supplierId === r.supplierId) : undefined;
      return {
        id: r.id,
        name: r.name,
        partNo: r.partNo,
        code: r.source && isPartSource(r.source) ? SOURCE_PART_CODE[r.source] : null,
        tag,
        scope: r.scope,
        cars: [...new Set(fs.map((f) => carLabel({ maker: f.maker, model: f.model, generation: f.generation })))].filter(Boolean).slice(0, 3).join(", "),
        unitWon: partSaleWon(sp?.unitWon ?? r.unitWon, marginPct),
        supplier: r.supName,
        needsReview: r.needsReview,
        sups: candidates(r),
        stockQty: frees.get(r.id)?.free ?? r.qty,
        heldQty: frees.get(r.id)?.held ?? 0,
      };
    })
    .sort((a, b) => rank[a.tag] - rank[b.tag] || scopeRank(a.scope) - scopeRank(b.scope) || a.name.localeCompare(b.name, "ko"));
}

/** 간편 등록 기본값: 이 사람이 직전에 간편 등록한 품목의 거래처·부가세 방식 */
export async function lastQuickDefaults(db: Db, actorId: string): Promise<{ supplierId: string | null; vatMode: VatMode }> {
  const [a] = await db
    .select({ entityId: auditLog.entityId })
    .from(auditLog)
    .where(and(eq(auditLog.actorId, actorId), eq(auditLog.action, "stock.quick_part")))
    .orderBy(desc(auditLog.id))
    .limit(1);
  const [it] = a?.entityId ? await db.select({ supplierId: stockItem.supplierId, vatMode: stockItem.vatMode }).from(stockItem).where(eq(stockItem.id, a.entityId)) : [];
  return { supplierId: it?.supplierId ?? null, vatMode: it && isVatMode(it.vatMode) ? it.vatMode : "excluded" };
}

/** 견적 줄에 쓸 품목 하나(부품 코드·부품번호·단가 기본값) */
export async function estimatePart(db: Db | Tx, itemId: string, marginPct: number) {
  const id = await usable(db, itemId);
  if (!id) return null;
  const [r] = await db.select().from(stockItem).where(eq(stockItem.id, id));
  const [sp] = r.supplierId ? await db.select({ unitWon: supplierPrice.unitWon }).from(supplierPrice).where(and(eq(supplierPrice.itemId, id), eq(supplierPrice.supplierId, r.supplierId))) : [];
  return {
    id,
    name: r.name,
    partNo: r.partNo,
    code: r.source && isPartSource(r.source) ? SOURCE_PART_CODE[r.source] : null,
    unitWon: partSaleWon(sp?.unitWon ?? r.unitWon, marginPct),
  };
}

/**
 * 쓸 수 있는 재고(대표 2026-12-08 "재고에선 아직 안 빠졌지만 견적에 있어 소요가 제기된 것도 계산에 넣어야").
 * 재고 수량 − 다른 진행 중 수리 건이 견적으로 잡아 둔 수량. 잡아 둔 수량 = 수리 건마다 마지막 차수 견적(거절·무효 빼고)의 이 품목 부품 줄 수량
 * − 그 수리 건으로 이미 발주한 수량(발주분은 제 몫이 따로 들어옴) − 이미 재고에서 꺼내 쓴 수량. 출고·취소된 수리 건은 뺀다.
 */
export async function freeStock(db: Db | Tx, itemIds: string[], exceptRoId: string | null) {
  const out = new Map<string, { qty: number; held: number; free: number }>();
  if (!itemIds.length) return out;
  const items = await db.select({ id: stockItem.id, qty: stockItem.qty }).from(stockItem).where(inArray(stockItem.id, itemIds));
  const ests = await db
    .select({ id: estimate.id, roId: estimate.repairOrderId, rev: estimate.rev })
    .from(estimate)
    .innerJoin(repairOrder, eq(repairOrder.id, estimate.repairOrderId))
    .where(and(inArray(estimate.status, ["draft", "review", "approved", "sent", "accepted", "partial"]), sql`${repairOrder.status} not in ('delivered','cancelled')`));
  const last = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if (e.roId !== exceptRoId && (!last.has(e.roId) || last.get(e.roId)!.rev < e.rev)) last.set(e.roId, e);
  const estIds = [...last.values()].map((e) => e.id);
  const need = estIds.length
    ? await db
        .select({ roId: estimate.repairOrderId, itemId: estimateLine.stockItemId, qty: sql<number>`sum(${estimateLine.qty})::int` })
        .from(estimateLine)
        .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
        .where(and(inArray(estimateLine.estimateId, estIds), eq(estimateLine.category, "part"), inArray(estimateLine.stockItemId, itemIds), sql`${estimateLine.approved} is not false`))
        .groupBy(estimate.repairOrderId, estimateLine.stockItemId)
    : [];
  const roIds = [...new Set(need.map((n) => n.roId))];
  const ordered = roIds.length
    ? await db
        .select({ roId: purchaseOrder.repairOrderId, itemId: purchaseLine.stockItemId, qty: sql<number>`sum(${purchaseLine.qty})::int` })
        .from(purchaseLine)
        .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
        .where(and(inArray(purchaseOrder.repairOrderId, roIds), inArray(purchaseLine.stockItemId, itemIds), ne(purchaseOrder.status, "cancelled")))
        .groupBy(purchaseOrder.repairOrderId, purchaseLine.stockItemId)
    : [];
  const used = roIds.length
    ? await db
        .select({ roId: stockMove.repairOrderId, itemId: stockMove.itemId, qty: sql<number>`sum(-${stockMove.qty})::int` })
        .from(stockMove)
        .where(and(inArray(stockMove.repairOrderId, roIds), inArray(stockMove.itemId, itemIds), eq(stockMove.reason, "use")))
        .groupBy(stockMove.repairOrderId, stockMove.itemId)
    : [];
  const key = (r: string | null, i: string | null) => `${r}|${i}`;
  const ord = new Map(ordered.map((o) => [key(o.roId, o.itemId), Number(o.qty)]));
  const use = new Map(used.map((u) => [key(u.roId, u.itemId), Number(u.qty)]));
  const held = new Map<string, number>();
  for (const n of need) {
    const k = key(n.roId, n.itemId);
    const h = Math.max(0, Number(n.qty) - (ord.get(k) ?? 0) - (use.get(k) ?? 0));
    if (n.itemId) held.set(n.itemId, (held.get(n.itemId) ?? 0) + h);
  }
  for (const it of items) {
    const h = held.get(it.id) ?? 0;
    out.set(it.id, { qty: it.qty, held: h, free: Math.max(0, it.qty - h) });
  }
  return out;
}

/** 수리 건 발주서 '품목' 찾기 목록(대표 2026-12-08): 그 차종 부품 먼저, 단가는 업체 단가표·매입가 그대로 */
export async function repairPicks(db: Db, roId: string) {
  return (await estimatePartList(db, roId, 0)).map((p) => ({ id: p.id, name: p.name, spec: null, unit: "개", unitWon: p.unitWon, qty: p.stockQty, suggest: 1, low: false, mine: false, partNo: p.partNo, partCode: p.code, tag: p.tag }));
}

/** 부품 최근 단가 한 개: 품목·그 단가로 산 매입처(거래하지 않는 업체면 null)·거래일 */
export type RecentPartPrice = { won: number; item: string; itemId: string; partNo: string | null; code: PartCode | null; supplierId: string | null; supplier: string | null; on: string };

/**
 * 교환 부품의 최근 단가(대표 2026-12-17 "해당 부품이 품목에 있고 최근 거래에 있으면 최근 단가로", "입고완료하면 매입처로 들어가게").
 * 부위마다: 이 차종에 맞는 등록 품목(맞는 차종 줄이 이 차에 맞고, 그 줄의 위치가 이 부위이거나 위치가 비었으면 품목 이름에 부위 이름이 든 것) 중
 * 가장 최근에 발주(승인 이후·취소 빼고)한 줄의 단가에 부품 이윤율을 더하고, 그 발주서의 매입처를 함께 돌려준다.
 * 품목이 없거나 거래가 없으면 넣지 않는다(부품값 별도 그대로)
 */
export async function recentPartPrices(db: Db | Tx, car: CarInfo | null, parts: string[], marginPct: number): Promise<Map<string, RecentPartPrice>> {
  const out = new Map<string, RecentPartPrice>();
  if (!car || (!car.model && !car.modelId) || !parts.length) return out;
  const fits = await db
    .select({ itemId: stockItemFit.itemId, maker: stockItemFit.maker, model: stockItemFit.model, generation: stockItemFit.generation, yearFrom: stockItemFit.yearFrom, yearTo: stockItemFit.yearTo, position: stockItemFit.position, modelId: stockItemFit.modelId, flId: stockItemFit.flId, name: stockItem.name, partNo: stockItem.partNo, source: stockItem.source })
    .from(stockItemFit)
    .innerJoin(stockItem, eq(stockItem.id, stockItemFit.itemId))
    .where(and(or(car.model ? eq(stockItemFit.model, car.model) : undefined, car.modelId ? eq(stockItemFit.modelId, car.modelId) : undefined), inArray(stockItem.kind, ["car_part", "part"]), eq(stockItem.active, true), eq(stockItem.windDown, false)));
  const ok = fits.filter((f) => fitMatches(f, car));
  if (!ok.length) return out;
  const flat = (s: string) => s.replace(/\s+/g, "");
  const itemsOf = new Map<string, Map<string, (typeof ok)[number]>>();
  for (const p of new Set(parts)) {
    const label = flat(partLabel(p));
    if (!label) continue;
    const m = new Map<string, (typeof ok)[number]>();
    for (const f of ok) if (f.position ? flat(f.position) === label : flat(f.name).includes(label)) m.set(f.itemId, f);
    if (m.size) itemsOf.set(p, m);
  }
  const ids = [...new Set([...itemsOf.values()].flatMap((m) => [...m.keys()]))];
  if (!ids.length) return out;
  const at = sql`coalesce(${purchaseOrder.receivedAt}, ${purchaseOrder.sentAt}, ${purchaseOrder.approvedAt}, ${purchaseOrder.createdAt})`;
  const lines = await db
    .select({ itemId: purchaseLine.stockItemId, unitWon: purchaseLine.unitWon, supplierId: purchaseOrder.supplierId, supName: supplier.name, supStatus: supplier.status, on: sql<string>`to_char(${at} at time zone 'Asia/Seoul', 'YYYY-MM-DD')` })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .leftJoin(supplier, eq(supplier.id, purchaseOrder.supplierId))
    .where(and(inArray(purchaseLine.stockItemId, ids), inArray(purchaseOrder.status, ["approved", "sent", "partial", "received"]), sql`${purchaseLine.unitWon} > 0`))
    .orderBy(desc(at), desc(purchaseLine.seq));
  for (const [p, m] of itemsOf) {
    const l = lines.find((x) => x.itemId && m.has(x.itemId));
    if (!l?.itemId) continue;
    const f = m.get(l.itemId)!;
    const live = l.supplierId && l.supStatus !== "stopped" && l.supStatus !== "rejected";
    out.set(p, {
      won: partSaleWon(l.unitWon, marginPct),
      item: f.name,
      itemId: l.itemId,
      partNo: f.partNo,
      code: f.source && isPartSource(f.source) ? SOURCE_PART_CODE[f.source] : null,
      supplierId: live ? l.supplierId : null,
      supplier: live ? l.supName : null,
      on: l.on,
    });
  }
  return out;
}
