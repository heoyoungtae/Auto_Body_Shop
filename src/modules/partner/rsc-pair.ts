// 상품화 요청 항목 ↔ 관제 요청 항목 짝짓기(대표 2026-12-06 확인: 번호는 서로 다르지만 같은 차 안 글은 하나씩 정확히 맞음).
// 처음 한 번 글로 짝짓고 두 번호를 저장(portal_order.checked 줄의 rsc), 그 뒤로는 번호로 따라간다. 관제는 읽기만.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, portalOrder, roDamage, workOrder, workStep } from "@/db/schema";
import type { CheckedLine } from "./techbay-items";
import type { RscDetail } from "./rsc";
import { pairByText } from "@/modules/repair/item-link";
import { techbayOrderOfRo, type LinkPayload } from "@/modules/repair/item-link-store";

/** 관제 요청 항목 번호 → 우리 요청 번호(요N). 새로 짝지은 것이 있으면 저장한다 */
export async function pairRscItems(db: Db, roId: string, d: RscDetail): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const items = d.orderItems ?? [];
  if (!items.length) return out;
  const po = await techbayOrderOfRo(db, roId);
  const ck = po?.checked as { at: string; by: string; lines: CheckedLine[] } | null;
  if (!po || !ck?.lines?.length) return out;
  const payload = (po.payload ?? {}) as LinkPayload & Record<string, unknown>;
  const ours = ck.lines.map((l) => ({ key: String(l.no), content: payload.items?.[l.no - 1]?.content ?? l.text }));
  const before = Object.fromEntries(ck.lines.filter((l) => l.rsc).map((l) => [String(l.no), l.rsc as string]));
  const pairs = pairByText(ours, items, before);
  for (const [k, v] of Object.entries(pairs)) out.set(v, Number(k));
  const changed = ck.lines.some((l) => (pairs[String(l.no)] ?? undefined) !== (l.rsc ?? undefined));
  const listChanged = JSON.stringify(payload.rscItems ?? []) !== JSON.stringify(items);
  if (changed || listChanged)
    await db
      .update(portalOrder)
      .set({
        ...(changed ? { checked: { ...ck, lines: ck.lines.map((l) => (pairs[String(l.no)] ? { ...l, rsc: pairs[String(l.no)] } : (({ rsc: _drop, ...rest }) => rest)(l))) } } : {}),
        ...(listChanged ? { payload: { ...payload, rscItems: items } } : {}),
      })
      .where(eq(portalOrder.id, po.id));
  return out;
}

/** 관제 파츠가 맡은 요청 항목 → 우리 작업 지시서의 견적 줄(그 요청에서 온 진단 부위의 줄). 짝이 없으면 null */
export async function linesForRscPart(db: Db, woId: string, roId: string, itemIds: string[] | undefined, byItem: Map<string, number>): Promise<string[] | null> {
  const reqs = [...new Set((itemIds ?? []).map((i) => byItem.get(i)).filter((n): n is number => n != null))];
  if (!reqs.length) return null;
  const ds = (await db.select({ id: roDamage.id, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId))).filter((x) => x.reqNos.some((n) => reqs.includes(n)));
  if (!ds.length) return null;
  const [wo] = await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!wo?.estimateId) return null;
  const ls = await db
    .select({ id: estimateLine.id, approved: estimateLine.approved })
    .from(estimateLine)
    .where(and(eq(estimateLine.estimateId, wo.estimateId), inArray(estimateLine.damageId, ds.map((x) => x.id))));
  const ids = ls.filter((l) => l.approved !== false).map((l) => l.id);
  return ids.length ? ids : null;
}

/**
 * 견적 줄이 비어 있는 파츠×작업 칸 채우기(대표 2026-12-06 33보6677 '공정 칸에 없습니다'):
 * 관제 파츠 이름이 우리 파츠와 다르면(예: '차량전체') 우리 칸은 빠지고 관제 칸이 줄 없이 더해졌다.
 * 그 관제 파츠가 맡은 요청의 줄 → 없으면 어느 칸에도 없는 승인 줄을 넣는다.
 * 줄이 있는 칸이라도, 어느 칸에도 없는 줄은 그 요청을 맡은 관제 파츠 칸에 더한다. 바꾼 칸
 */
export async function fillEmptyCells(db: Db, woId: string, roId: string, d: RscDetail, byItem: Map<string, number>): Promise<{ id: string; lineIds: string[] }[]> {
  const steps = await db.select({ id: workStep.id, part: workStep.part, lineIds: workStep.lineIds, rscTaskId: workStep.rscTaskId }).from(workStep).where(eq(workStep.workOrderId, woId));
  const [wo] = await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!wo?.estimateId) return [];
  const used = new Set(steps.flatMap((s) => s.lineIds));
  const loose = (await db.select({ id: estimateLine.id, approved: estimateLine.approved }).from(estimateLine).where(eq(estimateLine.estimateId, wo.estimateId)))
    .filter((l) => l.approved !== false && !used.has(l.id))
    .map((l) => l.id);
  if (!loose.length) return [];
  const partOf = (s: (typeof steps)[number]) => (s.rscTaskId != null ? d.tasks.find((t) => t.id === s.rscTaskId)?.partId : undefined);
  const out: { id: string; lineIds: string[] }[] = [];
  for (const s of steps.filter((s) => s.part && !s.lineIds.length)) {
    const partId = partOf(s);
    const byReq = partId != null ? await linesForRscPart(db, woId, roId, d.partItems?.[partId], byItem) : null;
    const lineIds = byReq ?? loose;
    if (!lineIds.length) continue;
    await db.update(workStep).set({ lineIds }).where(eq(workStep.id, s.id));
    s.lineIds = lineIds;
    out.push({ id: s.id, lineIds });
  }
  // 어느 칸에도 없는 줄(관제에 없는 우리 파츠 칸을 지울 때 남음, 대표 2026-12-06 03소8346 요2·요6 도어) →
  // 그 줄의 요청(요N)을 맡은 관제 파츠의 칸들에 더한다. 다른 칸에 이미 있는 줄은 옮기지 않는다
  const orphan = new Set(loose.filter((id) => !steps.some((s) => s.lineIds.includes(id))));
  if (!orphan.size) return out;
  const parts = [...new Set(steps.map(partOf).filter((x): x is number => x != null))];
  for (const partId of parts) {
    const mine = ((await linesForRscPart(db, woId, roId, d.partItems?.[partId], byItem)) ?? []).filter((id) => orphan.has(id));
    if (!mine.length) continue;
    for (const s of steps.filter((s) => partOf(s) === partId)) {
      const lineIds = [...s.lineIds, ...mine.filter((id) => !s.lineIds.includes(id))];
      if (lineIds.length === s.lineIds.length) continue;
      await db.update(workStep).set({ lineIds }).where(eq(workStep.id, s.id));
      s.lineIds = lineIds;
      const prev = out.find((o) => o.id === s.id);
      if (prev) prev.lineIds = lineIds;
      else out.push({ id: s.id, lineIds });
    }
  }
  return out;
}
