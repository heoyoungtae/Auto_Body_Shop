// 업체 청구서·견적서로 품목 부품번호·업체 품명 채우기(대표 2027-01-02 "부품번호는 없으면 채우고, 다르면 확인요구,
// 부품명은 업체부품명으로 별도 저장"). 받은 청구서 대조에서 줄마다 맞춘 결과로:
// - 품목 부품번호가 비었으면 청구서 번호를 넣는다. 다르면 사람이 고른 것만 바꾼다(고르지 않으면 그대로).
// - 청구서 품명은 이 업체 단가표의 업체 품명으로 둔다. 우리 품명은 그대로.
// - 단가로 짐작한 짝(sure=false)은 사람이 고른 것만 넣는다(잘못된 번호가 들어가면 다음 발주가 틀어진다).
// - 한 부품번호가 우리 품목 여럿에 맞으면(같은 부품이 이름만 달리 등록) 번호를 넣지 않고 먼저 품목을 합치게 한다.
//   어떤 품명으로 남길지는 사람이 고른다(대표 2027-01-02 "이 때 어떤 품명으로 합칠 지를 묻는다").
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { stockItem, supplierPrice } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import type { MatchRow } from "@/modules/money/bill-match";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { josa } from "@/modules/platform/josa";
import { mergeItems } from "./item-merge";
import { relinkPartNo } from "./part-link";

type Actor = { id: string; roles: readonly Role[] };

export const normPartNo = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[\s-]/g, "");

/** 줄마다 할 일. fill = 빈 번호 채움, same = 이미 같음, differ = 품목 번호와 다름(골라야 함), hold = 넣지 않음(까닭 note) */
export type FillPlan = { key: string; itemId: string; itemName: string; unitWon: number; partNo: string | null; part: "fill" | "same" | "differ" | "hold" | "none"; itemPartNo: string | null; supName: string | null; sure: boolean; note: string | null };
/** 한 부품번호에 맞은 우리 품목 여럿: 합칠 후보 */
export type DupGroup = { partNo: string; billName: string; items: { id: string; name: string; docNos: string[] }[] };

export function planFills(rows: MatchRow[]): { plans: FillPlan[]; dups: DupGroup[] } {
  const paired = rows.filter((r) => r.app?.itemId && r.bill && r.app.kind === "po");
  // 확실한 짝으로 본 번호 → 품목들
  const itemsOf = new Map<string, Map<string, { name: string; docNos: Set<string>; billName: string }>>();
  for (const r of paired) {
    const p = normPartNo(r.bill!.partNo);
    if (!p || !r.sure) continue;
    if (!itemsOf.has(p)) itemsOf.set(p, new Map());
    const m = itemsOf.get(p)!;
    const it = m.get(r.app!.itemId!) ?? { name: r.app!.itemName ?? r.app!.name, docNos: new Set<string>(), billName: r.bill!.name };
    it.docNos.add(r.app!.docNo);
    m.set(r.app!.itemId!, it);
  }
  const dups: DupGroup[] = [...itemsOf.entries()]
    .filter(([, m]) => m.size > 1)
    .map(([partNo, m]) => ({ partNo, billName: [...m.values()][0].billName, items: [...m.entries()].map(([id, v]) => ({ id, name: v.name, docNos: [...v.docNos].sort() })).sort((x, y) => x.docNos[0].localeCompare(y.docNos[0])) }));
  const dupItems = new Set(dups.flatMap((d) => d.items.map((i) => i.id)));
  // 한 품목에 서로 다른 번호가 맞으면(아반떼 AD 앞범퍼 86510F2000·86510F2020) 어느 것도 저절로 넣지 않는다
  const numsOf = new Map<string, Set<string>>();
  for (const r of paired) {
    const p = normPartNo(r.bill!.partNo);
    if (!p) continue;
    if (!numsOf.has(r.app!.itemId!)) numsOf.set(r.app!.itemId!, new Set());
    numsOf.get(r.app!.itemId!)!.add(p);
  }
  const plans: FillPlan[] = paired.map((r) => {
    const a = r.app!;
    const b = r.bill!;
    const p = normPartNo(b.partNo);
    const mine = normPartNo(a.itemPartNo);
    let part: FillPlan["part"] = "none";
    let note: string | null = null;
    if (p) {
      if (mine && mine === p) part = "same";
      else if (mine) part = "differ";
      else if (dupItems.has(a.itemId!)) [part, note] = ["hold", "같은 번호 품목이 여럿: 먼저 합치기"];
      else if ((numsOf.get(a.itemId!)?.size ?? 0) > 1) [part, note] = ["hold", `이 품목에 번호가 ${numsOf.get(a.itemId!)!.size}개: 골라 넣기`];
      else part = "fill";
    }
    const supName = b.name.trim() && b.name.trim() !== (a.supName ?? "") ? b.name.trim() : null;
    return { key: a.id, itemId: a.itemId!, itemName: a.itemName ?? a.name, unitWon: a.unitWon, partNo: b.partNo?.trim() || null, part, itemPartNo: a.itemPartNo ?? null, supName, sure: r.sure, note };
  });
  return { plans, dups };
}

