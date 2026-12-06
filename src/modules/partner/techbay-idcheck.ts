/** 임시 확인(대표 2026-12-06, 확인 끝나면 지움): 상품화 앱 요청 항목 번호가 관제 요청 항목 번호(order_items.id)와 같은 값인지.
 *  두 곳 모두 읽기만 한다(쓰지 않음). 같은 주문 안에서 원문 글이 같은 항목끼리 짝짓고, 상품화 쪽 칸 값 가운데 관제 번호와 같은 것이 있는지 본다. */
import type { Db } from "@/db/client";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { RscError } from "./rsc";
import { rscOrderLinks } from "./rsc-service";
import { techbayClient } from "./service";
import { TechbayError } from "./techbay";

type Actor = { id: string; roles: Role[] };
const norm = (t: string) => t.replace(/\s+/g, "");

export type IdCheckItem = { group: string; content: string; fields: string; rscId: string; same: string[] };
export type IdCheckRow = { plateNo: string; hashId: string; orderFields: string; rscOrders: string; orderSame: string[]; rscFound: boolean; items: IdCheckItem[]; rscOnly: string[] };

/** 상품화 칸 값 가운데 관제 값과 같은 칸 이름 */
const sameKeys = (fields: Record<string, string | number>, target: string) => (target ? Object.entries(fields).filter(([, v]) => String(v) === target).map(([k]) => k) : []);
const show = (f: Record<string, string | number>) => Object.entries(f).map(([k, v]) => `${k}=${v}`).join(", ");

export async function techbayIdCheck(db: Db, actor: Actor, tab: "reception_completed" | "completed", f?: typeof fetch): Promise<{ connected: boolean; rscError: string; rows: IdCheckRow[] }> {
  if (!actor.roles.includes("owner")) throw new UserError("임시 확인은 대표만 씁니다");
  let scan;
  try {
    scan = await (await techbayClient(db, actor.id, f)).idScan(tab, tab === "completed" ? 5 : 10);
  } catch (e) {
    if (e instanceof TechbayError) throw new UserError(e.message);
    throw e;
  }
  if (!scan.connected) return { connected: false, rscError: "", rows: [] };
  let links: Awaited<ReturnType<typeof rscOrderLinks>> = null;
  let rscError = "";
  try {
    links = await rscOrderLinks(db, scan.rows.map((r) => r.plateNo), f);
    if (!links) rscError = "관제 회사 계정이 설정에 없습니다";
  } catch (e) {
    rscError = e instanceof RscError ? e.message : "관제시스템을 읽다가 문제가 생겼습니다";
  }
  const rows: IdCheckRow[] = scan.rows.map((r) => {
    const ls = links?.get(r.plateNo.replace(/\s/g, "")) ?? [];
    const rscItems = ls.flatMap((l) => l.items);
    const used = new Set<string>();
    const items = r.items.map((it) => {
      const m = rscItems.find((x) => !used.has(x.id) && norm(x.content) === norm(it.content));
      if (m) used.add(m.id);
      return { group: it.group, content: it.content, fields: show(it.fields), rscId: m?.id ?? "", same: sameKeys(it.fields, m?.id ?? "") };
    });
    return {
      plateNo: r.plateNo,
      hashId: r.hashId,
      orderFields: show(r.order),
      rscOrders: ls.map((l) => l.orderId).join(", "),
      orderSame: ls.flatMap((l) => sameKeys(r.order, l.orderId)),
      rscFound: ls.length > 0,
      items,
      rscOnly: rscItems.filter((x) => !used.has(x.id)).map((x) => `${x.id} ${x.content}`),
    };
  });
  await writeAudit(db, {
    actorId: actor.id,
    action: "portal.read",
    entityType: "app_config",
    entityId: "techbay",
    after: { scan: "id_check", tab, rows: rows.map((x) => ({ ext: x.hashId, rsc: x.rscFound, items: x.items.length, matched: x.items.filter((i) => i.rscId).length, same: x.items.filter((i) => i.same.length).length, orderSame: x.orderSame })) },
  });
  return { connected: true, rscError, rows };
}
