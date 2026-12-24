// 견적 줄 → 진단 번호 작업 저절로 맞추기(대표 2026-12-12 "수리 방법을 자동으로 더하기 해야 헷갈리지 않는다").
// 지금 견적(취소 안 된 가장 높은 차수)의 줄만 본다. 작업이 되는 줄이 하나도 없는 번호(기타 줄만 등)는 그대로 둔다.
// 예전 수리 방법(method)은 견적 줄을 처음 만드는 값이라 여기서 바꾸지 않는다(다시 계산 때 줄이 겹치지 않게).
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimate, estimateLine, roDamage } from "@/db/schema";
import { loadBasis } from "./estimate-basis-store";
import { isReplaceDetach, methodOfWorks, paintsWorks, tidyWorks, unreplacedDetachName, worksOfLines } from "./works";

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

async function syncWorksOf(db: Db, estimateId: string, bitWords?: string[]) {
  bitWords ??= (await loadBasis(db)).calc.bitWords;
  const lines = await db.select({ id: estimateLine.id, damageId: estimateLine.damageId, category: estimateLine.category, laborCode: estimateLine.laborCode, name: estimateLine.name }).from(estimateLine).where(eq(estimateLine.estimateId, estimateId));
  const by = new Map<string, typeof lines>();
  for (const l of lines) if (l.damageId) by.set(l.damageId, [...(by.get(l.damageId) ?? []), l]);
  if (!by.size) return 0;
  // 부품 줄을 지운 번호의 '탈부착(교환)' 줄은 '탈부착'으로 이름을 바로잡는다(대표 2026-12-17). 작성 중 견적만(보낸·승인한 견적 글은 그대로)
  const [st] = await db.select({ status: estimate.status }).from(estimate).where(eq(estimate.id, estimateId));
  if (st?.status === "draft")
    for (const ls of by.values()) {
      if (ls.some((l) => l.category === "part")) continue;
      for (const l of ls) {
        const nm = isReplaceDetach(l) ? unreplacedDetachName(l.name) : null;
        if (!nm) continue;
        await db.update(estimateLine).set({ name: nm }).where(eq(estimateLine.id, l.id));
        l.name = nm;
      }
    }
  const dmg = await db.select({ id: roDamage.id, works: roDamage.works, subPart: roDamage.subPart, paintScope: roDamage.paintScope }).from(roDamage).where(inArray(roDamage.id, [...by.keys()]));
  let n = 0;
  for (const d of dmg) {
    const want = worksOfLines(by.get(d.id) ?? [], { bitWords, panel: !d.subPart });
    if (!want) continue;
    const now = d.works ? tidyWorks(d.works) : null;
    // 도장 범위(한판·부분)도 작업대로 맞춘다(대표 2026-12-24 143조1223: 줄을 한판으로 고쳤는데 진단은 '부분'으로 남아 다른 화면이 부분으로 읽음).
    // 진단 화면에서 작업을 체크해 저장할 때와 같은 기준(methodOfWorks). 도장이 없는 번호는 범위를 그대로 둔다
    const scope = paintsWorks(want) ? methodOfWorks(want).paintScope : null;
    const scopeOff = !!scope && (d.paintScope === "part" ? "part" : "full") !== scope;
    if (same(now, want) && !scopeOff) continue;
    await db.update(roDamage).set({ works: want, ...(scopeOff ? { paintScope: scope } : {}) }).where(eq(roDamage.id, d.id));
    n++;
  }
  return n;
}

const SIG_KEY = "repair.works_sync_sig";
/**
 * 작업을 정하는 기준(판 교환 아닌 부품 낱말)이 바뀌면 모든 수리 건의 지금 견적으로 작업을 다시 맞춘다(대표 2026-12-15 05노5249).
 * 새 버전을 올린 뒤에도 한 번 돈다(v2: 부품 줄 없는 '탈부착(교환)' 이름 바로잡기, v3: 이름이 탈부착인 범퍼 오버홀·기타 줄도 탈부착, 2026-12-17, v4: 도장 범위도 작업대로, 2026-12-24). 1분 보고마다 불리지만 기준 지문이 같으면 아무것도 하지 않는다
 */
export async function worksResyncTick(db: Db) {
  const bitWords = (await loadBasis(db)).calc.bitWords;
  const sig = createHash("sha1").update(JSON.stringify(["v4", bitWords])).digest("hex").slice(0, 12);
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, SIG_KEY));
  if ((c?.data as { sig?: string } | undefined)?.sig === sig) return 0;
  const ests = await db.select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev }).from(estimate).where(ne(estimate.status, "void"));
  const last = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if (!last.has(e.ro) || last.get(e.ro)!.rev < e.rev) last.set(e.ro, e);
  let n = 0;
  for (const e of last.values()) n += await syncWorksOf(db, e.id, bitWords);
  const now = new Date();
  await db.insert(appConfig).values({ key: SIG_KEY, data: { sig, changed: n }, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: { sig, changed: n }, updatedAt: now } });
  return n;
}
