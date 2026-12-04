// 업체 확인 링크(대표 2026-12-05 결정 "확인 링크(문자·알림톡)", "카카오톡으로 링크 보낼 수도"):
// 거래명세서(TS) 또는 청구서(BL)를 업체 담당자가 로그인 없이 링크로 열어 '확인' 또는 '이의(까닭)'를 누른다.
// - 보내기: 문자·알림톡(앱이 보냄) 또는 링크 만들기 → 직원이 카카오톡 등으로 공유. 어느 쪽이든 같은 확인 기록.
// - 단위·기한·'답 없으면 n일 뒤 확인으로 봄'은 설정 › 돈·구매 기준 › 거래처 청구(업체마다 덮어씀).
// - 확인받기 전에는 '링크 보냄(일시)'. 답을 받으면 그 문서의 링크는 모두 폐기한다(대표 2026-12-05 "임시 링크는 확인받은 다음 폐기").
// - 거래명세서를 고치면(고침본) 예전 판에 받은 확인은 '고치기 전 판 확인'으로 보이고 다시 받아야 한다.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { arBill, arConfirm, customer, tradeDoc } from "@/db/schema";
import { decrypt, randomToken, sha256 } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { sendNotice } from "@/modules/messaging/service";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { loadLedgerBasis } from "./ledger-basis-store";
import { customerLedgerRule, tradeDocNoText, type ConfirmBy } from "./ledger-rules";

type Actor = { id: string; roles: readonly Role[] };
export type ConfirmKind = "trade" | "bill";
export const CONFIRM_KIND_LABEL: Record<ConfirmKind, string> = { trade: "거래명세서", bill: "청구서" };

export const appBase = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const confirmUrl = (token: string) => `${appBase()}/confirm/${token}`;

/** 확인 상태: none 요청 안 함 · waiting 기다림 · ok 확인 · dispute 이의 · deemed 답 없어 확인으로 봄 · stale 고치기 전 판을 확인함 */
export type ConfirmState = "none" | "waiting" | "ok" | "dispute" | "deemed" | "stale";
export const CONFIRM_STATE_LABEL: Record<ConfirmState, string> = {
  none: "업체 확인 전",
  waiting: "링크 보냄",
  ok: "업체 확인",
  dispute: "업체 이의",
  deemed: "답 없어 확인으로 봄",
  stale: "고치기 전 판만 확인",
};
export type ConfirmStatus = { state: ConfirmState; at: Date | null; name: string | null; note: string | null; sentAt: Date | null; via: string | null };

/** 이 문서가 확인 대상인지와 업체·번호·금액 */
async function docInfo(db: Db, kind: ConfirmKind, docId: string) {
  if (kind === "trade") {
    const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, docId));
    if (!d) throw new UserError("없는 거래명세서입니다");
    return { customerId: d.customerId, no: tradeDocNoText(d), rev: d.rev, on: d.tradeOn };
  }
  const [b] = await db.select().from(arBill).where(eq(arBill.id, docId));
  if (!b || b.cancelledAt) throw new UserError("없거나 취소한 청구서입니다");
  return { customerId: b.customerId, no: b.docNo, rev: 0, on: b.issuedOn, totalWon: b.totalWon };
}

/** 업체의 확인 단위(업체 값 > 기본값) */
export async function confirmRuleOf(db: Db, customerId: string): Promise<{ by: ConfirmBy; days: number; linkDays: number }> {
  const basis = await loadLedgerBasis(db);
  const [c] = await db.select().from(customer).where(eq(customer.id, customerId));
  return { by: c ? customerLedgerRule(c, basis).confirmBy : basis.confirmBy, days: basis.confirmDays, linkDays: basis.confirmLinkDays };
}

const mustSend = (actor: Actor) => {
  if (!can(actor, "money.view")) throw new UserError("업체 확인 요청은 상담원·공장장·회계 담당·대표가 보냅니다");
};

/** 링크 만들기(직원이 카카오톡 등으로 공유). 만든 링크 주소를 돌려준다 */
export async function makeConfirmLink(db: Db, actor: Actor, kind: ConfirmKind, docId: string, via: "share" | "sms" = "share", now = new Date()) {
  mustSend(actor);
  const d = await docInfo(db, kind, docId);
  const rule = await confirmRuleOf(db, d.customerId);
  const token = randomToken(24);
  const [row] = await db
    .insert(arConfirm)
    .values({ customerId: d.customerId, kind, docId, docRev: d.rev, tokenHash: sha256(token), expiresAt: new Date(now.getTime() + rule.linkDays * 864e5), via, createdBy: actor.id, createdAt: now })
    .returning({ id: arConfirm.id });
  // 링크를 보낸 것 = 업체에 준 것(그 판). 고친 뒤에는 '고침본을 다시 주세요'가 보인다
  const on = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  if (kind === "trade") await db.update(tradeDoc).set({ sentOn: on, sentRev: d.rev }).where(eq(tradeDoc.id, docId));
  else await db.update(arBill).set({ sentOn: on }).where(and(eq(arBill.id, docId), isNull(arBill.sentOn)));
  await writeAudit(db, { actorId: actor.id, action: "ar_confirm.link", entityType: kind === "trade" ? "trade_doc" : "ar_bill", entityId: d.no, after: { via, days: rule.linkDays } });
  return { id: row.id, token, url: confirmUrl(token), no: d.no, customerId: d.customerId };
}

