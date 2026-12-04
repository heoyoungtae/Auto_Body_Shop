// 거래명세서 확정(대표 2026-12-04 결정 "출고일이 지나면 저절로 확정").
// 출고일이 지나면 그 거래명세서는 확정된다: 그때 보이던 작업내용 글을 그대로 굳혀(테크베이 주문 글이 나중에 바뀌어도 따라가지 않음)
// 업체에 준 종이와 앱 내용이 어긋나지 않게 한다. 확정 뒤에 고치면 까닭을 적고 고침본(번호 뒤 -1, -2)이 된다.
// 업체에 준 날·판을 적어 두면, 그 뒤에 고친 경우 '고침본을 다시 주세요'가 보인다.
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { repairStatement, tradeDoc } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { seoulDate } from "@/modules/platform/time";
import { tradeDocNoText } from "./ledger-rules";
import { tradeStatement } from "./trade-statement";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Actor = { id: string; roles: Role[] };

/** 출고일이 지난 거래명세서를 확정하고 작업내용 글을 굳힌다. 화면을 열 때·매일 작업에서 부른다 */
export async function confirmTradeDocs(db: Db, customerId?: string, now = new Date()) {
  const today = seoulDate(now);
  const conds = [isNull(tradeDoc.confirmedAt), lt(tradeDoc.tradeOn, today)];
  if (customerId) conds.push(eq(tradeDoc.customerId, customerId));
  const docs = await db.select({ id: tradeDoc.id, customerId: tradeDoc.customerId }).from(tradeDoc).where(and(...conds));
  for (const d of docs) {
    const view = await tradeStatement(db, d.customerId, { tradeDocId: d.id }, now);
    for (const r of view.rows)
      if (!r.edited && r.work.length) await db.update(repairStatement).set({ tradeWork: r.work.join("\n") }).where(and(eq(repairStatement.id, r.statementId), isNull(repairStatement.tradeWork)));
    await db.update(tradeDoc).set({ confirmedAt: now }).where(and(eq(tradeDoc.id, d.id), isNull(tradeDoc.confirmedAt)));
  }
  return docs.length;
}

/** 확정된 거래명세서를 고쳤을 때: 판을 하나 올리고 까닭을 남긴다. 확정 전(출고 당일)이면 그대로 */
export async function reviseTradeDocs(db: Db | Tx, actorId: string, docIds: string[], reason: string, now = new Date()) {
  const ids = [...new Set(docIds)];
  if (!ids.length) return [] as string[];
  const today = seoulDate(now);
  const docs = await db.select().from(tradeDoc).where(inArray(tradeDoc.id, ids));
  const out: string[] = [];
  for (const d of docs) {
    if (!d.confirmedAt && d.tradeOn >= today) continue;
    const rev = d.rev + 1;
    await db.update(tradeDoc).set({ rev, revNote: reason, revisedAt: now, confirmedAt: d.confirmedAt ?? now }).where(eq(tradeDoc.id, d.id));
    const no = tradeDocNoText({ docNo: d.docNo, rev });
    await writeAudit(db as Db, { actorId, action: "trade.revise", entityType: "trade_doc", entityId: no, before: { no: tradeDocNoText(d) }, after: { no, reason } });
    out.push(no);
  }
  return out;
}

/** 업체에 준 날을 적는다(지금 판으로) */
export async function markTradeDocSent(db: Db, actor: Actor, docId: string, now = new Date()) {
  if (!can(actor, "money.view")) throw new UserError("상담원·공장장·회계 담당·대표가 적습니다");
  const [d] = await db.select().from(tradeDoc).where(eq(tradeDoc.id, docId));
  if (!d) throw new UserError("없는 거래명세서입니다");
  const on = seoulDate(now);
  await db.update(tradeDoc).set({ sentOn: on, sentRev: d.rev }).where(eq(tradeDoc.id, docId));
  await writeAudit(db, { actorId: actor.id, action: "trade.sent", entityType: "trade_doc", entityId: tradeDocNoText(d), after: { on } });
  return { on, no: tradeDocNoText(d) };
}
