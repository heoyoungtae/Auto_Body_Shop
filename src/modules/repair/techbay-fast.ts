// 간소화 '테크베이 주문 한 번에 견적'(simple.techbay_fast, 대표 2026-12-03 1묶음 선택).
// 테크베이 주문은 작업 항목(요구 문장)과 단가(업체 단가표, 고정 금액)가 정해져 있다. 그래서 작업 내용 확인을 마치고 입고하면
// 입고 점검(처음 값) → 진단 줄(요청 한 줄마다) → 진단 확인(자동) → 견적 작성(테크베이 단가) → 내부 검토 생략까지 이어 하고,
// 사람은 견적 한 장을 보고(고칠 것만 고치고) '발급'을 누른다.
// 어느 단계든 사람이 정해야 할 것이 있으면 거기서 멈추고 이유를 돌려준다(이미 한 단계는 그대로 남는다).
// 설정에서 끄면(처음 값) 지금처럼 단계마다 사람이 누른다.
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { estimate, portalOrder, repairOrder, vehicle } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { UserError } from "@/modules/platform/errors";
import { createEstimate, submitEstimate } from "./estimate";
import { confirmDiagnosis, signIntake, techbayGapsOf } from "./service";

type Actor = { id: string; roles: Role[] };
/** 사람이 읽을 오류만 멈춘 이유로 쓰고, 그 밖의 오류는 그대로 던진다 */
const userMessage = (e: unknown) => {
  if (e instanceof UserError) return e.message;
  throw e;
};
export type FastStop = "intake" | "diag" | "estimate";
export type FastResult = { done: boolean; stop: FastStop | null; why: string; estimateId: string | null };

const STOP_LABEL: Record<FastStop, string> = { intake: "입고 점검", diag: "진단 확인", estimate: "견적 검토 요청" };

export async function techbayFastOn(db: Db, now = new Date()) {
  return (await loadPolicy(db, seoulDate(now)))["simple.techbay_fast"] === 1;
}

/**
 * 수리 건 하나를 한 번에 견적까지. 입고 점검 중(intake)인 테크베이 수리 건만.
 * mileage: 작업 내용 확인 화면에서 직원이 적은 계기판 주행거리(차량 기록·주문에 없을 때, 대표 2026-12-08)
 */
export async function runTechbayFast(db: Db, actor: Actor, roId: string, now = new Date(), opts: { mileage?: number | null } = {}): Promise<FastResult> {
  const stop = (s: FastStop, why: string, estimateId: string | null = null): FastResult => ({ done: false, stop: s, why, estimateId });
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r || r.status !== "intake") return stop("intake", "입고 점검 중인 수리 건이 아닙니다");
  const [po] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(and(eq(portalOrder.consultationId, r.consultationId), eq(portalOrder.platform, "techbay")));
  if (!po) return stop("intake", "테크베이 주문이 아닙니다");
  const pol = await loadPolicy(db, seoulDate(now));
  // 1) 입고 점검: 처음 값(물품 없음·커버·열쇠 1개·동의)과 주행거리(차량 기록과 테크베이 주문 가운데 큰 값)로 마친다
  if (pol["intake.sign_skip"] !== 1) return stop("intake", "설정에서 입고 고객 서명을 받게 되어 있습니다. 서명을 받고 점검을 마치세요");
  if (pol["intake.min_photos"] > 0) return stop("intake", `입고 사진이 ${pol["intake.min_photos"]}방향 이상 필요합니다. 사진을 올리고 점검을 마치세요`);
  const [v] = await db.select({ mileage: vehicle.mileage }).from(vehicle).where(eq(vehicle.id, r.vehicleId));
  const tbMileage = Number((po.payload as { mileage?: unknown } | null)?.mileage) || 0;
  const mileage = Math.max(v?.mileage ?? 0, tbMileage, opts.mileage ?? 0) || null;
  if (mileage == null) return stop("intake", "주행거리를 몰라 입고 점검에서 멈췄습니다. 계기판 주행거리를 넣고 점검을 마치세요");
  try {
    await signIntake(
      db,
      actor.id,
      roId,
      {
        mileage,
        bodyNotes: r.bodyNotes ?? [],
        warningLights: r.warningLights ?? "",
        marks: r.marks,
        valuables: r.valuables ?? "",
        valuablesNone: r.valuablesNone,
        devices: r.devices ?? [],
        keyCount: r.keyCount,
        keyTag: r.keyTag ?? r.docNo,
        coversOn: r.coversOn,
        parkSpot: r.parkSpot ?? "",
        delivered: r.delivered,
        driverName: r.driverName ?? "",
        intakeNote: [r.intakeNote, "테크베이 주문 한 번에 견적(간소화)으로 점검 마침"].filter(Boolean).join("\n"),
        agreeChecked: r.agreeChecked,
        agreeMove: r.agreeMove,
        signerName: r.signerName ?? "",
        signaturePng: null,
        consentNow: false,
      },
      now,
    );
  } catch (e) {
    return stop("intake", userMessage(e));
  }
  return fastAfterIntake(db, actor, roId, now);
}

