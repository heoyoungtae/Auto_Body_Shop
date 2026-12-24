// 견적서(F-03-02, 법정 서식 별지 제89호의3) — STD-03 4·5절.
// 견적은 진단 확인이 끝난 수리 건에서만 만들고, 항목은 진단 줄과 공임 기준표로 채운다(다시 적지 않음).
// 작성(상담원) → 검토 요청 → 검토(전결: 200만 원 이하 공장장, 초과 대표) → 발급(법정 서식) → 고객 승인(다음 단계).
import { carText } from "@/modules/customer/generations";
import { gradeOf } from "@/modules/customer/paint-info";
import { branchShopInfo } from "@/modules/platform/branch";
import { rolesFor } from "@/modules/auth/permissions";
import { and, asc, desc, eq, inArray, like, lt, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, consultation, customer, estimate, estimateLine, purchaseLine, purchaseOrder, repairOrder, roDamage, roPhoto, stockItem, supplier, vehicle, vehicleColor, workOrder } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import type { Role } from "@/modules/auth/roles";
import { rolesOf } from "@/modules/approval/line";
import { ROLE_LABEL } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { resolveApprover } from "@/modules/platform/delegation";
import { branchDocNo, nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy } from "@/modules/platform/policy";
import { shopMissing } from "@/modules/platform/shop";
import { userSignature } from "@/modules/auth/signature";
import { addDays, seoulDate } from "@/modules/platform/time";
import { buildLines, diagnosisDiff, estimateIssues, isLineCategory, isPartCode, LINE_CATEGORIES, lineKeyOf, overrunOf, totals, type DetachRule, type EstimateKind, type LineDraft } from "./estimate-rules";
import { gradeWon, isPaintGrade, laborWon, usesGradeCoef, type PaintGrade } from "./labor";
import { isGradeKey, sheetWonOf, tierOf } from "./sheet-grade-rules";
import { isOrigin, partnerWon } from "./partner-rate-rules";
import { carOfRo, estimatePart, freeStock, isPartSource, positionsOf, quickPart, recentPartPrices, resolveItem } from "@/modules/purchase/car-part";
import { isVatMode, splitVat } from "@/modules/purchase/rules";
import { rateContext, ratesForEstimate } from "./partner-rate";
import { loadDetachRules } from "./detach-rules";
import { learnedFillTick, learnedRules, learnFromEstimate, loadLearned } from "./learned-lines";
import { josa } from "@/modules/platform/josa";

/** 견적 자동 줄 설정값(같이 넣는 작업 규칙·좌우 램프 한 값·계산 비율) */
/** 견적 자동 규칙 인자. model = 그 차 차종 이름(규칙의 차종 낱말 조건, 대표 2026-12-16 "포터만") */
async function autoArgs(db: Db, model: string | null = null) {
  const [d, b, learned] = await Promise.all([loadDetachRules(db), loadBasis(db), loadLearned(db)]);
  // 차종별 배운 줄(대표 2026-12-24)은 설정 규칙 뒤에 붙인다(그 차종에만)
  const rules: DetachRule[] = [...d.rules, ...learnedRules(learned)];
  return [rules, b.calc, d.pairOnce, b, model, d.builtin] as const;
}
/**
 * 교환 부품 줄에 등록 품목의 최근 거래 단가와 그 매입처를 넣는다(대표 2026-12-17 "입고완료하면 매입처로 들어가게").
 * 차종에 맞는 품목이 있고 발주한 적이 있으면: 품목·품명·부품번호·부품 코드·단가(최근 발주 단가+부품 이윤율)·주문 업체(그 발주서 매입처).
 * 없으면 줄은 그대로(견적에서 사람이 품목을 고름)
 */
async function withRecentParts(db: Db, roId: string, damages: { id: string; part: string }[], lines: LineDraft[], now: Date) {
  const partOf = new Map(damages.map((d) => [d.id, d.part]));
  const want = lines.filter((l) => l.category === "part" && l.damageId && partOf.has(l.damageId));
  if (!want.length) return lines;
  const margin = (await loadPolicy(db, seoulDate(now)))["estimate.part_margin_pct"];
  const prices = await recentPartPrices(db, await carOfRo(db, roId), want.map((l) => partOf.get(l.damageId!)!), margin);
  if (!prices.size) return lines;
  return lines.map((l) => {
    const rp = l.category === "part" && l.damageId ? prices.get(partOf.get(l.damageId) ?? "") : undefined;
    if (!rp) return l;
    return { ...l, name: rp.item, partNo: rp.partNo, partCode: rp.code ?? l.partCode, unitWon: rp.won, stockItemId: rp.itemId, supplierId: rp.supplierId };
  });
}
async function modelOfRo(db: Db, vehicleId: string) {
  const [v] = await db.select({ model: vehicle.model }).from(vehicle).where(eq(vehicle.id, vehicleId));
  return v?.model ?? null;
}
import { damageForName, lineDamageIssues, methodForLine, needsDamage, neighborInGroup, orderedLines } from "./line-damage";
import { BODY_PARTS, cleanCells, isView, partName, viewsOf } from "./body-map";
import { cleanNewName, isFirstUse, newPartProblem } from "./new-parts";
import { catRankOf } from "./estimate-basis";
import { canRenumber, loadBasis, renumberDamages } from "./estimate-basis-store";
import { planSubNos } from "./item-link";
import { syncWorks, syncWorksRo } from "./work-sync";
import { wayOfWorks } from "./works";
import { baseMethod } from "./method-reg";
import { linkBlockIssues, notifyLinkIssues } from "./item-link-store";
import { fromWarranty, toWarranty, type Rework } from "./rework-rules";

/** 보증 재작업 수리 건의 보증 방식(전부/일부). 보통 수리 건은 null */
export async function reworkModeOf(db: Db, roId: string) {
  const [r] = await db.select({ rework: repairOrder.rework }).from(repairOrder).where(eq(repairOrder.id, roId));
  return (r?.rework as Rework | null)?.mode ?? null;
}
/**
 * 새로 만드는 줄 가운데 보증 0원으로 둘 줄(대표 2026-12-07): 전부 보증이면 모두,
 * 일부 보증이면 재접수 메모 '불량N' 요청 줄(진단 줄 req_nos)에서 나온 줄만(대표 2026-12-10)
 */
async function warrantyPick(db: Db, roId: string): Promise<(l: { damageId?: string | null }) => boolean> {
  const [r] = await db.select({ rework: repairOrder.rework }).from(repairOrder).where(eq(repairOrder.id, roId));
  const w = r?.rework as Rework | null;
  if (!w) return () => false;
  if (w.mode === "all") return () => true;
  const bad = new Set(w.badReqs ?? []);
  if (!bad.size) return () => false;
  const ds = await db.select({ id: roDamage.id, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId));
  const ids = new Set(ds.filter((d) => (d.reqNos ?? []).some((n) => bad.has(n))).map((d) => d.id));
  return (l) => !!l.damageId && ids.has(l.damageId);
}
const byMode = <T extends LineDraft>(lines: T[], pick: (l: T) => boolean) => lines.map((l) => (pick(l) ? toWarranty(l) : l));

export class EstimateError extends UserError {}

type Actor = { id: string; roles: Role[] };
const WRITERS: Role[] = rolesFor("estimate.write");
const clean = (s: string | null | undefined) => (s ?? "").trim() || null;

async function estRow(db: Db, id: string) {
  const [e] = await db.select().from(estimate).where(eq(estimate.id, id));
  if (!e) throw new EstimateError("없는 견적입니다");
  return e;
}

/**
 * 줄 순서를 진단 번호순으로 맞춘다(대표 2026-12-03). 견적서·작업자용 견적표·정비명세서가 이 순서(seq)로 나온다.
 * 같은 번호 안은 지금 순서를 지키고, byCategory면 설정 › 견적 기준의 같은 번호 안 차례로 놓는다
 */
export async function resequence(db: Db, id: string, byCategory = false) {
  const [e] = await db.select({ roId: estimate.repairOrderId }).from(estimate).where(eq(estimate.id, id));
  if (!e) return;
  const [lines, ds] = await Promise.all([
    db.select({ id: estimateLine.id, seq: estimateLine.seq, damageId: estimateLine.damageId, category: estimateLine.category }).from(estimateLine).where(eq(estimateLine.estimateId, id)),
    db.select({ id: roDamage.id, seq: roDamage.seq }).from(roDamage).where(eq(roDamage.repairOrderId, e.roId)),
  ]);
  const ordered = orderedLines(lines, ds, byCategory, byCategory ? catRankOf((await loadBasis(db)).catOrder) : undefined);
  for (const [i, l] of ordered.entries()) if (l.seq !== i + 1) await db.update(estimateLine).set({ seq: i + 1 }).where(eq(estimateLine.id, l.id));
  await numberSubs(db, id, e.roId, ordered.map((l) => l.id));
}

/**
 * 작업항목 번호(②-1의 1) 매기기(대표 2026-12-06 번호 사슬). 고객에게 보내기 전에는 같은 부위 번호 안 줄 차례대로,
 * 보낸 뒤에는 붙은 번호를 그대로 두고 새 줄만 그 부위의 가장 큰 번호 다음(수리 건 모든 차수 기준)
 */
