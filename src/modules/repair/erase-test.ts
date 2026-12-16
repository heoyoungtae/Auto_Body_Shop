// 시험 입력 수리 건 지우기(대표 요청 2026-12-02). 운영을 시작하며 시험 삼아 넣은 수리 건을 상담부터 견적·사진·서명까지 통째로 지운다.
// 돈(입금·지급)·정비명세서·입고·외주·고객 불만처럼 다른 장부에 이미 이어진 건은 지우지 않고 막는다(그 기록을 먼저 취소해야 함).
// 고객·차량·업체 청구서·회계 전표는 건드리지 않는다. 무엇을 지웠는지는 감사 로그(추가만 하는 기록)에 남긴다.
import { and, eq, inArray, like, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  arFollow,
  carbookLink,
  carbookSession,
  claimNote,
  complaint,
  consultation,
  customer,
  estimate,
  estimateLine,
  expense,
  inspection,
  instruction,
  insuranceClaim,
  nonconformance,
  notification,
  outsourceJob,
  payable,
  payment,
  portalOrder,
  purchaseLine,
  purchaseOrder,
  purchaseReceipt,
  repairOrder,
  repairStatement,
  roDamage,
  roPhoto,
  siteCase,
  siteFaq,
  stockMove,
  survey,
  vehicle,
  workOrder,
  workStep,
} from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { removeStored, removeStoredDir } from "@/modules/platform/storage";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: Role[] };

export class EraseTestError extends UserError {}

/** 발주서가 이 상태면 이미 업체에 나갔거나 들어온 것: 지우지 않는다 */
const PO_LIVE = ["sent", "partial", "received"];
/** 보험 청구가 이 상태면 보험사에 청구했거나 받은 것 */
const CLAIM_LIVE = ["claimed", "paid"];

export type ErasePlan = Awaited<ReturnType<typeof erasePlan>>;

