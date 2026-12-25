// 수리 건 '작업' 패널 그림·진행표 값 읽기(work-map.ts). 파츠×작업 방식 작업 지시서일 때만(예전 공정 방식은 null → 예전 그림).
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { rscPartInfo } from "./rsc-part-tags";
import { appUser, estimateLine, inspection, repairOrder, rscLog, workOrder, workplace, workStep } from "@/db/schema";
import { lineLabeler } from "./item-link";
import { loadPartsTask } from "./parts-task-store";
import { sideText } from "./side-words";
import { damageStates, inspectState, workMapRows, type WmCell, type WmDamage, type WmLine } from "./work-map";

export async function roWorkMap(db: Db, roId: string, damages: WmDamage[]) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  if (!w || w.mode !== "parts") return null;
  const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, w.id)).orderBy(asc(workStep.seq));
  if (!steps.some((s) => s.part)) return null;
  const lineIds = [...new Set(steps.flatMap((s) => s.lineIds))];
  const userIds = [...new Set(steps.flatMap((s) => [s.assignee, s.startedBy, s.endedBy]).filter((x): x is string => !!x))];
  const wpIds = [...new Set(steps.map((s) => s.workplaceId).filter((x): x is string => !!x))];
  const [lines, users, wps, moves, cfg] = await Promise.all([
    lineIds.length
      ? db.select({ id: estimateLine.id, damageId: estimateLine.damageId, name: estimateLine.name, category: estimateLine.category, laborCode: estimateLine.laborCode, subNo: estimateLine.subNo }).from(estimateLine).where(inArray(estimateLine.id, lineIds))
      : Promise.resolve([] as WmLine[]),
    userIds.length ? db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, userIds)) : Promise.resolve([]),
    wpIds.length ? db.select({ id: workplace.id, name: workplace.name }).from(workplace).where(inArray(workplace.id, wpIds)) : Promise.resolve([]),
    // 테크베이 차: 관제 파츠 이동 기록의 마지막 자리(쌓아 둔 기록만 읽고 관제는 부르지 않는다)
    db.select({ part: rscLog.partName, to: rscLog.toLoc, at: rscLog.at }).from(rscLog).where(and(eq(rscLog.repairOrderId, roId), eq(rscLog.kind, "move"))).orderBy(desc(rscLog.at)),
    loadPartsTask(db),
  ]);
  const nm = new Map(users.map((u) => [u.id, u.name]));
  // 관제 작업 번호 → 관제 파츠 번호·맡은 요청 글(같은 이름 파츠 #1·#2 나누기, 대표 2026-12-11·12)
  const rp = await rscPartInfo(db, steps, [roId]);
  const wpName = new Map(wps.map((x) => [x.id, x.name]));
  const rscPlace = new Map<string, string>();
  for (const m of moves) if (m.part && m.to && !rscPlace.has(m.part)) rscPlace.set(m.part === "차량전체" ? "차체" : m.part, m.to);
  const cells: WmCell[] = steps
    .filter((s) => s.process !== "rework")
    .map((s) => {
      const id = s.endedAt ? (s.endedBy ?? s.startedBy ?? s.assignee) : s.startedAt ? (s.startedBy ?? s.assignee) : s.assignee;
      return { id: s.id, part: s.part, process: s.process, lineIds: s.lineIds, startedAt: s.startedAt, endedAt: s.endedAt, who: id ? (nm.get(id) ?? null) : null, place: s.workplaceId ? (wpName.get(s.workplaceId) ?? null) : null, stat: s.stat, rsc: s.rscTaskId != null, ...rp.ofCell(s) };
    });
  const noOf = lineLabeler(damages);
  const rows = workMapRows(cells, lines, damages, { detachKinds: cfg.detachKinds }, { rscPlace, small: cfg.small, label: (l) => `${noOf(l)} ${sideText(l.name)}` });
  rows.sort((a, b) => Number(b.body) - Number(a.body) || (a.seq ?? 999) - (b.seq ?? 999));
  // 최종 검사(차 한 대에 회차마다 한 번): 표 아래 한 줄
  const [ins, [ro]] = await Promise.all([
    db.select({ round: inspection.round, inspector: inspection.inspector, result: inspection.result, startedAt: inspection.startedAt, judgedAt: inspection.judgedAt }).from(inspection).where(eq(inspection.workOrderId, w.id)),
    db.select({ status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId)),
  ]);
  const insIds = [...new Set(ins.map((x) => x.inspector))].filter((x) => !nm.has(x));
  if (insIds.length) for (const u of await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, insIds))) nm.set(u.id, u.name);
  const inspect = inspectState(ins.map((x) => ({ round: x.round, who: nm.get(x.inspector) ?? null, result: x.result, startedAt: x.startedAt, judgedAt: x.judgedAt })), ro?.status ?? "");
  return { rows, damageState: damageStates(rows, cells, lines), inspect };
}

/** 작업 지시서 전(견적으로 나눈 칸)의 그림·파츠 줄: 진행 없이 모두 작업 전으로(작업자용 작업별 인쇄, 대표 2026-12-12) */
export async function planWorkMap(
  db: Db,
  drafts: { part: string | null; process: string; lineIds: string[]; rscPart?: number | null }[],
  lines: WmLine[],
  damages: WmDamage[],
) {
  const cfg = await loadPartsTask(db);
  const cells: WmCell[] = drafts.map((c, i) => ({ id: `plan-${i}`, part: c.part, process: c.process, lineIds: c.lineIds, startedAt: null, endedAt: null, who: null, place: null, stat: null, rsc: c.rscPart != null }));
  const noOf = lineLabeler(damages);
  const rows = workMapRows(cells, lines, damages, { detachKinds: cfg.detachKinds }, { small: cfg.small, label: (l) => `${noOf(l)} ${sideText(l.name)}` });
  return { rows, damageState: damageStates(rows, cells, lines) };
}