async function numberSubs(db: Db, id: string, roId: string, order: string[]) {
  const rows = await db.select({ id: estimateLine.id, damageId: estimateLine.damageId, subNo: estimateLine.subNo }).from(estimateLine).where(eq(estimateLine.estimateId, id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const lines = order.map((i) => byId.get(i)).filter((r): r is (typeof rows)[number] => !!r);
  const open = await canRenumber(db, roId);
  const maxUsed = new Map<string, number>();
  if (!open) {
    const all = await db
      .select({ damageId: estimateLine.damageId, subNo: estimateLine.subNo })
      .from(estimateLine)
      .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
      .where(and(eq(estimate.repairOrderId, roId), ne(estimateLine.estimateId, id)));
    for (const a of all) if (a.subNo) maxUsed.set(a.damageId ?? "", Math.max(maxUsed.get(a.damageId ?? "") ?? 0, a.subNo));
  }
  for (const [lineId, n] of planSubNos(lines, open, maxUsed)) await db.update(estimateLine).set({ subNo: n }).where(eq(estimateLine.id, lineId));
}

/**
 * ▲▼ 같은 번호 안에서 한 칸 옮기기, 또는 '번호순으로 정렬'(sort). 금액·승인과 상관없어 승인·발급한 견적도 된다(보관 견적 빼고).
 * 정렬은 고객에게 보내기 전(이 수리 건의 견적이 모두 작성 중·검토 요청이고 작업 지시서가 없을 때)이면 진단 번호도
 * 설정 › 견적 기준의 부위 차례로 다시 매긴다(대표 2026-12-04). 보낸 뒤에는 번호는 그대로 두고 줄만 정렬한다.
 * 돌려주는 값: 다시 매긴 번호 수(정렬이 아니면 0)와 번호를 다시 매길 수 있었는지
 */
export async function moveLineOrder(db: Db, actor: Actor, estimateId: string, lineId: string, dir: "up" | "down" | "sort"): Promise<{ renumbered: number; locked: boolean }> {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  if (e.status === "void") throw new EstimateError("보관된 견적은 고칠 수 없습니다. 지금 차수에서 고치세요");
  if (dir === "sort") {
    const open = await canRenumber(db, e.repairOrderId);
    const renumbered = open ? await renumberDamages(db, e.repairOrderId) : 0;
    await resequence(db, estimateId, true);
    await writeAudit(db, { actorId: actor.id, action: "estimate.line_order", entityType: "estimate", entityId: e.docNo, after: { sort: "번호순", renumbered } });
    return { renumbered, locked: !open };
  }
  await resequence(db, estimateId);
  const lines = await db.select({ id: estimateLine.id, seq: estimateLine.seq, damageId: estimateLine.damageId, name: estimateLine.name }).from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).orderBy(asc(estimateLine.seq));
  const me = lines.find((l) => l.id === lineId);
  if (!me) throw new EstimateError("없는 항목입니다");
  const n = neighborInGroup(lines, lineId, dir);
  if (!n) return { renumbered: 0, locked: false };
  await db.update(estimateLine).set({ seq: n.seq }).where(eq(estimateLine.id, me.id));
  await db.update(estimateLine).set({ seq: me.seq }).where(eq(estimateLine.id, n.id));
  await writeAudit(db, { actorId: actor.id, action: "estimate.line_order", entityType: "estimate", entityId: e.docNo, after: { line: me.name, dir } });
  return { renumbered: 0, locked: false };
}

async function recalc(db: Db, id: string) {
  await resequence(db, id);
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id));
  const t = totals(lines);
  await db.update(estimate).set({ partsWon: t.parts, laborWon: t.labor, vatWon: t.vat, totalWon: t.total, updatedAt: new Date() }).where(eq(estimate.id, id));
  // 줄이 바뀌면 진단 번호의 작업(판금·도장 등)도 줄대로 맞춘다(대표 2026-12-12)
  await syncWorks(db, id);
  return t;
}

/** 견적에 남길 단가 기준(어느 단가표로 계산했는지) */
const rateFields = (rc: Awaited<ReturnType<typeof rateContext>>) => ({ rateLabel: rc.label, rateCustomerId: rc.partner?.customerId ?? null, rateOn: rc.partner?.onDate ?? null, origin: rc.partner?.origin ?? null });

function mustWrite(actor: Actor) {
  if (!actor.roles.some((r) => WRITERS.includes(r))) throw new EstimateError("견적은 상담원·공장장·대표가 씁니다");
}

function mustDraft(e: { status: string; docNo: string }) {
  if (e.status !== "draft") throw new EstimateError(`${e.docNo}${josa(e.docNo, "은")} ${e.status === "review" ? "검토 중" : "검토가 끝난"} 견적이라 바로 고칠 수 없습니다. 견적 화면의 '견적 고치기'를 누르세요`);
}

/** 진단에서 견적 만들기. 이미 쓰는 중인 견적이 있으면 그것을 돌려준다 */
export async function createEstimate(db: Db, actor: Actor, roId: string, now = new Date()) {
  if (!actor.roles.some((r) => WRITERS.includes(r))) throw new EstimateError("견적은 상담원·공장장·대표가 씁니다");
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) throw new EstimateError("없는 수리 건입니다");
  if (r.status !== "estimating") throw new EstimateError("공장장이 손상 진단을 확인한 뒤에 견적을 씁니다");
  const [open] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, roId), eq(estimate.status, "draft")));
  if (open) return { id: open.id, created: false };
  const prev = await db.select({ rev: estimate.rev }).from(estimate).where(eq(estimate.repairOrderId, roId)).orderBy(desc(estimate.rev)).limit(1);
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId));
  const [c] = await db.select({ partsPref: consultation.partsPref, wantDate: consultation.wantDate }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const kind: EstimateKind = r.insurance === "self" ? "general" : "insurance";
  // 도장 등급 기본값: 차량 도장 정보(코트·색 종류·이름, 관제에서 채움)로 고른다(대표 2026-12-04)
  const grade: PaintGrade = gradeOf(v);
  // 단가는 저절로 고른다(대표 결정 2026-12-01): 보험 건은 보험사 계약 단가, 업체 단가표가 있는 업체는 입고일의 업체 단가, 그 밖은 기본 공임 기준표
  const rc = await rateContext(db, roId, now);
  const lines = byMode(await withRecentParts(db, roId, damages, buildLines(damages, rc.t, grade, kind, c?.partsPref, rc.partner, ...(await autoArgs(db, v?.model ?? null))), now), await warrantyPick(db, roId));
  const rate = rateFields(rc);
  return db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "ES", now, r.branchId);
    const [e] = await tx.insert(estimate).values({ docNo, repairOrderId: roId, rev: (prev[0]?.rev ?? 0) + 1, kind, paintGrade: grade, dueDate: c?.wantDate ?? null, createdBy: actor.id, ...rate }).returning({ id: estimate.id });
    if (lines.length) await tx.insert(estimateLine).values(lines.map((l, i) => ({ ...l, estimateId: e.id, seq: i + 1 })));
    await resequence(tx, e.id, true);
    await recalc(tx, e.id);
    await writeAudit(tx, { actorId: actor.id, action: "estimate.create", entityType: "estimate", entityId: docNo, after: { ro: r.docNo, lines: lines.length } });
    return { id: e.id, created: true };
  });
}

export type HeaderInput = { kind: string; paintGrade: string; dueDate: string; note: string; registeredOn: string; origin?: string };

/** 머리 칸 저장. 도장 등급이 바뀌면 도장 줄 금액을 다시 계산하고, 등록년월일은 차량 기록에 넣는다(다음 견적에 다시 묻지 않음) */
export async function saveEstimateHeader(db: Db, actor: Actor, id: string, input: HeaderInput, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, id);
  mustDraft(e);
  if (input.kind !== "insurance" && input.kind !== "general") throw new EstimateError("견적구분(보험·일반)을 골라 주세요");
  if (!isPaintGrade(input.paintGrade)) throw new EstimateError("도장 등급을 골라 주세요");
  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) throw new EstimateError("출고 예정일을 다시 골라 주세요");
  if (input.registeredOn && (!/^\d{4}-\d{2}-\d{2}$/.test(input.registeredOn) || input.registeredOn > seoulDate(now))) throw new EstimateError("등록년월일을 확인해 주세요(오늘이나 그 전)");
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  if (input.registeredOn) await db.update(vehicle).set({ registeredOn: input.registeredOn, updatedAt: now }).where(eq(vehicle.id, r.vehicleId));
  // 업체 단가표 견적은 도장 등급 계수를 곱하지 않는다(고정 금액). 국산·수입을 바꾸면 그 단가로 다시 계산한다
  if (e.rateCustomerId) {
    if (input.origin && isOrigin(input.origin) && input.origin !== e.origin) {
      await db.update(estimate).set({ origin: input.origin }).where(eq(estimate.id, id));
      await rerateEstimate(db, actor, id, now, input.origin);
    }
  } else if (input.paintGrade !== e.paintGrade) {
    const t = (await ratesForEstimate(db, e, now)).t;
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id));
    // 도장 공임·재료비처럼 등급 계수를 곱하는 줄은 기준표 값 × 새 계수로 다시 계산한다
    for (const l of lines) {
      if (l.laborCode && usesGradeCoef(l.laborCode) && t[l.laborCode] != null) await db.update(estimateLine).set({ laborWon: gradeWon(t[l.laborCode], input.paintGrade, t) }).where(eq(estimateLine.id, l.id));
    }
  }
  if (input.kind !== e.kind) await db.update(estimateLine).set({ payer: input.kind }).where(and(eq(estimateLine.estimateId, id), eq(estimateLine.payer, e.kind)));
  await db.update(estimate).set({ kind: input.kind, paintGrade: input.paintGrade, dueDate: input.dueDate || null, note: clean(input.note), updatedAt: now }).where(eq(estimate.id, id));
  await recalc(db, id);
  await writeAudit(db, { actorId: actor.id, action: "estimate.header", entityType: "estimate", entityId: e.docNo, after: { kind: input.kind, paintGrade: input.paintGrade } });
}

export type LineInput = {
  id?: string;
  payer: string;
  category: string;
  name: string;
  partCode: string;
  partNo: string;
  qty: number;
  unitWon: number;
  laborMinutes: number | null;
  laborWon: number | null;
  note: string;
  laborCode?: string;
  /** 부품 줄: 적은 단가에 부가세가 들어 있으면 included(견적서 단가는 부가세 별도로 바꿔 저장) */
  unitVat?: string;
  /** 부품 줄: 고른 등록 품목 */
  stockItemId?: string | null;
  /** 부품 줄: 목록에 없어 줄 안에서 간편 등록(거래처·매입가·부가세 방식·부품 코드 필수) */
  newItem?: { supplierId: string; unitWon: number; vatMode: string; source: string; /** part: 상비 부품(범용 재고), 없거나 car_part: 이 차종 부품 */ kind?: string } | null;
  /** 부품 줄: 주문할 업체(대표 2026-12-08 견적에서 고름). 빈 값이면 발주 때 공장장이 고름, undefined면 그대로 */
  supplierId?: string | null;
  /** 부품 줄: 품목을 이름·부품번호로 찾고 없으면 간편 등록(AOS 견적서 넣기. 거래처는 발주 때 공장장이 고름) */
  autoItem?: boolean;
  /** 묶을 진단 줄(번호). 빈 값이면 '그 밖의 작업', undefined면 그대로(대표 2026-12-03 번호 어긋남) */
  damageId?: string | null;
};

/** 부품 줄의 등록 품목(등록되지 않은 부품은 쓰지 않는다, 대표 2026-12-01) */
async function lineItem(db: Db, actor: Actor, e: { repairOrderId: string }, input: LineInput, now: Date) {
  const pol = await loadPolicy(db, seoulDate(now));
  const margin = pol["estimate.part_margin_pct"];
  let itemId = input.stockItemId || null;
  const position = input.id ? ((await positionsOf(db, [input.id])).get(input.id)?.position ?? null) : null;
  if (!itemId && input.newItem) {
    const n = input.newItem;
    if (!n.supplierId) throw new EstimateError("간편 등록: 거래처를 골라 주세요(자동 발주서에 업체가 들어갑니다)");
    if (!(n.unitWon > 0)) throw new EstimateError("간편 등록: 매입가를 넣어 주세요");
    if (!isVatMode(n.vatMode)) throw new EstimateError("간편 등록: 매입가의 부가세 포함 여부를 골라 주세요");
    if (!isPartSource(n.source)) throw new EstimateError("간편 등록: 부품 코드(A·B·C·D·F)를 골라 주세요");
    const stock = n.kind === "part";
    const car = stock ? null : await carOfRo(db, e.repairOrderId);
    itemId = (await quickPart(db, actor.id, { name: input.name, partNo: input.partNo, source: n.source, unitWon: n.unitWon, vatMode: n.vatMode, supplierId: n.supplierId, car, position: stock ? null : position, kind: stock ? "part" : undefined }, now)).id;
  } else if (!itemId && input.autoItem) {
    const car = await carOfRo(db, e.repairOrderId);
    itemId = (await resolveItem(db, actor.id, { name: input.name, partNo: clean(input.partNo), partCode: input.partCode, unitWon: input.unitWon }, { car, position, make: true, supplierId: input.supplierId }, now)).id;
  }
  if (!itemId) throw new EstimateError("부품은 등록 품목에서 고르세요. 목록에 없으면 이름을 치고 Enter를 눌러 그 줄에서 간편 등록합니다(등록되지 않은 부품은 쓰지 않음)");
  const item = await estimatePart(db, itemId, margin);
  if (!item) throw new EstimateError("쓰지 않는 품목입니다. 다른 품목을 고르세요");
  return item;
}

