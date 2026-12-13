// 결과보고서 창(작업 보드·태블릿·휴대폰)의 '상품화 완료'(대표 2026-12-11 "상품화 완료를 우리 앱에서", "작업 보드의 결과보고서에 두면").
// 대표 2026-12-12: 태블릿·휴대폰 결과보고서 창에도 둔다. 태블릿은 이름 고르기(PIN·얼굴 확인)로 고른 사람, 휴대폰·작업 보드는 로그인한 본인으로 권한을 본다.
// 누를 수 있는 사람은 설정 › 작업장 태블릿 '상품화 완료 누르기'(처음 공장장·대표, '+'로 역할·직원 더함).
// 상품화 앱의 '상품화 완료' 단추와 같은 요청을 우리 서버의 상품화 앱 로그인으로 보낸다(techbay.ts completeOrder).
// 막는 것(상품화 앱을 새로 읽어 봄): 결과를 안 고른 항목, 결과는 골랐는데 사진·동영상 없는 항목, 아직 상품화 앱에 다 안 간 우리 결과보고서.
// 알리기만 하는 것: 안 끝난 작업 칸(상품화 완료 뒤 관제가 남은 작업을 작업자 없이 끝낼 수 있어 작업 시간·평가가 틀어짐).
import { plateBlocker } from "./plate-check";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { portalOrder, repairOrder, vehicle, workOrder, workReport, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { mergePayload, techbayClient } from "@/modules/partner/service";
import { completeGaps } from "@/modules/partner/techbay";
import type { Role } from "@/modules/auth/roles";
import { techbayOrderOfRo } from "./item-link-store";
import { isPartTask } from "./parts-task";
import { loadTablet } from "./tablet";
import { loadReturn } from "./holiday-return";
import { mayCompleteSp } from "./tablet-rules";
import { processLabel } from "./work-rules";

type Actor = { id: string; roles: readonly Role[] | readonly string[] };
export type SpCompleteCheck = { plate: string; blockers: string[]; warns: string[]; done: boolean };

const short = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(", ")} 외 ${xs.length - 3}개` : xs.join(", "));

async function mayComplete(db: Db, actor: Actor) {
  const cfg = await loadTablet(db);
  if (!mayCompleteSp(cfg, { id: actor.id, roles: actor.roles as string[] })) throw new UserError("상품화 완료는 설정 › 작업장 태블릿 '상품화 완료 누르기'에 체크된 사람만 누릅니다");
  return cfg;
}

/** 누르기 전 검사(창을 열 때·보내기 직전). 상품화 앱을 새로 읽는다 */
export async function spCompleteCheck(db: Db, actor: Actor, roId: string, f?: typeof fetch): Promise<SpCompleteCheck> {
  const cfg = await mayComplete(db, actor);
  const [ro] = await db.select({ status: repairOrder.status, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  const blockers: string[] = [];
  const warns: string[] = [];
  if (ro.status === "cancelled") blockers.push("취소된 수리 건입니다");
  const o = await techbayOrderOfRo(db, roId);
  if (!o) throw new UserError("테크베이 상품화 주문이 이어진 차가 아닙니다");
  const tb = await techbayClient(db, null, f);
  const det = await tb.orderRaw(o.extId);
  if (!det) throw new UserError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 인증번호로 다시 로그인)");
  const status = String(det.status ?? "");
  if (status === "completed") return { plate: ro.plate, blockers: ["이미 상품화 완료된 주문입니다"], warns, done: true };
  if (status !== "reception_completed") blockers.push(`상품화 주문이 아직 입고완료 상태가 아닙니다(${String(det.status_display ?? status) || "알 수 없음"})`);
  const [rep] = await db.select({ spState: workReport.spState, spNote: workReport.spNote }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (rep?.spState === "queued") blockers.push(cfg.spSend ? "저장한 결과보고서가 아직 상품화 앱으로 가는 중입니다(1분 안에 감). 잠시 뒤 다시 눌러 주세요" : "저장한 결과보고서가 상품화 앱에 안 갔습니다(설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'가 꺼져 있음)");
  if (rep?.spState === "failed") blockers.push(`결과보고서 상품화 앱 보내기가 멈춰 있습니다(${rep.spNote ?? "까닭 모름"}). 위 '다시 보내기'를 먼저 눌러 주세요`);
  // 다른 차 사진 같은 것을 확인하지 않았으면 막는다(대표 2026-12-13 "상품화 완료 버튼을 누를 때 확인받으면")
  const plateWhy = await plateBlocker(db, roId);
  if (plateWhy) blockers.push(plateWhy);
  const gaps = completeGaps(det);
  if (gaps.none.length) blockers.push(`결과를 안 고른 항목 ${gaps.none.length}개: ${short(gaps.none)}`);
  if (gaps.noMedia.length) blockers.push(`결과는 골랐는데 사진·동영상이 없는 항목 ${gaps.noMedia.length}개: ${short(gaps.noMedia)}`);
  const open = await db
    .select({ process: workStep.process, part: workStep.part })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .where(and(eq(workOrder.repairOrderId, roId), isNull(workStep.endedAt), isNull(workStep.waitParts)));
  const left = open.filter((s) => isPartTask(s.process)).map((s) => `${s.part ? `${s.part} ` : ""}${processLabel(s.process)}`);
  if (left.length) warns.push(`안 끝난 작업 ${left.length}개(${short(left)}). 상품화 완료하면 관제가 남은 작업을 작업자 없이 끝낼 수 있어 작업 시간·평가가 틀어집니다`);
  // 휴일 반납 위치(대표 2026-12-14 "막지 마라"): 빠지면 경고만
  warns.push(...(await loadReturn(db, roId)).gaps);
  return { plate: ro.plate, blockers, warns, done: false };
}

const busy = new Set<string>();

/** 상품화 완료 보내기. 보낸 뒤 상품화 앱을 다시 읽어 완료됐는지 확인하고, 우리 앱에도 바로 '상품화 완료'로 적어 결과보고서를 잠근다 */
export async function spComplete(db: Db, actor: Actor, roId: string, f?: typeof fetch, now = new Date()): Promise<{ sent: boolean }> {
  if (busy.has(roId)) throw new UserError("이미 보내는 중입니다");
  busy.add(roId);
  try {
    const chk = await spCompleteCheck(db, actor, roId, f);
    if (chk.blockers.length && !chk.done) throw new UserError(`상품화 완료를 보내지 않았습니다: ${chk.blockers[0]}`);
    const o = await techbayOrderOfRo(db, roId);
    if (!o) throw new UserError("테크베이 상품화 주문이 이어진 차가 아닙니다");
    const r = await (await techbayClient(db, null, f)).completeOrder(o.extId);
    if (!r) throw new UserError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 인증번호로 다시 로그인)");
    // 그사이 상태 읽기가 고친 값 위에 얹는다(방금 읽은 것)
    const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, o.id));
    const live = ((cur?.payload ?? {}) as { live?: Record<string, unknown> }).live ?? {};
    await mergePayload(db, o.id, { live: { ...live, status: "completed", label: r.state.label || "상품화완료", at: now.toISOString(), readAt: now.toISOString() } });
    await writeAudit(db, { actorId: actor.id, action: "portal.complete", entityType: "repair_order", entityId: roId, after: { order: o.extId, sent: r.sent, plate: chk.plate, warns: chk.warns } });
    return { sent: r.sent };
  } finally {
    busy.delete(roId);
  }
}
