// 작업장 태블릿 차량번호 → 견적 항목 창(대표 2026-12-10): 차 그림은 우리 앱 견적과 같게, 공정·지금 작업은 빼고 견적 관련만, 금액은 보이지 않는다.
// 지금 견적 = 가장 최근 작업 지시서의 견적(없으면 가장 최근 견적). 머리에 색상 코드·이름·코트·광·색 종류
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, estimateLine, repairOrder, roDamage, vehicle, workOrder } from "@/db/schema";
import { paintText } from "@/modules/customer/paint-info";
import { UserError } from "@/modules/platform/errors";
import { carOf, type CarLook } from "./body-map";
import { techbayOrderOfRo } from "./item-link-store";
import { lineNo } from "./item-link";

type Damage = typeof roDamage.$inferSelect;
export type TabletEstimate = {
  plate: string;
  model: string | null;
  car: CarLook;
  colorCode: string | null;
  paint: string;
  docNo: string | null;
  damages: Damage[];
  lines: { no: string; name: string; damageId: string | null }[];
  reqs: { no: number; text: string }[];
};

export async function tabletEstimate(db: Db, roId: string): Promise<TabletEstimate> {
  const [r] = await db
    .select({ plate: vehicle.plateNo, model: vehicle.model, bodyType: vehicle.bodyType, options: vehicle.options, colorCode: vehicle.colorCode, colorName: vehicle.colorName, coat: vehicle.coat, gloss: vehicle.gloss, colorKind: vehicle.colorKind })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(eq(repairOrder.id, roId));
  if (!r) throw new UserError("수리 건을 찾지 못했습니다");
  const [wo] = await db.select({ estimateId: workOrder.estimateId }).from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  const [est] = wo
    ? await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(eq(estimate.id, wo.estimateId))
    : await db.select({ id: estimate.id, docNo: estimate.docNo }).from(estimate).where(eq(estimate.repairOrderId, roId)).orderBy(desc(estimate.createdAt)).limit(1);
  const lines = est ? await db.select({ seq: estimateLine.seq, subNo: estimateLine.subNo, name: estimateLine.name, damageId: estimateLine.damageId, approved: estimateLine.approved }).from(estimateLine).where(eq(estimateLine.estimateId, est.id)).orderBy(asc(estimateLine.seq)) : [];
  const used = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const damages = used.length ? await db.select().from(roDamage).where(and(eq(roDamage.repairOrderId, roId), inArray(roDamage.id, used))).orderBy(asc(roDamage.seq)) : [];
  const seqOf = new Map(damages.map((d) => [d.id, d.seq]));
  const o = await techbayOrderOfRo(db, roId);
  const reqs = ((o?.checked as { lines?: { no: number; text: string; skip?: boolean }[] } | null)?.lines ?? []).filter((x) => !x.skip).map((x) => ({ no: x.no, text: x.text }));
  return {
    plate: r.plate,
    model: r.model,
    car: carOf(r),
    colorCode: r.colorCode,
    paint: paintText(r),
    docNo: est?.docNo ?? null,
    damages: damages.map((d) => ({ ...d, sheetWon: null })), // 금액 없음
    lines: lines.filter((l) => l.approved !== false).map((l) => ({ no: lineNo(l.damageId ? seqOf.get(l.damageId) : null, l.subNo), name: l.name, damageId: l.damageId })),
    reqs,
  };
}
