// 상품화 요청 항목 ↔ 관제 요청 항목 짝짓기(대표 2026-12-06 확인: 번호는 서로 다르지만 같은 차 안 글은 하나씩 정확히 맞음).
// 처음 한 번 글로 짝짓고 두 번호를 저장(portal_order.checked 줄의 rsc), 그 뒤로는 번호로 따라간다. 관제는 읽기만.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimateLine, portalOrder, repairOrder, roDamage, vehicle, workOrder, workStep } from "@/db/schema";
import type { CheckedLine } from "./techbay-items";
import type { RscDetail } from "./rsc";
import { pairByText } from "@/modules/repair/item-link";
import { linkOpts, shapeWordsOf, techbayOrderOfRo, type LinkPayload } from "@/modules/repair/item-link-store";
import { shapeFits, shapeLine, shapeOf, type ShapeWords } from "@/modules/repair/line-damage";
import { notifyRole } from "@/modules/platform/notify";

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
/** estimateId = 이 견적의 줄로(변경 견적 잇기는 지시서 견적이 아직 바뀌기 전이라 새 견적을 준다, 대표 2026-12-25 335부1065). 없으면 지시서 견적 */
export async function linesForRscPart(db: Db, woId: string, roId: string, itemIds: string[] | undefined, byItem: Map<string, number>, estimateId?: string | null): Promise<string[] | null> {
  const reqs = [...new Set((itemIds ?? []).map((i) => byItem.get(i)).filter((n): n is number => n != null))];
  if (!reqs.length) return null;
  const ds = (await db.select({ id: roDamage.id, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId))).filter((x) => x.reqNos.some((n) => reqs.includes(n)));
  if (!ds.length) return null;
  const est = estimateId ?? (await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId)))[0]?.estimateId;
  if (!est) return null;
  const ls = await db
    .select({ id: estimateLine.id, approved: estimateLine.approved })
    .from(estimateLine)
    .where(and(eq(estimateLine.estimateId, est), inArray(estimateLine.damageId, ds.map((x) => x.id))));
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
  const [wo] = await db.select({ estimateId: workOrder.estimateId, status: workOrder.status }).from(workOrder).where(eq(workOrder.id, woId));
  if (!wo?.estimateId) return [];
  const all = (await db.select({ id: estimateLine.id, approved: estimateLine.approved, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode, damageId: estimateLine.damageId }).from(estimateLine).where(eq(estimateLine.estimateId, wo.estimateId)).orderBy(asc(estimateLine.seq))).filter((l) => l.approved !== false);
  // 차체 아닌 파츠가 맡은 견적 줄이 없을 때 이을 줄 = 이름 규칙으로 그 파츠를 가리키는 떼는 줄만(대표 2026-12-25 51루1411)
  const { loadPartsTask, lineKeys } = await import("@/modules/repair/parts-task-store");
  const { namedOffLines, pickOffLines, isOwnLine, isBodyName } = await import("@/modules/repair/parts-task");
  const { workKind } = await import("@/modules/repair/work-rules");
  const ptCfg = await loadPartsTask(db);
  const keys = await lineKeys(db, all, ptCfg.small);
  const keyed = all.map((l) => ({ ...l, key: keys.get(l.id) ?? "-" }));
  const offLike = new Set(all.filter((l) => ["detach", "part"].includes(workKind(l))).map((l) => l.id));
  // 지금 칸 그대로 둘 차(설정 › 파츠×작업 › 공정 칸 확인, 88어1294 등)는 새 규칙(차체 아닌 파츠 줄 거르기)을 쓰지 않는다
  let keepCar = false;
  if (ptCfg.cellCheck.keep.length) {
    const [v] = await db.select({ plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, roId));
    keepCar = !!v?.plate && ptCfg.cellCheck.keep.includes(v.plate.replace(/\s+/g, ""));
  }
  const partOf = (s: (typeof steps)[number]) => (s.rscTaskId != null ? d.tasks.find((t) => t.id === s.rscTaskId)?.partId : undefined);
  const parts = [...new Set(steps.map(partOf).filter((x): x is number => x != null))];
  const reqLines = new Map<number, string[] | null>();
  for (const p of parts) reqLines.set(p, (d.partItems?.[p]?.length ? await linesForRscPart(db, woId, roId, d.partItems[p], byItem) : null));
  // 맡은 줄 없는 차체 아닌 파츠마다 이을 줄: 다른 파츠가 맡은 줄은 빼고, 도어캐치 하나에는 도어 한 짝(대표 2026-12-25 "견적 한 줄은 한 파츠").
  // 이미 도어 한 짝이 붙은 도어캐치는 그 도어를 지킨다
  const nameOfPart = new Map(parts.map((p) => [p, steps.find((s) => partOf(s) === p && s.part)?.part ?? null]));
  const lineless = parts.filter((p) => !reqLines.get(p) && nameOfPart.get(p) && !isBodyName(nameOfPart.get(p)!)).map((p) => ({ id: p, name: nameOfPart.get(p)! }));
  // 맡은 요청 없는 관제 파츠를 이름으로 딱 가리키는 줄('앞범퍼 탈부착' = 앞범퍼)은 그 파츠의 제 줄이다. 그 줄이 든 요청을 맡은 다른 파츠(가니시 등)에서
  // 뺀다(planCells 와 같은 규칙, 대표 2026-12-25 335부1065). 차체·지금 칸 그대로 둘 차는 빼지 않는다
  const claimed = new Set(keepCar ? [] : keyed.filter((l) => lineless.some((p) => !d.partItems?.[p.id]?.length && isOwnLine(p.name, l.name))).map((l) => l.id));
  for (const p of parts) {
    const mine = reqLines.get(p);
    if (!mine || isBodyName(nameOfPart.get(p) ?? null)) continue;
    const rest = mine.filter((id) => !claimed.has(id));
    if (rest.length) reqLines.set(p, rest);
  }
  const held = new Set(parts.filter((p) => !isBodyName(nameOfPart.get(p) ?? null)).flatMap((p) => reqLines.get(p) ?? []));
  const picked = pickOffLines(lineless, keyed, held, ptCfg, new Map(lineless.map((p) => [p.id, steps.filter((s) => partOf(s) === p.id).flatMap((s) => s.lineIds)])));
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
    // 차체 아닌 관제 파츠: 요청 없으면 그 파츠를 가리키는 줄만, 요청은 있는데 견적 줄이 없으면 비워 둔다(남의 요청 줄을 받지 않음)
    const lineIds = byReq ?? (!keepCar && partId != null && !isBodyName(s.part) ? (follower ? (picked.get(partId) ?? []) : []) : follower && detachIds.length ? detachIds : loose);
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
  // 4) 맡은 견적 줄이 없는 차체 아닌 파츠(요청 없는 도어캐치·요청은 있는데 견적 줄 없는 기타 부품)는 다른 파츠 요청의 떼는 줄을 갖지 않는다.
  //    그 파츠를 이름으로 가리키는 줄만 남긴다(대표 2026-12-25 51루1411 도어캐치·고정키 기타 부품에 휠하우스·클래딩 줄).
  //    판금·도장 줄은 예전처럼 둔다(도어를 칠해서 캐치를 뗌 = 그 칸의 까닭)
  const reqAll = new Set(parts.flatMap((q) => reqLines.get(q) ?? []));
  //    같은 이름을 가리키는 줄이라도 다른 파츠가 맡은 줄·다른 도어의 줄은 뺀다. 끝난 차의 칸은 그대로 둔다(대표 2026-12-25)
  for (const p of keepCar || wo.status === "done" ? [] : parts) {
    if (reqLines.get(p)) continue;
    for (const s of steps.filter((s) => partOf(s) === p && !isBodyName(s.part))) {
      const keep = new Set(picked.get(p) ?? []);
      const byName = new Set(namedOffLines(s.part!, keyed, ptCfg));
      const kept = s.lineIds.filter((id) => keep.has(id) || !offLike.has(id) || (!reqAll.has(id) && !byName.has(id)));
      if (kept.length !== s.lineIds.length) await save(s, kept);
    }
  }
  return out;
}

