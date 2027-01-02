// 지출 결의(F-12-01, STD-12 12.2)와 거래처 정산.
// 근거 전표(입고 끝난 발주서·수용한 외주 의뢰서)에서 업체·금액·세금계산서 번호를 불러오고, 전결 규정대로 결재한 뒤에만 지급한다.
// 업체 계좌로 보낼 때는 다른 사람이 전화로 확인한 계좌만 쓴다(계좌 바꿔치기 사기 방지).
import { addRepair, checkPlans, dropForExpense, markFeeBilled, registerFromExpense, type AssetKind, type AssetPlan } from "@/modules/asset/service";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  appUser,
  approvalDoc,
  expense,
  outsourceJob,
  purchaseLine,
  payable,
  purchaseOrder,
  repairOrder,
  stockItem,
  supplier,
} from "@/db/schema";
import { payableGroups, payableTodos, settleTargets, syncPayables, type PayableRow } from "./payable";
import { itemExpCategory } from "@/modules/purchase/rules";
import {
  createDraft,
  getDoc,
  submit,
  withdrawAndDiscard,
} from "@/modules/approval/service";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { actorBranch } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyUser } from "@/modules/platform/notify";
import {
  DOC_TYPES,
  MAX_DOC_BYTES,
  sniffDoc,
  storeFile,
} from "@/modules/platform/storage";
import { seoulDate } from "@/modules/platform/time";
import { loadPolicy } from "@/modules/platform/policy";
import { bankView } from "@/modules/purchase/supplier";
import { assertOpenMonth } from "./lock";
import {
  EVENT_CATEGORY,
  EVENT_KINDS,
  EVENT_TARGETS,
  eventProblem,
  EVIDENCE_KINDS,
  EXP_CATEGORIES,
  EXP_PAY_METHODS,
  expStatus,
  isEvidenceKind,
  isExpCategory,
  isExpPayMethod,
  PO_KIND_CATEGORY,
  settleDiscount,
  splitByShare,
  SOURCE_KINDS,
  vatOf,
  vatProblem,
  type ExpStatus,
} from "./rules";
import { josa } from "@/modules/platform/josa";

export class ExpenseError extends UserError {}
type Actor = { id: string; roles: Role[] };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const EXPENSE_FORM = "F-12-01";
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const MAX_FILES = 5;

export type Upload = { name: string; bytes: Uint8Array };

/** 살아 있는 결의(취소·버림이 아닌 것). 근거 전표 하나에 여러 번 나눠 낼 수 있지만 합계는 근거 금액을 넘지 않는다 */
async function liveBySource(db: Db, sourceIds: string[]) {
  if (!sourceIds.length) return [];
  const rows = await db
    .select({ e: expense, docStatus: approvalDoc.status })
    .from(expense)
    .innerJoin(approvalDoc, eq(approvalDoc.id, expense.approvalDocId))
    .where(
      and(inArray(expense.sourceId, sourceIds), isNull(expense.cancelledAt)),
    );
  return rows
    .filter((r) => r.docStatus !== "cancelled" && r.docStatus !== "discarded")
    .map((r) => r.e);
}

export type Source = {
  /** settle: 업체별 지급 결의(id = 업체). po·outsource 는 예전 방식(발주서마다 결의) 기록을 보여 줄 때만 */
  kind: "po" | "outsource" | "settle";
  id: string;
  docNo: string;
  supplierId: string | null;
  supplierName: string;
  category: string;
  /** 계정이 섞인 발주서: 계정별 금액(근거 금액 기준, 큰 것부터). 하나면 빈 배열 */
  split: { category: string; won: number }[];
  /** 근거 금액(부가세 포함). 발주서가 일부 입고면 들어온 만큼 */
  totalWon: number;
  supplyWon: number;
  /** 이미 결의한 금액과 남은 금액 */
  usedWon: number;
  remainWon: number;
  invoiceNo: string | null;
  invoiceOn: string | null;
  on: string | null;
  partial: boolean;
  /** settle: 묶을 채무 */
  payables?: PayableRow[];
};

