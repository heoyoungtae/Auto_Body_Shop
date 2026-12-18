// 최종 검사(F-05-01)와 출고(점검·정비명세서 별지 제89호의2, 인수 확인 F-05-02) — STD-05.
// 검사자는 주 작업자가 아니어야 하고(공장장만 예외, 사유 기록), 불합격이면 재작업 공정이 생겨 다시 검사한다.
// 합격하면 출고 대기. 정비명세서는 승인한 견적 줄로 만들고, 고객 인수 서명을 받으면 출고된다.
import { carText } from "@/modules/customer/generations";
import { notifyLinkIssues } from "./item-link-store";
import { makeLink } from "@/modules/carbook/link";
import { branchShopInfo } from "@/modules/platform/branch";
import { can, rolesFor } from "@/modules/auth/permissions";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appUser, customer, estimate, estimateLine, inspection, repairOrder, repairStatement, vehicle, vehicleColor, workOrder, workStep } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import type { Role } from "@/modules/auth/roles";
import { phoneForNotice } from "@/modules/customer/service";
import { sendNotice } from "@/modules/messaging/service";
import { issueNc } from "@/modules/quality/nc";
import { writeAudit } from "@/modules/platform/audit";
import { branchDocNo, nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy, type Policy } from "@/modules/platform/policy";
import { shopMissing } from "@/modules/platform/shop";
import { userSignature } from "@/modules/auth/signature";
import { inspectorIssue } from "@/modules/staff/service";
import { mayInspect } from "./quick-inspect";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, removeStored, sniffImage, storeFile } from "@/modules/platform/storage";
import { addDays, seoulDate } from "@/modules/platform/time";
import { totals } from "./estimate-rules";
import { afterCreditDelivery, creditCheck } from "@/modules/money/credit";
import { loadGroups, loadWorkBasis } from "./work-basis-store";
import { activeInspect } from "./work-basis";
import { DELIVERY_NOTICES, judge, legalFreeDays, PAY_METHODS, type InspectInput } from "./inspect-rules";
import { processLabel } from "./work-rules";
import { receiptView, recordPayment } from "@/modules/money/receipts";
import { isPayInMethod, isReceiptKind, receiptProblem, type PayInMethod } from "@/modules/money/rules";
import { assertOpenDay } from "@/modules/money/lock";
import { noteAppPhoto } from "./photo-meta";
import { josa } from "@/modules/platform/josa";

export class InspectError extends UserError {}
type Actor = { id: string; roles: Role[] };
const DESK: Role[] = rolesFor("delivery.do");

async function roRow(db: Db, id: string) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, id));
  if (!r) throw new InspectError("없는 수리 건입니다");
  return r;
}
async function currentWo(db: Db, roId: string) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  if (!w) throw new InspectError("작업 지시서가 없습니다");
  return w;
}
const processesOf = async (db: Db, woId: string) => [...new Set((await db.select({ p: workStep.process }).from(workStep).where(eq(workStep.workOrderId, woId))).map((x) => x.p))];

