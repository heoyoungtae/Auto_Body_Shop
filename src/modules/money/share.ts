// 거래명세서·청구서 단톡방 올리기(대표 2026-12-09) — DB 쪽.
// - 공유·복사 뒤 '보냈음'을 누르면 업체에 준 날(trade_doc.sent_on / ar_bill.sent_on)을 적는다. ✕로 지운다.
// - 영업일 아침 알림: 아직 안 준 확정 거래명세서 / 청구서 발행할 날(발행 대기·발행했는데 안 준 청구서). 미니 PC 1분 보고에서 shareTick.
// 대상 업체는 테크베이(customer.portal = 'techbay'). 설정은 설정 › 테크베이 › 단톡방 올리기.
import { and, eq, gte, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, arBill, customer, tradeDoc } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { closedReason } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import { tradeDocNoText } from "./ledger-rules";
import { cleanShareConfig, dueNow, seoulHm, type ShareConfig } from "./share-rules";
import { tradeDocList } from "./trade-doc";

type Actor = { id: string; roles: readonly Role[] };
const KEY = "techbay.share";

export async function loadShareConfig(db: Db): Promise<ShareConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return cleanShareConfig(c?.data);
}

/** 설정 › 테크베이 › 단톡방 올리기(대표만) */
export async function saveShareConfig(db: Db, actor: Actor, next: ShareConfig, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new UserError("단톡방 올리기 알림은 대표가 정합니다");
  const before = await loadShareConfig(db);
  const data = cleanShareConfig(next);
  if ((data.tradeOn || data.billOn) && !data.roles.length) throw new UserError("알림 받을 사람을 하나 이상 골라 주세요");
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "share.config", entityType: "app_config", entityId: KEY, before, after: data });
}

export async function techbayCustomerId(db: Db): Promise<string | null> {
  const [c] = await db.select({ id: customer.id }).from(customer).where(eq(customer.portal, "techbay")).limit(1);
  return c?.id ?? null;
}

export type ShareKind = "trade" | "bill";

/** '보냈음': 업체에 준 날을 오늘로 적는다. 이미 적힌 것은 그대로(거래명세서는 고침본이면 지금 판으로 다시) */
export async function markShared(db: Db, actor: Actor, kind: ShareKind, ids: string[], now = new Date()) {
  if (!can(actor, "money.view")) throw new UserError("상담원·공장장·회계 담당·대표가 적습니다");
  const on = seoulDate(now);
  const done: string[] = [];
  for (const id of [...new Set(ids)].slice(0, 60)) {
    if (kind === "trade") {
      const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, id));
      if (!d || (d.sentOn && d.sentRev === d.rev)) continue;
      await db.update(tradeDoc).set({ sentOn: on, sentRev: d.rev }).where(eq(tradeDoc.id, id));
      done.push(tradeDocNoText(d));
    } else {
      const [b] = await db.select().from(arBill).where(eq(arBill.id, id));
      if (!b || b.sentOn || b.cancelledAt) continue;
      await db.update(arBill).set({ sentOn: on }).where(eq(arBill.id, id));
      done.push(b.docNo);
    }
  }
  if (done.length) await writeAudit(db, { actorId: actor.id, action: kind === "trade" ? "trade.sent" : "bill.sent", entityType: kind === "trade" ? "trade_doc" : "ar_bill", entityId: done.join(", "), after: { on, via: "share" } });
  return { on, done };
}

/** 잘못 찍힌 '업체에 줌' 지우기 */
export async function unmarkShared(db: Db, actor: Actor, kind: ShareKind, id: string) {
  if (!can(actor, "money.view")) throw new UserError("상담원·공장장·회계 담당·대표가 지웁니다");
  if (kind === "trade") {
    const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, id));
    if (!d?.sentOn) return;
    await db.update(tradeDoc).set({ sentOn: null, sentRev: null }).where(eq(tradeDoc.id, id));
    await writeAudit(db, { actorId: actor.id, action: "trade.unsent", entityType: "trade_doc", entityId: tradeDocNoText(d), before: { on: d.sentOn } });
  } else {
    const [b] = await db.select().from(arBill).where(eq(arBill.id, id));
    if (!b?.sentOn) return;
    await db.update(arBill).set({ sentOn: null }).where(eq(arBill.id, id));
    await writeAudit(db, { actorId: actor.id, action: "bill.unsent", entityType: "ar_bill", entityId: b.docNo, before: { on: b.sentOn } });
  }
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** 올릴 거래명세서: 확정됐고(출고일이 지남) 아직 업체에 안 줬거나 고친 뒤 다시 줘야 하는 것. 오래된 것 먼저 */
export async function unsentTradeDocs(db: Db, customerId: string, days: number, now = new Date()) {
  const today = seoulDate(now);
  const list = await tradeDocList(db, customerId, { from: addDays(today, -days), to: addDays(today, -1) }, now);
  return list.filter((d) => d.count > 0 && (!d.sentOn || d.resend)).reverse();
}

