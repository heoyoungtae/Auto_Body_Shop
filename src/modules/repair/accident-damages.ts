// 교환/판금 자동 체크에 쓰는 진단 줄(대표 2026-12-14 180두8049: 조수석 뒷도어에 판금인데 가니쉬 교환 때문에 X).
// 진단 작업 체크의 '교환'이 그 판이 아니라 작은 부품(가니쉬·캐치·미러 등) 교환 줄에서만 왔으면 X로 세지 않는다.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, roDamage } from "@/db/schema";
import { lineKey } from "./parts-task";
import { loadPartsTask } from "./parts-task-store";
import { workKind } from "./work-rules";

export async function accDamages(db: Db, roId: string) {
  const ds = await db.select({ id: roDamage.id, part: roDamage.part, subPart: roDamage.subPart, method: roDamage.method, works: roDamage.works, paintScope: roDamage.paintScope, withDetach: roDamage.withDetach }).from(roDamage).where(eq(roDamage.repairOrderId, roId));
  const ests = await db.select({ id: estimate.id, rev: estimate.rev }).from(estimate).where(and(eq(estimate.repairOrderId, roId), inArray(estimate.status, ["accepted", "partial"])));
  const last = ests.sort((a, b) => b.rev - a.rev)[0];
  if (!last) return ds;
  const lines = await db.select({ damageId: estimateLine.damageId, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(and(eq(estimateLine.estimateId, last.id), eq(estimateLine.approved, true)));
  const small = (await loadPartsTask(db)).small;
  return ds.map((d) => {
    const parts = lines.filter((l) => l.damageId === d.id && workKind(l) === "part");
    // 교환 줄이 있는데 모두 작은 부품 줄이면 판 교환이 아니다
    const smallOnly = parts.length > 0 && parts.every((l) => lineKey(l, null, small).includes(":"));
    return { ...d, replaceSmallOnly: smallOnly };
  });
}