/** 검사 시작: 검사자를 정하고 독립성을 확인한다. 진행 중인 회차가 있으면 그것을 돌려준다 */
export async function startInspection(db: Db, actor: Actor, roId: string, independenceNote = "", now = new Date()) {
  if (!(await mayInspect(db, actor))) throw new InspectError("최종 검사는 품질 담당·공장장·대표와 설정 › 작업장 태블릿 '상품화 완료 누르기'에 든 사람이 합니다");
  const r = await roRow(db, roId);
  if (r.status !== "inspecting") throw new InspectError("작업이 모두 끝나 검사 대기인 수리 건만 검사합니다");
  const [open] = await db.select().from(inspection).where(and(eq(inspection.repairOrderId, roId), isNull(inspection.result)));
  if (open) return { id: open.id, created: false };
  const w = await currentWo(db, roId);
  const workers = (await db.select({ a: workStep.assignee, e: workStep.endedBy }).from(workStep).where(eq(workStep.workOrderId, w.id))).flatMap((x) => [x.a, x.e]);
  let note: string | null = null;
  // 작업한 사람도 검사(정책값 inspect.self_ok 1, 대표 2026-12-12): 막지 않고 검사표에 표시만
  const selfOk = workers.includes(actor.id) && (await loadPolicy(db, seoulDate(now)))["inspect.self_ok"] === 1;
  if (selfOk) note = independenceNote.trim() || "검사자가 이 차 작업에 참여";
  else if (workers.includes(actor.id)) {
    if (!actor.roles.includes("plant_manager") && !actor.roles.includes("owner")) throw new InspectError("이 차를 작업한 사람은 검사할 수 없습니다(검사 독립성). 다른 검사자나 공장장이 검사합니다");
    if (!independenceNote.trim()) throw new InspectError("이 차를 작업했습니다. 인원이 부족해 직접 검사하는 사유를 적어 주세요(STD-05 3절)");
    note = independenceNote.trim();
  }
  const skill = await inspectorIssue(db, actor.id);
  if (skill) throw new InspectError(skill);
  const prev = await db.select({ round: inspection.round }).from(inspection).where(eq(inspection.repairOrderId, roId)).orderBy(desc(inspection.round)).limit(1);
  const [i] = await db.insert(inspection).values({ repairOrderId: roId, workOrderId: w.id, round: (prev[0]?.round ?? 0) + 1, inspector: actor.id, independenceNote: note, startedAt: now }).returning({ id: inspection.id });
  await writeAudit(db, { actorId: actor.id, action: "inspect.start", entityType: "repair_order", entityId: r.docNo, after: { round: (prev[0]?.round ?? 0) + 1, independenceNote: note } });
  return { id: i.id, created: true };
}

/** 이 검사자가 지난번 적은 '직접 검사 사유'(다음 검사 때 미리 채워 다시 치지 않게). 없으면 기본 문구 */
export async function lastIndependenceNote(db: Db, inspectorId: string) {
  const [r] = await db
    .select({ note: inspection.independenceNote })
    .from(inspection)
    .where(and(eq(inspection.inspector, inspectorId), isNotNull(inspection.independenceNote)))
    .orderBy(desc(inspection.startedAt))
    .limit(1);
  return r?.note ?? "검사 인원이 부족해 작업에 참여한 공장장이 직접 검사함(작업과 따로 항목마다 다시 확인)";
}

async function openInspection(db: Db, actor: Actor, inspectionId: string) {
  const [i] = await db.select().from(inspection).where(eq(inspection.id, inspectionId));
  if (!i) throw new InspectError("없는 검사입니다");
  if (i.result) throw new InspectError("이미 판정한 검사입니다");
  if (i.inspector !== actor.id && !actor.roles.includes("owner")) throw new InspectError("검사를 시작한 검사자만 이어 합니다");
  return i;
}

export async function addInspectionPhoto(db: Db, actor: Actor, inspectionId: string, bytes: Uint8Array) {
  const i = await openInspection(db, actor, inspectionId);
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new InspectError("사진이 비었거나 너무 큽니다(6MB까지)");
  const type = sniffImage(bytes);
  if (!type) throw new InspectError("사진 파일만 올릴 수 있습니다(JPG·PNG·WEBP)");
  if (i.photos.length >= 20) throw new InspectError("검사 사진은 20장까지입니다");
  const r = await roRow(db, i.repairOrderId);
  const path = await storeFile(`ro/${r.docNo}/qc`, bytes, IMAGE_TYPES[type]);
  await noteAppPhoto(db, path, bytes);
  await db.update(inspection).set({ photos: [...i.photos, path] }).where(eq(inspection.id, inspectionId));
}

export async function removeInspectionPhoto(db: Db, actor: Actor, inspectionId: string, path: string) {
  const i = await openInspection(db, actor, inspectionId);
  if (!i.photos.includes(path)) return;
  await db.update(inspection).set({ photos: i.photos.filter((p) => p !== path) }).where(eq(inspection.id, inspectionId));
  await removeStored(path);
}

/** 간소화 '최종 검사 전부 합격·도막 측정 생략'(simple.qc_quick): 자비 건만 도막 두께를 묻지 않는다(보험 건은 표준대로) */
const skipFilm = (p: Policy, r: { insurance: string }) => p["simple.qc_quick"] === 1 && r.insurance === "self";