/** 결의할 근거 전표: 입고 끝(또는 일부 입고)한 발주서, 결과를 수용한 외주 의뢰서. onlyOpen 이면 남은 금액이 있는 것만 */
/** 예전 방식(발주서·외주 의뢰서마다 결의) 근거. 이미 쓴 결의의 근거를 보여 줄 때만 쓴다 */
async function legacySources(
  db: Db,
  onlyOpen = true,
): Promise<Source[]> {
  const pos = await db
    .select({ o: purchaseOrder, supplierName: supplier.name })
    .from(purchaseOrder)
    .leftJoin(supplier, eq(supplier.id, purchaseOrder.supplierId))
    .where(inArray(purchaseOrder.status, ["partial", "received"]));
  const lines = pos.length
    ? await db
        .select()
        .from(purchaseLine)
        .where(
          inArray(
            purchaseLine.orderId,
            pos.map((p) => p.o.id),
          ),
        )
    : [];
  // 재고 품목 줄은 품목의 지출 계정을 따른다(도료·소모품·부품)
  const itemIds = [...new Set(lines.map((l) => l.stockItemId).filter((x): x is string => !!x))];
  const itemCat = new Map(
    (itemIds.length ? await db.select({ id: stockItem.id, kind: stockItem.kind, expCategory: stockItem.expCategory }).from(stockItem).where(inArray(stockItem.id, itemIds)) : []).map((i) => [i.id, itemExpCategory(i)]),
  );
  const oss = await db
    .select({ j: outsourceJob, supplierName: supplier.name })
    .from(outsourceJob)
    .innerJoin(supplier, eq(supplier.id, outsourceJob.supplierId))
    .where(eq(outsourceJob.status, "accepted"));
  const used = await liveBySource(db, [
    ...pos.map((p) => p.o.id),
    ...oss.map((o) => o.j.id),
  ]);
  const usedOf = (id: string) =>
    used.filter((e) => e.sourceId === id).reduce((s, e) => s + e.amountWon, 0);
  const out: Source[] = [];
  for (const { o, supplierName } of pos) {
    const ls = lines.filter((l) => l.orderId === o.id);
    const got = ls.reduce(
      (s, l) => s + Math.max(0, l.receivedQty - l.rejectedQty) * l.unitWon,
      0,
    );
    const supply =
      o.status === "received" ? o.supplyWon : Math.min(o.supplyWon, got);
    const total = o.status === "received" ? o.totalWon : supply + vatOf(supply);
    const u = usedOf(o.id);
    const baseCat = PO_KIND_CATEGORY[o.kind] ?? "parts";
    const parts = ls.map((l) => ({
      category: (l.stockItemId && itemCat.get(l.stockItemId)) || baseCat,
      won: (o.status === "received" ? l.qty : Math.max(0, l.receivedQty - l.rejectedQty)) * l.unitWon,
    }));
    const split = splitByShare(parts, total);
    out.push({
      kind: "po",
      id: o.id,
      docNo: o.docNo,
      supplierId: o.supplierId,
      supplierName: supplierName ?? "(업체 없음)",
      category: split[0]?.category ?? parts.find((p) => p.won > 0)?.category ?? baseCat,
      split,
      totalWon: total,
      supplyWon: supply,
      usedWon: u,
      remainWon: total - u,
      invoiceNo: o.invoiceNo,
      invoiceOn: o.invoiceOn,
      on: o.receivedAt ? seoulDate(o.receivedAt) : null,
      partial: o.status === "partial",
    });
  }
  for (const { j, supplierName } of oss) {
    const u = usedOf(j.id);
    const supply = Math.round(j.amountWon / 1.1);
    out.push({
      kind: "outsource",
      id: j.id,
      docNo: j.docNo,
      supplierId: j.supplierId,
      supplierName,
      category: "outsource",
      split: [],
      totalWon: j.amountWon,
      supplyWon: supply,
      usedWon: u,
      remainWon: j.amountWon - u,
      invoiceNo: null,
      invoiceOn: null,
      on: j.acceptedAt ? seoulDate(j.acceptedAt) : null,
      partial: false,
    });
  }
  return (onlyOpen ? out.filter((s) => s.remainWon > 0) : out).sort((a, b) =>
    (a.on ?? "").localeCompare(b.on ?? ""),
  );
}

/** 지급 결의 근거(업체 한 곳의 채무 묶음). ids 를 주면 그것만, 없으면 아직 결의 안 한 것 전부 */
async function settleSource(db: Db, supplierId: string, ids: string[]): Promise<Source | null> {
  const t = await settleTargets(db, supplierId, ids);
  if (t.error) throw new ExpenseError(t.error);
  const picked = ids.length ? t.picked : t.open;
  if (!picked.length) return null;
  const total = picked.reduce((a, x) => a + x.amountWon, 0);
  // 반품(음수 채무)이 낼 돈보다 크면 결의할 돈이 없다(업체에서 돌려받거나 다음 매입 때 함께 뺀다)
  if (total <= 0) {
    if (ids.length) throw new ExpenseError("고른 것 중 반품이 더 커서 낼 돈이 없습니다. 다음 매입과 함께 결의하거나 업체에서 돌려받으세요");
    return null;
  }
  const supply = picked.reduce((a, x) => a + x.supplyWon, 0);
  const split = splitByShare(
    picked.flatMap((x) => (x.split.length ? x.split : [{ category: x.category, won: x.amountWon }])),
    total,
  );
  const invoices = [...new Set(picked.map((x) => x.invoiceNo).filter((x): x is string => !!x))];
  return {
    kind: "settle",
    id: supplierId,
    docNo: picked.map((x) => x.sourceNo).join(", "),
    supplierId,
    supplierName: picked[0].payeeName,
    category: split[0]?.category ?? picked[0].category,
    split,
    totalWon: total,
    supplyWon: supply,
    usedWon: 0,
    remainWon: total,
    invoiceNo: invoices.join(", ") || null,
    invoiceOn: null,
    on: picked.map((x) => x.dueOn).sort()[0] ?? null,
    partial: false,
    payables: picked,
  };
}

/** 지급 결의할 업체들(아직 결의 안 한 채무가 있는 곳) */
export async function expenseSources(db: Db, now = new Date()): Promise<Source[]> {
  const { groups } = await payableGroups(db, now);
  const out: Source[] = [];
  for (const g of groups) {
    if (!g.supplierId || g.toSettle <= 0) continue;
    const s = await settleSource(db, g.supplierId, []);
    if (s) out.push(s);
  }
  return out.sort((a, b) => (a.on ?? "").localeCompare(b.on ?? ""));
}

