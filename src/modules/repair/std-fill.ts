// 업체 단가 견적 줄·그 공정 칸에 표준 시간 채우기(대표 2026-12-18 "진행"): 업체 단가(테크베이 등)로 만든 견적 줄은
// 금액만 업체 단가이고 표준 시간이 0으로 들어가 밀린 일·표준 대비 효율이 0으로 나왔다. 새 버전 뒤 한 번,
// 시간 항목(공임 기준표 kind=hours: 판금·탈부착 등) 코드인 줄에 기준표 시간을 넣고, 그 줄로 만든 칸의 표준 시간을 다시 셈한다.
// 도장(PNT-·SPOT-)처럼 기준표가 금액 항목인 줄은 표준 시간이 없다(작업시간 분석은 실제 중앙값으로 어림).
import { and, eq, gt, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimateLine, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { laborCatalog, loadLabor } from "./labor-store";
import { BODY_PART } from "./parts-task";
import { workKind } from "./work-rules";

const KEY = "work.std_fill";
const VER = "v1";

type L = { id: string; category: string; name: string; laborCode: string | null; laborMinutes: number };

/** 칸 하나의 표준 시간 = 이은 견적 줄의 시간을 칸 작업에 나눈 합(buildCells 와 같은 규칙: 탈부착은 탈거·장착 반씩) */
export function cellStdOf(process: string, lines: L[]): number {
  let sum = 0;
  for (const l of lines) {
    const k = workKind(l);
    const m = l.laborMinutes ?? 0;
    if (!m) continue;
    if (k === "detach") sum += process === "detach" ? Math.round(m / 2) : process === "assemble" ? m - Math.round(m / 2) : 0;
    else if ((k === "sheet" && process === "sheet") || (k === "paint" && process === "paint") || (k === "part" && process === "parts")) sum += m;
  }
  return sum;
}

export async function stdFillTick(db: Db) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  if ((c?.data as { ver?: string } | undefined)?.ver === VER) return 0;
  const t = await loadLabor(db);
  const hours = new Set((await laborCatalog(db)).filter((d) => d.kind === "hours").map((d) => d.code));
  const minOf = (code: string | null) => {
    const base = (code ?? "").split(":")[0];
    return hours.has(base) && typeof t[base] === "number" && t[base] > 0 ? t[base] : 0;
  };
  // 1) 견적 줄: 시간 항목 코드인데 시간이 0인 줄
  const lines = await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode, laborMinutes: estimateLine.laborMinutes }).from(estimateLine).where(and(isNotNull(estimateLine.laborCode), ne(estimateLine.category, "part"), or(eq(estimateLine.laborMinutes, 0), isNull(estimateLine.laborMinutes))));
  let nLines = 0;
  for (const l of lines) {
    const m = minOf(l.laborCode);
    if (!m) continue;
    await db.update(estimateLine).set({ laborMinutes: m }).where(eq(estimateLine.id, l.id));
    nLines++;
  }
  // 2) 칸: 표준 시간 0인 파츠×작업 칸을 이은 줄로 다시 셈(차체 탈거·장착은 일부러 0이라 뺌)
  const cells = await db.select({ id: workStep.id, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds }).from(workStep).where(and(isNotNull(workStep.part), eq(workStep.stdMinutes, 0)));
  const want = cells.filter((x) => x.lineIds.length && !(x.part === BODY_PART && (x.process === "detach" || x.process === "assemble")));
  const ids = [...new Set(want.flatMap((x) => x.lineIds))];
  const byId = new Map<string, L>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const l of await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode, laborMinutes: estimateLine.laborMinutes }).from(estimateLine).where(and(inArray(estimateLine.id, part), gt(estimateLine.laborMinutes, 0)))) byId.set(l.id, l);
  }
  let nCells = 0;
  for (const x of want) {
    const std = cellStdOf(x.process, x.lineIds.map((id) => byId.get(id)).filter((l): l is L => !!l));
    if (!std) continue;
    await db.update(workStep).set({ stdMinutes: std }).where(eq(workStep.id, x.id));
    nCells++;
  }
  const now = new Date();
  await db.insert(appConfig).values({ key: KEY, data: { ver: VER, lines: nLines, cells: nCells, at: now.toISOString() }, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: { ver: VER, lines: nLines, cells: nCells, at: now.toISOString() }, updatedAt: now } });
  if (nLines || nCells) await writeAudit(db, { actorId: null, action: "work.std_fill", entityType: "work_order", entityId: null, before: {}, after: { lines: nLines, cells: nCells } });
  return nLines + nCells;
}