/** 간소화 '최종 검사 사진에 마무리 공정 사진 인정'(simple.qc_photo_reuse): 자비 건만, 마무리 묶음(연마·보정·조립)에서 찍은 사진 장수 */
async function reusedPhotos(db: Db, p: Policy, r: { insurance: string }, workOrderId: string) {
  if (p["simple.qc_photo_reuse"] !== 1 || r.insurance !== "self") return 0;
  const finish = (await loadGroups(db)).find((g) => g.key === "finish")?.processes ?? [];
  const rows = await db.select({ process: workStep.process, photos: workStep.photos }).from(workStep).where(eq(workStep.workOrderId, workOrderId));
  return rows.filter((x) => finish.includes(x.process)).reduce((a, x) => a + x.photos.length, 0);
}

/** 인수 서명이 필요한가. 간소화 '출고 인수 서명 생략'(simple.deliver_sign_skip)이 켜져 있어도 대리인·보험 건은 받는다 */
export const needDeliverSign = (p: Policy, r: { insurance: string }, proxy: boolean) => !(p["simple.deliver_sign_skip"] === 1 && r.insurance === "self" && !proxy);

/** 판정. 합격이면 출고 대기, 불합격이면 재작업 공정을 만들고 작업으로 되돌린다 */
export async function judgeInspection(db: Db, actor: Actor, inspectionId: string, input: InspectInput, now = new Date()) {
  const i = await openInspection(db, actor, inspectionId);
  const r = await roRow(db, i.repairOrderId);
  const p = await loadPolicy(db, seoulDate(now));
  const res = judge(await processesOf(db, i.workOrderId), input, i.photos.length + (await reusedPhotos(db, p, r, i.workOrderId)), { gapMm: p["inspect.gap_mm"], filmMin: p["inspect.film_min_um"], filmMax: p["inspect.film_max_um"], photos: p["inspect.after_photos"], skipFilm: skipFilm(p, r) }, activeInspect(await loadWorkBasis(db)));
  if (!res.pass && !input.failNote.trim()) throw new InspectError(`불합격입니다(${res.fails.map((f) => f.why).join(" / ")}). 결함 위치와 내용을 적어 주세요`);
  await db.transaction(async (tx) => {
    await tx
      .update(inspection)
      .set({ passed: input.passed, gapMm: input.gapMm == null ? null : Math.round(input.gapMm * 10), filmUm: input.filmUm, result: res.pass ? "pass" : "fail", fails: res.fails, failNote: input.failNote.trim() || null, judgedAt: now })
      .where(eq(inspection.id, inspectionId));
    if (res.pass) {
      await tx.update(repairOrder).set({ status: "ready", updatedAt: now }).where(eq(repairOrder.id, r.id));
    } else {
      const steps = await tx.select({ seq: workStep.seq }).from(workStep).where(eq(workStep.workOrderId, i.workOrderId));
      await tx.insert(workStep).values({ workOrderId: i.workOrderId, seq: Math.max(0, ...steps.map((s) => s.seq)) + 1, process: "rework", lineIds: [], note: `${i.round}차 검사 불합격: ${res.fails.map((f) => f.why).join(" / ")} — ${input.failNote.trim()}` });
      await tx.update(workOrder).set({ status: "working", completedAt: null, updatedAt: now }).where(eq(workOrder.id, i.workOrderId));
      await tx.update(repairOrder).set({ status: "working", updatedAt: now }).where(eq(repairOrder.id, r.id));
    }
  });
  await writeAudit(db, { actorId: actor.id, action: res.pass ? "inspect.pass" : "inspect.fail", entityType: "repair_order", entityId: r.docNo, after: { round: i.round, fails: res.fails } });
  if (res.pass) await notifyRole(db, "advisor", `최종 검사 합격: ${r.docNo} — 고객에게 완료 안내를 보내고 인도 일시를 정하세요`, `qc-pass-${r.docNo}-${i.round}`, `/repairs/${r.id}/delivery`, { actorId: actor.id });
  else {
    await notifyRole(db, "plant_manager", `최종 검사 불합격(${i.round}차): ${r.docNo} — 재작업 담당을 정하세요`, `qc-fail-${r.docNo}-${i.round}`, `/work/${i.workOrderId}`);
    // 최종 검사 불합격은 부적합 자동 발행(설계 6.3). 같은 차의 안 끝난 보고서가 있으면 그것을 쓴다
    await issueNc(db, actor.id, { source: "inspect", refType: "repair_order", refId: r.id, refLabel: r.docNo, content: `${i.round}차 최종 검사 불합격: ${res.fails.map((f) => f.why).join(" / ")} — ${input.failNote.trim()}`, immediate: "재작업 공정 지시(작업 지시서)" }, now);
    if (i.round >= 2) await notifyRole(db, "quality", `같은 차 ${i.round}회 연속 불합격: ${r.docNo} — 원인 분석·시정 조치(7일 안, STD-05 6.5)`, `qc-repeat-${r.docNo}-${i.round}`, `/repairs/${r.id}/inspect`);
  }
  return res;
}

