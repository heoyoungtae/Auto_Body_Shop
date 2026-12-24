// 입고 전 예상 견적(대표 2026-12-07 '예상 견적 미리 보기' 선택).
// 상품화접수로 불러온 테크베이 주문은 입고 전이라 수리 건·견적이 없다. 요청 줄을 입고 때와 같은 규칙으로 풀어
// (작업 내용 확인 → 진단 줄 → 견적 줄) 업체 단가표로 금액만 계산해 보여 준다. 아무것도 저장하지 않고, 테크베이에 보내지도 않는다.
// 정식 견적은 입고한 뒤 지금처럼 만든다(입고일 단가). 그래서 화면에 '예상'이라고 밝히고 달라질 수 있는 까닭을 적는다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { vehicle, vehicleColor } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import { loadDetachRules } from "@/modules/repair/detach-rules";
import { learnedRules, loadLearned } from "@/modules/repair/learned-lines";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { buildLines, LINE_CATEGORIES, REAR_LAMP_INCLUDED, totals, type EstimateKind, type LineCategory } from "@/modules/repair/estimate-rules";
import { loadLabor } from "@/modules/repair/labor-store";
import { loadPartnerRates } from "@/modules/repair/partner-rate";
import { isOrigin, LAMP_WITH_REAR, NO_RATE_NOTE, originOf, originOfCar, partnerLabel, type Origin } from "@/modules/repair/partner-rate-rules";
import { gradeOf } from "@/modules/customer/paint-info";
import type { PaintGrade } from "@/modules/repair/labor";
import { needsCalibration, suggestMethod } from "@/modules/repair/rules";
import { seoulDate } from "@/modules/platform/time";
import { loadPolicy } from "@/modules/platform/policy";
import { recentPartPrices, type CarInfo, type RecentPartPrice } from "@/modules/purchase/car-part";
import { normalizePlate } from "@/modules/customer/rules";
import { carOf } from "@/modules/repair/body-map";
import type { TechbayOrder } from "./techbay";
import { loadRules, loadWords, techbayCheckView } from "./techbay-check";
import { resolveCheck, sheetDamage, type CheckedLine } from "./techbay-items";

/** 읽은 요청에서 견적 줄이 하나도 안 나왔을 때(금액 0원) */
export const NO_LINES = "이 요청으로 만들 견적 줄이 없습니다(이 부위에 그 방법 공임이 없음). 입고 전 확인에서 요청 방법이나 부위를 고르세요";
import { withMemoBad } from "./rework-memo";

/** 예상 견적 한 줄(견적 항목) */
/** recent: 교환 부품을 등록 품목의 최근 거래 단가로 넣었을 때 그 품목·거래일(없으면 부품값 별도) */
/** included: 0원인 까닭(예: 뒷범퍼 탈부착에 포함) — 금액 대신 보여 준다 */
export type PreviewLine = { name: string; category: LineCategory; categoryLabel: string; won: number; noRate: boolean; part: boolean; recent?: RecentPartPrice | null; included?: string | null };
/** 요청 한 줄: 그 요청에서 나온 견적 항목들. why 가 있으면 금액을 못 낸 까닭(입고 전 확인에서 직원이 정할 것) */
export type PreviewReq = { no: number; text: string; skip: boolean; why: string | null; lines: PreviewLine[]; won: number };
export type TechbayPreview = {
  reqs: PreviewReq[];
  /** 요청에 딸려 자동으로 붙은 줄(도장 때 함께 떼는 부품 등)은 그 요청 아래에 들어간다. 어디에도 못 붙은 줄 */
  extra: PreviewLine[];
  labor: number;
  vat: number;
  total: number;
  /** 값을 못 넣은 교환 부품 줄 수(부품값은 입고 뒤 견적에서 넣는다) */
  parts: number;
  /** 최근 거래 단가로 값을 넣은 교환 부품 줄 수 */
  partsPriced: number;
  /** 부품값 합계(공급가) */
  partsWon: number;
  /** 단가표에 없는 항목 수(0원으로 잡힘) */
  noRate: number;
  /** 아직 정하지 않은 요청 줄 수(금액에 안 들어감) */
  open: number;
  rateLabel: string;
  origin: Origin;
  originGuessed: boolean;
  /** 확인을 이미 마쳤으면 그 결과로, 아니면 처음 풀이로 계산 */
  checked: boolean;
  onDate: string;
};

/**
 * 확인한 줄(또는 처음 풀이) → 진단 줄 모양(입고 때 insertTechbayLine 과 같은 값) → 견적 줄(buildLines).
 * 순수 함수: 시험하기 쉽게 DB 없이.
 */