/** 항목 넣기·고치기. 공임은 표준 시간을 주면 시간당 공임으로 계산하고, 금액을 직접 주면 그 금액 */
export async function saveLine(db: Db, actor: Actor, estimateId: string, input: LineInput, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  mustDraft(e);
  if (!isLineCategory(input.category)) throw new EstimateError("항목 구분을 골라 주세요");
  if (input.payer !== "insurance" && input.payer !== "general") throw new EstimateError("보험·일반 구분을 골라 주세요");
  const isPart = input.category === "part";
  if (!input.name.trim() && !(isPart && input.stockItemId)) throw new EstimateError("항목 이름을 적어 주세요");
  const item = isPart ? await lineItem(db, actor, e, input, now) : null;
  const partCode = item?.code ?? input.partCode;
  if (isPart && !isPartCode(partCode)) throw new EstimateError("부품 코드(A·B·C·D·F)를 골라 주세요");
  if (input.qty < 1 || input.qty > 99) throw new EstimateError("수량은 1~99입니다");
  // 주문 업체: 간편 등록이면 그 거래처, 아니면 고른 업체(거래할 수 없는 업체는 받지 않음)
  const supplierId = !isPart ? null : !input.stockItemId && input.newItem?.supplierId ? input.newItem.supplierId : input.supplierId === undefined ? undefined : input.supplierId || null;
  if (supplierId) {
    const [sp] = await db.select({ name: supplier.name, status: supplier.status }).from(supplier).where(eq(supplier.id, supplierId));
    if (!sp) throw new EstimateError("주문 업체를 찾을 수 없습니다");
    if (sp.status === "stopped" || sp.status === "rejected") throw new EstimateError(`${sp.name}${josa(sp.name, "은")} 거래할 수 없는 업체입니다. 다른 업체를 고르세요`);
  }
  // 재고가 모자라 자동 발주가 들어갈 줄은 주문 업체 필수(대표 2026-12-08, 정책값 estimate.order_supplier_required). 화면에서 업체 칸을 보낸 경우만 본다(AOS·부품 줄로 바꾸기 등은 발주 때 공장장이 고름)
  if (isPart && item && supplierId !== undefined && !supplierId && (await loadPolicy(db, seoulDate(now)))["estimate.order_supplier_required"] === 1) {
    const st = (await freeStock(db, [item.id], e.repairOrderId)).get(item.id);
    const free = st?.free ?? 0;
    if (free < input.qty) throw new EstimateError(`쓸 수 있는 재고가 ${free}개라(재고 ${st?.qty ?? 0}개${st?.held ? `, 다른 견적이 잡아 둔 ${st.held}개` : ""}) 고객 승인 뒤 자동 발주가 들어갑니다. 주문 업체를 골라 주세요`);
  }
  const rc = await ratesForEstimate(db, e, now);
  const t = rc.t;
  let damageId = input.damageId === undefined ? undefined : await damageOfRo(db, e.repairOrderId, input.damageId);
  // 작업·부품 줄에 번호가 없으면 이름의 부위로 저절로 붙인다(새 줄·AOS 줄 포함, 대표 2026-12-03)
  if (!damageId && needsDamage(input.category) && (input.damageId !== undefined || !input.id)) {
    const ds = await db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part }).from(roDamage).where(eq(roDamage.repairOrderId, e.repairOrderId));
    const hit = damageForName(input.name, ds);
    if (hit) damageId = hit.id;
  }
  // 기준표에서 고른 줄은 코드를 남긴다(도장 등급을 바꾸면 다시 계산, 통계). 빈 값이면 손으로 적은 줄
  // 업체 단가표 견적은 판금(SHT-부위:손상)·부분 도장(SPOT-부위)·업체 전용(P-001) 코드도 받는다
  const known = (c: string) => t[c] != null || (!!rc.partner && (partnerWon(c, rc.partner) != null || /^(SHT-[\w]+:\w+|SPOT-\w+|P-\d+)$/.test(c)));
  const code = input.laborCode === undefined ? undefined : !isPart && input.laborCode && known(input.laborCode) ? input.laborCode : null;
  const minutes = isPart ? 0 : (input.laborMinutes ?? 0);
  const fixedWon = rc.partner && code ? partnerWon(code, rc.partner) : null;
  const won = isPart ? 0 : input.laborWon != null && input.laborWon > 0 ? input.laborWon : fixedWon != null ? fixedWon : laborWon(minutes, t);
  const values = {
    payer: input.payer,
    category: input.category,
    name: input.name.trim() || item?.name || "",
    partCode: isPart ? partCode : null,
    partNo: isPart ? (clean(input.partNo) ?? item?.partNo ?? null) : null,
    stockItemId: item?.id ?? null,
    qty: input.qty,
    // 단가를 비우면 업체 단가표 → 매입가에 부품 이윤율(정책값)
    unitWon: isPart ? (input.unitWon > 0 ? (input.unitVat === "included" ? splitVat(input.unitWon, "included").supply : input.unitWon) : (item?.unitWon ?? 0)) : 0,
    laborMinutes: minutes,
    laborWon: won,
    note: clean(input.note),
  };
  if (input.id) {
    const [old] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, input.id), eq(estimateLine.estimateId, estimateId)));
    if (!old) throw new EstimateError("없는 항목입니다");
    // 보증 줄을 고치면 적은 금액은 원래 금액(받지 않는 금액)으로 남고 줄은 0원 그대로(대표 2026-12-07)
    const v = old.warrantyWon != null ? toWarranty({ ...values, warrantyWon: null }) : values;
    await db.update(estimateLine).set({ ...v, ...(code !== undefined ? { laborCode: code } : {}), ...(damageId !== undefined ? { damageId } : {}), ...(supplierId !== undefined ? { supplierId } : {}) }).where(eq(estimateLine.id, input.id));
  } else {
    const lines = await db.select({ seq: estimateLine.seq }).from(estimateLine).where(eq(estimateLine.estimateId, estimateId));
    const v = (await reworkModeOf(db, e.repairOrderId)) === "all" ? toWarranty(values) : values;
    await db.insert(estimateLine).values({ ...v, estimateId, seq: Math.max(0, ...lines.map((l) => l.seq)) + 1, laborCode: code ?? null, damageId: damageId ?? null, supplierId: supplierId ?? null });
  }
  await recalc(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.line", entityType: "estimate", entityId: e.docNo, after: { name: values.name, parts: values.qty * values.unitWon, labor: values.laborWon } });
}

/** 진단 줄 id가 이 수리 건 것인지 확인. 빈 값이면 null('그 밖의 작업') */
async function damageOfRo(db: Db, roId: string, damageId: string | null) {
  if (!damageId) return null;
  const [d] = await db.select({ id: roDamage.id }).from(roDamage).where(and(eq(roDamage.id, damageId), eq(roDamage.repairOrderId, roId)));
  if (!d) throw new EstimateError("이 수리 건의 진단 번호가 아닙니다");
  return d.id;
}

/**
 * 견적에서 더한 번호('새 번호로 더하기'·'목록에 없는 부위 넣기')를 이제 어느 견적 줄도 쓰지 않으면 지운다
 * (대표 2026-12-03 "부위 번호 변경 적용하여 해당 번호가 없어졌는데 차량 이미지에 여전히 남아있다").
 * 진단에서 찍은 번호와 사진이 붙은 번호는 그대로 둔다. 마이그레이션 0088과 같은 규칙
 */
export async function pruneEstimateDamages(db: Db, roId: string, actorId: string | null, docNo: string) {
  const fromEst = await db
    .select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart })
    .from(roDamage)
    .where(and(eq(roDamage.repairOrderId, roId), or(like(roDamage.methodReason, "견적에서 더%"), like(roDamage.note, "견적 %에서 더한%"))));
  if (!fromEst.length) return [];
  const ids = fromEst.map((d) => d.id);
  const [used, shot] = await Promise.all([
    // 무효(void)가 된 지난 차수의 줄은 세지 않는다: 변경 견적에서 줄을 다른 번호로 옮기면 지난 차수 줄만 남아 번호가 지워지지 않았다(대표 2026-12-19 51보2293 '추1은 지워야지')
    db
      .select({ id: estimateLine.damageId })
      .from(estimateLine)
      .innerJoin(estimate, eq(estimate.id, estimateLine.estimateId))
      .where(and(inArray(estimateLine.damageId, ids), ne(estimate.status, "void"))),
    db.select({ id: roPhoto.damageId }).from(roPhoto).where(inArray(roPhoto.damageId, ids)),
  ]);
  const keep = new Set([...used, ...shot].map((x) => x.id));
  const gone = fromEst.filter((d) => !keep.has(d.id));
  if (!gone.length) return [];
  // 지난 차수 줄이 지운 번호를 가리키지 않게 '번호 없음'으로 둔다(금액·이름은 그대로)
  await db.update(estimateLine).set({ damageId: null }).where(inArray(estimateLine.damageId, gone.map((d) => d.id)));
  await db.delete(roDamage).where(inArray(roDamage.id, gone.map((d) => d.id)));
  await writeAudit(db, { actorId, action: "estimate.damage_prune", entityType: "estimate", entityId: docNo, after: { removed: gone.map((d) => `${d.seq}번 ${partName(d.part, d.subPart)}`) } });
  return gone.map((d) => d.seq);
}

/**
 * 견적 줄의 번호(진단 줄)만 옮긴다(대표 2026-12-03 "기존에 잘못된 것도 바로잡을 수 있게").
 * 금액·이름·승인은 그대로라 승인·발급한 견적도 새 차수 없이 고친다(보관된 견적은 안 됨). 감사 기록에 전후 번호를 남긴다.
 */