async function expenseBranch(db: Db, actor: Actor, fromId: string | undefined | null, src: { kind: string; id: string } | null): Promise<string> {
  if (fromId) {
    const [o] = await db.select({ b: expense.branchId }).from(expense).where(eq(expense.id, fromId));
    if (o) return o.b;
  }
  if (src?.kind === "po") {
    const [o] = await db.select({ b: purchaseOrder.branchId }).from(purchaseOrder).where(eq(purchaseOrder.id, src.id));
    if (o) return o.b;
  }
  if (src?.kind === "outsource") {
    const [o] = await db.select({ b: repairOrder.branchId }).from(outsourceJob).innerJoin(repairOrder, eq(repairOrder.id, outsourceJob.repairOrderId)).where(eq(outsourceJob.id, src.id));
    if (o) return o.b;
  }
  return actorBranch(actor);
}

export async function sourceOf(db: Db, kind: string, id: string, payableIds: string[] = []) {
  if (kind === "settle") {
    await syncPayables(db);
    return settleSource(db, id, payableIds);
  }
  if (kind !== "po" && kind !== "outsource") return null;
  return (
    (await legacySources(db, false)).find(
      (s) => s.kind === kind && s.id === id,
    ) ?? null
  );
}

export type ExpenseInput = {
  category: string;
  supplierId: string;
  payeeName: string;
  sourceKind: string;
  sourceId: string;
  purpose: string;
  supplyWon: number | null;
  vatWon: number | null;
  evidenceKind: string;
  evidenceNo: string;
  evidenceOn: string;
  dueOn: string;
  payMethod: string;
  files: Upload[];
  /** 반려된 결의를 고쳐 다시 올릴 때 원래 결의(취소된다) */
  fromId?: string;
  /** 지급 결의(settle): 묶을 채무. 비우면 그 업체의 아직 결의 안 한 것 전부 */
  payableIds?: string[];
  /** 지급 결의(settle): 세금계산서가 외상 합계보다 적을 때 업체가 깎아 준 금액(매입할인, 부가세 포함)과 까닭(대표 2027-01-02) */
  discountWon?: number | null;
  discountNote?: string;
  /** 산 비품·설비를 대장에 함께 올린다(입고 대기). 대표 지시 2026-11-12 "회계상 거래가 발생하면 즉시 입력" */
  assets?: AssetPlan[];
  /** 설비 수리·유지: 수리한 비품·설비("fixture:<id>"·"equipment:<id>")와 자본적 지출 여부 → 수리 이력이 저절로 남는다 */
  repairTarget?: string;
  repairCapital?: boolean;
  /** 빌린 장비 사용료 결의("fixture:<id>") — 낸 달을 적는다 */
  lease?: string;
  leaseYm?: string;
  /** 경조사비(축의금·부의금): 상대(거래처·직원)·종류·이름·관계·날짜. 직원이면 userId */
  event?: { target: string; kind: string; name: string; relation: string; on: string; userId?: string };
};

async function saveFiles(id: string, actor: Actor, files: Upload[], now: Date) {
  const out: { path: string; name: string; at: string; by: string }[] = [];
  for (const f of files) {
    if (f.bytes.length > MAX_DOC_BYTES)
      throw new ExpenseError(`${f.name}: 8MB가 넘습니다`);
    const type = sniffDoc(f.bytes);
    if (!type)
      throw new ExpenseError(
        `${f.name}: 사진(JPG·PNG·WEBP)이나 PDF만 붙입니다`,
      );
    const path = await storeFile(`exp/${id}`, f.bytes, DOC_TYPES[type]);
    out.push({
      path,
      name: f.name.slice(0, 120) || `증빙.${DOC_TYPES[type]}`,
      at: now.toISOString(),
      by: actor.id,
    });
  }
  return out;
}