/** 대조 확인 때 보내는 한 줄: 품목에 넣을 번호(replace = 다른 번호를 바꿈)·업체 품명 */
export type BillFill = { itemId: string; unitWon: number; partNo?: string | null; replace?: boolean; supName?: string | null };

export function parseFills(values: unknown[]): BillFill[] {
  const out = new Map<string, BillFill>();
  for (const v of values) {
    try {
      const f = JSON.parse(String(v)) as BillFill;
      if (typeof f?.itemId !== "string" || !/^[0-9a-f-]{36}$/i.test(f.itemId)) continue;
      const prev = out.get(f.itemId);
      out.set(f.itemId, {
        itemId: f.itemId,
        unitWon: Math.max(0, Math.round(Number(f.unitWon) || 0)),
        partNo: (typeof f.partNo === "string" && f.partNo.trim().slice(0, 60)) || prev?.partNo || null,
        replace: !!f.replace || !!prev?.replace,
        supName: (typeof f.supName === "string" && f.supName.trim().slice(0, 200)) || prev?.supName || null,
      });
    } catch {
      /* 잘못된 값은 건너뜀 */
    }
  }
  return [...out.values()];
}

/** 부품번호·업체 품명 넣기 → 넣은 수와 까닭 있는 건너뜀 */
export async function applyBillFills(db: Db, actor: Actor, supplierId: string, fills: BillFill[], ref: string, now = new Date()) {
  if (!can(actor, "expense.draft")) throw new UserError("부품번호·업체 품명은 청구서를 대조하는 사람(공장장·회계 담당·대표)이 넣습니다");
  if (!fills.length) return { parts: 0, names: 0, linked: 0, skipped: [] as string[] };
  const items = await db.select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo }).from(stockItem).where(inArray(stockItem.id, fills.map((f) => f.itemId)));
  const byId = new Map(items.map((i) => [i.id, i]));
  // 같은 번호가 이미 다른 품목에 있으면 넣지 않는다(한 부품번호 = 품목 하나. 같은 부품이면 합치기)
  const owner = new Map<string, string>();
  for (const x of await db.select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo }).from(stockItem).where(isNotNull(stockItem.partNo))) owner.set(normPartNo(x.partNo), x.name);
  let parts = 0;
  let names = 0;
  let linked = 0;
  const skipped: string[] = [];
  await db.transaction(async (tx) => {
    for (const f of fills) {
      const it = byId.get(f.itemId);
      if (!it) continue;
      if (f.partNo && normPartNo(f.partNo) !== normPartNo(it.partNo)) {
        const other = owner.get(normPartNo(f.partNo));
        if (it.partNo && !f.replace) skipped.push(`${it.name}(번호 ${it.partNo} 그대로)`);
        else if (other && other !== it.name) skipped.push(`${it.name}(번호 ${f.partNo}${josa(f.partNo, "는")} 이미 ${other}에 있음)`);
        else {
          owner.set(normPartNo(f.partNo), it.name);
          await tx.update(stockItem).set({ partNo: f.partNo, updatedAt: now }).where(eq(stockItem.id, it.id));
          const rl = await relinkPartNo(tx, it.id, f.partNo);
          linked += rl.linked;
          await writeAudit(tx as unknown as Db, { actorId: actor.id, action: "stock.part_no_bill", entityType: "stock_item", entityId: it.id, before: { name: it.name, partNo: it.partNo }, after: { partNo: f.partNo, ref } });
          parts++;
        }
      }
      if (f.supName) {
        const [sp] = await tx.select().from(supplierPrice).where(and(eq(supplierPrice.itemId, it.id), eq(supplierPrice.supplierId, supplierId)));
        if (sp && sp.supName === f.supName) continue;
        if (sp) await tx.update(supplierPrice).set({ supName: f.supName, updatedBy: actor.id, updatedAt: now }).where(eq(supplierPrice.id, sp.id));
        else await tx.insert(supplierPrice).values({ itemId: it.id, supplierId, unitWon: f.unitWon, vatMode: "excluded", supName: f.supName, source: "bill", ref, updatedBy: actor.id, updatedAt: now });
        await writeAudit(tx as unknown as Db, { actorId: actor.id, action: "stock.sup_name_bill", entityType: "stock_item", entityId: it.id, before: { name: it.name, supName: sp?.supName ?? null }, after: { supName: f.supName, ref } });
        names++;
      }
    }
  });
  return { parts, names, linked, skipped };
}