export async function moveLineDamage(db: Db, actor: Actor, estimateId: string, lineId: string, damageId: string | null) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  if (e.status === "void") throw new EstimateError("보관된 견적은 고칠 수 없습니다. 지금 차수에서 고치세요");
  const [l] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  if (!l) throw new EstimateError("없는 항목입니다");
  const to = await damageOfRo(db, e.repairOrderId, damageId);
  if (to === l.damageId) return;
  const seqOf = async (id: string | null) => (id ? ((await db.select({ seq: roDamage.seq }).from(roDamage).where(eq(roDamage.id, id)))[0]?.seq ?? null) : null);
  const from = await seqOf(l.damageId);
  await db.update(estimateLine).set({ damageId: to }).where(eq(estimateLine.id, lineId));
  await resequence(db, estimateId);
  await syncWorks(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.line_move", entityType: "estimate", entityId: e.docNo, before: { name: l.name, no: from }, after: { name: l.name, no: await seqOf(to) } });
  return { removed: await pruneEstimateDamages(db, e.repairOrderId, actor.id, e.docNo) };
}

/**
 * 견적 화면에서 손상 부위(진단 번호)를 새로 더하고 그 줄을 옮긴다(대표 2026-12-03 "손상부위를 추가수정할 수는 없는가?").
 * 진단을 다시 열지 않고 번호만 더한다. 견적 줄·금액·승인은 그대로라 승인·발급한 견적도 새 차수 없이 된다.
 * 수리 방법은 그 줄 구분에서 정한다(탈부착 → 탈부착, 도장 → 도장만, 부분 도장 → 부분 도장, 부품 → 교환, 그 밖 → 부분 판금).
 */
export async function addDamageForLine(db: Db, actor: Actor, estimateId: string, lineId: string, part: string, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  if (e.status === "void") throw new EstimateError("보관된 견적은 고칠 수 없습니다. 지금 차수에서 고치세요");
  if (!BODY_PARTS.some((b) => b.id === part)) throw new EstimateError("더할 부위를 골라 주세요");
  const [l] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  if (!l) throw new EstimateError("없는 항목입니다");
  const ds = await db.select({ seq: roDamage.seq }).from(roDamage).where(eq(roDamage.repairOrderId, e.repairOrderId));
  const seq = Math.max(0, ...ds.map((d) => d.seq)) + 1;
  const m = methodForLine(l.category);
  const [d] = await db
    .insert(roDamage)
    .values({ repairOrderId: e.repairOrderId, seq, part, view: viewsOf(part)[0] ?? null, cells: [], kind: "O", paintLayer: "none", method: m.method, suggested: m.method, methodReason: `견적에서 더함('${l.name}')`, paintScope: m.paintScope, note: `견적 ${e.docNo}에서 더한 부위`, updatedAt: now })
    .returning({ id: roDamage.id });
  await db.update(estimateLine).set({ damageId: d.id }).where(eq(estimateLine.id, lineId));
  await resequence(db, estimateId);
  await syncWorks(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.damage_add", entityType: "estimate", entityId: e.docNo, after: { no: seq, part: partName(part, null), line: l.name } });
  return { seq };
}

/**
 * 목록에 없는 부위 넣기(임시 부위, 대표 2026-12-03 "견적 쓰다가 막히면 바로 처리해야").
 * 이름·가장 가까운 큰 부위(그림에서 누른 면·칸)·공임을 한 번에 받아 진단 번호(큰 부위 + 세부 부위 = 새 이름)와 견적 줄을 같이 만든다.
 * 부위 뜻(id)은 새로 생기지 않아 차 그림·승인·작업자용 견적표·테크베이 읽기가 그 큰 부위 기준으로 그대로 맞는다.
 * 세부 부위 목록에 없던 이름이 처음 쓰이면 대표·공장장에게 알린다(설정 › 차 부위 '새로 적은 부위'에서 정리).
 */
export async function addNewPartLine(db: Db, actor: Actor, estimateId: string, p: { name: string; part: string; view: string; cells: number[]; /** 다른 부위 낱말이 들어 있어도 그대로 넣기 */ force?: boolean }, line: LineInput, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  mustDraft(e);
  const name = cleanNewName(p.name);
  const bad = newPartProblem(p.part, name);
  if (bad && (!bad.soft || !p.force)) throw new EstimateError(bad.msg);
  if (!isLineCategory(line.category)) throw new EstimateError("항목 구분을 골라 주세요");
  const first = await isFirstUse(db, p.part, name);
  const view = isView(p.view) && viewsOf(p.part).includes(p.view) ? p.view : null;
  const ds = await db.select({ seq: roDamage.seq }).from(roDamage).where(eq(roDamage.repairOrderId, e.repairOrderId));
  const seq = Math.max(0, ...ds.map((d) => d.seq)) + 1;
  const m = methodForLine(line.category);
  const label = partName(p.part, name);
  const [d] = await db
    .insert(roDamage)
    .values({ repairOrderId: e.repairOrderId, seq, part: p.part, view, cells: view ? cleanCells(p.cells) : [], subPart: name, kind: "O", paintLayer: "none", method: m.method, suggested: m.method, methodReason: `견적에서 더한 임시 부위('${label}')`, paintScope: m.paintScope, note: `견적 ${e.docNo}에서 더한 임시 부위`, createdBy: actor.id, updatedAt: now })
    .returning({ id: roDamage.id });
  await saveLine(db, actor, estimateId, { ...line, id: undefined, name: line.name.trim() || `${label} ${LINE_CATEGORIES[line.category]}`, damageId: d.id }, now);
  await resequence(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.new_part", entityType: "estimate", entityId: e.docNo, after: { no: seq, part: label, first } });
  if (first) await notifyNewPart(db, label, e.docNo);
  return { seq, label, first };
}

async function notifyNewPart(db: Db, label: string, docNo: string) {
  const title = `새 부위 '${label}'${josa(label, "이")} 견적 ${docNo}에 쓰였습니다. 설정 › 차 부위에서 세부 부위로 올리거나 합쳐 주세요`;
  const key = `new-part-${label}`;
  for (const role of ["owner", "plant_manager"] as const) await notifyRole(db, role, title, key, "/settings/body-parts#new-parts");
}

/**
 * 공임 줄 → 부품 줄(대표 2026-12-04 "공임 줄에 부품항목이 잘못 들어갈 경우" → '부품 줄로 바꾸기').
 * 같은 자리(번호·순서·부담)를 지키고 고른 등록 품목을 붙인다. 적어 둔 공임 금액이 있으면 그 값을 부품 단가로, 없으면 품목 단가
 */
export async function lineToPart(db: Db, actor: Actor, estimateId: string, lineId: string, itemId: string, now = new Date()) {
  const [l] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  if (!l) throw new EstimateError("없는 항목입니다");
  if (l.category === "part") return;
  if (!itemId) throw new EstimateError("바꿀 등록 품목을 골라 주세요");
  // 품목에 부품 코드가 있으면 그 값, 없으면 신품(A)으로 두고 화면에서 확인하게 한다. 단가는 품목 매입가(이윤율)에서
  await saveLine(db, actor, estimateId, { id: l.id, payer: l.payer, category: "part", name: l.name, partCode: "A", partNo: "", qty: 1, unitWon: 0, unitVat: "excluded", laborMinutes: 0, laborWon: null, note: l.note ?? "", stockItemId: itemId }, now);
  const e = await estRow(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.line_to_part", entityType: "estimate", entityId: e.docNo, before: { name: l.name, category: l.category, labor: l.laborWon }, after: { item: itemId } });
}

/**
 * 판금 단계 고르기(대표 2026-12-09, 테크베이 판금 가이드라인): 견적 판금 줄에서 단계를 고르면 그 진단 줄의 판금 줄 금액이 단계표 금액으로 바뀐다.
 * 단계(경·중·심)는 진단 줄에 둬 다시 계산·변경 견적에도 남는다. 심은 정한 금액(범위 안), 비우면 가장 낮은 금액. 보증 줄은 원래 금액만 바꾼다.
 */
export async function setSheetGrade(db: Db, actor: Actor, estimateId: string, lineId: string, grade: string, won: number | null) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  mustDraft(e);
  const [l] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  if (!l || !l.damageId || !l.laborCode?.startsWith("SHT-")) throw new EstimateError("판금 줄에서만 판금 단계를 고릅니다");
  const rc = await ratesForEstimate(db, e);
  const g = rc.partner?.sheet;
  if (!g) throw new EstimateError("판금 단계는 테크베이 견적에서만 씁니다");
  if (!isGradeKey(grade)) throw new EstimateError("판금 단계를 골라 주세요");
  const tier = tierOf(g, grade)!;
  if (tier.maxWon != null && won != null && (won < tier.won || won > tier.maxWon)) throw new EstimateError(`${tier.name}${josa(tier.name, "은")} ${tier.won.toLocaleString("ko-KR")}~${tier.maxWon.toLocaleString("ko-KR")}원 사이로 적어 주세요`);
  const [d] = await db.select().from(roDamage).where(eq(roDamage.id, l.damageId));
  if (!d) throw new EstimateError("판금 줄의 진단 번호를 찾을 수 없습니다");
  const sheetWon = tier.maxWon != null ? won : null;
  await db.update(roDamage).set({ sheetGrade: grade, sheetWon, updatedAt: new Date() }).where(eq(roDamage.id, d.id));
  const next = sheetWonOf(g, { sheetGrade: grade, sheetWon }).won;
  const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, estimateId), eq(estimateLine.damageId, d.id)));
  for (const x of lines.filter((x) => x.laborCode?.startsWith("SHT-")))
    await db.update(estimateLine).set(x.warrantyWon != null ? { warrantyWon: next } : { laborWon: next, laborMinutes: 0 }).where(eq(estimateLine.id, x.id));
  await recalc(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.sheet_grade", entityType: "estimate", entityId: e.docNo, before: { grade: d.sheetGrade, won: l.laborWon }, after: { grade, won: next } });
  return { tier, won: next };
}

export async function removeLine(db: Db, actor: Actor, estimateId: string, lineId: string) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  mustDraft(e);
  await db.delete(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  await recalc(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: "estimate.line_remove", entityType: "estimate", entityId: e.docNo });
  await pruneEstimateDamages(db, e.repairOrderId, actor.id, e.docNo);
}

