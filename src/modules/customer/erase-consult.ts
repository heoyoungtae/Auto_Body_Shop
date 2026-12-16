// 시험 입력 상담 지우기(대표 요청 2026-12-15). 입고 전 상담(CS)을 사진·알림까지 지운다.
// 수리 건(RO)이 생긴 상담은 수리 건 '시험 입력 지우기'로 지우고, 업체 주문(테크베이 등)이 이어진 상담은 막는다.
// 고객·차량·보낸 문자 기록은 건드리지 않는다. 무엇을 지웠는지는 감사 로그(추가만 하는 기록)에 남긴다.
import { eq, inArray, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { consentRequest, consultation, customer, notification, portalOrder, repairOrder, siteFaq, vehicle } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { removeStored } from "@/modules/platform/storage";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: Role[] };

export class EraseConsultError extends UserError {}

export type ConsultErasePlan = Awaited<ReturnType<typeof consultErasePlan>>;

/** 지울 것·연결만 끊을 것·막는 까닭. 화면(미리 보기)과 실제 지우기가 같은 목록을 쓴다 */
export async function consultErasePlan(db: Db, consultId: string) {
  const [c] = await db.select().from(consultation).where(eq(consultation.id, consultId));
  if (!c) throw new EraseConsultError("상담을 찾을 수 없습니다");
  const [[cu], [v], ros, portals, faqs, children, consents, notis] = await Promise.all([
    db.select({ name: customer.name }).from(customer).where(eq(customer.id, c.customerId)),
    c.vehicleId ? db.select({ plateNo: vehicle.plateNo, model: vehicle.model }).from(vehicle).where(eq(vehicle.id, c.vehicleId)) : Promise.resolve([]),
    db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.consultationId, c.id)),
    db.select({ extNo: portalOrder.extNo, extId: portalOrder.extId }).from(portalOrder).where(eq(portalOrder.consultationId, c.id)),
    db.select({ id: siteFaq.id }).from(siteFaq).where(eq(siteFaq.consultationId, c.id)),
    db.select({ id: consultation.id, docNo: consultation.docNo }).from(consultation).where(eq(consultation.fromId, c.id)),
    db.select({ id: consentRequest.id }).from(consentRequest).where(eq(consentRequest.consultId, c.id)),
    db.select({ id: notification.id }).from(notification).where(like(notification.link, `%${c.id}%`)),
  ]);

  const blockers: string[] = [];
  if (ros.length) blockers.push(`이미 입고한 상담입니다(수리 건 ${ros.map((r) => r.docNo).join(", ")}). 수리 건 화면의 '시험 입력 지우기'로 지우세요`);
  if (portals.length) blockers.push(`업체 주문이 이어져 있습니다(주문 ${portals.map((p) => p.extNo ?? p.extId).join(", ")})`);

  const del: { label: string; items: string[] }[] = [];
  const add = (label: string, items: string[]) => items.length && del.push({ label, items });
  add("상담 일지", [`${c.docNo}${c.photos.length ? ` · 사진 ${c.photos.length}장` : ""}`]);
  add("직원 알림", notis.length ? [`${notis.length}개`] : []);

  const unlink: string[] = [
    ...children.map((x) => `이 상담에서 불러와 쓴 상담 ${x.docNo}`),
    ...(faqs.length ? [`홈페이지 자주 묻는 질문 ${faqs.length}개(상담에서 만든 초안)`] : []),
    ...(consents.length ? [`개인정보 동의 요청 ${consents.length}개`] : []),
  ];

  return {
    cs: { id: c.id, docNo: c.docNo, at: c.at, result: c.result },
    customer: cu?.name ?? "",
    vehicle: v ? `${v.plateNo}${v.model ? ` ${v.model}` : ""}` : "",
    blockers,
    del,
    unlink,
    keep: [`고객 ${cu?.name ?? ""}`, ...(v ? [`차량 ${v.plateNo}`] : []), "개인정보 동의 기록", "보낸 문자 기록", "감사 로그(누가 언제 무엇을 했는지)"],
    files: c.photos.length,
    ids: { childIds: children.map((x) => x.id), faqIds: faqs.map((f) => f.id), consentIds: consents.map((x) => x.id), notiIds: notis.map((n) => n.id), filePaths: c.photos },
  };
}

/** 대표가 상담 번호를 그대로 적어 확인하면 지운다. 한 트랜잭션으로 지우고, 사진 파일은 데이터가 지워진 뒤 정리한다 */
export async function eraseTestConsult(db: Db, actor: Actor, consultId: string, input: { confirmNo: string; reason: string }) {
  if (!can(actor, "repair.erase_test")) throw new EraseConsultError("시험 입력 지우기는 대표만 할 수 있습니다");
  const plan = await consultErasePlan(db, consultId);
  if (input.confirmNo.trim().toUpperCase() !== plan.cs.docNo.toUpperCase()) throw new EraseConsultError(`확인 칸에 상담 번호 ${plan.cs.docNo}${josa(plan.cs.docNo, "을")} 그대로 적어 주세요`);
  const reason = input.reason.trim();
  if (!reason) throw new EraseConsultError("지우는 까닭을 적어 주세요(예: 시험 입력)");
  if (plan.blockers.length) throw new EraseConsultError(`지울 수 없습니다: ${plan.blockers.join(" / ")}`);
  const x = plan.ids;

  await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    if (x.childIds.length) await t.update(consultation).set({ fromId: null }).where(inArray(consultation.id, x.childIds));
    if (x.faqIds.length) await t.update(siteFaq).set({ consultationId: null }).where(inArray(siteFaq.id, x.faqIds));
    if (x.consentIds.length) await t.update(consentRequest).set({ consultId: null }).where(inArray(consentRequest.id, x.consentIds));
    if (x.notiIds.length) await t.delete(notification).where(inArray(notification.id, x.notiIds));
    await t.delete(consultation).where(eq(consultation.id, consultId));
    await writeAudit(t, {
      actorId: actor.id,
      action: "consult.erase_test",
      entityType: "consultation",
      entityId: plan.cs.docNo,
      before: { docNo: plan.cs.docNo, result: plan.cs.result, customer: plan.customer, vehicle: plan.vehicle, deleted: plan.del, unlinked: plan.unlink, files: plan.files },
      after: { reason },
    });
  });
  for (const f of x.filePaths) await removeStored(f).catch(() => {});
  return plan;
}