/** 관제 파츠 이름(같은 이름이면 #번호는 화면에서). 알림 글용 */
const partNameOf = (d: RscDetail, p: number) => d.tasks.find((t) => t.partId === p)?.partName ?? `파츠 ${p}`;

export type PartLineMiss = { lineId: string; name: string; now: { part: number; reqs: number[] }; to: { part: number; req: number; text: string } };
/**
 * 견적 줄 ↔ 관제 파츠 대조(대표 2026-12-19 잇기 3번): 줄이 요청 번호로 이어진 관제 파츠의 요청 글과 짜임(작은 부품·판·앞뒤·좌우)이 하나도 안 맞고,
 * 다른 관제 파츠 하나의 요청 글에만 맞으면 그 줄은 엉뚱한 요청에 붙은 것(157다6745 가니쉬 줄이 요1 범퍼에 붙음)
 */
export function partLineMismatches(
  lines: { id: string; name: string; category: string; reqNos: number[] }[],
  parts: { part: number; reqs: { no: number; text: string }[] }[],
  w: ShapeWords,
): PartLineMiss[] {
  const out: PartLineMiss[] = [];
  const ps = parts.map((p) => ({ ...p, sh: p.reqs.map((r) => ({ r, sh: shapeOf(r.text, w) })) }));
  for (const l of lines) {
    if (!shapeLine(l)) continue;
    const mine = ps.filter((p) => p.reqs.some((r) => l.reqNos.includes(r.no)));
    if (!mine.length) continue;
    const sh = shapeOf(l.name, w);
    if (mine.some((p) => p.sh.some((x) => shapeFits(sh, x.sh)))) continue;
    const fit = ps.filter((p) => !mine.includes(p)).flatMap((p) => p.sh.filter((x) => shapeFits(sh, x.sh)).map((x) => ({ part: p.part, req: x.r })));
    if (new Set(fit.map((f) => f.part)).size !== 1) continue;
    out.push({ lineId: l.id, name: l.name, now: { part: mine[0].part, reqs: mine[0].reqs.filter((r) => l.reqNos.includes(r.no)).map((r) => r.no) }, to: { part: fit[0].part, req: fit[0].req.no, text: fit[0].req.text } });
  }
  return out;
}