export async function inspectionsOf(db: Db, roId: string) {
  const rows = await db.select().from(inspection).where(eq(inspection.repairOrderId, roId)).orderBy(asc(inspection.round));
  const names = await db.select({ id: appUser.id, name: appUser.name }).from(appUser);
  return rows.map((x) => ({ ...x, inspectorName: names.find((n) => n.id === x.inspector)?.name ?? "", gap: x.gapMm == null ? null : x.gapMm / 10 }));
}

/** 검사 화면에 필요한 것: 공정·작업자·사진 장수 기준·정책값 */
export async function inspectionContext(db: Db, roId: string, now = new Date()) {
  const r = await roRow(db, roId);
  const w = await currentWo(db, roId);
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, w.id)).orderBy(asc(workStep.seq));
  const p = await loadPolicy(db, seoulDate(now));
  return { ro: r, wo: w, steps, processes: [...new Set(steps.map((s) => s.process))], workers: [...new Set(steps.flatMap((s) => [s.assignee, s.endedBy]).filter((x): x is string => !!x))], limits: { gapMm: p["inspect.gap_mm"], filmMin: p["inspect.film_min_um"], filmMax: p["inspect.film_max_um"], photos: p["inspect.after_photos"], skipFilm: skipFilm(p, r) }, quick: p["simple.qc_quick"] === 1, selfOk: p["inspect.self_ok"] === 1, reused: await reusedPhotos(db, p, r, w.id) };
}

// ── 출고
function mustDesk(a: Actor) {
  if (!a.roles.some((r) => DESK.includes(r))) throw new InspectError("출고는 상담원·공장장·대표가 합니다");
}

/** 고객에게 수리 완료 안내(알림톡·문자) */
export async function sendReadyNotice(db: Db, actor: Actor, roId: string, now = new Date(), f: typeof fetch = fetch) {
  mustDesk(actor);
  const r = await roRow(db, roId);
  if (r.status !== "ready") throw new InspectError("최종 검사에 합격한 차만 완료 안내를 보냅니다");
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId));
  const w = await currentWo(db, roId);
  const steps = await db.select({ p: workStep.process }).from(workStep).where(eq(workStep.workOrderId, w.id));
  const what = [...new Set(steps.map((s) => s.p).filter((x) => !["detach", "assemble", "mask", "dry", "color", "rework"].includes(x)))].map(processLabel).join("·") || "외관 수리";
  const p = await phoneForNotice(db, r.customerId);
  // 내 차 수첩 링크(그 수리 건만 보는 로그인, 90일). 링크의 비밀 부분은 발송 기록에 남기지 않는다
  const link = await makeLink(db, r.customerId, roId, now);
  const res = await sendNotice(db, { key: "ready_notice", to: p.to, vars: { 고객명: p.name, 차량번호: v.plateNo, 작업내용: what, 수첩링크: link.url }, purpose: "수리 완료 안내", customerName: p.name, ref: r.docNo, sentBy: actor.id, secret: link.token, push: { customerId: r.customerId, url: `/my` } }, f);
  if (res.ok) await db.update(repairOrder).set({ readyNoticeAt: now, updatedAt: now }).where(eq(repairOrder.id, roId));
  return res;
}

