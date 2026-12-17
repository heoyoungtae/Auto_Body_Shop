// 반품 전표(대표 2026-12-17 "반품 전표를 만들어야 되지 않나?").
// 입고한 발주서에서 만든다: 업체·수리 건·품목·단가는 발주서에서, 돌려보낼 줄·수량·이유만 고른다.
// 작성(공장장) → 승인(전결 '발주·외주', 발주와 같음) → 업체에 보냄 → 업체 확인(날짜·업체 반품 전표나 마이너스 세금계산서 번호) → 끝.
// 업체에 보낼 때(합격분만): 외상매입금을 그만큼 줄이는 채무 음수 줄(매입처 원장·지급 결의에서 빠짐),
// 차량 부품은 그 수리 건 사용을 되돌려 부품 원가에서 빼고, 재고 품목은 재고에서 뺀다(움직임 '반품').
// 검수 불합격분은 돈·재고에 들어온 적이 없으므로 전표·흐름만 남긴다(검수 기록의 '반품 대기'를 이 전표로 넘김).
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, payable, purchaseLine, purchaseOrder, purchaseReceipt, purchaseReturn, repairOrder, stockItem, supplier, vehicle, type ReturnLine } from "@/db/schema";
import { rolesOf } from "@/modules/approval/line";
import { can } from "@/modules/auth/permissions";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { payableKind } from "@/modules/money/rules";
import { writeAudit } from "@/modules/platform/audit";
import { resolveApprover } from "@/modules/platform/delegation";
import { branchDocNo } from "@/modules/platform/docno";
import { josa } from "@/modules/platform/josa";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy } from "@/modules/platform/policy";
import { addDays, seoulDate } from "@/modules/platform/time";
import { postMove } from "./cost";
import { PurchaseError } from "./order";
import { isReturnVia, itemExpCategory, packOf, poTotals, RETURN_VIA, returnable } from "./rules";

type Actor = { id: string; roles: Role[] };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function mustOrder(actor: Actor) {
  if (!can(actor, "purchase.order")) throw new PurchaseError("반품 전표는 공장장·대표가 씁니다");
}

async function rtRow(db: Db, id: string) {
  const [r] = await db.select().from(purchaseReturn).where(eq(purchaseReturn.id, id));
  if (!r) throw new PurchaseError("반품 전표를 찾을 수 없습니다");
  return r;
}

/** 합격분(돈이 걸린 줄)만의 공급가·합계 */
const moneyOf = (lines: ReturnLine[]) => poTotals(lines.filter((l) => !l.bad));

/** 이 발주서에서 돌려보낼 수 있는 수량(줄마다 합격분·불합격분) */
export async function returnableOf(db: Db, orderId: string) {
  const lines = await db.select().from(purchaseLine).where(eq(purchaseLine.orderId, orderId)).orderBy(asc(purchaseLine.seq));
  const rts = await db.select({ status: purchaseReturn.status, lines: purchaseReturn.lines }).from(purchaseReturn).where(eq(purchaseReturn.orderId, orderId));
  return { lines, left: returnable(lines, rts) };
}

export type ReturnInput = { lines: { poLineId: string; ok: number; bad: number }[]; reason: string };

/** 입고한 발주서에서 반품 전표(작성 중)를 만든다 */
export async function createReturn(db: Db, actor: Actor, orderId: string, input: ReturnInput, now = new Date()) {
  mustOrder(actor);
  return makeReturn(db, actor.id, orderId, input, now);
}