/** 발행했는데 업체에 아직 안 준 청구서(최근 것) */
export async function unsentBills(db: Db, customerId: string, days: number, now = new Date()) {
  const from = addDays(seoulDate(now), -days);
  return db
    .select()
    .from(arBill)
    .where(and(eq(arBill.customerId, customerId), isNull(arBill.sentOn), isNull(arBill.cancelledAt), gte(arBill.issuedOn, from)));
}

/** 청구서 발행할 날 알림을 '발행하고 올리기' 알림으로 대신 보내는 역할(billDailyJob 이 겹쳐 보내지 않게) */
export async function billShareRoles(db: Db, customerId: string): Promise<Role[]> {
  const cfg = await loadShareConfig(db);
  if (!cfg.billOn) return [];
  return (await techbayCustomerId(db)) === customerId ? cfg.roles : [];
}

const ran = new Map<string, string>();

/**
 * 1분마다(미니 PC 보고): 영업일이고 정한 시각이 지났으면 하루 한 번 알림을 만든다.
 * 같은 날·같은 청구 기간 알림은 dedupe 키로 한 번만 간다(앱이 다시 켜져도).
 */
export async function shareTick(db: Db, now = new Date()) {
  const today = seoulDate(now);
  const hm = seoulHm(now);
  const cfg = await loadShareConfig(db);
  if (!cfg.roles.length || (!cfg.tradeOn && !cfg.billOn)) return;
  const open = !closedReason(await loadShopCalendar(db), today);
  const cid = await techbayCustomerId(db);
  if (!cid) return;
  const [c] = await db.select({ name: customer.name }).from(customer).where(eq(customer.id, cid));
  if (cfg.tradeOn && dueNow(hm, cfg.tradeAt, open) && ran.get("trade") !== today) {
    ran.set("trade", today);
    const docs = await unsentTradeDocs(db, cid, cfg.days, now);
    if (docs.length) {
      const cars = docs.reduce((s, d) => s + d.count, 0);
      const t = `${docs.length > 1 ? "거래명세서" : "어제 거래명세서"} 올리기: ${c.name} ${docs.map((d) => d.noText).join(", ")} · ${cars}대`;
      for (const r of cfg.roles) await notifyRole(db, r, t, `share-trade-${cid}-${today}`, `/money/accounts/trade-docs/share?c=${cid}`);
    }
  }
  if (cfg.billOn && dueNow(hm, cfg.billAt, open) && ran.get("bill") !== today) {
    ran.set("bill", today);
    const { billDrafts } = await import("./bill-draft");
    const { drafts } = await billDrafts(db, cid, now);
    for (const d of drafts.filter((x) => x.state === "ready")) {
      const t = `${Number(d.to.slice(5, 7))}월 청구서 발행하고 올리기: ${c.name} ${d.from}~${d.to} · ${d.lines.length}대`;
      for (const r of cfg.roles) await notifyRole(db, r, t, `share-bill-${cid}-${d.to}`, `/money/accounts/bills/draft?c=${cid}&from=${d.from}`);
    }
    // 자동 발행했거나 발행만 하고 아직 안 준 청구서
    for (const b of await unsentBills(db, cid, cfg.days, now)) {
      const t = `청구서 올리기: ${c.name} ${b.docNo}`;
      for (const r of cfg.roles) await notifyRole(db, r, t, `share-bill-${cid}-${b.periodTo ?? b.ym}`, `/money/accounts/bills/${b.id}`);
    }
  }
}
