// 같은 차로 합치기(대표 2026-12-21 '3단 진행'): 한 차가 두 줄로 들어간 경우(번호판이 바뀌어 새 차로 등록, 차대번호 없이 두 번 등록 등)
// 옛 줄(drop)의 상담·수리·고객 불만·내 차 수첩 기록을 남길 줄(keep)로 옮기고 옛 줄을 지운다.
// - 남길 줄의 차량번호·주인·색·차종 짝은 그대로. 남길 줄에서 빈 칸만 옛 줄 값으로 채운다(수리 사양은 합침, 주행거리는 큰 값).
// - 두 줄 모두 차대번호가 있는데 다르면 다른 차라 합치지 않는다.
// - 지난 수리·상담 기록은 각자 고객(customer_id)을 그대로 가진다(주인이 달랐던 기록도 그대로 남음).
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { vehicle } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { linkVehicleModels } from "./models";

export class MergeError extends UserError {}

const FILL = ["vin", "maker", "model", "year", "generation", "trim", "colorId", "origin", "bodyType", "registeredOn", "fuel", "srcName"] as const;

/** 차량 두 줄 합치기. 옮긴 기록 수를 돌려준다 */
export async function mergeVehicles(db: Db, actorId: string | null, keepId: string, dropPlate: string) {
  return db.transaction(async (tx) => {
    const [keep] = await tx.select().from(vehicle).where(eq(vehicle.id, keepId));
    if (!keep) throw new MergeError("없는 차량입니다");
    const plate = dropPlate.replace(/\s/g, "");
    if (!plate) throw new MergeError("합칠 차량번호를 적어 주세요");
    const [drop] = await tx.select().from(vehicle).where(eq(vehicle.plateNo, plate));
    if (!drop) throw new MergeError(`${plate} 차량이 없습니다. 고객 화면의 차량번호를 그대로 적어 주세요`);
    if (drop.id === keep.id) throw new MergeError("같은 차량입니다. 합칠 다른 차량번호를 적어 주세요");
    if (keep.vin && drop.vin && keep.vin !== drop.vin) throw new MergeError(`두 차의 차대번호가 다릅니다(${keep.plateNo} ${keep.vin}, ${drop.plateNo} ${drop.vin}). 다른 차는 합치지 않습니다`);

    const fill: Record<string, unknown> = {};
    for (const k of FILL) if ((keep[k] === null || keep[k] === "") && drop[k] !== null && drop[k] !== "") fill[k] = drop[k];
    const options = [...new Set([...(keep.options ?? []), ...(drop.options ?? [])])];
    if (options.length !== (keep.options ?? []).length) fill.options = options;
    if (drop.mileage != null && (keep.mileage == null || drop.mileage > keep.mileage)) Object.assign(fill, { mileage: drop.mileage, mileageOn: drop.mileageOn });
    // 짝이 없는 남길 줄이면 옛 줄의 사람이 고른 짝을 이어받는다
    if (!keep.modelId && drop.modelPick && drop.modelId) Object.assign(fill, { modelId: drop.modelId, flId: drop.flId, modelPick: true });

    const k = keep.id, d = drop.id;
    const moved: Record<string, number> = {};
    const move = async (table: string) => {
      const r = await tx.execute(sql`update ${sql.identifier(table)} set vehicle_id = ${k} where vehicle_id = ${d}`);
      moved[table] = Number((r as { rowCount?: number; affectedRows?: number }).rowCount ?? (r as { affectedRows?: number }).affectedRows ?? 0);
    };
    // 내 차 수첩 차 목록은 (고객, 차) 한 줄: 이미 같은 고객에 남길 차가 있으면 옛 줄만 지운다
    await tx.execute(sql`delete from carbook_car c where c.vehicle_id = ${d} and exists (select 1 from carbook_car x where x.vehicle_id = ${k} and x.customer_id = c.customer_id)`);
    for (const t of ["consultation", "repair_order", "complaint", "carbook_sold", "carbook_car", "carbook_entry", "carbook_cert"]) await move(t);
    await tx.delete(vehicle).where(eq(vehicle.id, d));
    await tx.update(vehicle).set({ ...fill, updatedAt: new Date() }).where(eq(vehicle.id, k));
    await writeAudit(tx, {
      actorId,
      action: "vehicle.merge",
      entityType: "vehicle",
      entityId: keep.plateNo,
      before: { drop },
      after: { keep: keep.plateNo, filled: fill, moved },
    });
    if (fill.maker || fill.model || fill.year || fill.generation || fill.fuel) await linkVehicleModels(tx, [k]).catch(() => 0);
    return { keep: keep.plateNo, drop: drop.plateNo, moved };
  });
}