async function approvedEstimateOf(db: Db, roId: string) {
  const [w] = await db.select({ e: workOrder.estimateId }).from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  if (!w) throw new InspectError("작업 지시서가 없습니다");
  const [e] = await db.select().from(estimate).where(eq(estimate.id, w.e));
  return e;
}

/** 일반 고객 부품대기 선납 출고(대표 2026-12-10): 먼저 출고 때 발행한 명세서에 남는 표시 */
export type StatementPending = { text: string; parts: string[]; lineIds: string[]; outOn: string; doneOn?: string | null };
/** 기다리는 부품 줄 이름 뒤에 붙는 표시 */
export const PENDING_MARK = " (부품 입고 후 작업)";

/** 정비명세서 값 만들기: 승인한 견적 줄·차량·사업자·보증을 이때 값으로 고정. pendingIds 줄은 이름 뒤에 '부품 입고 후 작업' */
async function draftStatement(db: Db, actor: Actor, r: typeof repairOrder.$inferSelect, mileageOut: number | null, now: Date, pendingIds: readonly string[] = []) {
  const shop = await branchShopInfo(db, r.branchId);
  const missing = shopMissing(shop);
  if (missing.length) throw new InspectError(`설정 › 사업장 정보에 ${missing.join("·")}${josa(missing.join("·"), "이")} 비어 있어 발급할 수 없습니다`);
  const e = await approvedEstimateOf(db, r.id);
  const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true))).orderBy(asc(estimateLine.seq));
  const t = totals(lines);
  const [v] = await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, r.vehicleId));
  const [c] = await db.select({ name: customer.name }).from(customer).where(eq(customer.id, r.customerId));
  const [writer] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, actor.id));
  const w = await currentWo(db, r.id);
  const today = seoulDate(now);
  const p = await loadPolicy(db, today);
  const procs = await processesOf(db, w.id);
  const warranty = [
    procs.some((x) => x === "paint" || x === "sheet") ? { kind: "도장·판금", until: addMonths(today, p["warranty.paint_months"]) } : null,
  ].filter(Boolean);
  const pend = new Set(pendingIds);
  const snapshot: Record<string, unknown> = {
    owner: c?.name ?? "",
    plateNo: v.plateNo,
    carName: carText(v),
    mileage: mileageOut,
    registeredOn: v.registeredOn,
    requestedOn: seoulDate(r.inAt),
    completedOn: w.completedAt ? seoulDate(w.completedAt) : today,
    shop,
    writer: writer?.name ?? null,
    writerSign: await userSignature(db, actor.id),
    estimateNo: e.docNo,
    // 보증 재작업 줄은 이름 뒤에 '(보증)'을 붙여 0원인 까닭이 보이게(대표 2026-12-07)
    lines: lines.map((l) => ({ payer: l.payer, category: l.category, name: `${l.warrantyWon != null ? `${l.name} (보증)` : l.name}${pend.has(l.id) ? PENDING_MARK : ""}`, partCode: l.partCode, partNo: l.partNo, qty: l.qty, unitWon: l.unitWon, laborWon: l.laborWon })),
    byPayer: { insurance: totals(lines.filter((l) => l.payer === "insurance")).total, general: totals(lines.filter((l) => l.payer !== "insurance")).total },
    warranty,
    legalFreeDays: legalFreeDays(v.registeredOn, mileageOut, today),
    noWashDays: p["delivery.no_wash_days"],
  };
  return { e, t, snapshot, today };
}