/** 반품 전표(작성 중) 만들기 본체. 견적이 바뀌어 빠진 입고 부품은 앱이 저절로 만든다(estimate-sync, 권한 확인 없음) */
export async function makeReturn(db: Db, actorId: string | null, orderId: string, input: ReturnInput, now = new Date()) {
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, orderId));
  if (!o) throw new PurchaseError("발주서를 찾을 수 없습니다");
  if (o.status !== "partial" && o.status !== "received") throw new PurchaseError("입고한 발주서에서만 반품 전표를 만듭니다. 들어오기 전이면 발주를 취소하세요");
  if (!input.reason.trim()) throw new PurchaseError("반품 이유를 적어 주세요(예: 품번 다름, 고객이 수리 안 함)");
  const { lines, left } = await returnableOf(db, orderId);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out: ReturnLine[] = [];
  for (const g of input.lines) {
    const l = byId.get(g.poLineId);
    if (!l) throw new PurchaseError("발주서에 없는 줄입니다");
    const can_ = left.get(l.id)!;
    for (const [n, bad] of [[g.ok, false], [g.bad, true]] as const) {
      if (!n) continue;
      if (!Number.isInteger(n) || n < 0) throw new PurchaseError(`${l.name}: 수량을 확인해 주세요`);
      const max = bad ? can_.bad : can_.ok;
      if (n > max) throw new PurchaseError(`${l.name}: ${bad ? "불합격분" : "받은 것"} 중 돌려보낼 수 있는 수량은 ${max}개입니다`);
      out.push({ poLineId: l.id, name: l.name, partCode: l.partCode, qty: n, unitWon: l.unitWon, bad, itemId: l.stockItemId });
    }
  }
  if (!out.length) throw new PurchaseError("돌려보낼 수량을 적어 주세요");
  const t = moneyOf(out);
  const id = await db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx as unknown as Db, "PR", now, o.branchId);
    const [r] = await tx
      .insert(purchaseReturn)
      .values({ docNo, branchId: o.branchId, orderId: o.id, supplierId: o.supplierId, repairOrderId: o.repairOrderId, reason: input.reason.trim().slice(0, 300), lines: out, supplyWon: t.supply, totalWon: t.total, createdBy: actorId, createdAt: now, updatedAt: now })
      .returning({ id: purchaseReturn.id, docNo: purchaseReturn.docNo });
    // 검수 기록의 '반품 대기'(불합격분)는 이 전표로 넘긴다: 그 발주서의 아직 처리 안 한 불합격 기록을 이 전표 번호로 닫는다
    if (out.some((x) => x.bad)) {
      const recs = await tx.select().from(purchaseReceipt).where(and(eq(purchaseReceipt.orderId, o.id), isNotNull(purchaseReceipt.badNote)));
      for (const rc of recs) if (!rc.returnDoneAt) await tx.update(purchaseReceipt).set({ returnDoneAt: now, returnNote: `반품 전표 ${r.docNo}` }).where(eq(purchaseReceipt.id, rc.id));
    }
    return r;
  });
  await writeAudit(db, { actorId, action: "purchase.return_create", entityType: "purchase_return", entityId: id.docNo, after: { po: o.docNo, lines: out.map((x) => `${x.name} ${x.qty}${x.bad ? "(불합격분)" : ""}`), total: t.total, reason: input.reason.trim() } });
  return id.id;
}