export function previewOf(
  lines: CheckedLine[],
  open: ReadonlyMap<number, string>,
  opts: { options: string[]; grade?: PaintGrade; kind: EstimateKind; partner: Parameters<typeof buildLines>[5]; t: Parameters<typeof buildLines>[1]; rules?: Parameters<typeof buildLines>[6]; calc?: Parameters<typeof buildLines>[7]; pairOnce?: boolean; cats?: Parameters<typeof buildLines>[9]; model?: string | null; builtin?: Parameters<typeof buildLines>[11]; partPrices?: ReadonlyMap<string, RecentPartPrice> },
) {
  type D = Parameters<typeof buildLines>[0][number];
  const damages: D[] = [];
  const reqOf = new Map<string, number>();
  const partOf = new Map<string, string>();
  for (const l of lines) {
    if (l.skip || open.has(l.no) || !l.method) continue;
    const sd = sheetDamage(l.method);
    l.items.forEach((it, i) => {
      const k = it.kind === "W" ? "S" : it.kind;
      const id = `${l.no}-${i}`;
      reqOf.set(id, l.no);
      partOf.set(id, it.part);
      damages.push({
        id,
        part: it.part,
        subPart: it.sub ?? null,
        sizeCm: null,
        method: sd.method ?? suggestMethod({ kind: k, paintLayer: "none", crease: false, broken: false, structural: false, sizeCm: null }).method,
        // 판금만(도장 없이): 작업 칸 판금(+탈부착)만 → 도장 줄 없음(입고 때 진단 줄과 같게)
        ...(sd.noPaint ? { works: [...(it.detach ? ["detach"] : []), "sheet"] } : {}),
        calibrate: !!needsCalibration(it.part, opts.options),
        kind: k,
        paintScope: it.scope === "part" ? "part" : "full",
        innerPanel: !!it.inner,
        withDetach: !!it.detach,
      });
    });
  }
  const built = buildLines(damages, opts.t, opts.grade ?? "metallic", opts.kind, null, opts.partner, opts.rules, opts.calc, opts.pairOnce, opts.cats, opts.model ?? null, opts.builtin);
  // 교환 부품: 이 차종 등록 품목의 최근 거래 단가가 있으면 그 값으로(대표 2026-12-17)
  const recentOf = new Map<(typeof built)[number], RecentPartPrice>();
  const drafts = built.map((d) => {
    const rp = d.category === "part" && d.damageId ? opts.partPrices?.get(partOf.get(d.damageId) ?? "") : undefined;
    if (!rp) return d;
    const x = { ...d, unitWon: rp.won };
    recentOf.set(x, rp);
    return x;
  });
  const byReq = new Map<number, PreviewLine[]>();
  const extra: PreviewLine[] = [];
  // 뒷범퍼 뗄 때 리어램프(뒷범퍼 탈부착에 포함)는 뒷범퍼를 떼는 요청 밑에 보인다(대표 2026-12-24 55가7729 '요3 밑으로')
  const rearBumper = drafts.find((x) => x.damageId && partOf.get(x.damageId) === "r_bumper" && /^(RI|RR)-bumper/.test(x.laborCode ?? ""));
  for (const d of drafts) {
    const part = d.category === "part";
    const won = d.qty * d.unitWon + d.laborWon;
    const line: PreviewLine = { name: d.name, category: d.category, categoryLabel: LINE_CATEGORIES[d.category], won, noRate: d.note === NO_RATE_NOTE, part, recent: recentOf.get(d) ?? null, included: !won && d.note === REAR_LAMP_INCLUDED ? REAR_LAMP_INCLUDED : null };
    const home = d.laborCode === LAMP_WITH_REAR && rearBumper?.damageId ? rearBumper.damageId : d.damageId;
    const no = home ? reqOf.get(home) : undefined;
    if (no == null) extra.push(line);
    else byReq.set(no, [...(byReq.get(no) ?? []), line]);
  }
  const reqs: PreviewReq[] = lines.map((l) => {
    const ls = byReq.get(l.no) ?? [];
    // 읽기는 했는데 견적 줄이 하나도 안 나온 요청(예: 램프 도장)은 0원으로 조용히 두지 않고 확인을 묻는다(대표 2026-12-24 88라6343)
    // 같은 판을 다른 요청 줄이 이미 맡았으면(도장·세트 탈부착은 한 판에 한 번) 확인을 묻지 않는다
    const covered = l.items.every((it) => drafts.some((d) => d.damageId && reqOf.get(d.damageId) !== l.no && partOf.get(d.damageId) === it.part));
    const none = !l.skip && !!l.method && !open.has(l.no) && l.items.length > 0 && !ls.length && !covered;
    return { no: l.no, text: l.text, skip: l.skip, why: l.skip ? null : open.get(l.no) ?? (!l.method ? "요청 방법을 읽지 못했습니다" : none ? NO_LINES : null), lines: ls, won: ls.reduce((s, x) => s + x.won, 0) };
  });
  const t = totals(drafts);
  const all = [...reqs.flatMap((r) => r.lines), ...extra];
  return {
    reqs,
    extra,
    labor: t.labor,
    vat: t.vat,
    total: t.total,
    parts: all.filter((x) => x.part && !x.recent).length,
    partsPriced: all.filter((x) => x.part && x.recent).length,
    partsWon: t.parts,
    noRate: all.filter((x) => x.noRate).length,
    open: reqs.filter((r) => r.why).length,
  };
}