/** 같은 부품번호 품목 합치기: 고른 품명으로 하나만 남기고 그 번호를 넣는다 */
export async function mergeByPartNo(db: Db, actor: Actor, input: { itemIds: string[]; name: string; partNo: string }, now = new Date()) {
  const ids = [...new Set(input.itemIds)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (ids.length < 2) throw new UserError("합칠 품목이 둘 이상이어야 합니다");
  const name = input.name.trim();
  if (!name) throw new UserError("남길 품명을 고르세요");
  const rows = await db.select({ id: stockItem.id, name: stockItem.name }).from(stockItem).where(inArray(stockItem.id, ids));
  if (rows.length !== ids.length) throw new UserError("합칠 품목 중 이미 없는 것이 있습니다. 파일을 다시 올려 맞춰 보세요");
  // 그 품명을 가진 품목을 남기고, 업체 품명을 고르면 첫 품목을 남겨 이름을 바꾼다
  const keep = rows.find((r) => r.name === name) ?? rows.find((r) => r.id === ids[0])!;
  const r = await mergeItems(db, { id: actor.id, roles: [...actor.roles] }, keep.id, ids.filter((x) => x !== keep.id), now);
  const partNo = input.partNo.trim().slice(0, 60);
  await db
    .update(stockItem)
    .set({ name, ...(partNo ? { partNo } : {}), updatedAt: now })
    .where(eq(stockItem.id, keep.id));
  const rl = await relinkPartNo(db, keep.id, partNo);
  if (name !== keep.name) await writeAudit(db, { actorId: actor.id, action: "stock.item", entityType: "stock_item", entityId: keep.id, before: { name: keep.name }, after: { name, why: `부품번호 ${partNo} 품목 합치기` } });
  const last = r.merged[r.merged.length - 1];
  return { msg: `${r.merged.join(", ")}${josa(last, "을")} '${name}'${josa(name, "으로")} 합쳤습니다(부품번호 ${partNo}${rl.linked ? `, 품목 없던 발주 줄 ${rl.linked}개도 이음` : ""})` };
}

/** 업체 품명 확인·고치기(대표 2027-01-02 "업체 부품명을 확인하고 입력할 수 있게"): 품목 화면 업체별 단가 줄에서 */
export async function setSupName(db: Db, actor: Actor, priceId: string, supName: string, now = new Date()) {
  if (!can(actor, "stock.manage") && !can(actor, "expense.draft")) throw new UserError("업체 품명은 공장장·회계 담당·대표가 고칩니다");
  const [sp] = await db.select().from(supplierPrice).where(eq(supplierPrice.id, priceId));
  if (!sp) throw new UserError("없는 업체 단가입니다. 화면을 새로 열어 주세요");
  const v = supName.trim().slice(0, 200) || null;
  if ((sp.supName ?? null) === v) return { itemId: sp.itemId, changed: false };
  await db.update(supplierPrice).set({ supName: v, updatedBy: actor.id, updatedAt: now }).where(eq(supplierPrice.id, sp.id));
  await writeAudit(db, { actorId: actor.id, action: "stock.sup_name", entityType: "stock_item", entityId: sp.itemId, before: { supName: sp.supName }, after: { supName: v } });
  return { itemId: sp.itemId, changed: true };
}
