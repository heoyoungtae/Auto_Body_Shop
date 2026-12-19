// 일회성(대표 2026-12-19 잇기 5번): 관제 파츠별 맡은 요청(rscPartItems)은 12-12부터 남겨, 그 전 테크베이 차는 비어 있다.
// 관제를 한 번 다시 읽어 채우고(요청 짝도 다시 봄, 재작업 꼬리 '(상품화 불량건)' 포함), 다 보면 멈춘다.
// 공정 칸·작업 기록은 건드리지 않는다. 다 채운 것을 확인하면 이 파일과 server-ops 의 부르는 줄을 지운다.
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, portalOrder, repairOrder, rscLog } from "@/db/schema";
import { pairRscItems } from "./rsc-pair";
import { rscClient } from "./rsc-service";

const KEY = "rsc.part_items_backfill";
const PER_TICK = 4;
const EVERY_MS = 5 * 60_000;
type State = { tried?: string[]; filled?: number; empty?: number; lastTry?: string; finished?: string; error?: string };

async function state(db: Db): Promise<State> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data as State | undefined) ?? {};
}
async function save(db: Db, s: State, now: Date) {
  await db.insert(appConfig).values({ key: KEY, data: s, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: s, updatedAt: now } });
}

/** 채울 수리 건: 테크베이 주문인데 파츠별 요청이 없거나 관제 짝 없는 요청이 있고, 관제 기록으로 관제 차 번호를 하나로 아는 것 */
export async function partBackfillTargets(db: Db, tried: string[] = []) {
  const rows = await db
    .select({ ro: repairOrder.id, vid: sql<number>`min(${rscLog.rscVehicleId})` })
    .from(repairOrder)
    .innerJoin(portalOrder, and(eq(portalOrder.consultationId, repairOrder.consultationId), eq(portalOrder.platform, "techbay")))
    .innerJoin(rscLog, eq(rscLog.repairOrderId, repairOrder.id))
    .where(
      sql`not (coalesce(${portalOrder.payload}, '{}'::jsonb) ? 'rscPartItems')
       or exists (select 1 from jsonb_array_elements(coalesce(${portalOrder.checked}->'lines', '[]'::jsonb)) x where not (x ? 'rsc') and coalesce((x->>'skip')::boolean, false) = false)`,
    )
    .groupBy(repairOrder.id)
    .having(sql`count(distinct ${rscLog.rscVehicleId}) = 1`);
  const skip = new Set(tried);
  return rows.filter((x) => !skip.has(x.ro)).map((x) => ({ ro: x.ro, vid: Number(x.vid) }));
}

export async function rscPartBackfillTick(db: Db, now = new Date(), f?: typeof fetch) {
  const s = await state(db);
  if (s.finished) return;
  if (s.lastTry && now.getTime() - new Date(s.lastTry).getTime() < EVERY_MS) return;
  const tried = s.tried ?? [];
  const want = await partBackfillTargets(db, tried);
  if (!want.length) return save(db, { ...s, lastTry: now.toISOString(), finished: now.toISOString() }, now);
  await save(db, { ...s, lastTry: now.toISOString() }, now);
  let filled = 0;
  let empty = 0;
  const done: string[] = [];
  try {
    const rsc = await rscClient(db, f);
    for (const w of want.slice(0, PER_TICK)) {
      const d = await rsc.detail(w.vid);
      done.push(w.ro);
      await pairRscItems(db, w.ro, d);
      if (d.partItems && Object.values(d.partItems).some((v) => v.length)) filled++;
      else empty++;
    }
    await save(db, { ...s, lastTry: now.toISOString(), tried: [...tried, ...done], filled: (s.filled ?? 0) + filled, empty: (s.empty ?? 0) + empty, error: undefined }, now);
  } catch (e) {
    await save(db, { ...s, lastTry: now.toISOString(), tried: [...tried, ...done], filled: (s.filled ?? 0) + filled, empty: (s.empty ?? 0) + empty, error: `${now.toISOString()} ${e instanceof Error ? e.message : "관제를 읽다가 문제가 생겼습니다"}` }, now);
  }
}