/** 문자·알림톡으로 확인 요청(받는 번호는 직원이 고칠 수 있다: 업체 대표번호가 일반 전화일 수 있음) */
export async function sendConfirmRequest(db: Db, actor: Actor, kind: ConfirmKind, docId: string, to: string, totalWon: number, now = new Date(), f: typeof fetch = fetch) {
  const phone = to.replace(/[^\d]/g, "");
  if (!/^01\d{8,9}$/.test(phone)) throw new UserError("휴대폰 번호(010…)를 적어 주세요. 업체 대표번호가 일반 전화면 담당자 휴대폰을 적거나 '카카오톡 공유'를 쓰세요");
  const link = await makeConfirmLink(db, actor, kind, docId, "sms", now);
  const [c] = await db.select({ name: customer.name, contactName: customer.contactName }).from(customer).where(eq(customer.id, link.customerId));
  const rule = await confirmRuleOf(db, link.customerId);
  const r = await sendNotice(
    db,
    { key: "trade_confirm", to: phone, vars: { 고객명: c?.contactName || c?.name || "담당자", 문서명: `${CONFIRM_KIND_LABEL[kind]} ${link.no}`, 금액: `${totalWon.toLocaleString("ko-KR")}원`, 확인링크: link.url, 기한: `${rule.linkDays}일` }, purpose: "업체 확인 요청", customerName: c?.name, ref: link.no, sentBy: actor.id, secret: link.token },
    f,
  );
  await db.update(arConfirm).set({ sentOk: r.ok }).where(eq(arConfirm.id, link.id));
  if (!r.ok) throw new UserError(`보내지 못했습니다(${r.error ?? "문자 설정 확인"}). '카카오톡 공유'로 링크를 보내 주세요`);
  return { ...link, channel: r.channel };
}

/** 업체 대표번호(문자 받는 번호 처음 값) */
export async function customerPhone(db: Db, customerId: string) {
  const [c] = await db.select({ enc: customer.phoneEnc }).from(customer).where(eq(customer.id, customerId));
  return c?.enc ? decrypt(c.enc) : "";
}

/** 여러 문서의 확인 상태(가장 최근 답, 없으면 가장 최근 요청) */
export async function confirmStatuses(db: Db, kind: ConfirmKind, docIds: string[], now = new Date()): Promise<Map<string, ConfirmStatus>> {
  const out = new Map<string, ConfirmStatus>();
  if (!docIds.length) return out;
  const basis = await loadLedgerBasis(db);
  const rows = await db.select().from(arConfirm).where(and(eq(arConfirm.kind, kind), inArray(arConfirm.docId, docIds))).orderBy(desc(arConfirm.createdAt));
  const revs = kind === "trade" ? new Map((await db.select({ id: tradeDoc.id, rev: tradeDoc.rev }).from(tradeDoc).where(inArray(tradeDoc.id, docIds))).map((d) => [d.id, d.rev])) : new Map<string, number>();
  for (const id of docIds) {
    const rev = revs.get(id) ?? 0;
    const mine = rows.filter((r) => r.docId === id);
    const cur = mine.filter((r) => r.docRev === rev);
    const answered = cur.find((r) => r.answeredAt);
    const sent = cur[0];
    if (answered) {
      out.set(id, { state: answered.answer === "dispute" ? "dispute" : "ok", at: answered.answeredAt, name: answered.answerName, note: answered.answerNote, sentAt: sent?.createdAt ?? null, via: answered.via });
    } else if (sent) {
      const deemed = basis.confirmDays > 0 && now.getTime() - sent.createdAt.getTime() >= basis.confirmDays * 864e5;
      out.set(id, { state: deemed ? "deemed" : "waiting", at: null, name: null, note: null, sentAt: sent.createdAt, via: sent.via });
    } else if (mine.some((r) => r.answeredAt)) {
      const old = mine.find((r) => r.answeredAt)!;
      out.set(id, { state: "stale", at: old.answeredAt, name: old.answerName, note: old.answerNote, sentAt: null, via: old.via });
    } else out.set(id, { state: "none", at: null, name: null, note: null, sentAt: null, via: null });
  }
  return out;
}