/** 정비명세서 발급: 승인한 견적 줄로 금액을 정하고(승인 없는 증가분 없음), 차량·사업자·보증을 이때 값으로 고정 */
export async function issueStatement(db: Db, actor: Actor, roId: string, input: { mileageOut: number | null }, now = new Date()) {
  mustDesk(actor);
  const r = await roRow(db, roId);
  if (r.status !== "ready") throw new InspectError("최종 검사에 합격한 차만 정비명세서를 발급합니다");
  const [old] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
  if (old) {
    await finishPrepaid(db, actor, old, r, now);
    return { id: old.id, created: false };
  }
  if (input.mileageOut == null) throw new InspectError("출고 때 주행거리를 계기판에서 다시 읽어 적어 주세요(STD-04 4.4)");
  if (r.mileage != null && input.mileageOut < r.mileage) throw new InspectError(`출고 주행거리가 입고 때(${r.mileage.toLocaleString("ko-KR")}km)보다 작습니다`);
  const { e, t, snapshot, today } = await draftStatement(db, actor, r, input.mileageOut, now);
  return db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "IV", now, r.branchId);
    const [s] = await tx.insert(repairStatement).values({ docNo, repairOrderId: roId, estimateId: e.id, snapshot, partsWon: t.parts, laborWon: t.labor, vatWon: t.vat, totalWon: t.total, mileageOut: input.mileageOut, issuedOn: today, issuedBy: actor.id }).returning({ id: repairStatement.id });
    await tx.update(vehicle).set({ mileage: input.mileageOut, updatedAt: now }).where(eq(vehicle.id, r.vehicleId));
    await writeAudit(tx, { actorId: actor.id, action: "statement.issue", entityType: "repair_order", entityId: r.docNo, after: { docNo, total: t.total } });
    return { id: s.id, created: true };
  });
}

/**
 * 일반 고객 부품대기 선납 출고(대표 2026-12-10 "선납 부품대기 출고는 정비 명세에 부품 입고 시 해당 수리를 진행한다는 문구"):
 * 작업 중이라도 승인 견적 전부로 정비명세서를 먼저 발행하고, 기다리는 부품 줄에 '부품 입고 후 작업', 아래에 문구를 남긴다.
 * 주행거리는 입고 때 값. 이미 발행한 명세서가 있으면(두 번째 부품대기) 문구·줄을 새로 맞춘다
 */
export async function issuePrepaidStatement(db: Db, actor: Actor, roId: string, pending: Omit<StatementPending, "doneOn">, now = new Date()) {
  const r = await roRow(db, roId);
  if (r.status !== "working") throw new InspectError("작업 중인 수리 건만 부품대기 선납 명세서를 발행합니다");
  const [old] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
  const mileage = old?.mileageOut ?? r.mileage ?? null;
  const { e, t, snapshot, today } = await draftStatement(db, actor, r, mileage, now, pending.lineIds);
  const snap = { ...snapshot, pending: { ...pending, doneOn: null } };
  if (old) {
    await db.update(repairStatement).set({ estimateId: e.id, snapshot: snap, partsWon: t.parts, laborWon: t.labor, vatWon: t.vat, totalWon: t.total }).where(eq(repairStatement.id, old.id));
    await writeAudit(db, { actorId: actor.id, action: "statement.prepaid", entityType: "repair_order", entityId: r.docNo, after: { docNo: old.docNo, total: t.total, parts: pending.parts } });
    return { id: old.id, docNo: old.docNo, total: t.total, created: false };
  }
  return db.transaction(async (tx) => {
    const docNo = await branchDocNo(tx, "IV", now, r.branchId);
    const [s] = await tx.insert(repairStatement).values({ docNo, repairOrderId: roId, estimateId: e.id, snapshot: snap, partsWon: t.parts, laborWon: t.labor, vatWon: t.vat, totalWon: t.total, mileageOut: mileage, issuedOn: today, issuedBy: actor.id }).returning({ id: repairStatement.id });
    await writeAudit(tx, { actorId: actor.id, action: "statement.prepaid", entityType: "repair_order", entityId: r.docNo, after: { docNo, total: t.total, parts: pending.parts } });
    return { id: s.id, docNo, total: t.total, created: true };
  });
}

/**
 * 선납 명세서 마무리(부품 달고 마지막 출고): 그때 승인 견적으로 줄·금액을 다시 맞추고(변경 견적으로 늘어난 몫은 남은 돈으로 받는다)
 * '부품 작업 완료일'을 적는다. 선납 명세서가 아니거나 이미 마쳤으면 그대로
 */
