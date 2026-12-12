// 견적 줄 → 진단 번호 작업 저절로 맞추기(대표 2026-12-12 "수리 방법을 자동으로 더하기 해야 헷갈리지 않는다").
// 지금 견적(취소 안 된 가장 높은 차수)의 줄만 본다. 작업이 되는 줄이 하나도 없는 번호(기타 줄만 등)는 그대로 둔다.
// 예전 수리 방법(method)은 견적 줄을 처음 만드는 값이라 여기서 바꾸지 않는다(다시 계산 때 줄이 겹치지 않게).
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, roDamage } from "@/db/schema";
import { tidyWorks, worksOfLines } from "./works";

const same = (a: string[] | null, b: string[] | null) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 이 견적이 그 수리 건의 지금 견적이면 줄대로 번호마다 작업을 맞춘다. 바꾼 번호 수를 돌려준다 */
export async function syncWorks(db: Db, estimateId: string): Promise<number> {
  const [e] = await db.select({ id: estimate.id, ro: estimate.repairOrderId }).from(estimate).where(eq(estimate.id, estimateId));
  if (!e) return 0;
  const [cur] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, e.ro), ne(estimate.status, "void"))).orderBy(desc(estimate.rev)).limit(1);
  if (!cur || cur.id !== e.id) return 0;
  return syncWorksOf(db, e.id);
}

/** 수리 건의 지금 견적으로 맞춘다(견적을 지우거나 취소한 뒤) */
export async function syncWorksRo(db: Db, roId: string): Promise<number> {
  const [cur] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, roId), ne(estimate.status, "void"))).orderBy(desc(estimate.rev)).limit(1);
  return cur ? syncWorksOf(db, cur.id) : 0;
}

async function syncWorksOf(db: Db, estimateId: string) {
  const lines = await db.select({ damageId: estimateLine.damageId, category: estimateLine.category, laborCode: estimateLine.laborCode, name: estimateLine.name }).from(estimateLine).where(eq(estimateLine.estimateId, estimateId));
  const by = new Map<string, typeof lines>();
  for (const l of lines) if (l.damageId) by.set(l.damageId, [...(by.get(l.damageId) ?? []), l]);
  if (!by.size) return 0;
  const dmg = await db.select({ id: roDamage.id, works: roDamage.works }).from(roDamage).where(inArray(roDamage.id, [...by.keys()]));
  let n = 0;
  for (const d of dmg) {
    const want = worksOfLines(by.get(d.id) ?? []);
    if (!want) continue;
    const now = d.works ? tidyWorks(d.works) : null;
    if (same(now, want)) continue;
    await db.update(roDamage).set({ works: want }).where(eq(roDamage.id, d.id));
    n++;
  }
  return n;
}