/**
 * 멈춘 데서 이어 가기(대표 2026-12-08): 한 번에 견적이 입고 점검에서 멈춰 사람이 '점검 마치기'를 누른 테크베이 수리 건은
 * 거기서 진단 확인·견적 작성까지 이어서 한다. 설정에서 한 번에 견적을 켰을 때, 진단 확인 전이고 견적이 아직 없을 때만.
 * 이어 갈 건이 아니면 null.
 */
export async function continueTechbayFast(db: Db, actor: Actor, roId: string, now = new Date()): Promise<FastResult | null> {
  if (!(await techbayFastOn(db, now))) return null;
  const [r] = await db.select({ status: repairOrder.status, consultationId: repairOrder.consultationId, diagConfirmedAt: repairOrder.diagConfirmedAt }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r || r.status !== "checked" || r.diagConfirmedAt) return null;
  const [po] = await db.select({ id: portalOrder.id }).from(portalOrder).where(and(eq(portalOrder.consultationId, r.consultationId), eq(portalOrder.platform, "techbay")));
  if (!po) return null;
  const [e] = await db.select({ id: estimate.id }).from(estimate).where(eq(estimate.repairOrderId, roId)).limit(1);
  if (e) return null;
  return fastAfterIntake(db, actor, roId, now);
}

/** 입고 점검을 마친 뒤: 진단 확인(자동) → 견적 작성(테크베이 단가) → 내부 검토 생략 */
async function fastAfterIntake(db: Db, actor: Actor, roId: string, now: Date): Promise<FastResult> {
  const stop = (s: FastStop, why: string, estimateId: string | null = null): FastResult => ({ done: false, stop: s, why, estimateId });
  // 2) 진단 확인(자동): 진단에 넣지 못한 테크베이 요청 줄이 있으면 사람이 정리한다
  const gaps = await techbayGapsOf(db, roId);
  if (gaps.length) return stop("diag", `진단에 넣지 못한 테크베이 요청 줄이 있습니다(${gaps.map((g) => `${g.no}번`).join(", ")}). 진단 위 '확인 필요' 칸에서 정리하고 진단 확인을 누르세요`);
  try {
    await confirmDiagnosis(db, actor, roId, "테크베이 주문 자동 확인(간소화)", now, "techbay");
  } catch (e) {
    return stop("diag", userMessage(e));
  }
  // 3) 견적 작성(테크베이 단가) → 내부 검토 생략
  if (!actor.roles.some((x) => rolesFor("estimate.write").includes(x))) return stop("estimate", "견적은 상담원·공장장·대표가 씁니다. 상담원에게 견적 작성 알림을 보냈습니다");
  let estimateId: string;
  try {
    estimateId = (await createEstimate(db, actor, roId, now)).id;
  } catch (e) {
    return stop("estimate", userMessage(e));
  }
  try {
    await submitEstimate(db, actor, estimateId, now, "techbay");
  } catch (e) {
    return stop("estimate", userMessage(e), estimateId);
  }
  // 발급은 사람이 견적을 한 번 보고 누른다(고칠 것이 있으면 새 차수 없이 그대로 고침)
  return { done: true, stop: null, why: "", estimateId };
}

/** 화면 알림 글 */
export function fastText(r: FastResult, after = false) {
  if (after && r.done) return "입고 점검을 마치고 진단 확인·견적 작성(테크베이 단가)까지 이어서 했습니다(내부 검토 생략). 견적을 보고 다른 것만 고친 뒤 '발급'을 누르세요";
  if (after) return `입고 점검을 마쳤습니다. 한 번에 견적은 '${STOP_LABEL[r.stop!]}' 단계에서 멈췄습니다: ${r.why}`;
  if (r.done) return "입고 점검·진단 확인·견적 작성(테크베이 단가)까지 한 번에 했습니다(내부 검토 생략). 견적을 보고 다른 것만 고친 뒤 '발급'을 누르세요";
  return `한 번에 견적은 '${STOP_LABEL[r.stop!]}' 단계에서 멈췄습니다: ${r.why}`;
}
