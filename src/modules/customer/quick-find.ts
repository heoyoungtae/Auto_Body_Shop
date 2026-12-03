// 메뉴 찾기 칸의 '바로 가기'(UI 개선 11, 2026-11-12): 차량번호·전화번호·고객 이름으로 수리 건·고객 화면에 바로 간다.
// 차량번호는 모든 직원(기술자가 차를 찾아 작업 지시서로 감), 전화번호·이름은 고객 정보를 다루는 사람(customer.write)만 찾는다.
// 전화번호는 가린 번호만 보인다.
import { and, desc, eq, ilike, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, repairOrder, vehicle } from "@/db/schema";
import { RO_STATUS_LABEL } from "@/modules/repair/rules";
import { normalizePlate } from "./rules";
import { searchCustomers } from "./service";

export type QuickHit = { href: string; label: string; sub: string };

/** 차량번호처럼 보이나(숫자 2자리 이상, 한글 섞여도 됨) */
export const looksLikePlate = (s: string) => /\d{2,}/.test(s) && /^[0-9가-힣\s]+$/.test(s.trim());

/** 차량번호로 수리 건을 찾는다. 정확히 맞는 차가 있으면 그 차만, 없으면 번호 일부(예: 끝 4자리)로. */
async function plateRepairs(db: Db, s: string): Promise<QuickHit[]> {
  if (!looksLikePlate(s)) return [];
  const plate = normalizePlate(s);
  const vs = await db.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.plateNo, plate));
  const like = vs.length ? vs : await db.select({ id: vehicle.id }).from(vehicle).where(ilike(vehicle.plateNo, `%${plate}%`)).limit(10);
  if (!like.length) return [];
  const ros = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, plateNo: vehicle.plateNo, name: customer.name })
    .from(repairOrder)
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .leftJoin(customer, eq(customer.id, repairOrder.customerId))
    .where(and(inArray(repairOrder.vehicleId, like.map((v) => v.id)), ne(repairOrder.status, "cancelled")))
    .orderBy(desc(repairOrder.createdAt))
    .limit(5);
  return ros.map((r) => ({ href: `/repairs/${r.id}`, label: r.name ? `${r.plateNo} · ${r.name}` : r.plateNo, sub: `수리 건 ${r.docNo} · ${RO_STATUS_LABEL[r.status]}` }));
}

// 2026-12-03 고침: 예전에는 고객을 먼저 찾고 '그 고객의 최근 수리 건 3개'를 보여 줘서, 차가 많은 업체 고객(예: 테크베이)은
// 번호 끝 4자리로 찾아도 다른 차의 수리 건이 나오고 정작 맞는 차의 수리 건이 빠졌다.
// 이제 차량번호가 직접 맞는 수리 건을 맨 앞에 빠짐없이(최대 5건) 보이고, 고객 줄은 그 뒤에 붙인다.
export async function quickFind(db: Db, q: string, canCustomer: boolean): Promise<QuickHit[]> {
  const s = q.trim();
  if (s.length < 2) return [];
  const out = await plateRepairs(db, s);
  if (!canCustomer) return out;
  const seen = new Set(out.map((h) => h.href));
  const plateKey = normalizePlate(s);
  for (const c of await searchCustomers(db, s, 5)) {
    const plates = c.vehicles.map((v) => v.plateNo);
    // 차량번호로 걸린 고객이면 그 번호의 수리 건은 이미 위에 있다. 전화·이름으로 걸린 고객만 최근 수리 건을 붙인다.
    const byPlate = looksLikePlate(s) && plates.some((p) => p.includes(plateKey));
    if (!byPlate && plates.length) {
      const ros = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, plateNo: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(and(eq(repairOrder.customerId, c.id), ne(repairOrder.status, "cancelled"))).orderBy(desc(repairOrder.createdAt)).limit(3);
      for (const r of ros) {
        const href = `/repairs/${r.id}`;
        if (seen.has(href)) continue;
        seen.add(href);
        out.push({ href, label: `${r.plateNo} · ${c.name}`, sub: `수리 건 ${r.docNo} · ${RO_STATUS_LABEL[r.status]}` });
      }
    }
    // 차가 많은 고객은 맞는 번호를 앞에 둔다
    const shown = byPlate ? [...plates.filter((p) => p.includes(plateKey)), ...plates.filter((p) => !p.includes(plateKey))] : plates;
    out.push({ href: `/customers/${c.id}`, label: c.name, sub: `고객 · ${c.phone ?? "연락처 없음"}${shown.length ? ` · ${shown.join(", ")}` : ""}` });
  }
  return out.slice(0, 8);
}