/** 지출 결의서를 쓰고 바로 결재에 올린다. 승인자는 전결 규정(일반 지출)이 금액으로 정한다 */
export async function createExpense(
  db: Db,
  actor: Actor,
  input: ExpenseInput,
  now = new Date(),
) {
  if (!can(actor, "expense.draft"))
    throw new ExpenseError("지출 결의서는 공장장·회계 담당·대표가 씁니다");
  // 지급 결의는 고른 채무의 계정을 따르므로 비워도 된다
  if (!isExpCategory(input.category) && !(input.sourceKind === "settle" && !input.category))
    throw new ExpenseError("지출 계정을 골라 주세요");
  if (!isEvidenceKind(input.evidenceKind))
    throw new ExpenseError("증빙 종류를 골라 주세요");
  if (!isExpPayMethod(input.payMethod))
    throw new ExpenseError("지급 방법을 골라 주세요");
  if (input.dueOn && !ISO.test(input.dueOn))
    throw new ExpenseError("지급 예정일을 확인해 주세요");
  if (
    input.evidenceOn &&
    (!ISO.test(input.evidenceOn) || input.evidenceOn > seoulDate(now))
  )
    throw new ExpenseError("증빙 날짜는 오늘이나 그 전입니다");
  if (input.files.length > MAX_FILES)
    throw new ExpenseError(`증빙 파일은 ${MAX_FILES}개까지입니다`);
  const supply = input.supplyWon ?? 0;
  const vat = input.vatWon ?? 0;
  const vp = vatProblem(supply, vat);
  if (vp) throw new ExpenseError(vp);
  const amount = supply + vat;
  const purpose = input.purpose.trim();

  let src: Source | null = null;
  let settleDisc: { won: number; supply: number; vat: number; note: string } | null = null;
  const sourceKind =
    input.sourceKind in SOURCE_KINDS ? input.sourceKind : "none";
  if ((sourceKind === "po" || sourceKind === "outsource") && !input.fromId)
    throw new ExpenseError(
      "발주서·외주 대금은 입고하면 외상매입금·미지급금이 됩니다. '외상매입금·미지급금' 화면에서 업체별 지급 결의로 냅니다",
    );
  if (sourceKind === "settle") {
    src = await sourceOf(db, "settle", input.sourceId, input.payableIds ?? []);
    if (!src)
      throw new ExpenseError("지급 결의할 외상매입금·미지급금이 없습니다");
    // 세금계산서 대조: 공급가+부가세(= 낼 돈) + 매입할인 = 고른 외상 합계
    const disc = Math.max(0, Math.round(input.discountWon ?? 0));
    const d = settleDiscount({ supply: src.supplyWon, vat: src.totalWon - src.supplyWon }, { supply, vat }, disc);
    if (d.error) throw new ExpenseError(d.error);
    if (disc && !input.discountNote?.trim()) throw new ExpenseError("매입할인의 까닭(예: 12월 거래 할인)을 적어 주세요");
    settleDisc = disc ? { won: disc, supply: d.supply, vat: d.vat, note: input.discountNote!.trim().slice(0, 200) } : null;
  } else if (sourceKind !== "none") {
    src = await sourceOf(db, sourceKind, input.sourceId);
    if (!src)
      throw new ExpenseError(
        "근거 전표를 찾지 못했습니다. 발주서는 입고(검수)가 끝나야, 외주는 결과를 수용해야 결의합니다",
      );
    const remain =
      src.remainWon +
      (input.fromId
        ? ((
            await db
              .select({ a: expense.amountWon })
              .from(expense)
              .where(
                and(eq(expense.id, input.fromId), eq(expense.sourceId, src.id)),
              )
          )[0]?.a ?? 0)
        : 0);
    if (amount > remain + 10)
      throw new ExpenseError(
        `${src.docNo}의 남은 금액은 ${won(remain)}입니다(근거 ${won(src.totalWon)}, 이미 결의 ${won(src.usedWon)}). 더 많이 낼 수 없습니다`,
      );
  } else if (!purpose)
    throw new ExpenseError(
      "근거 전표가 없으면 무엇에 쓰는지 용도를 자세히 적어 주세요",
    );

  const supplierId = src?.supplierId ?? (input.supplierId || null);
  let payeeName = input.payeeName.trim();
  if (supplierId) {
    const [s] = await db
      .select()
      .from(supplier)
      .where(eq(supplier.id, supplierId));
    if (!s) throw new ExpenseError("없는 협력업체입니다");
    if (s.status === "stopped" && !src)
      throw new ExpenseError(`${s.name}${josa(s.name, "은")} 거래 중지 업체입니다`);
    payeeName = s.name;
  }
  if (!payeeName)
    throw new ExpenseError("받는 곳(업체·사람)을 고르거나 적어 주세요");
  const category = src ? input.category || src.category : input.category;
  // 근거 전표의 계정이 섞여 있고 계정을 바꾸지 않았으면 계정별로 나눠 둔다(월 마감 계정별 합계)
  const split = src && category === src.category ? splitByShare(src.split, amount) : [];
  const usePurpose =
    purpose ||
    (src!.kind === "settle"
      ? `${src!.supplierName} 외상 대금 ${src!.payables?.length ?? 0}건(${src!.docNo})`
      : `${src!.docNo} ${SOURCE_KINDS[src!.kind]} 대금`);

  // 경조사비: 거래처 → 접대비(1회 한도), 직원 → 복리후생(사내 경조금 기준표). 증빙은 청첩장·부고장 사진
  let event: (typeof expense.$inferInsert)["event"] = null;
  if (input.event) {
    const ev = input.event;
    if (ev.target === "staff") {
      if (!ev.userId) throw new ExpenseError("경조사를 맞은 직원을 골라 주세요");
      const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, ev.userId));
      if (!u) throw new ExpenseError("없는 직원입니다");
      ev.name = u.name;
    }
    const pol = await loadPolicy(db, seoulDate(now));
    const prob = eventProblem(ev, amount, pol["money.event_client_max"]);
    if (prob) throw new ExpenseError(prob);
    const t = ev.target as keyof typeof EVENT_TARGETS;
    if (category !== EVENT_CATEGORY[t])
      throw new ExpenseError(`${EVENT_TARGETS[t]} 경조사비는 지출 계정 '${EXP_CATEGORIES[EVENT_CATEGORY[t]]}'${josa(EXP_CATEGORIES[EVENT_CATEGORY[t]], "으로")} 넣습니다`);
    event = { target: t, kind: ev.kind, name: ev.name.trim().slice(0, 60), relation: ev.relation.trim().slice(0, 60), on: ev.on, ...(t === "staff" ? { userId: ev.userId } : {}) };
  }
  if (input.evidenceKind === "event_card") {
    if (!event) throw new ExpenseError("'청첩장·부고장' 증빙은 경조사비(접대비·복리후생의 경조사 칸)일 때 고릅니다");
    if (!input.files.length)
      throw new ExpenseError("청첩장·부고장 사진을 붙여 주세요. 모바일 청첩장은 화면을 캡처해 올립니다(링크는 나중에 사라집니다)");
  }

  const plans = checkPlans(input.assets ?? [], supply);
  const [repairKind, repairId] = (input.repairTarget ?? "").split(":");
  if (input.repairTarget && (category !== "repair" || (repairKind !== "fixture" && repairKind !== "equipment") || !repairId))
    throw new ExpenseError("수리 대상은 계정이 '설비 수리·유지'일 때 고릅니다");

  // 지점: 고쳐 올리면 원래 결의서, 발주서·외주 근거면 그 전표의 지점, 아니면 쓰는 사람의 지금 지점
  const branchId = await expenseBranch(db, actor, input.fromId, src ? { kind: src.kind, id: src.id } : null);
  if (input.fromId)
    await cancelExpense(db, actor, input.fromId, "고쳐서 다시 올림", now, true);

  const catLabel = EXP_CATEGORIES[category as keyof typeof EXP_CATEGORIES];
  const doc = await createDraft(
    db,
    {
      formCode: EXPENSE_FORM,
      title: `${payeeName} ${catLabel} ${won(amount)}`,
      data: {
        amount,
        payee: payeeName,
        category: catLabel,
        purpose: usePurpose,
        source: src
          ? `${SOURCE_KINDS[src.kind]} ${src.docNo}`
          : SOURCE_KINDS.none,
        supply,
        vat,
        ...(event ? { event: `${EVENT_TARGETS[event.target]} ${event.name}${event.relation ? `(${event.relation})` : ""} ${EVENT_KINDS[event.kind as keyof typeof EVENT_KINDS]?.label ?? event.kind} ${event.on}` } : {}),
        evidence: `${EVIDENCE_KINDS[input.evidenceKind]}${input.evidenceNo.trim() ? ` ${input.evidenceNo.trim()}` : ""}`,
        payMethod: EXP_PAY_METHODS[input.payMethod],
        dueOn: input.dueOn || null,
      },
      drafterId: actor.id,
    },
    now,
  );
  const [row] = await db
    .insert(expense)
    .values({
      docNo: doc.docNo,
      branchId,
      approvalDocId: doc.id,
      category,
      split,
      supplierId,
      payeeName,
      sourceKind,
      sourceId: src?.id ?? null,
      sourceNo: src?.docNo ?? null,
      purpose: usePurpose,
      supplyWon: supply,
      vatWon: vat,
      amountWon: amount,
      evidenceKind: input.evidenceKind,
      evidenceNo: input.evidenceNo.trim() || null,
      evidenceOn: input.evidenceOn || null,
      dueOn: input.dueOn || (src?.kind === "settle" ? src.on : null) || null,
      payMethod: input.payMethod,
      event,
      createdBy: actor.id,
    })
    .returning({ id: expense.id });
  if (input.files.length)
    await db
      .update(expense)
      .set({ files: await saveFiles(row.id, actor, input.files, now) })
      .where(eq(expense.id, row.id));
  if (src?.kind === "settle" && src.payables?.length) {
    await db
      .update(payable)
      .set({ settleExpenseId: row.id })
      .where(inArray(payable.id, src.payables.map((x) => x.id)));
    // 매입할인: 이 결의에 묶인 음수 채무 한 줄(결의를 취소하면 지운다). 외상 합계 − 할인 = 이 결의 금액
    if (settleDisc) {
      const picked = src.payables;
      const dsplit = splitByShare(picked.flatMap((x) => (x.split.length ? x.split : [{ category: x.category, won: x.amountWon }])), -settleDisc.won);
      const trade = picked.filter((x) => x.kind === "trade").reduce((a, x) => a + x.amountWon, 0) * 2 >= src.totalWon;
      await db.insert(payable).values({
        kind: trade ? "trade" : "other",
        supplierId,
        payeeName,
        sourceKind: "discount",
        sourceId: row.id,
        sourceNo: doc.docNo,
        category: dsplit[0]?.category ?? (picked.find((x) => x.amountWon > 0) ?? picked[0]).category,
        split: dsplit,
        supplyWon: -settleDisc.supply,
        vatWon: -settleDisc.vat,
        amountWon: -settleDisc.won,
        accruedOn: input.evidenceOn || seoulDate(now),
        dueOn: src.on ?? seoulDate(now),
        payTerm: picked[0].payTerm,
        invoiceNo: input.evidenceKind === "tax_invoice" ? input.evidenceNo.trim() || null : null,
        settleExpenseId: row.id,
        createdAt: now,
      });
      await writeAudit(db, { actorId: actor.id, action: "expense.discount", entityType: "expense", entityId: doc.docNo, after: { supplier: payeeName, discount: settleDisc.won, supply: settleDisc.supply, vat: settleDisc.vat, note: settleDisc.note } });
    }
    // 계산서 번호가 없는 발주서·채무에 결의서의 계산서 번호를 붙인다(월 합계 세금계산서 한 장)
    if (input.evidenceKind === "tax_invoice" && input.evidenceNo.trim() && input.evidenceOn) {
      const poIds = src.payables.filter((x) => x.sourceKind === "po" && !x.invoiceNo).map((x) => x.sourceId);
      if (poIds.length)
        await db
          .update(purchaseOrder)
          .set({ invoiceNo: input.evidenceNo.trim(), invoiceOn: input.evidenceOn, invoiceBy: actor.id, updatedAt: now })
          .where(and(inArray(purchaseOrder.id, poIds), isNull(purchaseOrder.invoiceNo)));
      await db
        .update(payable)
        .set({ invoiceNo: input.evidenceNo.trim() })
        .where(and(inArray(payable.id, src.payables.map((x) => x.id)), isNull(payable.invoiceNo)));
    }
  }
  // 발주서에 세금계산서가 아직 안 붙었으면 결의서의 계산서 번호를 붙인다(같은 값을 두 번 적지 않게)
  if (
    src?.kind === "po" &&
    !src.invoiceNo &&
    input.evidenceKind === "tax_invoice" &&
    input.evidenceNo.trim() &&
    input.evidenceOn
  ) {
    await db
      .update(purchaseOrder)
      .set({
        invoiceNo: input.evidenceNo.trim(),
        invoiceOn: input.evidenceOn,
        invoiceBy: actor.id,
        updatedAt: now,
      })
      .where(eq(purchaseOrder.id, src.id));
  }
  // 같은 거래를 다른 장부에도 바로 적는다(다시 입력하지 않게)
  if (plans.length)
    await registerFromExpense(db, actor, { id: row.id, docNo: doc.docNo, supplierId, payeeName, evidenceOn: input.evidenceOn || null, branchId }, plans, now);
  if (input.repairTarget) {
    const [saved] = await db.select({ files: expense.files }).from(expense).where(eq(expense.id, row.id));
    await addRepair(db, actor, repairKind as AssetKind, repairId, { on: input.evidenceOn || seoulDate(now), what: usePurpose, vendor: payeeName, costWon: supply, capital: !!input.repairCapital, files: [], filesSaved: saved?.files ?? [], expenseId: row.id }, now);
  }
  if (input.lease && input.leaseYm) {
    const [lk, lid] = input.lease.split(":");
    if ((lk === "fixture" || lk === "equipment") && lid && /^\d{4}-\d{2}$/.test(input.leaseYm)) await markFeeBilled(db, lk, lid, input.leaseYm);
  }
  await submit(db, doc.id, actor.id, now);
  await writeAudit(db, {
    actorId: actor.id,
    action: "expense.create",
    entityType: "expense",
    entityId: doc.docNo,
    after: {
      payee: payeeName,
      category,
      amount,
      source: src?.docNo ?? null,
      evidence: input.evidenceKind,
    },
  });
  return { id: row.id, docNo: doc.docNo, approvalDocId: doc.id };
}

