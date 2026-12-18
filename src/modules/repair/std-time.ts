// 공정 칸 표준 시간 = 지금 공임 기준표(대표 2026-12-18 "필요할 때 이미 있는 공임기준 표준시간을 끌어다 쓰면",
// "현재 설정된 표준시간으로 일괄 적용하는 것이 비교분석에도 의미"). 견적 줄에 적힌 시간(일반 견적은 금액 근거, 업체 견적은 없음)을
// 쓰지 않고, 줄의 공임 코드로 기준표 시간 항목(kind=hours)을 읽는다. 기준표를 고치면 지난 칸까지 모두 새 값으로 바뀐다.
// 공임 코드가 없거나 금액 항목(도장 등)인 줄은 표준 시간 0(작업시간 분석 밀린 일은 실제 중앙값으로 어림).
import { and, eq, inArray, isNotNull, ne, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimate, estimateLine, workOrder, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { recalcAll, recalcState, RECALC_VER } from "./cell-recalc";
import { laborCatalog, loadLabor } from "./labor-store";
import { BODY_PART } from "./parts-task";
import { workKind } from "./work-rules";

export const STD_KEY = "work.std_sync";

type L = { id: string; category: string; name: string; laborCode: string | null };
export type StdOf = (code: string | null | undefined) => number;

/** 지금 공임 기준표의 시간 항목: 코드 → 분(업체 코드 '…:업체' 꼬리는 뗌). 지문은 바뀜 확인용 */
export async function stdTable(db: Db): Promise<{ of: StdOf; print: string }> {
  const [t, cat] = await Promise.all([loadLabor(db), laborCatalog(db)]);
  const map = new Map<string, number>();
  for (const d of cat) if (d.kind === "hours" && typeof t[d.code] === "number" && t[d.code] > 0) map.set(d.code, t[d.code]);
  const print = JSON.stringify([...map].sort((a, b) => a[0].localeCompare(b[0])));
  return { of: (code) => map.get((code ?? "").split(":")[0]) ?? 0, print };
}

/** 칸 만들기 전에: 줄의 시간을 지금 기준표 시간으로 바꿔 넘긴다(만드는 규칙은 그대로) */
export async function withStd<T extends L & { laborMinutes: number }>(db: Db, lines: T[]): Promise<T[]> {
  const { of } = await stdTable(db);
  return lines.map((l) => ({ ...l, laborMinutes: l.category === "part" ? 0 : of(l.laborCode) }));
}

/** 칸 하나의 표준 시간(buildCells·buildSteps 와 같은 규칙: 탈부착은 탈거·장착 반씩, 판금=판금, 도장=조색/도장, 부품=부품,
 *  외주·보정=그 칸, 기타=장착). 차체 탈거·장착은 다른 파츠 탈부착 줄에 이었을 뿐이라 0 */
export function cellStdOf(part: string | null, process: string, lines: L[], of: StdOf): number {
  if (part === BODY_PART && (process === "detach" || process === "assemble")) return 0;
  let sum = 0;
  for (const l of lines) {
    if (l.category === "part") continue;
    const m = of(l.laborCode);
    if (!m) continue;
    const k = workKind(l);
    if (k === "detach") sum += process === "detach" ? Math.round(m / 2) : process === "assemble" ? m - Math.round(m / 2) : 0;
    else if (k === process || (k === "part" && process === "parts") || (k === "etc" && process === "assemble")) sum += m;
  }
  return sum;
}

/** 칸들의 표준 시간을 지금 기준표로 다시 맞춘다. 바뀐 칸 수 */
async function syncCells(db: Db, cells: { id: string; part: string | null; process: string; lineIds: string[]; stdMinutes: number }[], of: StdOf) {
  const ids = [...new Set(cells.flatMap((x) => x.lineIds))];
  const byId = new Map<string, L>();
  for (let i = 0; i < ids.length; i += 500)
    for (const l of await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(inArray(estimateLine.id, ids.slice(i, i + 500)))) byId.set(l.id, l);
  let n = 0;
  for (const x of cells) {
    const std = cellStdOf(x.part, x.process, x.lineIds.map((id) => byId.get(id)).filter((l): l is L => !!l), of);
    if (std === x.stdMinutes) continue;
    await db.update(workStep).set({ stdMinutes: std }).where(eq(workStep.id, x.id));
    n++;
  }
  return n;
}

const cellCols = { id: workStep.id, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds, stdMinutes: workStep.stdMinutes };

/** 1분 보고: 기준표가 바뀌었으면(처음 포함) 모든 칸, 아니면 진행 중 지시서 칸만 맞춘다(어느 길로 만든 칸이든 늦어도 이때 맞춰짐).
 *  모든 칸을 맞춘 뒤엔 겹친 칸 나누는 비율이 바뀌므로 작업 시간도 다시 잰다 */
export async function stdSyncTick(db: Db, now = new Date()) {
  const { of, print } = await stdTable(db);
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, STD_KEY));
  const old = (c?.data ?? {}) as { print?: string; partnerCleared?: boolean };
  const all = old.print !== print;
  // 업체 단가 견적 줄에 넣었던 표준 시간은 지운다(견적엔 시간을 두지 않음, 대표 2026-12-18) — 한 번
  if (!old.partnerCleared) {
    const ests = await db.select({ id: estimate.id }).from(estimate).where(isNotNull(estimate.rateCustomerId));
    for (let i = 0; i < ests.length; i += 500)
      await db.update(estimateLine).set({ laborMinutes: 0 }).where(and(inArray(estimateLine.estimateId, ests.slice(i, i + 500).map((e) => e.id)), ne(estimateLine.category, "part"), ne(estimateLine.laborMinutes, 0)));
  }
  const cells = all
    ? await db.select(cellCols).from(workStep)
    : await db.select(cellCols).from(workStep).innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId)).where(notInArray(workOrder.status, ["done", "cancelled"]));
  const n = await syncCells(db, cells, of);
  if (all || !old.partnerCleared) {
    const data = { print, partnerCleared: true, at: now.toISOString(), cells: n };
    await db.insert(appConfig).values({ key: STD_KEY, data, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedAt: now } });
  }
  if (all && n) {
    await writeAudit(db, { actorId: null, action: "work.std_sync", entityType: "work_order", entityId: null, before: {}, after: { cells: n } });
    // 처음 다시 재기(새 버전 뒤 한 번)가 아직이면 그쪽이 한다
    if ((await recalcState(db)).ver === RECALC_VER) await recalcAll(db, null, now);
  }
  return n;
}