async function finishPrepaid(db: Db, actor: Actor, st: typeof repairStatement.$inferSelect, r: typeof repairOrder.$inferSelect, now: Date) {
  const pend = (st.snapshot as { pending?: StatementPending }).pending;
  if (!pend || pend.doneOn) return st;
  const { e, t, snapshot, today } = await draftStatement(db, actor, r, st.mileageOut, now);
  const snap = { ...snapshot, pending: { ...pend, doneOn: today } };
  const [n] = await db.update(repairStatement).set({ estimateId: e.id, snapshot: snap, partsWon: t.parts, laborWon: t.labor, vatWon: t.vat, totalWon: t.total }).where(eq(repairStatement.id, st.id)).returning();
  await writeAudit(db, { actorId: actor.id, action: "statement.prepaid_done", entityType: "repair_order", entityId: r.docNo, before: { total: st.totalWon }, after: { docNo: st.docNo, total: t.total, doneOn: today } });
  return n;
}

function addMonths(date: string, months: number) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

export type DeliverInput = { /** 간소화 '출고 때 입금 전표 자동': 현금·이체 증빙과 승인 번호(카드는 카드 전표) */ receiptKind?: string; receiptNo?: string; payMethod: string; notices: string[]; receiverName: string; proxy: boolean; proxyNote: string; signaturePng: Uint8Array | null; /** 외상 경고(한도·연체)를 보고 출고하기로 확인함 */ creditOk?: boolean; /** 상품화 완료 자동 출고(사람 인도 없음): 인수 서명 받지 않음 */ noSign?: boolean };

/** 인도: 안내 확인 4가지, 수납, 인수 서명(대리인이면 위임 확인) → 출고 */
export async function deliver(db: Db, actor: Actor, roId: string, input: DeliverInput, now = new Date()) {
  mustDesk(actor);
  const r = await roRow(db, roId);
  if (r.status !== "ready") throw new InspectError("출고 대기인 차만 인도합니다");
  const [s0] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
  if (!s0) throw new InspectError("정비명세서를 먼저 발급합니다");
  // 부품대기 선납 명세서면 마지막 승인 견적으로 다시 맞추고 부품 작업 완료일을 적는다(남은 돈만 받음)
  const s = await finishPrepaid(db, actor, s0, r, now);
  if (!(input.payMethod in PAY_METHODS)) throw new InspectError("수납 방법을 골라 주세요");
  // 외상: 업체 고객만. 한도를 넘거나 연체가 있으면 확인 체크를 받는다(막지는 않음, 대표에게 알림)
  let creditWarn: string[] = [];
  if (input.payMethod === "credit") {
    if (r.insurance !== "self") throw new InspectError("보험 수리 건은 외상으로 출고하지 않습니다. 고객 몫을 나중에 받으면 '미수(나중에 받음)'를 고르세요");
    const chk = await creditCheck(db, r.customerId, s.totalWon, now);
    if (!chk.business) throw new InspectError("외상은 업체 고객만 고릅니다. 개인 고객은 '미수(나중에 받음)'를 고르세요. 업체라면 고객 화면에서 '업체'로 바꿔 주세요");
    creditWarn = chk.warnings;
    if (creditWarn.length && !input.creditOk) throw new InspectError(`외상 경고: ${creditWarn.join(" / ")}. 확인하고 출고하려면 '경고를 확인하고 외상 출고'에 체크하세요`);
  }
  const missing = Object.keys(DELIVERY_NOTICES).filter((k) => !input.notices.includes(k));
  if (missing.length) throw new InspectError(`안내 확인 ${missing.length}개가 비었습니다. 고객에게 설명하고 체크해 주세요`);
  if (!input.receiverName.trim()) throw new InspectError("인수하는 분의 이름을 적어 주세요");
  if (input.proxy && !input.proxyNote.trim()) throw new InspectError("대리인이면 위임 확인 방법(고객 문자·전화 확인 등)을 적어 주세요");
  const pol = await loadPolicy(db, seoulDate(now));
  // 간소화 '출고 때 입금 전표 자동'(simple.deliver_payment): 카드·현금·이체로 받았으면 남은 금액 전부를 입금 전표로 함께 적는다.
  // 증빙이 빠졌으면(현금영수증 의무 등) 출고 전에 막아 두 번 일하지 않게 한다
  const autoPay = autoPayPlan(pol, input, actor);
  if (autoPay) {
    const v = await receiptView(db, roId);
    autoPay.amount = Math.max(0, v.remain);
    if (autoPay.amount > 0) {
      const prob = receiptProblem(input.payMethod as PayInMethod, autoPay.kind, autoPay.amount, autoPay.no, pol["tax.cash_receipt_must"]);
      if (prob) throw new InspectError(prob);
      await assertOpenDay(db, seoulDate(now), v.ro.branchId);
    }
  }
  const png = input.signaturePng;
  const signNeeded = needDeliverSign(pol, r, input.proxy);
  let sig: string | null = null;
  if (png?.length || (signNeeded && !input.noSign)) {
    if (!png?.length || sniffImage(png) !== "image/png" || png.length > 400_000) throw new InspectError("인수 서명을 받아 주세요");
    sig = await storeFile(`ro/${r.docNo}`, png, "png");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(repairStatement)
      .set({ payMethod: input.payMethod, notices: input.notices, receiverName: input.receiverName.trim(), proxy: input.proxy, proxyNote: input.proxy ? input.proxyNote.trim() : null, signature: sig, deliveredAt: now, deliveredBy: actor.id })
      .where(eq(repairStatement.id, s.id));
    await tx.update(repairOrder).set({ status: "delivered", updatedAt: now }).where(eq(repairOrder.id, roId));
  });
  await writeAudit(db, { actorId: actor.id, action: "repair.deliver", entityType: "repair_order", entityId: r.docNo, after: { statement: s.docNo, pay: input.payMethod, proxy: input.proxy } });
  // 요청 항목 번호 사슬 점검(알림만, 출고는 막지 않음 — 대표 2026-12-06)
  await notifyLinkIssues(db, roId, r.docNo, "release", now);
  if (input.payMethod === "credit") await afterCreditDelivery(db, roId, r.docNo, s.id, r.customerId, creditWarn, now);
  if (input.payMethod === "receivable") await notifyRole(db, "accounting", `미수 출고: ${r.docNo} ${s.totalWon.toLocaleString("ko-KR")}원 — 수납을 챙기세요(STD-12)`, `ar-${r.docNo}`, `/repairs/${roId}/delivery`);
  if (autoPay && autoPay.amount > 0) {
    const p = await recordPayment(db, actor, roId, { method: input.payMethod, amountWon: autoPay.amount, receivedOn: seoulDate(now), receiptKind: autoPay.kind, receiptNo: autoPay.no, payerName: input.receiverName, note: "출고 때 함께 적음(간소화)" }, now);
    return { payment: { docNo: p.docNo, amount: autoPay.amount } };
  }
  return { payment: null };
}