async function expRow(db: Db, id: string) {
  const [e] = await db.select().from(expense).where(eq(expense.id, id));
  if (!e) throw new ExpenseError("없는 지출 결의입니다");
  const doc = await getDoc(db, e.approvalDocId);
  return { e, doc, status: expStatus(doc.status, e.paidAt, e.cancelledAt) };
}

/** 증빙 붙이기·바꾸기(지급 전): 나중에 받은 세금계산서 등 */
export async function attachEvidence(
  db: Db,
  actor: Actor,
  id: string,
  input: {
    evidenceKind: string;
    evidenceNo: string;
    evidenceOn: string;
    files: Upload[];
  },
  now = new Date(),
) {
  const { e, status } = await expRow(db, id);
  if (e.createdBy !== actor.id && !can(actor, "expense.pay"))
    throw new ExpenseError("증빙은 결의서를 쓴 사람이나 회계 담당이 붙입니다");
  if (status === "paid" || status === "cancelled")
    throw new ExpenseError("지급했거나 취소한 결의서는 고치지 않습니다");
  if (!isEvidenceKind(input.evidenceKind))
    throw new ExpenseError("증빙 종류를 골라 주세요");
  if (
    input.evidenceOn &&
    (!ISO.test(input.evidenceOn) || input.evidenceOn > seoulDate(now))
  )
    throw new ExpenseError("증빙 날짜는 오늘이나 그 전입니다");
  if (e.files.length + input.files.length > MAX_FILES)
    throw new ExpenseError(`증빙 파일은 ${MAX_FILES}개까지입니다`);
  const files = [...e.files, ...(await saveFiles(id, actor, input.files, now))];
  await db
    .update(expense)
    .set({
      evidenceKind: input.evidenceKind,
      evidenceNo: input.evidenceNo.trim() || null,
      evidenceOn: input.evidenceOn || null,
      files,
      updatedAt: now,
    })
    .where(eq(expense.id, id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "expense.evidence",
    entityType: "expense",
    entityId: e.docNo,
    after: {
      evidence: input.evidenceKind,
      no: input.evidenceNo.trim() || null,
      files: input.files.length,
    },
  });
}

