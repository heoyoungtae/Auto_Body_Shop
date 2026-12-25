// 수리 건 '작업' 패널 그림·진행표 값 읽기(work-map.ts). 파츠×작업 방식 작업 지시서일 때만(예전 공정 방식은 null → 예전 그림).
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { rscPartInfo } from "./rsc-part-tags";
import { appUser, estimateLine, inspection, repairOrder, roDamage, rscLog, workOrder, workplace, workStep } from "@/db/schema";
import { lineLabeler } from "./item-link";
import { loadPartsTask } from "./parts-task-store";
import { sideText } from "./side-words";
import { BODY_PART, PART_TASKS, partRows, WHOLE_CAR } from "./parts-task";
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

/**
 * 관제 파츠 이름이 화면마다 다른 곳(약속 점검, 대표 2026-12-25 "관제 파츠 이름은 모든 화면에서 같다"). 화면들이 실제로 쓰는 계산을 그대로 돌려
 * 관제 기록(rsc_log)의 파츠 이름과 견준다: 작업 패널 = workMapRows, 보드·태블릿·인쇄 = partRows. 관제 칸이 있는 줄만.
 * '차량전체'는 차체와 같게 본다(대표 2026-12-06). 요청 글 꼬리(' · …')는 이름이 아니라 견주지 않는다
 */
export async function rscNameDiffs(db: Db, w: { id: string; ro: string }): Promise<{ rsc: string; screen: string; shown: string }[]> {
  const steps = (await db.select().from(workStep).where(eq(workStep.workOrderId, w.id)).orderBy(asc(workStep.seq))).filter((s) => s.part && (PART_TASKS as string[]).includes(s.process));
  const taskIds = steps.map((s) => s.rscTaskId).filter((x): x is number => x != null);
  if (!taskIds.length) return [];
  const lineIds = [...new Set(steps.flatMap((s) => s.lineIds))];
  const [logs, lines, damages, cfg, rp] = await Promise.all([
    db.select({ task: rscLog.rscTaskId, part: rscLog.partName }).from(rscLog).where(and(inArray(rscLog.rscTaskId, taskIds), eq(rscLog.kind, "task"))).orderBy(asc(rscLog.at)),
    lineIds.length
      ? db.select({ id: estimateLine.id, damageId: estimateLine.damageId, name: estimateLine.name, category: estimateLine.category, laborCode: estimateLine.laborCode, subNo: estimateLine.subNo }).from(estimateLine).where(inArray(estimateLine.id, lineIds))
      : Promise.resolve([] as WmLine[]),
    db.select({ id: roDamage.id, seq: roDamage.seq, part: roDamage.part, subPart: roDamage.subPart }).from(roDamage).where(eq(roDamage.repairOrderId, w.ro)),
    loadPartsTask(db),
    rscPartInfo(db, steps, [w.ro]),
  ]);
  const rscName = new Map<number, string>();
  for (const l of logs) if (l.task != null && l.part) rscName.set(l.task, l.part);
  const cells = steps.map((s) => ({ id: s.id, part: s.part, process: s.process, lineIds: s.lineIds, startedAt: s.startedAt, endedAt: s.endedAt, who: null, place: null, stat: s.stat, rsc: s.rscTaskId != null, task: s.rscTaskId, ...rp.ofCell(s) }));
  const norm = (n: string) => (n.startsWith(WHOLE_CAR) ? BODY_PART + n.slice(WHOLE_CAR.length) : n);
  const base = (n: string) => norm(n.split(" · ")[0].replace(/ #\d+$/, ""));
  const out = new Map<string, { rsc: string; screen: string; shown: string }>();
  const check = (screen: string, shown: string, cs: { task: number | null }[]) => {
    for (const c of cs) {
      const rsc = c.task != null ? rscName.get(c.task) : undefined;
      if (rsc && base(shown) !== norm(rsc)) out.set(`${screen}|${rsc}|${shown}`, { rsc, screen, shown });
    }
  };
  for (const g of partRows(cells)) check("보드·태블릿", g.name, g.cells);
  // 작업 패널 줄은 아래 묶음(인쇄와 같은 나누기)과 같은 차례로 하나씩 나온다(workMapRows)
  const groups = partRows(cells, (p) => (p === WHOLE_CAR ? BODY_PART : (p ?? "")));
  const rows = workMapRows(cells, lines, damages, { detachKinds: cfg.detachKinds }, { small: cfg.small });
  const rowOf = new Map(rows.map((r) => [r.key, r]));
  for (const g of groups) {
    check("인쇄", g.name, g.cells);
    const r = rowOf.get(g.key);
    if (r) check("작업 패널", r.name, g.cells);
  }
  return [...out.values()];
}