/** 지울 목록·연결만 끊을 것·막는 까닭을 모은다. 화면(미리 보기)과 실제 지우기가 같은 목록을 쓴다 */
export async function erasePlan(db: Db, roId: string) {
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!ro) throw new EraseTestError("수리 건을 찾을 수 없습니다");
  const [[c], [cu], [v]] = await Promise.all([
    db.select().from(consultation).where(eq(consultation.id, ro.consultationId)),
    db.select({ name: customer.name }).from(customer).where(eq(customer.id, ro.customerId)),
    db.select({ plateNo: vehicle.plateNo, model: vehicle.model }).from(vehicle).where(eq(vehicle.id, ro.vehicleId)),
  ]);

  const [photos, damages, ests, wos, insps, stmts, claims, pos, pays, follows, moves, outs, complaints, surveys, cases, sessions, links, portals, faqs] = await Promise.all([
    db.select({ id: roPhoto.id, path: roPhoto.path }).from(roPhoto).where(eq(roPhoto.repairOrderId, roId)),
    db.select({ id: roDamage.id }).from(roDamage).where(eq(roDamage.repairOrderId, roId)),
    db.select({ id: estimate.id, docNo: estimate.docNo, sig: estimate.approvalSignature }).from(estimate).where(eq(estimate.repairOrderId, roId)),
    db.select({ id: workOrder.id, docNo: workOrder.docNo }).from(workOrder).where(eq(workOrder.repairOrderId, roId)),
    db.select({ id: inspection.id, photos: inspection.photos }).from(inspection).where(eq(inspection.repairOrderId, roId)),
    db.select({ docNo: repairStatement.docNo }).from(repairStatement).where(eq(repairStatement.repairOrderId, roId)),
    db.select({ id: insuranceClaim.id, docNo: insuranceClaim.docNo, status: insuranceClaim.status }).from(insuranceClaim).where(eq(insuranceClaim.repairOrderId, roId)),
    db.select({ id: purchaseOrder.id, docNo: purchaseOrder.docNo, status: purchaseOrder.status }).from(purchaseOrder).where(eq(purchaseOrder.repairOrderId, roId)),
    db.select({ docNo: payment.docNo }).from(payment).where(eq(payment.repairOrderId, roId)),
    db.select({ id: arFollow.id }).from(arFollow).where(eq(arFollow.repairOrderId, roId)),
    db.select({ id: stockMove.id }).from(stockMove).where(eq(stockMove.repairOrderId, roId)),
    db.select({ docNo: outsourceJob.docNo }).from(outsourceJob).where(eq(outsourceJob.repairOrderId, roId)),
    db.select({ docNo: complaint.docNo }).from(complaint).where(or(eq(complaint.repairOrderId, roId), eq(complaint.warrantyRoId, roId))),
    db.select({ id: survey.id }).from(survey).where(eq(survey.repairOrderId, roId)),
    db.select({ id: siteCase.id, title: siteCase.title }).from(siteCase).where(eq(siteCase.repairOrderId, roId)),
    db.select({ t: carbookSession.tokenHash }).from(carbookSession).where(eq(carbookSession.repairOrderId, roId)),
    db.select({ t: carbookLink.tokenHash }).from(carbookLink).where(eq(carbookLink.repairOrderId, roId)),
    c ? db.select({ id: portalOrder.id, extNo: portalOrder.extNo, extId: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.consultationId, c.id)) : Promise.resolve([]),
    c ? db.select({ id: siteFaq.id }).from(siteFaq).where(eq(siteFaq.consultationId, c.id)) : Promise.resolve([]),
  ]);
  const estIds = ests.map((e) => e.id);
  const woIds = wos.map((w) => w.id);
  const poIds = pos.map((p) => p.id);
  const [lines, steps, notes, receipts, poMoney] = await Promise.all([
    estIds.length ? db.select({ id: estimateLine.id }).from(estimateLine).where(inArray(estimateLine.estimateId, estIds)) : Promise.resolve([]),
    woIds.length ? db.select({ id: workStep.id, photos: workStep.photos }).from(workStep).where(inArray(workStep.workOrderId, woIds)) : Promise.resolve([]),
    claims.length ? db.select({ id: claimNote.id }).from(claimNote).where(inArray(claimNote.claimId, claims.map((x) => x.id))) : Promise.resolve([]),
    poIds.length ? db.select({ id: purchaseReceipt.id }).from(purchaseReceipt).where(inArray(purchaseReceipt.orderId, poIds)) : Promise.resolve([]),
    poIds.length
      ? Promise.all([
          db.select({ no: payable.sourceNo }).from(payable).where(inArray(payable.sourceId, poIds)),
          db.select({ no: expense.docNo }).from(expense).where(inArray(expense.sourceId, poIds)),
        ])
      : Promise.resolve([[], []] as { no: string }[][]),
  ]);
  const lineIds = lines.map((l) => l.id);
  // 다른 발주서가 이 견적 줄을 가리키면 연결만 끊는다
  const foreignPoLines = lineIds.length
    ? (await db.select({ id: purchaseLine.id, orderId: purchaseLine.orderId }).from(purchaseLine).where(inArray(purchaseLine.estimateLineId, lineIds))).filter((l) => !poIds.includes(l.orderId))
    : [];

  const refIds = [roId, ...(c ? [c.id] : [])];
  const [instrs, ncs, notis] = await Promise.all([
    db.select({ id: instruction.id, docNo: instruction.docNo }).from(instruction).where(and(eq(instruction.refType, "repair_order"), eq(instruction.refId, roId))),
    db.select({ id: nonconformance.id, docNo: nonconformance.docNo }).from(nonconformance).where(and(eq(nonconformance.refType, "repair_order"), eq(nonconformance.refId, roId))),
    db.select({ id: notification.id }).from(notification).where(or(...refIds.map((id) => like(notification.link, `%${id}%`)))),
  ]);

  // ── 막는 까닭(먼저 그 기록을 취소·정리해야 함)
  const blockers: string[] = [];
  if (ro.status === "delivered") blockers.push("이미 출고한 수리 건입니다");
  if (pays.length) blockers.push(`입금 전표가 있습니다(${pays.map((p) => p.docNo).join(", ")}). 회계에서 먼저 취소하세요`);
  if (stmts.length) blockers.push(`정비명세서를 발급했습니다(${stmts.map((s) => s.docNo).join(", ")})`);
  const livePo = pos.filter((p) => PO_LIVE.includes(p.status));
  if (livePo.length || receipts.length) blockers.push(`업체에 보냈거나 입고한 발주서가 있습니다(${(livePo.length ? livePo : pos).map((p) => p.docNo).join(", ")})`);
  const [pay1, pay2] = poMoney;
  if (pay1.length || pay2.length) blockers.push(`발주서에 채무·지급 결의가 붙어 있습니다(${[...pay1, ...pay2].map((x) => x.no).join(", ")})`);
  if (moves.length) blockers.push(`이 건으로 재고를 꺼내 썼습니다(${moves.length}건). 재고 사용을 먼저 되돌리세요`);
  if (outs.length) blockers.push(`외주 의뢰서가 있습니다(${outs.map((o) => o.docNo).join(", ")})`);
  const liveClaim = claims.filter((x) => CLAIM_LIVE.includes(x.status));
  if (liveClaim.length) blockers.push(`보험사에 청구했거나 받은 청구가 있습니다(${liveClaim.map((x) => x.docNo).join(", ")})`);
  if (complaints.length) blockers.push(`고객 불만 접수가 이 건을 가리킵니다(${complaints.map((x) => x.docNo).join(", ")})`);
  if (surveys.length) blockers.push("고객 만족도 조사가 있습니다");
  if (cases.length) blockers.push(`홈페이지 작업 사례에 쓰였습니다(${cases.map((x) => x.title).join(", ")}). 사례를 먼저 지우세요`);

  // ── 지울 것(보이는 목록)
  const del: { label: string; items: string[] }[] = [];
  const add = (label: string, items: string[]) => items.length && del.push({ label, items });
  add("수리 건(입고 점검표·고객 서명)", [`${ro.docNo}${ro.signaturePath ? " · 서명 1장" : ""}`]);
  if (c) add("상담 일지", [`${c.docNo}${c.photos.length ? ` · 사진 ${c.photos.length}장` : ""}`]);
  add("업체 주문 불러온 기록(테크베이 등)", portals.map((p) => `주문 ${p.extNo ?? p.extId}`));
  add("입고·손상 사진", photos.length ? [`${photos.length}장`] : []);
  add("손상 진단", damages.length ? [`${damages.length}곳`] : []);
  add("견적서", ests.map((e) => `${e.docNo}${e.sig ? " · 승인 서명" : ""}`));
  add("견적 줄", lineIds.length ? [`${lineIds.length}줄`] : []);
  add("작업 지시서", wos.map((w) => `${w.docNo}${steps.length ? ` · 공정 ${steps.length}개` : ""}`));
  add("최종 검사", insps.length ? [`${insps.length}건`] : []);
  add("보험 청구(청구 전)", claims.map((x) => `${x.docNo}${notes.length ? ` · 메모 ${notes.length}` : ""}`));
  add("발주서(보내기 전)", pos.map((p) => p.docNo));
  add("외상 독촉 기록", follows.length ? [`${follows.length}건`] : []);
  add("고객용 내 차 수첩 링크·로그인", sessions.length + links.length ? [`${sessions.length + links.length}개`] : []);
  add("직원 알림", notis.length ? [`${notis.length}개`] : []);

  // ── 지우지 않고 연결만 끊을 것
  const unlink: string[] = [
    ...instrs.map((x) => `업무지시 ${x.docNo}`),
    ...ncs.map((x) => `부적합 보고서 ${x.docNo}`),
    ...(faqs.length ? [`홈페이지 자주 묻는 질문 ${faqs.length}개(상담에서 만든 초안)`] : []),
    ...(foreignPoLines.length ? [`다른 발주서 줄 ${foreignPoLines.length}개(견적 줄 연결)`] : []),
  ];

  // ── 지울 파일(보관 폴더)
  const files = [
    ...(ro.signaturePath ? [ro.signaturePath] : []),
    ...(c?.photos ?? []),
    ...photos.map((p) => p.path),
    ...ests.flatMap((e) => (e.sig ? [e.sig] : [])),
    ...steps.flatMap((s) => s.photos),
    ...insps.flatMap((i) => i.photos),
  ];
  const dirs = [`ro/${ro.docNo}`, ...ests.map((e) => `estimate/${e.docNo}`), ...wos.map((w) => `wo/${w.docNo}`)].map((d) => d.toLowerCase());

  return {
    ro: { id: ro.id, docNo: ro.docNo, status: ro.status, inAt: ro.inAt },
    customer: cu?.name ?? "",
    vehicle: v ? `${v.plateNo}${v.model ? ` ${v.model}` : ""}` : "",
    blockers,
    del,
    unlink,
    keep: [`고객 ${cu?.name ?? ""}`, `차량 ${v?.plateNo ?? ""}`, "업체 청구서·회계 전표·재고", "보낸 문자 기록", "감사 로그(누가 언제 무엇을 했는지)"],
    files: files.length,
    ids: {
      consultationId: c?.id ?? null,
      estIds,
      lineIds,
      woIds,
      stepIds: steps.map((s) => s.id),
      inspIds: insps.map((i) => i.id),
      claimIds: claims.map((x) => x.id),
      noteIds: notes.map((n) => n.id),
      poIds,
      followIds: follows.map((f) => f.id),
      sessionTokens: sessions.map((s) => s.t),
      linkTokens: links.map((l) => l.t),
      portalIds: portals.map((p) => p.id),
      faqIds: faqs.map((f) => f.id),
      instrIds: instrs.map((x) => x.id),
      ncIds: ncs.map((x) => x.id),
      notiIds: notis.map((n) => n.id),
      foreignPoLineIds: foreignPoLines.map((l) => l.id),
      filePaths: files,
      dirs,
    },
  };
}

