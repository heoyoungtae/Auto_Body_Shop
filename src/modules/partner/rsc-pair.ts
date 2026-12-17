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
  const po = await techbayOrderOfRo(db, roId);
  if (!po) return out;
  const payload = (po.payload ?? {}) as LinkPayload & Record<string, unknown>;
  // 파츠별 맡은 요청은 짝짓기와 따로 늘 남긴다(작업 보드 '기타 부품 #1 · 뒤 범퍼 클래딩', 대표 2026-12-12)
  const partItems = d.partItems ? Object.fromEntries(Object.entries(d.partItems).map(([k, v]) => [String(k), v])) : undefined;
  const listChanged = items.length > 0 && JSON.stringify(payload.rscItems ?? []) !== JSON.stringify(items);
  const partsChanged = !!partItems && JSON.stringify(payload.rscPartItems ?? {}) !== JSON.stringify(partItems);
  // 바뀐 칸만 덧붙인다(jsonb ||, 다른 동기화가 쓴 payload 를 덮지 않게)
  const patch = { ...(listChanged ? { rscItems: items } : {}), ...(partsChanged ? { rscPartItems: partItems } : {}) };
  const savePatch = async () => {
    if (!listChanged && !partsChanged) return;
    const { mergePayload } = await import("./service");
    await mergePayload(db, po.id, patch);
  };
  const ck = po.checked as { at: string; by: string; lines: CheckedLine[] } | null;
  if (!items.length || !ck?.lines?.length) {
    await savePatch();
    return out;
  }
  const ours = ck.lines.map((l) => ({ key: String(l.no), content: payload.items?.[l.no - 1]?.content ?? l.text }));
  const before = Object.fromEntries(ck.lines.filter((l) => l.rsc).map((l) => [String(l.no), l.rsc as string]));
  const pairs = pairByText(ours, items, before);
  for (const [k, v] of Object.entries(pairs)) out.set(v, Number(k));
  const changed = ck.lines.some((l) => (pairs[String(l.no)] ?? undefined) !== (l.rsc ?? undefined));
  if (changed)
    await db
      .update(portalOrder)
      .set({ checked: { ...ck, lines: ck.lines.map((l) => (pairs[String(l.no)] ? { ...l, rsc: pairs[String(l.no)] } : (({ rsc: _drop, ...rest }) => rest)(l))) } })
      .where(eq(portalOrder.id, po.id));
  await savePatch();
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
 * 관제 파츠 칸의 견적 줄 맞추기(관제 읽을 때마다, 칸·작업 기록은 그대로 두고 이어진 줄만 고친다):
 * 1) 줄 없는 칸(관제 파츠 이름이 우리와 다를 때, 대표 2026-12-06 33보6677): 그 파츠가 맡은 요청의 줄.
 *    요청을 맡지 않은 파츠(떼고 남은 차체 등, 대표 2026-12-06 328우8575 "파츠 탈부착이 있으면 반드시 차체 탈부착도")는 그 차의 탈부착 줄,
 *    그것도 없으면 어느 칸에도 없는 승인 줄
 * 2) 어느 칸에도 없는 줄(대표 2026-12-06 03소8346 도어) → 그 요청을 맡은 관제 파츠 칸에 더함
 * 3) 요청 번호가 붙은 줄은 그 요청을 맡은 관제 파츠 칸에만(대표 2026-12-06 233어8100 사이드실 줄이 차체·기타 부품에 겹침)
 * 바꾼 칸
 */
export async function fillEmptyCells(db: Db, woId: string, roId: string, d: RscDetail, byItem: Map<string, number>): Promise<{ id: string; lineIds: string[] }[]> {
  const steps = await db.select({ id: workStep.id, part: workStep.part, lineIds: workStep.lineIds, rscTaskId: workStep.rscTaskId }).from(workStep).where(eq(workStep.workOrderId, woId));
  const [wo] = await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!wo?.estimateId) return [];
  const all = (await db.select({ id: estimateLine.id, approved: estimateLine.approved, category: estimateLine.category }).from(estimateLine).where(eq(estimateLine.estimateId, wo.estimateId))).filter((l) => l.approved !== false);
  const partOf = (s: (typeof steps)[number]) => (s.rscTaskId != null ? d.tasks.find((t) => t.id === s.rscTaskId)?.partId : undefined);
  const parts = [...new Set(steps.map(partOf).filter((x): x is number => x != null))];
  const reqLines = new Map<number, string[] | null>();
  for (const p of parts) reqLines.set(p, (d.partItems?.[p]?.length ? await linesForRscPart(db, woId, roId, d.partItems[p], byItem) : null));
  const out: { id: string; lineIds: string[] }[] = [];
  const save = async (s: (typeof steps)[number], lineIds: string[]) => {
    await db.update(workStep).set({ lineIds }).where(eq(workStep.id, s.id));
    s.lineIds = lineIds;
    const prev = out.find((o) => o.id === s.id);
    if (prev) prev.lineIds = lineIds;
    else out.push({ id: s.id, lineIds });
  };
  // 1) 줄 없는 칸
  const used = () => new Set(steps.flatMap((s) => s.lineIds));
  const detachIds = all.filter((l) => l.category === "detach").map((l) => l.id);
  for (const s of steps.filter((s) => s.part && !s.lineIds.length)) {
    const partId = partOf(s);
    const byReq = partId != null ? (reqLines.get(partId) ?? null) : null;
    const follower = partId != null && !d.partItems?.[partId]?.length;
    const u = used();
    const loose = all.map((l) => l.id).filter((id) => !u.has(id));
    const lineIds = byReq ?? (follower && detachIds.length ? detachIds : loose);
    if (lineIds.length) await save(s, lineIds);
  }
  // 2) 어느 칸에도 없는 줄
  const u = used();
  const orphan = new Set(all.map((l) => l.id).filter((id) => !u.has(id)));
  if (orphan.size)
    for (const p of parts) {
      const mine = (reqLines.get(p) ?? []).filter((id) => orphan.has(id));
      if (!mine.length) continue;
      for (const s of steps.filter((s) => partOf(s) === p)) {
        const lineIds = [...s.lineIds, ...mine.filter((id) => !s.lineIds.includes(id))];
        if (lineIds.length !== s.lineIds.length) await save(s, lineIds);
      }
    }
  // 3) 요청 줄은 그 요청을 맡은 파츠 칸에만(요청을 맡은 파츠끼리만 견준다. 맡은 요청 없는 파츠 칸은 그대로)
  for (const p of parts) {
    const own = reqLines.get(p);
    if (!own) continue;
    const others = new Set(parts.filter((q) => q !== p).flatMap((q) => reqLines.get(q) ?? []).filter((id) => !own.includes(id)));
    if (!others.size) continue;
    for (const s of steps.filter((s) => partOf(s) === p)) {
      const kept = s.lineIds.filter((id) => !others.has(id));
      if (kept.length === s.lineIds.length) continue;
      await save(s, kept.length ? kept : own);
    }
  }
  return out;
}