/** 검토 요청: 빠진 것이 없어야 하고, 전결(부록 B 견적 승인)으로 검토자 역할을 정해 알린다 */
export async function submitEstimate(db: Db, actor: Actor, id: string, now = new Date(), fast?: "techbay") {
  mustWrite(actor);
  const e = await estRow(db, id);
  mustDraft(e);
  const b = await revisionBase(db, e);
  if (b && (b.status === "accepted" || b.status === "partial") && (await sameAsBase(db, e, b)))
    throw new EstimateError(`${e.docNo}${josa(e.docNo, "은")} 고객이 승인한 ${b.docNo}(${b.rev}차)와 달라진 것이 없습니다. 고칠 것이 없으면 '고치기 취소'를 누르세요(${b.rev}차대로 작업)`);
  const g = await getEstimate(db, id);
  const dmg = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, e.repairOrderId));
  // 부품 같은 공임 줄(line-kind)은 알림만 하고 막지 않는다(대표 2026-12-04 "입력 도움은 도움이지 작업진행을 막아서는 안된다")
  const issues = [...estimateIssues(g.lines, { registeredOn: g.vehicle.registeredOn, mileage: g.ro.mileage }), ...lineDamageIssues(g.lines, dmg)];
  if (issues.length) throw new EstimateError(issues.map((i) => i.msg).join(" / "));
  // 테크베이 차 요청 ↔ 진단 번호 ↔ 견적 줄 빠진 고리: 설정 '막기'를 켜면 검토 요청을 막는다(대표 2026-12-19 처음 끔, 알림은 아래에서)
  const blocked = await linkBlockIssues(db, e.repairOrderId);
  if (blocked.length) throw new EstimateError(`요청 항목 잇기 확인 ${blocked.length}건(설정 › 테크베이 › 번호 잇기 '막기'): ${blocked.map((i) => i.msg).join(" / ")}`);
  // 간소화 '테크베이 주문 한 번에 견적'(simple.techbay_fast, 대표 2026-12-03): 업체 주문은 항목·단가가 정해져 있어 내부 검토 없이 발급
  if (fast) {
    await db.update(estimate).set({ status: "approved", reviewedBy: null, reviewedAt: now, updatedAt: now }).where(eq(estimate.id, id));
    await writeAudit(db, { actorId: actor.id, action: "estimate.techbay_fast", entityType: "estimate", entityId: e.docNo, after: { total: e.totalWon } });
    await notifyLinkIssues(db, e.repairOrderId, e.docNo, "estimate", now);
    return null;
  }
  // 간소화 '소액 견적 내부 검토 생략'(simple.estimate_small): 기준 이하면 검토 없이 바로 발급할 수 있게(STD-03 3절·부록 B)
  const pol = await loadPolicy(db, seoulDate(now));
  if (pol["simple.estimate_small"] === 1 && e.totalWon <= pol["estimate.small_won"]) {
    await db.update(estimate).set({ status: "approved", reviewedBy: null, reviewedAt: now, updatedAt: now }).where(eq(estimate.id, id));
    await writeAudit(db, { actorId: actor.id, action: "estimate.small_skip", entityType: "estimate", entityId: e.docNo, after: { total: e.totalWon, limit: pol["estimate.small_won"] } });
    await notifyLinkIssues(db, e.repairOrderId, e.docNo, "estimate", now);
    return null;
  }
  const role = await resolveApprover(db, "estimate", e.totalWon, actor.roles, seoulDate(now));
  // 간소화 '결재권자 본인 건 바로 승인'(simple.self_approve): 검토자가 올린 사람 자신(대표)이면 올리는 순간 검토 끝
  if (pol["simple.self_approve"] === 1 && (actor.roles.includes(role) || actor.roles.includes("owner"))) {
    await db.update(estimate).set({ status: "approved", reviewedBy: actor.id, reviewedAt: now, updatedAt: now }).where(eq(estimate.id, id));
    await writeAudit(db, { actorId: actor.id, action: "estimate.self_review", entityType: "estimate", entityId: e.docNo, after: { total: e.totalWon, reviewer: role } });
    await notifyLinkIssues(db, e.repairOrderId, e.docNo, "estimate", now);
    return "self" as const;
  }
  await db.update(estimate).set({ status: "review", updatedAt: now }).where(eq(estimate.id, id));
  await writeAudit(db, { actorId: actor.id, action: "estimate.submit", entityType: "estimate", entityId: e.docNo, after: { total: e.totalWon, reviewer: role } });
  await notifyRole(db, role, `견적 검토: ${e.docNo} ${e.totalWon.toLocaleString("ko-KR")}원`, `est-review-${e.docNo}-${now.getTime()}`, `/repairs/${e.repairOrderId}/estimate/${id}`);
  await notifyLinkIssues(db, e.repairOrderId, e.docNo, "estimate", now);
  return role;
}

/** 검토: 승인하면 발급할 수 있고, 되돌리면 작성 중으로 */
export async function reviewEstimate(db: Db, actor: Actor, id: string, ok: boolean, note: string, now = new Date()) {
  const e = await estRow(db, id);
  if (e.status !== "review") throw new EstimateError("검토 요청된 견적이 아닙니다");
  const role = await resolveApprover(db, "estimate", e.totalWon, e.createdBy ? await rolesOf(db, e.createdBy) : [], seoulDate(now));
  if (!actor.roles.includes(role) && !actor.roles.includes("owner")) throw new EstimateError(`이 견적(${e.totalWon.toLocaleString("ko-KR")}원)은 ${ROLE_LABEL[role]}${josa(ROLE_LABEL[role], "이")} 검토합니다(전결 규정)`);
  if (!ok && !note.trim()) throw new EstimateError("되돌리는 이유를 적어 주세요");
  await db.update(estimate).set({ status: ok ? "approved" : "draft", reviewedBy: ok ? actor.id : null, reviewedAt: ok ? now : null, note: ok ? e.note : [e.note, `검토 의견: ${note.trim()}`].filter(Boolean).join("\n"), updatedAt: now }).where(eq(estimate.id, id));
  await writeAudit(db, { actorId: actor.id, action: ok ? "estimate.approve" : "estimate.return", entityType: "estimate", entityId: e.docNo, after: { note: note.trim() || null } });
  if (!ok) await notifyRole(db, "advisor", `견적 되돌림: ${e.docNo} — ${note.trim()}`, `est-return-${e.docNo}-${now.getTime()}`, `/repairs/${e.repairOrderId}/estimate/${id}`);
}

/** 발급: 법정 서식의 차량·사업자 칸을 이때 값으로 고정하고 유효기간을 정한다 */
export async function issueEstimate(db: Db, actor: Actor, id: string, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, id);
  if (e.status !== "approved") throw new EstimateError("검토가 끝난 견적만 발급합니다");
  // 지점 수리 건이면 그 지점의 상호·등록번호·주소가 찍힌다(빈 칸은 본점 값)
  const [ro] = await db.select({ b: repairOrder.branchId }).from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const shop = await branchShopInfo(db, ro?.b);
  const missing = shopMissing(shop);
  if (missing.length) throw new EstimateError(`설정 › 사업장 정보에 ${missing.join("·")}${josa(missing.join("·"), "이")} 비어 있어 법정 견적서를 발급할 수 없습니다`);
  const g = await getEstimate(db, id);
  const today = seoulDate(now);
  const policy = await loadPolicy(db, today);
  const snapshot = {
    owner: g.customer.name,
    plateNo: g.vehicle.plateNo,
    carName: carText(g.vehicle),
    mileage: g.ro.mileage,
    registeredOn: g.vehicle.registeredOn,
    vin: g.vehicle.vin,
    shop,
    writer: g.writer,
    // 발급 순간의 작성자 서명·직인(shop.sealPath)을 고정한다
    writerSign: await userSignature(db, e.createdBy),
  };
  // 같은 수리 건에서 앞서 보낸 뒤 답이 없던 견적은 이 차수로 바뀐다(고객 화면 링크도 닫힘)
  await db.update(estimate).set({ status: "void", updatedAt: now }).where(and(eq(estimate.repairOrderId, e.repairOrderId), eq(estimate.status, "sent"), ne(estimate.id, id)));
  await db.update(estimate).set({ status: "sent", issuedOn: today, validUntil: addDays(today, policy["estimate.valid_days"]), snapshot, updatedAt: now }).where(eq(estimate.id, id));
  await writeAudit(db, { actorId: actor.id, action: "estimate.issue", entityType: "estimate", entityId: e.docNo, after: { total: e.totalWon } });
  // 차종별 배운 줄(대표 2026-12-24): 손으로 더한 탈부착 줄을 배우고, 넣은 배운 줄을 지웠으면 센다. 실패해도 발급은 그대로
  try {
    await learnFromEstimate(db, e, await autoWant(db, e, now), now);
  } catch {
    // 배우기는 돕는 일
  }
}

// ── 이전 단계로 가서 고치기(대표 요청 2026-12-01)
// 고객이 승인하기 전(수리 건이 '견적 대기')이면 어느 상태의 견적이든 고칠 수 있다.
//  · 작성 중: 그대로 고친다.
//  · 검토 요청·검토 끝(고객에게 아직 안 보냄): 작성 중으로 되돌린다. 고친 뒤 다시 검토 → 발급.
//  · 고객에게 보냄·승인 안 함·유효기간 지남: 보낸 견적은 고치지 않고(법정 서식 발급분 보관) 새 차수로 베껴 고친다.
//    보냈는데 답이 없던 견적은 바로 폐기해 고객 승인 링크를 닫는다(옛 견적으로 승인하는 일 막기). 새 차수를 발급해 다시 승인을 받는다.
//  · 고객 승인(전체·일부) 뒤(작업 단계): 승인한 견적은 그대로 두고(지금 작업의 근거) 새 차수로 베껴 고친다(변경 견적).
//    수리 건은 '견적·승인'으로 돌아가고, 이미 승인한 공정은 계속할 수 있다. 새 차수를 발급해 고객이 다시 승인하면
//    앞 승인 견적은 폐기(새 차수로 바뀜)되고 작업 지시서·발주가 새 차수에 이어진다. 고객이 새 차수를 거절하면 앞 승인대로 작업.
//  · 검사 시작 뒤(검사·출고 대기·출고): 고치지 못한다(재작업은 검사에서).
export type ReviseMode = "draft" | "reopen" | "newRev";

async function reopenOrCopy(db: Db, actorId: string, e: typeof estimate.$inferSelect, now: Date): Promise<{ id: string; docNo: string; mode: ReviseMode }> {
  if (e.status === "draft") return { id: e.id, docNo: e.docNo, mode: "draft" };
  if (e.status === "review" || e.status === "approved") {
    await db.update(estimate).set({ status: "draft", reviewedBy: null, reviewedAt: null, updatedAt: now }).where(eq(estimate.id, e.id));
    await writeAudit(db, { actorId, action: "estimate.reopen", entityType: "estimate", entityId: e.docNo, before: { status: e.status, reviewedBy: e.reviewedBy } });
    return { id: e.id, docNo: e.docNo, mode: "reopen" };
  }
  // 이미 쓰는 중인 다음 차수가 있으면 그것을 고친다
  const [open] = await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(and(eq(estimate.repairOrderId, e.repairOrderId), eq(estimate.status, "draft")));
  if (open) return { id: open.id, docNo: open.docNo, mode: "draft" };
  const [r] = await db.select({ branchId: repairOrder.branchId }).from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const prev = await db.select({ rev: estimate.rev }).from(estimate).where(eq(estimate.repairOrderId, e.repairOrderId)).orderBy(desc(estimate.rev)).limit(1);
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id)).orderBy(asc(estimateLine.seq));
  return db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "ES", now, r?.branchId);
    const [n] = await tx
      .insert(estimate)
      .values({ docNo, repairOrderId: e.repairOrderId, rev: (prev[0]?.rev ?? e.rev) + 1, kind: e.kind, paintGrade: e.paintGrade, dueDate: e.dueDate, note: e.note, createdBy: actorId, rateLabel: e.rateLabel, rateCustomerId: e.rateCustomerId, rateOn: e.rateOn, origin: e.origin, createdAt: now, updatedAt: now })
      .returning({ id: estimate.id });
    if (lines.length)
      await tx.insert(estimateLine).values(
        lines.map((l) => ({ estimateId: n.id, seq: l.seq, payer: l.payer, category: l.category, damageId: l.damageId, laborCode: l.laborCode, name: l.name, partCode: l.partCode, partNo: l.partNo, stockItemId: l.stockItemId, qty: l.qty, unitWon: l.unitWon, laborMinutes: l.laborMinutes, laborWon: l.laborWon, note: l.note, fromLineId: l.fromLineId ?? l.id, subNo: l.subNo, warrantyWon: l.warrantyWon, supplierId: l.supplierId })),
      );
    await recalc(tx, n.id);
    if (e.status === "sent") await tx.update(estimate).set({ status: "void", updatedAt: now }).where(eq(estimate.id, e.id));
    // 승인한 견적을 고치면 수리 건은 다시 '견적·승인'(변경 견적 승인 대기)
    const changeOrder = e.status === "accepted" || e.status === "partial";
    if (changeOrder) await tx.update(repairOrder).set({ status: "estimating", updatedAt: now }).where(and(eq(repairOrder.id, e.repairOrderId), eq(repairOrder.status, "working")));
    await writeAudit(tx, { actorId, action: changeOrder ? "estimate.change_order" : "estimate.revise", entityType: "estimate", entityId: docNo, before: { from: e.docNo, status: e.status, total: e.totalWon }, after: { voided: e.status === "sent" } });
    return { id: n.id, docNo, mode: "newRev" as const };
  });
}