/** 관제 읽을 때 대조해 공장장에게 알린다(줄마다 한 번). 끝난 지시서는 보지 않음 */
export async function warnPartLines(db: Db, woId: string, roId: string, d: RscDetail, byItem: Map<string, number>) {
  if (!d.partItems || !d.orderItems?.length || !byItem.size) return 0;
  const [wo] = await db.select({ estimateId: workOrder.estimateId, docNo: workOrder.docNo }).from(workOrder).where(eq(workOrder.id, woId));
  if (!wo?.estimateId) return 0;
  const text = new Map(d.orderItems.map((i) => [i.id, i.content]));
  const parts = Object.entries(d.partItems).map(([p, ids]) => ({ part: Number(p), reqs: ids.filter((i) => byItem.has(i)).map((i) => ({ no: byItem.get(i)!, text: text.get(i) ?? "" })) })).filter((p) => p.reqs.length);
  if (parts.length < 2) return 0;
  const dm = new Map((await db.select({ id: roDamage.id, reqNos: roDamage.reqNos }).from(roDamage).where(eq(roDamage.repairOrderId, roId))).map((x) => [x.id, x.reqNos]));
  const ls = (await db.select({ id: estimateLine.id, name: estimateLine.name, category: estimateLine.category, damageId: estimateLine.damageId, approved: estimateLine.approved }).from(estimateLine).where(eq(estimateLine.estimateId, wo.estimateId)))
    .filter((l) => l.approved !== false && l.damageId)
    .map((l) => ({ id: l.id, name: l.name, category: l.category as string, reqNos: dm.get(l.damageId!) ?? [] }));
  const xs = partLineMismatches(ls, parts, shapeWordsOf(await linkOpts(db)));
  for (const m of xs)
    await notifyRole(
      db,
      "plant_manager",
      `${wo.docNo} 견적 줄 '${m.name}'이 관제 '${partNameOf(d, m.now.part)}'(요${m.now.reqs.join("·요")})에 이어졌는데 관제 '${partNameOf(d, m.to.part)}'의 요${m.to.req}(${m.to.text}) 일로 보입니다. 견적에서 그 줄의 번호를 바꾸세요`,
      `rsc-partline-${m.lineId}-${m.to.part}`,
      `/repairs/${roId}`,
    );
  return xs.length;
}