/** 지급(회계): 결재가 끝나고 증빙이 있어야 한다. 업체 계좌 이체는 확인한 계좌로만 */
export async function payExpense(
  db: Db,
  actor: Actor,
  id: string,
  input: { paidOn: string; note: string },
  now = new Date(),
) {
  if (!can(actor, "expense.pay"))
    throw new ExpenseError("지급은 회계 담당·대표가 합니다");
  const { e, status } = await expRow(db, id);
  if (status === "paid") throw new ExpenseError("이미 지급했습니다");
  if (status !== "approved")
    throw new ExpenseError(
      "결재(승인)가 끝난 결의서만 지급합니다. 승인 없는 지급은 금지입니다(STD-12)",
    );
  if (e.evidenceKind === "pending")
    throw new ExpenseError(
      "증빙을 아직 받지 않았습니다. 세금계산서·영수증을 받아 붙인 뒤 지급하세요",
    );
  if (!e.evidenceNo && !e.files.length)
    throw new ExpenseError(
      "증빙 번호를 적거나 증빙 파일(사진·PDF)을 붙인 뒤 지급하세요",
    );
  const today = seoulDate(now);
  if (!ISO.test(input.paidOn) || input.paidOn > today)
    throw new ExpenseError("지급일을 확인해 주세요(오늘이나 그 전)");
  await assertOpenMonth(db, input.paidOn);
  let paidTo: string | null = null;
  if (e.payMethod === "transfer") {
    if (e.supplierId) {
      const [s] = await db
        .select()
        .from(supplier)
        .where(eq(supplier.id, e.supplierId));
      const b = s ? bankView(actor, s) : null;
      if (!b)
        throw new ExpenseError(
          `${e.payeeName}의 입금 계좌가 없습니다. 협력업체 화면에 통장 사본과 계좌를 먼저 넣어 주세요`,
        );
      if (!b.verified)
        throw new ExpenseError(
          `${e.payeeName}의 입금 계좌를 아직 확인하지 않았습니다. 업체 대표 번호로 전화해 확인한 뒤 지급하세요(계좌 바꿔치기 사기 방지)`,
        );
      paidTo = `${b.bankName} ${b.masked} ${b.holder}`;
    } else if (!input.note.trim())
      throw new ExpenseError(
        "어느 계좌로 보냈는지 메모에 적어 주세요(예: 임대인 국민은행 ***-1234)",
      );
  }
  await db
    .update(expense)
    .set({
      paidOn: input.paidOn,
      paidAt: now,
      paidBy: actor.id,
      paidTo,
      paidNote: input.note.trim() || null,
      updatedAt: now,
    })
    .where(eq(expense.id, id));
  await writeAudit(db, {
    actorId: actor.id,
    action: "expense.pay",
    entityType: "expense",
    entityId: e.docNo,
    after: { amount: e.amountWon, paidOn: input.paidOn, to: paidTo },
  });
  if (e.createdBy && e.createdBy !== actor.id)
    await notifyUser(
      db,
      e.createdBy,
      `지급함: ${e.docNo} ${e.payeeName} ${won(e.amountWon)}`,
      `exp-paid-${e.docNo}`,
      `/money/expenses/${id}`,
    );
}