/** 견적 고치기 단추. 고칠 수 있는 견적(같은 것 또는 새 차수)을 돌려준다 */
export async function reviseEstimate(db: Db, actor: Actor, id: string, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, id);
  const [r] = await db.select({ status: repairOrder.status, docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  if (r?.status !== "estimating" && r?.status !== "working")
    throw new EstimateError(
      r?.status === "checked" || r?.status === "intake"
        ? `수리 건 ${r.docNo}${josa(r.docNo, "이")} ${r.status === "checked" ? "진단" : "입고 점검"}${josa(r.status === "checked" ? "진단" : "입고 점검", "을")} 고치는 중이라, 마치고 진단을 다시 확인하면 견적이 그에 맞춰집니다`
        : `수리 건 ${r?.docNo ?? ""}${josa(r?.docNo ?? "", "이")} 검사를 시작한 뒤라 견적을 고칠 수 없습니다. 고칠 곳은 최종 검사에서 재작업으로 돌립니다`,
    );
  // 작업 단계에서는 승인한 견적(가장 최근)만 고친다(변경 견적)
  if (r.status === "working" && e.status !== "accepted" && e.status !== "partial") {
    const [cur] = await listEstimates(db, e.repairOrderId);
    if (cur && cur.id !== e.id) return reopenOrCopy(db, actor.id, cur, now);
  }
  return reopenOrCopy(db, actor.id, e, now);
}

// ── 바꾼 것 없는 새 차수 지우기(대표 2026-12-02 "견적 고치기를 눌렀더라도 변경이 없다면 2차를 만들지 않아야 한다")
// '견적 고치기'를 누르면 고칠 자리로 새 차수(작성 중)를 베껴 두는데, 아무것도 안 바꾸고 나가면 그 차수는 남기지 않는다.
//  · 고객 승인 뒤 변경 견적(앞 차수 승인)인데 바꾼 것이 없으면 수리 건·견적 화면을 열 때 저절로 지우고 앞 승인대로 작업으로 돌아간다.
//  · 작성 중인 새 차수는 언제든 '고치기 취소'로 지울 수 있다(고친 내용도 버림). 보낸 견적에서 베낀 것이면 보낸 견적을 다시 살린다.
//  · 바꾼 것 없는 변경 견적은 검토 요청도 막는다(같은 견적을 고객에게 다시 승인받을 일 없음).

/** 새 차수(작성 중)를 베껴 온 앞 차수. 1차이거나 작성 중이 아니면 없음 */
async function revisionBase(db: Db, e: typeof estimate.$inferSelect) {
  if (e.status !== "draft" || e.rev < 2) return null;
  const [b] = await db
    .select()
    .from(estimate)
    .where(and(eq(estimate.repairOrderId, e.repairOrderId), ne(estimate.id, e.id), lt(estimate.rev, e.rev)))
    .orderBy(desc(estimate.rev))
    .limit(1);
  return b ?? null;
}

/** 견적 머리·줄이 앞 차수와 같은지(차례·번호·승인 표시는 보지 않음) */
async function sameAsBase(db: Db, e: typeof estimate.$inferSelect, b: typeof estimate.$inferSelect) {
  const head = (x: typeof estimate.$inferSelect) => [x.kind, x.paintGrade, x.dueDate ?? "", x.note ?? "", x.rateLabel ?? "", x.rateCustomerId ?? "", x.origin ?? ""].join("|");
  if (head(e) !== head(b) || e.totalWon !== b.totalWon) return false;
  const key = (l: typeof estimateLine.$inferSelect) =>
    JSON.stringify([l.payer, l.category, l.damageId, l.laborCode, l.name, l.partCode ?? "", l.partNo ?? "", l.stockItemId, l.qty, l.unitWon, l.laborMinutes, l.laborWon, l.note ?? "", l.warrantyWon ?? null]);
  const [a, c] = await Promise.all([db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id)), db.select().from(estimateLine).where(eq(estimateLine.estimateId, b.id))]);
  if (a.length !== c.length) return false;
  const x = a.map(key).sort();
  const y = c.map(key).sort();
  return x.every((k, i) => k === y[i]);
}

/** 견적 화면용: 작성 중 새 차수가 앞 차수와 어떤지 */
export async function revisionState(db: Db, id: string) {
  const e = await estRow(db, id);
  const b = await revisionBase(db, e);
  if (!b) return null;
  const changeOrder = b.status === "accepted" || b.status === "partial";
  // 변경 견적: 앞 승인 금액(승인한 줄만)보다 얼마나 늘었는지와 허용 비율(정책값)
  let overrun: ReturnType<typeof overrunOf> | null = null;
  if (changeOrder) {
    const [bl, el] = await Promise.all([db.select().from(estimateLine).where(eq(estimateLine.estimateId, b.id)), db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id))]);
    overrun = overrunOf(totals(bl, true).total, totals(el).total, (await loadPolicy(db, seoulDate()))["estimate.overrun_pct"]);
  }
  return { base: { id: b.id, docNo: b.docNo, rev: b.rev, status: b.status }, unchanged: await sameAsBase(db, e, b), changeOrder, overrun };
}

async function dropRevision(db: Db, actorId: string, e: typeof estimate.$inferSelect, b: typeof estimate.$inferSelect, why: "cancel" | "unchanged", now: Date) {
  const [po] = await db.select({ id: purchaseOrder.id }).from(purchaseOrder).where(eq(purchaseOrder.estimateId, e.id)).limit(1);
  const [pl] = po
    ? [po]
    : await db.select({ id: purchaseLine.id }).from(purchaseLine).innerJoin(estimateLine, eq(estimateLine.id, purchaseLine.estimateLineId)).where(eq(estimateLine.estimateId, e.id)).limit(1);
  if (pl) throw new EstimateError(`${e.docNo}에 이어진 발주가 있어 지울 수 없습니다`);
  const changeOrder = b.status === "accepted" || b.status === "partial";
  // 보낸 견적에서 베꼈다면(베낄 때 폐기) 다시 보낸 상태로 살린다(고객 승인 링크도 다시 열림)
  const revive = b.status === "void" && !!b.issuedOn && !b.approvedAt;
  let resumed: "working" | "inspecting" | null = null;
  await db.transaction(async (tx) => {
    await tx.delete(estimateLine).where(eq(estimateLine.estimateId, e.id));
    await tx.delete(estimate).where(eq(estimate.id, e.id));
    if (revive) await tx.update(estimate).set({ status: "sent", updatedAt: now }).where(eq(estimate.id, b.id));
    if (changeOrder) {
      const [r] = await tx.select({ status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
      if (r?.status === "estimating") {
        const wos = await tx.select({ status: workOrder.status }).from(workOrder).where(eq(workOrder.repairOrderId, e.repairOrderId));
        resumed = wos.length > 0 && wos.every((w) => w.status === "done") ? "inspecting" : "working";
        await tx.update(repairOrder).set({ status: resumed, updatedAt: now }).where(eq(repairOrder.id, e.repairOrderId));
      }
    }
    await writeAudit(tx, { actorId, action: "estimate.discard", entityType: "estimate", entityId: e.docNo, before: { rev: e.rev, total: e.totalWon, base: b.docNo, baseStatus: b.status }, after: { why, revived: revive, roStatus: resumed } });
  });
  // 지운 차수의 줄로 맞춘 작업을 앞 차수 줄대로 되돌린다
  await syncWorksRo(db, e.repairOrderId);
  return { docNo: e.docNo, base: { id: b.id, docNo: b.docNo, rev: b.rev }, revived: revive, resumed };
}

/** '고치기 취소': 작성 중인 새 차수를 지우고 앞 차수로 돌아간다(고친 내용도 버림) */
export async function discardRevision(db: Db, actor: Actor, id: string, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, id);
  if (e.status !== "draft") throw new EstimateError(`${e.docNo}${josa(e.docNo, "은")} 작성 중이 아니라 고치기를 취소할 수 없습니다`);
  const b = await revisionBase(db, e);
  if (!b) throw new EstimateError(`${e.docNo}${josa(e.docNo, "은")} 첫 견적이라 고치기 취소가 없습니다`);
  return dropRevision(db, actor.id, e, b, "cancel", now);
}

/**
 * 수리 건·견적 화면을 열 때: 바꾼 것 없는 변경 견적(앞 차수 고객 승인)을 지우고 앞 승인대로 돌아간다.
 * 다른 사람이 막 '견적 고치기'를 눌러 고치려는 중일 수 있어, 만든 지(마지막으로 고친 지) 정책값만큼 지난 것만 지운다:
 * 만든 사람 본인 estimate.unchanged_keep_own_min(처음 2분), 다른 사람 estimate.unchanged_keep_min(처음 10분).
 * 본인도 기다리는 까닭(대표 2026-12-16 '없는 견적입니다'): 다른 탭·휴대폰의 수리 건 화면이 방금 만든 견적을 지워 열린 견적 화면이 오류가 났다
 */
export async function dropUnchangedRevisions(db: Db, viewerId: string, roId: string, opt: { keep?: string; now?: Date } = {}) {
  const now = opt.now ?? new Date();
  const drafts = await db.select().from(estimate).where(and(eq(estimate.repairOrderId, roId), eq(estimate.status, "draft")));
  const out: Awaited<ReturnType<typeof dropRevision>>[] = [];
  if (!drafts.some((e) => e.id !== opt.keep)) return out;
  const policy = await loadPolicy(db, seoulDate(now));
  for (const e of drafts) {
    if (e.id === opt.keep) continue;
    const waitMin = e.createdBy === viewerId ? policy["estimate.unchanged_keep_own_min"] : policy["estimate.unchanged_keep_min"];
    if (now.getTime() - e.updatedAt.getTime() < waitMin * 60_000) continue;
    const b = await revisionBase(db, e);
    if (!b || (b.status !== "accepted" && b.status !== "partial")) continue;
    if (!(await sameAsBase(db, e, b))) continue;
    out.push(await dropRevision(db, viewerId, e, b, "unchanged", now));
  }
  return out;
}

/**
 * 진단을 고쳐 다시 확인했을 때 견적을 진단에 맞춘다(대표 요청 2026-12-01). 달라진 것이 없으면 아무것도 안 한다.
 * 작성 중 견적은 그 자리에서, 검토 중·검토 끝은 작성 중으로 되돌려서, 보낸 견적은 새 차수로 베낀 뒤 맞춘다.
 */
export async function syncEstimateWithDiagnosis(db: Db, actorId: string, roId: string, now = new Date()) {
  const [latest] = await listEstimates(db, roId);
  if (!latest) return null;
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId));
  const [c] = await db.select({ partsPref: consultation.partsPref }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const rc = await ratesForEstimate(db, latest, now);
  const want = buildLines(damages, rc.t, latest.paintGrade as PaintGrade, latest.kind as EstimateKind, c?.partsPref, rc.partner, ...(await autoArgs(db, v?.model ?? null)));
  const ids = new Set(damages.map((d) => d.id));
  const before = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, latest.id));
  if (!Object.values(diagnosisDiff(before, want, ids)).some((x) => x.length)) {
    // 작업 중에 진단을 다시 열었다가 바꾼 것 없이 확인하면, 승인한 견적대로 작업으로 돌아간다
    if ((latest.status === "accepted" || latest.status === "partial") && r.status === "estimating") {
      const wos = await db.select({ status: workOrder.status }).from(workOrder).where(eq(workOrder.repairOrderId, roId));
      const allDone = wos.length > 0 && wos.every((w) => w.status === "done");
      await db.update(repairOrder).set({ status: allDone ? "inspecting" : "working", updatedAt: now }).where(eq(repairOrder.id, roId));
      return { resumed: true as const };
    }
    return null;
  }
  const target = await reopenOrCopy(db, actorId, latest, now);
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, target.id));
  const { remove, add } = diagnosisDiff(lines, want, ids);
  if (remove.length) await db.delete(estimateLine).where(inArray(estimateLine.id, remove.map((l) => l.id)));
  let seq = Math.max(0, ...lines.map((l) => l.seq));
  const addW = byMode(await withRecentParts(db, roId, damages, add, now), await warrantyPick(db, roId));
  if (addW.length) await db.insert(estimateLine).values(addW.map((l) => ({ ...l, estimateId: target.id, seq: ++seq })));
  await recalc(db, target.id);
  await writeAudit(db, { actorId, action: "estimate.sync_diagnosis", entityType: "estimate", entityId: target.docNo, after: { mode: target.mode, from: latest.docNo, removed: remove.map((l) => l.name), added: add.map((l) => l.name) } });
  await notifyRole(db, "advisor", `견적을 진단에 맞춤: ${target.docNo} (빼기 ${remove.length} · 더하기 ${add.length})`, `est-sync-${target.docNo}-${now.getTime()}`, `/repairs/${roId}/estimate/${target.id}`);
  return { ...target, resumed: false as const, from: latest.docNo, fromStatus: latest.status, removed: remove.length, added: add.length };
}