type Car = { modelId?: string | null; flId?: string | null; modelOrigin?: string | null; modelBody?: string | null; maker?: string | null; generation?: string | null; year?: number | null; origin?: string | null; options?: string[] | null; model?: string | null; bodyType?: string | null; coat?: number | null; colorKind?: string | null; colorName?: string | null; gloss?: string | null } | null | undefined;

/** 풀어 둔 줄 + 차 + 업체 → 예상 견적(오늘 날짜 단가) */
async function previewWith(db: Db, r: { lines: CheckedLine[]; open: { no: number; why: string }[] }, customerId: string, v: Car, insurance: string, checked: boolean, now: Date): Promise<TechbayPreview> {
  let origin: Origin | null = originOfCar(v);
  const originGuessed = !origin;
  origin ??= "dom";
  const onDate = seoulDate(now);
  const partKeys = r.lines.filter((l) => !l.skip && l.method).flatMap((l) => l.items.map((it) => it.part));
  const carInfo: CarInfo = { maker: v?.maker || null, model: v?.model || null, generation: v?.generation || null, year: v?.year ?? null, modelId: v?.modelId ?? null, flId: v?.flId ?? null };
  const [t, partner, detach, basis, pol, learned] = await Promise.all([loadLabor(db, onDate), loadPartnerRates(db, customerId, onDate, origin), loadDetachRules(db), loadBasis(db), loadPolicy(db, onDate), loadLearned(db)]);
  const partPrices = await recentPartPrices(db, carInfo, partKeys, pol["estimate.part_margin_pct"]);
  const kind: EstimateKind = insurance === "self" ? "general" : "insurance";
  const p = previewOf(r.lines, new Map(r.open.map((o) => [o.no, o.why])), { options: v?.options ?? [], grade: v ? gradeOf(v as Parameters<typeof gradeOf>[0]) : undefined, kind, partner, t, rules: [...detach.rules, ...learnedRules(learned)], calc: basis.calc, pairOnce: detach.pairOnce, cats: basis, model: v?.model ?? null, builtin: detach.builtin, partPrices });
  return { ...p, rateLabel: partner ? partnerLabel(partner).replace(" 입고 기준", " 기준") : "기본 공임 기준표", origin, originGuessed, checked, onDate };
}

/** 상담(테크베이 주문, 입고 전)의 예상 견적. 테크베이 주문이 아니거나 작업 항목이 없으면 null */
export async function techbayPreview(db: Db, consultationId: string, now = new Date()): Promise<TechbayPreview | null> {
  const view = await techbayCheckView(db, consultationId);
  if (!view || !view.items.length) return null;
  const saved = view.checked?.lines;
  // 확인을 마쳤으면 그 결과 그대로, 아니면 직원이 아무것도 고르지 않았을 때의 풀이
  const r = saved?.length ? { lines: saved, open: [] as { no: number; why: string }[] } : resolveCheck(view.items, {}, view.words, view.car.body, view.rules);
  const [v] = view.consult.vehicleId ? await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, view.consult.vehicleId)) : [];
  return previewWith(db, r, view.consult.customerId, v, view.consult.insurance, !!saved?.length, now);
}

/**
 * 아직 불러오지 않은 상품화접수 주문의 예상 견적(대표 2026-12-07 '입고할 차만 골라 읽기'): 읽기 전 목록에서 줄마다 금액을 보인다.
 * 같은 번호판 차가 이미 있으면 그 차량 정보(국산·수입·도장·사양)를, 없으면 테크베이 차종으로 짐작한다. 저장하지 않는다
 */
export async function techbayOrderPreviews(db: Db, customerId: string, orders: TechbayOrder[], now = new Date()): Promise<Map<string, TechbayPreview>> {
  const out = new Map<string, TechbayPreview>();
  if (!orders.length) return out;
  const [words, rules] = await Promise.all([loadWords(db), loadRules(db)]);
  for (const o of orders) {
    const items = withMemoBad(o.items, o.memo);
    if (!items.length) continue;
    const [same] = o.plateNo ? await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.plateNo, normalizePlate(o.plateNo))) : [];
    const v: Car = same ?? { maker: o.make, model: o.model, year: o.year };
    const r = resolveCheck(items, {}, words, carOf(v).body, rules);
    out.set(o.hashId, await previewWith(db, r, customerId, v, "self", false, now));
  }
  return out;
}