/** 결의 취소(지급 전). 결재 중이면 쓴 사람이 회수한다 */
export async function cancelExpense(
  db: Db,
  actor: Actor,
  id: string,
  reason: string,
  now = new Date(),
  internal = false,
) {
  const { e, doc, status } = await expRow(db, id);
  if (e.createdBy !== actor.id && !can(actor, "expense.pay"))
    throw new ExpenseError(
      "취소는 결의서를 쓴 사람이나 회계 담당·대표가 합니다",
    );
  if (status === "paid")
    throw new ExpenseError(
      "지급한 결의서는 취소하지 않습니다. 돌려받으면 수입으로 따로 처리하세요",
    );
  if (status === "cancelled") throw new ExpenseError("이미 취소했습니다");
  if (!reason.trim()) throw new ExpenseError("취소 사유를 적어 주세요");
  if (internal && status !== "rejected" && status !== "draft")
    throw new ExpenseError("반려된 결의서만 고쳐 다시 올립니다");
  if (
    doc.status === "in_progress" ||
    doc.status === "draft" ||
    doc.status === "rejected"
  ) {
    if (doc.drafterId !== actor.id)
      throw new ExpenseError(
        "결재 중·반려된 결의서는 쓴 사람이 회수·취소합니다",
      );
    await withdrawAndDiscard(db, doc.id, actor.id, now);
  }
  await db
    .update(expense)
    .set({
      cancelledAt: now,
      cancelledBy: actor.id,
      cancelReason: reason.trim(),
      updatedAt: now,
    })
    .where(eq(expense.id, id));
  // 결의를 거두면 아직 들어오지 않은 비품·설비 대장 줄도 지운다
  await dropForExpense(db, id);
  // 이 결의로 적은 매입할인 줄도 지운다(다시 결의할 때 새로 적음)
  await db.delete(payable).where(and(eq(payable.sourceKind, "discount"), eq(payable.sourceId, id)));
  await writeAudit(db, {
    actorId: actor.id,
    action: "expense.cancel",
    entityType: "expense",
    entityId: e.docNo,
    after: { reason: reason.trim() },
  });
}

export type ExpenseFilter = "open" | "unpaid" | "paid" | "all";