/**
 * 대표가 수리 건 번호를 그대로 적어 확인하면 지운다. 한 트랜잭션으로 지우고(중간에 막히면 아무것도 안 지움),
 * 파일은 데이터가 지워진 뒤 정리한다.
 */
export async function eraseTestRepair(db: Db, actor: Actor, roId: string, input: { confirmNo: string; reason: string }) {
  if (!can(actor, "repair.erase_test")) throw new EraseTestError("시험 입력 지우기는 대표만 할 수 있습니다");
  const plan = await erasePlan(db, roId);
  if (input.confirmNo.trim().toUpperCase() !== plan.ro.docNo.toUpperCase()) throw new EraseTestError(`확인 칸에 수리 건 번호 ${plan.ro.docNo}${josa(plan.ro.docNo, "을")} 그대로 적어 주세요`);
  const reason = input.reason.trim();
  if (!reason) throw new EraseTestError("지우는 까닭을 적어 주세요(예: 시험 입력)");
  if (plan.blockers.length) throw new EraseTestError(`지울 수 없습니다: ${plan.blockers.join(" / ")}`);
  const x = plan.ids;
  const label = (r: { docNo: string }) => ` (지운 시험 건 ${r.docNo})`;

  await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    // 연결만 끊기
    if (x.instrIds.length) for (const id of x.instrIds) await t.update(instruction).set({ refType: null, refId: null, refLabel: `${plan.ro.docNo}${label(plan.ro)}` }).where(eq(instruction.id, id));
    if (x.ncIds.length) for (const id of x.ncIds) await t.update(nonconformance).set({ refType: null, refId: null, refLabel: `${plan.ro.docNo}${label(plan.ro)}` }).where(eq(nonconformance.id, id));
    if (x.faqIds.length) await t.update(siteFaq).set({ consultationId: null }).where(inArray(siteFaq.id, x.faqIds));
    if (x.foreignPoLineIds.length) await t.update(purchaseLine).set({ estimateLineId: null }).where(inArray(purchaseLine.id, x.foreignPoLineIds));
    // 아래(가리키는 쪽)부터 지우기
    if (x.notiIds.length) await t.delete(notification).where(inArray(notification.id, x.notiIds));
    if (x.sessionTokens.length) await t.delete(carbookSession).where(inArray(carbookSession.tokenHash, x.sessionTokens));
    if (x.linkTokens.length) await t.delete(carbookLink).where(inArray(carbookLink.tokenHash, x.linkTokens));
    if (x.followIds.length) await t.delete(arFollow).where(inArray(arFollow.id, x.followIds));
    if (x.poIds.length) {
      await t.delete(purchaseLine).where(inArray(purchaseLine.orderId, x.poIds));
      await t.delete(purchaseOrder).where(inArray(purchaseOrder.id, x.poIds));
    }
    if (x.noteIds.length) await t.delete(claimNote).where(inArray(claimNote.id, x.noteIds));
    if (x.claimIds.length) await t.delete(insuranceClaim).where(inArray(insuranceClaim.id, x.claimIds));
    if (x.inspIds.length) await t.delete(inspection).where(inArray(inspection.id, x.inspIds));
    if (x.stepIds.length) await t.delete(workStep).where(inArray(workStep.id, x.stepIds));
    if (x.woIds.length) await t.delete(workOrder).where(inArray(workOrder.id, x.woIds));
    if (x.lineIds.length) await t.delete(estimateLine).where(inArray(estimateLine.id, x.lineIds));
    if (x.estIds.length) await t.delete(estimate).where(inArray(estimate.id, x.estIds));
    await t.delete(roPhoto).where(eq(roPhoto.repairOrderId, roId));
    await t.delete(roDamage).where(eq(roDamage.repairOrderId, roId));
    await t.delete(repairOrder).where(eq(repairOrder.id, roId));
    if (x.portalIds.length) await t.delete(portalOrder).where(inArray(portalOrder.id, x.portalIds));
    if (x.consultationId) await t.delete(consultation).where(eq(consultation.id, x.consultationId));
    await writeAudit(t, {
      actorId: actor.id,
      action: "repair.erase_test",
      entityType: "repair_order",
      entityId: plan.ro.id,
      before: { docNo: plan.ro.docNo, status: plan.ro.status, customer: plan.customer, vehicle: plan.vehicle, deleted: plan.del, unlinked: plan.unlink, files: plan.files },
      after: { reason },
    });
  });
  // 파일은 데이터가 지워진 뒤 정리(실패해도 기록 삭제는 유지)
  for (const f of x.filePaths) await removeStored(f).catch(() => {});
  for (const d of x.dirs) await removeStoredDir(d).catch(() => {});
  return plan;
}