/** 출고 때 입금 전표를 함께 적을지와 증빙. 카드는 카드 전표, 현금·이체는 고른 증빙(처음 값 현금영수증) */
export function autoPayPlan(pol: Policy, input: Pick<DeliverInput, "payMethod" | "receiptKind" | "receiptNo">, actor: Actor) {
  if (pol["simple.deliver_payment"] !== 1 || !isPayInMethod(input.payMethod) || !can(actor, "money.receive")) return null;
  const kind = input.payMethod === "card" ? "card_slip" : (input.receiptKind ?? "cash_receipt");
  if (!isReceiptKind(kind)) throw new InspectError("고객에게 준 증빙을 골라 주세요");
  return { kind, no: (input.receiptNo ?? "").trim(), amount: 0 };
}

export async function statementOf(db: Db, roId: string) {
  const [s] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
  return s ?? null;
}

/** 내 할 일: 검사 대기(품질·공장장), 출고 대기(상담원: 완료 안내·인도) */
export async function inspectTodos(db: Db) {
  const rows = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, readyNoticeAt: repairOrder.readyNoticeAt, plateNo: vehicle.plateNo, customerName: customer.name })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .where(and(eq(repairOrder.status, "inspecting")));
  const ready = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, readyNoticeAt: repairOrder.readyNoticeAt, plateNo: vehicle.plateNo, customerName: customer.name })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .innerJoin(customer, eq(customer.id, repairOrder.customerId))
    .where(eq(repairOrder.status, "ready"));
  return [...rows, ...ready];
}