/** 결의 목록. open: 결재 중·반려·지급 전, unpaid: 승인했는데 지급 전, paid: 지급함 */
export async function listExpenses(db: Db, f: ExpenseFilter = "open") {
  const rows = await db
    .select({ e: expense, docStatus: approvalDoc.status, by: appUser.name })
    .from(expense)
    .innerJoin(approvalDoc, eq(approvalDoc.id, expense.approvalDocId))
    .leftJoin(appUser, eq(appUser.id, expense.createdBy))
    .orderBy(desc(expense.createdAt));
  const all = rows.map((r) => ({
    ...r.e,
    byName: r.by ?? "",
    status: expStatus(r.docStatus, r.e.paidAt, r.e.cancelledAt),
  }));
  const keep: Record<ExpenseFilter, (s: ExpStatus) => boolean> = {
    open: (s) => s !== "paid" && s !== "cancelled",
    unpaid: (s) => s === "approved",
    paid: (s) => s === "paid",
    all: () => true,
  };
  return all.filter((r) => keep[f](r.status));
}

/** 결의서 한 장: 결재 문서·업체 계좌(가린 번호)·근거 전표 */
export async function getExpense(db: Db, actor: Actor, id: string) {
  const { e, doc, status } = await expRow(db, id);
  const [s] = e.supplierId
    ? await db.select().from(supplier).where(eq(supplier.id, e.supplierId))
    : [];
  const uids = [
    ...new Set(
      [e.createdBy, e.paidBy, e.cancelledBy].filter((x): x is string => !!x),
    ),
  ];
  const names = new Map(
    (uids.length
      ? await db
          .select({ id: appUser.id, name: appUser.name })
          .from(appUser)
          .where(inArray(appUser.id, uids))
      : []
    ).map((u) => [u.id, u.name]),
  );
  const nm = (x: string | null) => (x ? (names.get(x) ?? "?") : "");
  const src = e.sourceId && e.sourceKind !== "settle" ? await sourceOf(db, e.sourceKind, e.sourceId) : null;
  // 지급 결의가 묶은 외상
  const settled = e.sourceKind === "settle" ? await db.select().from(payable).where(eq(payable.settleExpenseId, e.id)).orderBy(payable.dueOn) : [];
  return {
    e,
    doc,
    status,
    bank: s ? bankView(actor, s) : null,
    supplierStatus: s?.status ?? null,
    src,
    settled,
    createdByName: nm(e.createdBy),
    paidByName: nm(e.paidBy),
    cancelledByName: nm(e.cancelledBy),
  };
}

/** 업체별 지급 상황(월 마감·대시보드 요약): 아직 지급 결의 안 한 채무(toDraft)와 결의·승인했는데 지급 전(toPay) */
export async function payables(db: Db, now = new Date()) {
  const { groups, direct } = await payableGroups(db, now);
  const unpaid = await listExpenses(db, "unpaid");
  const rows = groups.map((g) => ({
    supplierId: g.supplierId,
    name: g.name,
    toDraft: g.toSettle,
    toPay: unpaid.filter((u) => u.supplierId && u.supplierId === g.supplierId && u.sourceKind === "settle").reduce((a, u) => a + u.amountWon, 0),
  }));
  const directPay = direct.filter((d) => d.e.paidAt == null).reduce((a, d) => a + d.e.amountWon, 0);
  if (directPay) rows.push({ supplierId: null, name: "결의서로 승인한 지출", toDraft: 0, toPay: directPay });
  return rows;
}

/** 내 할 일: 지급할 결의(회계), 결의할 근거 전표(결의 권한), 반려·증빙 못 받은 내 결의 */
export async function expenseTodos(db: Db, actor: Actor, today: string) {
  const out: {
    key: string;
    when: "late" | "today" | "soon";
    what: string;
    detail?: string;
    href: string;
    action: string;
  }[] = [];
  const open = await listExpenses(db, "open");
  if (can(actor, "expense.pay")) {
    for (const x of open.filter((r) => r.status === "approved")) {
      const when =
        x.dueOn && x.dueOn < today
          ? "late"
          : !x.dueOn || x.dueOn <= today
            ? "today"
            : "soon";
      out.push({
        key: `exp-pay-${x.id}`,
        when,
        what: `지급: ${x.docNo} ${x.payeeName} ${won(x.amountWon)}`,
        detail:
          x.evidenceKind === "pending"
            ? "증빙을 아직 못 받았습니다"
            : x.dueOn
              ? `지급 예정 ${x.dueOn}`
              : undefined,
        href: `/money/expenses/${x.id}`,
        action: "지급하기",
      });
    }
  }
  // 지급 기한이 다가온 외상매입금·미지급금(업체별)
  out.push(...(await payableTodos(db, actor, today)));
  for (const x of open.filter((r) => r.createdBy === actor.id)) {
    if (x.status === "rejected")
      out.push({
        key: `exp-rej-${x.id}`,
        when: "today",
        what: `반려된 지출 결의: ${x.docNo} ${x.payeeName}`,
        href: `/money/expenses/${x.id}`,
        action: "고치기",
      });
    else if (x.status === "approved" && x.evidenceKind === "pending")
      out.push({
        key: `exp-evi-${x.id}`,
        when: "soon",
        what: `증빙 붙이기: ${x.docNo} ${x.payeeName}`,
        detail: "세금계산서·영수증을 받으면 붙여야 지급됩니다",
        href: `/money/expenses/${x.id}#evidence`,
        action: "증빙 붙이기",
      });
  }
  return out;
}

/** 증빙 파일은 결의 권한(공장장·회계·대표)만 본다 */
export const canSeeExpenseFile = (actor: Actor) =>
  can(actor, "expense.draft") || can(actor, "expense.pay");