export async function confirmStatus(db: Db, kind: ConfirmKind, docId: string, now = new Date()) {
  return (await confirmStatuses(db, kind, [docId], now)).get(docId)!;
}

/** 확인으로 치는 상태 */
export const isConfirmed = (s: ConfirmState) => s === "ok" || s === "deemed";

async function rowByToken(db: Db, token: string) {
  if (!token || token.length > 80) return null;
  const [r] = await db.select().from(arConfirm).where(eq(arConfirm.tokenHash, sha256(token)));
  return r ?? null;
}

/** 업체가 링크를 열었을 때: 무엇을 보여 줄지 */
export async function confirmView(db: Db, token: string, now = new Date()) {
  const r = await rowByToken(db, token);
  if (!r) return { state: "invalid" as const };
  // 답을 받은 링크는 폐기: 문서는 더 보여 주지 않는다
  if (r.answeredAt) return { state: "answered" as const, answer: r.answer };
  if (r.expiresAt < now) return { state: "expired" as const };
  if (r.kind === "trade") {
    const [d] = await db.select({ rev: tradeDoc.rev }).from(tradeDoc).where(eq(tradeDoc.id, r.docId));
    if (!d) return { state: "invalid" as const };
    if (d.rev !== r.docRev) return { state: "replaced" as const };
  } else {
    const [b] = await db.select({ cancelledAt: arBill.cancelledAt }).from(arBill).where(eq(arBill.id, r.docId));
    if (!b || b.cancelledAt) return { state: "invalid" as const };
  }
  if (!r.openedAt) await db.update(arConfirm).set({ openedAt: now }).where(eq(arConfirm.id, r.id));
  const [c] = await db.select({ name: customer.name }).from(customer).where(eq(customer.id, r.customerId));
  return { state: "open" as const, kind: r.kind as ConfirmKind, docId: r.docId, customerId: r.customerId, customerName: c?.name ?? "" };
}

/** 업체 답: 확인 또는 이의(까닭 필수). 이름은 필수(누가 확인했는지) */
export async function answerConfirm(db: Db, token: string, input: { answer: "ok" | "dispute"; name: string; note: string }, meta: { ip?: string | null } = {}, now = new Date()) {
  const r = await rowByToken(db, token);
  if (!r || r.answeredAt || r.expiresAt < now) throw new UserError("링크 기한이 지났거나 이미 답한 링크입니다. 보낸 곳에 다시 요청해 주세요");
  const name = input.name.trim().slice(0, 40);
  const note = input.note.trim().slice(0, 500);
  if (!name) throw new UserError("확인하시는 분 이름을 적어 주세요");
  if (input.answer === "dispute" && !note) throw new UserError("이의 내용(다른 금액·빠진 차 등)을 적어 주세요");
  const view = await confirmView(db, token, now);
  if (view.state !== "open") throw new UserError("이 링크의 문서가 고쳐졌거나 취소되었습니다. 보낸 곳에 다시 요청해 주세요");
  const done = await db
    .update(arConfirm)
    .set({ answeredAt: now, answer: input.answer, answerName: name, answerNote: note || null, answerIp: meta.ip ?? null })
    .where(and(eq(arConfirm.id, r.id)))
    .returning({ id: arConfirm.id });
  if (!done.length) throw new UserError("이미 답한 링크입니다");
  // 같은 문서로 보낸 다른 링크도 폐기(답은 하나만)
  await db.update(arConfirm).set({ expiresAt: now }).where(and(eq(arConfirm.kind, r.kind), eq(arConfirm.docId, r.docId), isNull(arConfirm.answeredAt)));
  const d = await docInfo(db, r.kind as ConfirmKind, r.docId);
  const label = `${view.customerName} ${CONFIRM_KIND_LABEL[r.kind as ConfirmKind]} ${d.no}`;
  await writeAudit(db, { actorId: null, action: input.answer === "ok" ? "ar_confirm.ok" : "ar_confirm.dispute", entityType: r.kind === "trade" ? "trade_doc" : "ar_bill", entityId: d.no, after: { name, note: note || null, ip: meta.ip ?? null } });
  const link = r.kind === "trade" ? `/money/accounts/trade-docs/${r.docId}` : `/money/accounts/bills/${r.docId}`;
  if (input.answer === "dispute") {
    for (const role of ["accounting", "owner"] as const) await notifyRole(db, role, `업체 이의: ${label} — ${note.slice(0, 60)}`, `ar-confirm-${r.id}-${role}`, link);
  } else await notifyRole(db, "accounting", `업체 확인: ${label} (${name})`, `ar-confirm-${r.id}`, link);
}