/**
 * 적용 단가로 다시 계산(작성 중 견적만). 수리 건에 지금 맞는 단가(업체 단가표가 새로 생겼거나 국산·수입을 바꾼 경우)로
 * 진단에서 나온 공임 줄을 다시 만든다. 부품 줄(단가)·손으로 넣은 줄은 그대로 두고, 업체 단가표 견적이면 기준표에서 고른 줄의 금액만 업체 단가로 바꾼다.
 * 단가표를 나중에 바꿔도 이 견적의 기준일(입고일) 단가는 그대로다(소급 없음, 대표 2026-12-01).
 */
export async function rerateEstimate(db: Db, actor: Actor, id: string, now = new Date(), origin?: string) {
  mustWrite(actor);
  const e = await estRow(db, id);
  mustDraft(e);
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const [c] = await db.select({ partsPref: consultation.partsPref }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, r.id)).orderBy(asc(roDamage.seq));
  const rc = await rateContext(db, r.id, now, origin ?? e.origin);
  const want = buildLines(damages, rc.t, e.paintGrade as PaintGrade, e.kind as EstimateKind, c?.partsPref, rc.partner, ...(await autoArgs(db, await modelOfRo(db, r.vehicleId)))).filter((l) => l.category !== "part");
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, id)).orderBy(asc(estimateLine.seq));
  const auto = lines.filter((l) => l.damageId && l.category !== "part" && l.laborCode);
  if (auto.length) await db.delete(estimateLine).where(inArray(estimateLine.id, auto.map((l) => l.id)));
  let seq = Math.max(0, ...lines.map((l) => l.seq));
  // 보증 줄은 다시 계산해도 보증으로 남는다(원래 금액만 새 단가로)
  const wasWarranty = new Set(auto.filter((l) => l.warrantyWon != null).map((l) => `${l.damageId}|${l.category}|${l.laborCode}`));
  const mode = await reworkModeOf(db, r.id);
  const wantW = want.map((l) => (mode === "all" || wasWarranty.has(`${l.damageId}|${l.category}|${l.laborCode}`) ? toWarranty(l) : l));
  if (wantW.length) await db.insert(estimateLine).values(wantW.map((l) => ({ ...l, estimateId: id, seq: ++seq })));
  if (rc.partner)
    for (const l of lines.filter((x) => !x.damageId && x.laborCode && x.category !== "part")) {
      const w = partnerWon(l.laborCode!, rc.partner);
      if (w == null) continue;
      if (l.warrantyWon != null) {
        if (w !== l.warrantyWon) await db.update(estimateLine).set({ warrantyWon: w, laborMinutes: 0 }).where(eq(estimateLine.id, l.id));
      } else if (w !== l.laborWon) await db.update(estimateLine).set({ laborWon: w, laborMinutes: 0 }).where(eq(estimateLine.id, l.id));
    }
  await db.update(estimate).set({ ...rateFields(rc), updatedAt: now }).where(eq(estimate.id, id));
  const t = await recalc(db, id);
  await writeAudit(db, { actorId: actor.id, action: "estimate.rerate", entityType: "estimate", entityId: e.docNo, before: { rate: e.rateLabel, total: e.totalWon }, after: { rate: rc.label, total: t.total } });
  return { label: rc.label, total: t.total };
}

/**
 * 자동 견적과 다른 줄(대표 2026-12-07 "자동 견적과 다르게 추가되는 것이 있을 때 바로 규칙으로"). 작성 중 견적 화면용.
 * - extra: 손으로 더한 공임 줄(진단 번호가 붙고, 지금 진단·규칙으로 만들면 나오지 않는 줄) → '규칙으로 저장'
 * - missing: 견적 자동 규칙이 넣는 줄인데 이 견적에 없는 줄(지웠거나 규칙이 나중에 생김) → '다음부터 안 넣기'
 */
/** 지금 규칙(배운 줄 포함)으로 이 견적을 다시 만들면 나올 공임 줄(부품 줄 빼고) */
export async function autoWant(db: Db, e: { repairOrderId: string; paintGrade: string; kind: string; origin: string | null }, now = new Date()) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const [c] = await db.select({ partsPref: consultation.partsPref }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, r.id)).orderBy(asc(roDamage.seq));
  const rc = await rateContext(db, r.id, now, e.origin);
  return buildLines(damages, rc.t, e.paintGrade as PaintGrade, e.kind as EstimateKind, c?.partsPref, rc.partner, ...(await autoArgs(db, await modelOfRo(db, r.vehicleId)))).filter((l) => l.category !== "part");
}
/** 지난 발급 견적으로 차종별 배운 줄 처음 채우기(새 버전 뒤 한 번) */
export const learnedFill = (db: Db) => learnedFillTick(db, (e) => autoWant(db, e));

export async function autoLineDiff(db: Db, e: { id: string; repairOrderId: string; paintGrade: string; kind: string; origin: string | null }, now = new Date()) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const [c] = await db.select({ partsPref: consultation.partsPref }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, r.id)).orderBy(asc(roDamage.seq));
  const rc = await rateContext(db, r.id, now, e.origin);
  const [rules, calc, pairOnce, cats, model, builtin] = await autoArgs(db, await modelOfRo(db, r.vehicleId));
  const build = (rs: DetachRule[]) => buildLines(damages, rc.t, e.paintGrade as PaintGrade, e.kind as EstimateKind, c?.partsPref, rc.partner, rs, calc, pairOnce, cats, model, builtin).filter((l) => l.category !== "part");
  const key = (l: { damageId: string | null; laborCode: string | null; name: string }) => `${l.damageId}|${lineKeyOf(l)}`;
  // 같은 번호에 같은 이름 줄이면 공임 항목(코드)이 달라도 같은 줄로 본다(대표 2026-12-09: 규칙이 넣은 '앞범퍼 탈부착'을
  // ✎로 고치며 공임 항목이 바뀌자 '없음'과 '＋규칙으로'가 함께 떴다)
  const nameKey = (l: { damageId: string | null; name: string }) => `${l.damageId}|n:${l.name.replace(/\s+/g, "")}`;
  const want = build(rules);
  const wantKeys = new Set([...want.map(key), ...want.map(nameKey)]);
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, e.id));
  const haveKeys = new Set([...lines.map(key), ...lines.map(nameKey)]);
  const extra = lines.filter((l) => l.damageId && l.category !== "part" && !wantKeys.has(key(l)) && !wantKeys.has(nameKey(l))).map((l) => l.id);
  // 규칙 하나씩 빼고 만들어 보아, 그 규칙 때문에 생긴 줄을 찾는다
  const missing: { key: string; name: string; damageId: string; rules: { ruleId: string; target: string }[] }[] = [];
  const gone = want.filter((l) => l.damageId && !haveKeys.has(key(l)) && !haveKeys.has(nameKey(l)));
  if (gone.length)
    for (const rule of rules.filter((x) => x.on && !x.learn)) {
      const without = new Set(build(rules.filter((x) => x.id !== rule.id)).map(key));
      for (const l of gone) {
        if (without.has(key(l))) continue;
        const target = l.laborCode && /^(RI|RR)-/.test(l.laborCode) && !(rule.items ?? []).some((i) => lineKeyOf({ laborCode: i.code, name: i.name }) === lineKeyOf(l))
          ? `p:${rule.detach.find((p) => l.name.startsWith(partName(p, null).replace(/^(운전석|조수석)\s*/, "")) || l.name.startsWith(partName(p, null))) ?? ""}`
          : `i:${lineKeyOf(l)}`;
        if (target === "p:") continue;
        const m = missing.find((x) => x.key === key(l)) ?? (missing.push({ key: key(l), name: l.name, damageId: l.damageId!, rules: [] }), missing[missing.length - 1]);
        m.rules.push({ ruleId: rule.id, target });
      }
    }
  return { extra, missing, rate: rc.partner ? { id: rc.partner.customerId, name: rc.partner.name } : null };
}

