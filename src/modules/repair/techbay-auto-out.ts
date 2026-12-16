// 상품화 완료된 테크베이 차 합격·출고 자동(대표 2026-12-16 "상품화 완료된 것은 출고된 것인데", 카드 '합격·출고까지 자동').
// 작업 칸이 다 끝났고 상품화 앱 주문이 상품화 완료이면(우리 앱에서 눌렀든 상품화 앱·관제에서 끝냈든)
// 최종 검사 합격 → 정비명세서 발급(주행거리는 입고 때 값) → 외상 출고를 이어 적고 공장장에게 알린다.
// 설정 › 간소화 '상품화 완료된 테크베이 차 합격·출고 자동'(simple.techbay_auto_out, 처음 값 켬)으로 켜고 끈다.
import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { repairOrder, userRole, vehicle, workOrder } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { DELIVERY_NOTICES } from "./inspect-rules";
import { techbayOrderOfRo } from "./item-link-store";

/** 자동 출고 때 인수자 칸에 적는 이름 */
export const AUTO_OUT_RECEIVER = "테크베이(상품화 완료)";

/** 자동 출고할 차인가: 테크베이 상품화 완료·자비·작업 지시서 끝·검사 대기나 출고 대기 */
export function autoOutReady(c: { roStatus: string; insurance: string; spStatus: string | null | undefined; woStatus: string | null | undefined }) {
  return c.spStatus === "completed" && c.insurance === "self" && c.woStatus === "done" && (c.roStatus === "inspecting" || c.roStatus === "ready");
}

let running = false;

/** 1분 보고마다: 켜져 있고 대상 차가 있을 때만. 출고한 차 수 */
export async function techbayAutoOutTick(db: Db, now = new Date()) {
  if (running) return 0;
  running = true;
  try {
    const pol = await loadPolicy(db, seoulDate(now));
    if (pol["simple.techbay_auto_out"] !== 1) return 0;
    const ros = await db
      .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, insurance: repairOrder.insurance, mileage: repairOrder.mileage, carMileage: vehicle.mileage, plate: vehicle.plateNo })
      .from(repairOrder)
      .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
      .where(inArray(repairOrder.status, ["inspecting", "ready"]));
    if (!ros.length) return 0;
    const [own] = await db.select({ id: userRole.userId }).from(userRole).where(eq(userRole.role, "owner")).limit(1);
    if (!own) return 0;
    const actor = { id: own.id, roles: ["owner" as const] };
    const { passSpDone } = await import("./quick-inspect");
    const { issueStatement, deliver } = await import("./inspect");
    let n = 0;
    for (const r of ros) {
      const o = await techbayOrderOfRo(db, r.id);
      if (!o) continue;
      const sp = (o.payload as { live?: { status?: string } } | null)?.live?.status;
      const [w] = await db.select({ status: workOrder.status }).from(workOrder).where(eq(workOrder.repairOrderId, r.id)).orderBy(desc(workOrder.createdAt)).limit(1);
      if (!autoOutReady({ roStatus: r.status, insurance: r.insurance, spStatus: sp, woStatus: w?.status })) continue;
      try {
        if (r.status === "inspecting" && !(await passSpDone(db, r.id, own.id, now))) continue;
        const mileage = r.mileage ?? r.carMileage;
        await issueStatement(db, actor, r.id, { mileageOut: mileage ?? null }, now);
        await deliver(db, actor, r.id, { payMethod: "credit", notices: Object.keys(DELIVERY_NOTICES), receiverName: AUTO_OUT_RECEIVER, proxy: false, proxyNote: "", signaturePng: null, creditOk: true, noSign: true }, now);
        await writeAudit(db, { actorId: null, action: "repair.auto_out", entityType: "repair_order", entityId: r.docNo, after: { plate: r.plate, from: r.status, order: o.extId } });
        await notifyRole(db, "plant_manager", `${r.plate} ${r.docNo}: 상품화 완료라 최종 검사 합격·출고를 앱이 적었습니다(설정 › 간소화)`, `auto-out-${r.id}`, `/repairs/${r.id}`);
        n++;
      } catch (e) {
        // 못 하면(주행거리 없음·외상 업체 아님 등) 사람이 출고 화면에서. 한 번만 알린다
        const why = e instanceof Error ? e.message : String(e);
        await notifyRole(db, "plant_manager", `${r.plate} ${r.docNo}: 상품화 완료됐지만 자동 출고를 못 했습니다 — ${why}. 출고 화면에서 직접 출고해 주세요`, `auto-out-fail-${r.id}`, `/repairs/${r.id}/delivery`);
      }
    }
    return n;
  } finally {
    running = false;
  }
}