/** 작성 중일 때 줄·이유 고치기(수량 0이면 그 줄을 뺀다) */
export async function saveReturn(db: Db, actor: Actor, id: string, input: ReturnInput, now = new Date()) {
  mustOrder(actor);
  const r = await rtRow(db, id);
  if (r.status !== "draft") throw new PurchaseError(`${r.docNo}${josa(r.docNo, "은")} 작성 중이 아니라 고칠 수 없습니다`);
  if (!input.reason.trim()) throw new PurchaseError("반품 이유를 적어 주세요");
  const { lines, left } = await returnableOf(db, r.orderId);
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out: ReturnLine[] = [];
  for (const g of input.lines) {
    const l = byId.get(g.poLineId);
    if (!l) continue;
    const mine = (bad: boolean) => r.lines.filter((x) => x.poLineId === l.id && x.bad === bad).reduce((a, x) => a + x.qty, 0);
    const can_ = left.get(l.id)!;
    for (const [n, bad] of [[g.ok, false], [g.bad, true]] as const) {
      if (!n) continue;
      if (!Number.isInteger(n) || n < 0) throw new PurchaseError(`${l.name}: 수량을 확인해 주세요`);
      // 이 전표가 이미 잡은 수량은 다시 쓸 수 있다
      const max = (bad ? can_.bad : can_.ok) + mine(bad);
      if (n > max) throw new PurchaseError(`${l.name}: 돌려보낼 수 있는 수량은 ${max}개입니다`);
      out.push({ poLineId: l.id, name: l.name, partCode: l.partCode, qty: n, unitWon: l.unitWon, bad, itemId: l.stockItemId });
    }
  }
  if (!out.length) throw new PurchaseError("돌려보낼 수량을 적어 주세요. 반품하지 않을 거면 전표를 취소하세요");
  const t = moneyOf(out);
  await db.update(purchaseReturn).set({ lines: out, reason: input.reason.trim().slice(0, 300), supplyWon: t.supply, totalWon: t.total, updatedAt: now }).where(eq(purchaseReturn.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_save", entityType: "purchase_return", entityId: r.docNo, before: { lines: r.lines.length, total: r.totalWon }, after: { lines: out.length, total: t.total } });
}

/** 승인 요청. 전결은 발주와 같은 '발주·외주'(금액 = 돌려받을 합계). 간소화 '결재권자 본인 건 바로 승인'이면 대표가 올리는 순간 승인 */
export async function submitReturn(db: Db, actor: Actor, id: string, now = new Date()) {
  mustOrder(actor);
  const r = await rtRow(db, id);
  if (r.status !== "draft") throw new PurchaseError("작성 중인 반품 전표만 승인을 요청합니다");
  const role = await resolveApprover(db, "purchase", r.totalWon, actor.roles, seoulDate(now));
  await db.update(purchaseReturn).set({ status: "review", approverRole: role, submittedAt: now, backNote: null, updatedAt: now }).where(eq(purchaseReturn.id, id));
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_submit", entityType: "purchase_return", entityId: r.docNo, after: { total: r.totalWon, approver: role } });
  if ((await loadPolicy(db, seoulDate(now)))["simple.self_approve"] === 1 && actor.roles.includes("owner")) {
    await approveReturn(db, actor, id, true, "", now);
    return "self" as const;
  }
  await notifyRole(db, role, `반품 승인 요청: ${r.docNo} ${won(r.totalWon)} — ${r.reason}`, `pr-review-${id}-${now.getTime()}`, `/purchases/returns/${id}`);
  return role;
}

export async function approveReturn(db: Db, actor: Actor, id: string, ok: boolean, note: string, now = new Date()) {
  const r = await rtRow(db, id);
  if (r.status !== "review") throw new PurchaseError("승인 대기 중인 반품 전표가 아닙니다");
  const role = (r.approverRole as Role) ?? (await resolveApprover(db, "purchase", r.totalWon, r.createdBy ? await rolesOf(db, r.createdBy) : [], seoulDate(now)));
  if (!(actor.roles.includes(role) || actor.roles.includes("owner"))) throw new PurchaseError(`이 반품(${won(r.totalWon)})${josa("반품", "은")} ${ROLE_LABEL[role]}${josa(ROLE_LABEL[role], "이")} 승인합니다(전결 규정)`);
  if (r.createdBy === actor.id && !actor.roles.includes("owner")) throw new PurchaseError(`본인이 쓴 반품 전표는 ${ROLE_LABEL.owner}${josa(ROLE_LABEL.owner, "이")} 승인합니다`);
  if (!ok && !note.trim()) throw new PurchaseError("되돌리는 이유를 적어 주세요");
  await db
    .update(purchaseReturn)
    .set(ok ? { status: "approved", approvedBy: actor.id, approvedAt: now, updatedAt: now } : { status: "draft", backNote: note.trim(), updatedAt: now })
    .where(eq(purchaseReturn.id, id));
  await writeAudit(db, { actorId: actor.id, action: ok ? "purchase.return_approve" : "purchase.return_back", entityType: "purchase_return", entityId: r.docNo, after: { note: note.trim() || null } });
  await notifyRole(db, "plant_manager", ok ? `반품 승인: ${r.docNo} — 업체에 돌려보내세요` : `반품 되돌림: ${r.docNo} — ${note.trim()}`, `pr-decide-${id}-${now.getTime()}`, `/purchases/returns/${id}`, { actorId: actor.id });
}

/**
 * 업체에 보냄. 합격분만큼 외상매입금을 줄이고(채무 음수 줄), 차량 부품은 수리 건 원가에서·재고 품목은 재고에서 뺀다.
 * 날짜는 보낸 날(그 달을 마감했으면 오늘)
 */
export async function sendReturn(db: Db, actor: Actor, id: string, input: { via: string }, now = new Date()) {
  mustOrder(actor);
  const r = await rtRow(db, id);
  if (r.status === "draft" || r.status === "review") throw new PurchaseError("승인 전에는 업체에 보낼 수 없습니다");
  if (r.status !== "approved") throw new PurchaseError("이미 보낸 반품 전표입니다");
  if (!isReturnVia(input.via)) throw new PurchaseError("돌려보낸 방법을 골라 주세요");
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, r.orderId));
  const [s] = r.supplierId ? await db.select().from(supplier).where(eq(supplier.id, r.supplierId)) : [];
  const [ro] = r.repairOrderId ? await db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, r.repairOrderId)) : [];
  const okLines = r.lines.filter((l) => !l.bad);
  const itemIds = [...new Set(okLines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const items = new Map((itemIds.length ? await db.select().from(stockItem).where(inArray(stockItem.id, itemIds)) : []).map((i) => [i.id, i]));
  // 재고에서 뺄 품목(차량 부품을 수리 건에 바로 쓴 것은 사용을 되돌린 뒤 빼므로 재고 수량은 그대로): 지금 재고가 모자라면 막는다(이미 썼으면 반품할 수 없다)
  const usedOnRo = (it: typeof stockItem.$inferSelect) => it.kind === "car_part" && o.kind === "repair" && !!o.repairOrderId && !it.expiryTracked;
  for (const l of okLines) {
    const it = l.itemId ? items.get(l.itemId) : null;
    if (!it || it.trackMode === "none" || usedOnRo(it)) continue;
    const need = okLines.filter((x) => x.itemId === it.id).reduce((a, x) => a + x.qty, 0) * packOf(it);
    if (it.qty < need) throw new PurchaseError(`${it.name}: 재고가 ${it.qty}${it.unit}뿐입니다(돌려보낼 ${need}${it.unit}). 이미 썼으면 반품할 수 없으니 수량을 고치세요`);
  }
  const today = seoulDate(now);
  // 반품은 보낸 날(오늘) 생긴다. 지난 달을 마감했어도 오늘 날짜라 마감 숫자는 바뀌지 않는다
  const on = today;
  const outTrade = (await loadPolicy(db, today))["money.outsource_trade"] === 1;
  // 이 발주서의 채무(입고) 줄: 같은 계정·결제 조건·지급 기한을 따른다
  const [base] = await db.select().from(payable).where(and(eq(payable.sourceId, r.orderId), ne(payable.kind, "prepay"))).orderBy(desc(payable.createdAt)).limit(1);
  await db.transaction(async (tx) => {
    for (const l of okLines) {
      const it0 = l.itemId ? items.get(l.itemId) : null;
      if (!it0 || it0.trackMode === "none") continue;
      const [it] = await tx.select().from(stockItem).where(eq(stockItem.id, it0.id));
      const n = l.qty * packOf(it);
      const unit = l.unitWon / packOf(it);
      if (usedOnRo(it)) {
        // 수리 건 사용을 되돌린다(+): 그 수리 건 부품 원가에서 빠진다
        const u = await postMove(tx, it, { branchId: r.branchId, qty: n, reason: "use", ref: ro?.docNo ?? r.docNo, repairOrderId: r.repairOrderId, note: `${r.docNo} 반품 — 사용 되돌림`, by: actor.id, at: now }, unit);
        it.qty += n;
        it.valueWon = u.balWon;
      }
      const c = await postMove(tx, it, { branchId: r.branchId, qty: -n, reason: "return", ref: r.docNo, note: `${o?.docNo ?? ""} 업체에 반품`, by: actor.id, at: now });
      await tx.update(stockItem).set({ qty: it.qty - n, valueWon: c.balWon, updatedAt: now }).where(eq(stockItem.id, it.id));
    }
    if (r.totalWon > 0) {
      const cats = okLines.map((l) => ({ category: (l.itemId && items.get(l.itemId) ? itemExpCategory(items.get(l.itemId)!) : null) ?? base?.category ?? (o?.kind === "stock" ? "consumable" : "parts"), won: l.qty * l.unitWon }));
      const category = base?.category ?? cats.sort((a, b) => b.won - a.won)[0]?.category ?? "parts";
      await tx.insert(payable).values({
        kind: base?.kind ?? payableKind(category, outTrade),
        supplierId: r.supplierId,
        payeeName: s?.name ?? base?.payeeName ?? "(업체 없음)",
        sourceKind: "return",
        sourceId: r.id,
        sourceNo: r.docNo,
        category,
        split: [],
        supplyWon: -r.supplyWon,
        vatWon: -(r.totalWon - r.supplyWon),
        amountWon: -r.totalWon,
        accruedOn: on,
        // 아직 안 낸 입고 채무가 있으면 그 기한에 같이 빠지게, 이미 냈으면 다음 지급 때 뺀다(오늘)
        dueOn: base && base.dueOn >= on ? base.dueOn : on,
        payTerm: base?.payTerm ?? "now",
        createdAt: now,
      });
    }
    await tx.update(purchaseReturn).set({ status: "sent", sentAt: now, sentBy: actor.id, sentVia: input.via, updatedAt: now }).where(eq(purchaseReturn.id, id));
  });
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_send", entityType: "purchase_return", entityId: r.docNo, after: { via: RETURN_VIA[input.via], total: r.totalWon, po: o?.docNo } });
  if (r.totalWon > 0) await notifyRole(db, "accounting", `반품 ${r.docNo}: ${s?.name ?? ""} 외상매입금 ${won(r.totalWon)} 줄어듦 — 업체 마이너스 세금계산서를 받으면 반품 전표에 적으세요`, `pr-sent-${id}`, `/purchases/returns/${id}`);
}

/** 업체 확인(끝): 업체가 받았다고 한 날과 업체 반품 전표·마이너스 세금계산서 번호 */
export async function doneReturn(db: Db, actor: Actor, id: string, input: { doneOn: string; supplierRef: string }, now = new Date()) {
  if (!can(actor, "purchase.order") && !can(actor, "purchase.invoice")) throw new PurchaseError("업체 확인은 공장장·회계·대표가 적습니다");
  const r = await rtRow(db, id);
  if (r.status !== "sent") throw new PurchaseError("업체에 보낸 반품 전표만 확인을 적습니다");
  if (!DATE.test(input.doneOn)) throw new PurchaseError("업체가 받은 날을 확인해 주세요");
  if (input.doneOn > seoulDate(now)) throw new PurchaseError("앞으로의 날짜는 적을 수 없습니다");
  const ref = input.supplierRef.trim().slice(0, 60) || null;
  await db.update(purchaseReturn).set({ status: "done", doneAt: now, doneBy: actor.id, doneOn: input.doneOn, supplierRef: ref, updatedAt: now }).where(eq(purchaseReturn.id, id));
  if (ref) await db.update(payable).set({ invoiceNo: ref }).where(and(eq(payable.sourceId, id), eq(payable.sourceKind, "return")));
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_done", entityType: "purchase_return", entityId: r.docNo, after: { doneOn: input.doneOn, supplierRef: ref } });
}

/** 취소: 업체에 보내기 전에만(보낸 뒤는 돈·재고가 바뀌어 되돌릴 수 없다) */
export async function cancelReturn(db: Db, actor: Actor, id: string, reason: string, now = new Date()) {
  mustOrder(actor);
  const r = await rtRow(db, id);
  if (r.status === "sent" || r.status === "done") throw new PurchaseError("업체에 보낸 반품은 취소할 수 없습니다. 업체가 다시 보내 주면 새 발주로 받으세요");
  if (r.status === "cancelled") throw new PurchaseError("이미 취소했습니다");
  if (!reason.trim()) throw new PurchaseError("취소 이유를 적어 주세요");
  await db.update(purchaseReturn).set({ status: "cancelled", cancelReason: reason.trim(), updatedAt: now }).where(eq(purchaseReturn.id, id));
  // 이 전표로 넘겼던 검수 '반품 대기'는 다시 대기로
  await db.update(purchaseReceipt).set({ returnDoneAt: null, returnNote: null }).where(and(eq(purchaseReceipt.orderId, r.orderId), eq(purchaseReceipt.returnNote, `반품 전표 ${r.docNo}`)));
  await writeAudit(db, { actorId: actor.id, action: "purchase.return_cancel", entityType: "purchase_return", entityId: r.docNo, after: { reason: reason.trim() } });
}

export async function getReturn(db: Db, id: string) {
  const r = await rtRow(db, id);
  const [o] = await db.select().from(purchaseOrder).where(eq(purchaseOrder.id, r.orderId));
  const [sup] = r.supplierId ? await db.select().from(supplier).where(eq(supplier.id, r.supplierId)) : [];
  const [ro] = r.repairOrderId
    ? await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, plateNo: vehicle.plateNo, model: vehicle.model }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, r.repairOrderId))
    : [];
  const { lines: poLines, left } = await returnableOf(db, r.orderId);
  const [pay] = await db.select().from(payable).where(and(eq(payable.sourceId, r.id), eq(payable.sourceKind, "return")));
  const uids = [...new Set([r.createdBy, r.approvedBy, r.sentBy, r.doneBy].filter((x): x is string => !!x))];
  const names = new Map((uids.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, uids)) : []).map((u) => [u.id, u.name]));
  return { r, o, supplier: sup ?? null, ro: ro ?? null, left, poLines, payable: pay ?? null, names };
}