/** 견적 화면용: 지금 수리 건에 맞는 단가가 이 견적을 만든 단가와 다르면(업체 단가표가 새로 생김 등) 알려 준다 */
export async function rerateHint(db: Db, e: { repairOrderId: string; rateCustomerId: string | null; origin: string | null }, now = new Date()) {
  const rc = await rateContext(db, e.repairOrderId, now, e.origin);
  const differs = (rc.partner?.customerId ?? null) !== (e.rateCustomerId ?? null);
  return { differs, label: rc.label, originGuessed: !!rc.originGuessed };
}

export async function getEstimate(db: Db, id: string) {
  const e = await estRow(db, id);
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
  const [[v], [cu], lines, [w], [rv]] = await Promise.all([
    db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId)),
    db.select({ id: customer.id, name: customer.name, kind: customer.kind }).from(customer).where(eq(customer.id, r.customerId)),
    db.select().from(estimateLine).where(eq(estimateLine.estimateId, id)).orderBy(asc(estimateLine.seq)),
    e.createdBy ? db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, e.createdBy)) : Promise.resolve([]),
    e.reviewedBy ? db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, e.reviewedBy)) : Promise.resolve([]),
  ]);
  return { ...e, ro: r, vehicle: v, customer: cu, lines, writer: w?.name ?? null, reviewer: rv?.name ?? null };
}

/** 보관된(폐기·새 차수로 바뀐) 차수까지 모두, 최근 차수부터 */
export const listAllEstimates = (db: Db, roId: string) => db.select().from(estimate).where(eq(estimate.repairOrderId, roId)).orderBy(desc(estimate.rev));

export const listEstimates = (db: Db, roId: string) => db.select().from(estimate).where(and(eq(estimate.repairOrderId, roId), ne(estimate.status, "void"))).orderBy(desc(estimate.rev));
/** 견적이 지워졌는지(주소의 견적 번호가 없음). 지워졌으면 그 수리 건의 지금 견적(없으면 null)을 돌려준다 */
export async function estimateGone(db: Db, roId: string, id: string) {
  const [e] = await db.select({ id: estimate.id }).from(estimate).where(eq(estimate.id, id));
  if (e) return null;
  const [to] = await listEstimates(db, roId);
  return { to: to ? { id: to.id, docNo: to.docNo } : null };
}

/** 내 할 일용: 견적이 없는 견적 대기 수리 건, 검토 요청, 작성 중 */
export async function estimateTodos(db: Db) {
  const ros = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.status, "estimating"));
  const out: { kind: "write" | "review" | "draft"; roId: string; id?: string; label: string; total: number; reviewer?: Role }[] = [];
  for (const r of ros) {
    const es = await db.select().from(estimate).where(and(eq(estimate.repairOrderId, r.id), ne(estimate.status, "void")));
    if (!es.length) out.push({ kind: "write", roId: r.id, label: r.docNo, total: 0 });
    for (const e of es) {
      if (e.status === "review") out.push({ kind: "review", roId: r.id, id: e.id, label: `${e.docNo}(${r.docNo})`, total: e.totalWon, reviewer: await resolveApprover(db, "estimate", e.totalWon, e.createdBy ? await rolesOf(db, e.createdBy) : []) });
      if (e.status === "draft") out.push({ kind: "draft", roId: r.id, id: e.id, label: `${e.docNo}(${r.docNo})`, total: e.totalWon });
    }
  }
  return out;
}

// ── 보증 재작업(대표 2026-12-07) ─────────────────────────────────────
/** 견적 줄 하나를 보증(0원)·유상으로 바꾼다. 작성 중 견적, 보증 재작업 수리 건만 */
export async function setLineWarranty(db: Db, actor: Actor, estimateId: string, lineId: string, on: boolean, now = new Date()) {
  mustWrite(actor);
  const e = await estRow(db, estimateId);
  mustDraft(e);
  if (!(await reworkModeOf(db, e.repairOrderId))) throw new EstimateError("보증 재작업 수리 건에서만 보증 줄로 바꿉니다(수리 건 화면 '보증 재작업'에서 먼저 정함)");
  const [l] = await db.select().from(estimateLine).where(and(eq(estimateLine.id, lineId), eq(estimateLine.estimateId, estimateId)));
  if (!l) throw new EstimateError("없는 항목입니다");
  if (on === (l.warrantyWon != null)) return;
  const v = on ? toWarranty(l) : fromWarranty(l);
  await db.update(estimateLine).set({ unitWon: v.unitWon, laborWon: v.laborWon, warrantyWon: v.warrantyWon }).where(eq(estimateLine.id, lineId));
  await recalc(db, estimateId);
  await writeAudit(db, { actorId: actor.id, action: on ? "estimate.line_warranty" : "estimate.line_paid", entityType: "estimate", entityId: e.docNo, after: { name: l.name, won: on ? v.warrantyWon : l.warrantyWon } });
  void now;
}

/**
 * 견적을 보증 재작업에 맞춘다(수리 건 화면 '견적을 보증으로 맞추기'). RO-2612-0044처럼 '기타 1원' 한 줄로 우회한 견적을 바로잡는다.
 * 작성 중이면 그 자리에서, 검토·발급·승인한 견적이면 새 차수(변경 견적)로 베껴서:
 *  · drop 에 고른 손으로 넣은 줄(진단 번호 없는 줄)을 지우고
 *  · 진단 줄(요청 줄)마다 빠진 견적 줄을 만들고(업체 단가표 금액)
 *  · 전부 보증이면 모든 줄을 0원(보증)으로, 일부 보증이면 새 줄만 유상으로 두고 직원이 줄마다 고른다.
 */
export async function reworkEstimate(db: Db, actor: Actor, roId: string, drop: string[] = [], now = new Date()) {
  mustWrite(actor);
  const mode = await reworkModeOf(db, roId);
  if (!mode) throw new EstimateError("먼저 '보증 재작업'을 정해 주세요");
  const [latest] = await listEstimates(db, roId);
  if (!latest) {
    const c = await createEstimate(db, actor, roId, now);
    const [e] = await db.select({ docNo: estimate.docNo }).from(estimate).where(eq(estimate.id, c.id));
    return { id: c.id, docNo: e?.docNo ?? "", added: 0, dropped: 0 };
  }
  const target = latest.status === "draft" ? { id: latest.id, docNo: latest.docNo } : await reviseEstimate(db, actor, latest.id, now);
  const t = await estRow(db, target.id);
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, t.id));
  // 화면은 줄 열쇠로 처음 줄 id(fromLineId ?? id)를 보낸다(새 차수로 베껴도 같은 열쇠)
  const gone = lines.filter((l) => !l.damageId && (drop.includes(l.id) || drop.includes(l.fromLineId ?? l.id)));
  if (gone.length) await db.delete(estimateLine).where(inArray(estimateLine.id, gone.map((l) => l.id)));
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [c] = await db.select({ partsPref: consultation.partsPref }).from(consultation).where(eq(consultation.id, r.consultationId));
  const damages = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const rc = await ratesForEstimate(db, t, now);
  const want = buildLines(damages, rc.t, t.paintGrade as PaintGrade, t.kind as EstimateKind, c?.partsPref, rc.partner, ...(await autoArgs(db, await modelOfRo(db, r.vehicleId))));
  const keep = lines.filter((l) => !gone.includes(l));
  const { add } = diagnosisDiff(keep, want, new Set(damages.map((d) => d.id)));
  let seq = Math.max(0, ...keep.map((l) => l.seq));
  const addW = byMode(await withRecentParts(db, roId, damages, add, now), await warrantyPick(db, roId));
  if (addW.length) await db.insert(estimateLine).values(addW.map((l) => ({ ...l, estimateId: t.id, seq: ++seq })));
  if (mode === "all")
    for (const l of keep.filter((x) => x.warrantyWon == null)) {
      const v = toWarranty(l);
      await db.update(estimateLine).set({ unitWon: v.unitWon, laborWon: v.laborWon, warrantyWon: v.warrantyWon }).where(eq(estimateLine.id, l.id));
    }
  await resequence(db, t.id, true);
  const tt = await recalc(db, t.id);
  await writeAudit(db, { actorId: actor.id, action: "estimate.rework", entityType: "estimate", entityId: t.docNo, before: { from: latest.docNo, total: latest.totalWon }, after: { mode, dropped: gone.map((l) => `${l.name} ${l.laborWon + l.qty * l.unitWon}`), added: add.map((l) => l.name), total: tt.total } });
  return { id: t.id, docNo: t.docNo, added: add.length, dropped: gone.length };
}

/**
 * 규칙으로 저장하기 전 지난 기록(대표 2026-12-07): 발급한 견적 가운데 그 부위를 그 작업으로 고친 번호가 몇 번이었고,
 * 그 번호에 이 줄이 몇 번 들어갔나. rate 를 주면 그 업체 단가표 견적만
 */
export async function ruleHistory(db: Db, q: { paint: string; when: string[]; key: string; rate?: string | null }) {
  // 그 번호의 경우는 할 작업 체크에서(함께 떼기 규칙과 같은 판단, 대표 2026-12-12), 작업이 없으면 예전 수리 방법
  const when = q.when.length ? q.when : ["partial", "paint", "replace"];
  const dmg = (await db.select({ id: roDamage.id, ro: roDamage.repairOrderId, method: roDamage.method, works: roDamage.works }).from(roDamage).where(eq(roDamage.part, q.paint))).filter((d) => when.includes(wayOfWorks(d.works, true)?.method ?? baseMethod(d.method)));
  if (!dmg.length) return { cases: 0, withLine: 0 };
  const roIds = [...new Set(dmg.map((d) => d.ro))];
  const ests = await db.select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev, rate: estimate.rateCustomerId }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), inArray(estimate.status, ["sent", "accepted", "partial", "declined"])));
  // 수리 건마다 마지막 차수 하나
  const last = new Map<string, (typeof ests)[number]>();
  for (const x of ests) if (!q.rate || x.rate === q.rate) if ((last.get(x.ro)?.rev ?? 0) < x.rev) last.set(x.ro, x);
  if (!last.size) return { cases: 0, withLine: 0 };
  const lines = await db.select({ damageId: estimateLine.damageId, laborCode: estimateLine.laborCode, name: estimateLine.name }).from(estimateLine).where(inArray(estimateLine.estimateId, [...last.values()].map((x) => x.id)));
  const dIds = new Set(dmg.filter((d) => last.has(d.ro)).map((d) => d.id));
  const has = new Set(lines.filter((l) => l.damageId && dIds.has(l.damageId) && lineKeyOf(l) === q.key).map((l) => l.damageId));
  return { cases: dIds.size, withLine: has.size };
}