/** 발주서 화면: 그 발주서의 반품 전표들 */
export async function returnsOfOrder(db: Db, orderId: string) {
  return db.select().from(purchaseReturn).where(eq(purchaseReturn.orderId, orderId)).orderBy(asc(purchaseReturn.createdAt));
}

/** 발주·입고 목록 '반품' 탭 */
export async function listReturns(db: Db, max = 300) {
  return db
    .select({ r: purchaseReturn, poNo: purchaseOrder.docNo, supplierName: supplier.name, plateNo: vehicle.plateNo })
    .from(purchaseReturn)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseReturn.orderId))
    .leftJoin(supplier, eq(supplier.id, purchaseReturn.supplierId))
    .leftJoin(repairOrder, eq(repairOrder.id, purchaseReturn.repairOrderId))
    .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .orderBy(desc(purchaseReturn.createdAt))
    .limit(max);
}

/** 내 할 일: 승인할 반품, 작성 중·승인된 반품(보내기), 보낸 지 오래인데 업체 확인 없는 반품 */
export async function returnTodos(db: Db, actor: Actor, today: string) {
  const out: { key: string; when: "late" | "today" | "soon"; what: string; detail?: string; href: string; action: string }[] = [];
  const rows = await db.select({ r: purchaseReturn, supplierName: supplier.name }).from(purchaseReturn).leftJoin(supplier, eq(supplier.id, purchaseReturn.supplierId)).where(inArray(purchaseReturn.status, ["draft", "review", "approved", "sent"]));
  for (const { r, supplierName } of rows) {
    const href = `/purchases/returns/${r.id}`;
    const label = `${r.docNo}${supplierName ? ` ${supplierName}` : ""}`;
    if (r.status === "review" && r.approverRole && (actor.roles.includes(r.approverRole as Role) || actor.roles.includes("owner")) && r.createdBy !== actor.id)
      out.push({ key: `pr-rv-${r.id}`, when: "today", what: `반품 승인: ${label} ${won(r.totalWon)}`, detail: r.reason, href, action: "승인하기" });
    if (can(actor, "purchase.order")) {
      if (r.status === "draft") out.push({ key: `pr-dr-${r.id}`, when: "today", what: `반품 작성 중: ${label}`, detail: r.backNote ? `되돌림: ${r.backNote}` : "확인하고 승인 요청", href, action: "이어 쓰기" });
      if (r.status === "approved") out.push({ key: `pr-send-${r.id}`, when: "today", what: `반품 보내기: ${label}`, detail: "승인됐습니다. 업체에 돌려보내세요", href, action: "보냈음" });
    }
    if (r.status === "sent" && r.sentAt && (can(actor, "purchase.order") || can(actor, "purchase.invoice")) && !actor.roles.includes("owner")) {
      const sent = seoulDate(r.sentAt);
      if (addDays(sent, 7) <= today) out.push({ key: `pr-done-${r.id}`, when: "soon", what: `반품 업체 확인: ${label}`, detail: `${sent} 보냄 — 업체 반품 전표·마이너스 세금계산서를 받으면 적으세요`, href, action: "확인 적기" });
    }
  }
  return out;
}
