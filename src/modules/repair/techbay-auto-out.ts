// 상품화 완료된 테크베이 차 합격·출고 자동(대표 2026-12-16 "상품화 완료된 것은 출고된 것인데", 카드 '합격·출고까지 자동').
// 작업 칸이 다 끝났고 상품화 앱 주문이 상품화 완료이면(우리 앱에서 눌렀든 상품화 앱·관제에서 끝냈든)
// 최종 검사 합격 → 정비명세서 발급(주행거리는 입고 때 값) → 외상 출고를 이어 적고 공장장에게 알린다.
// 설정 › 간소화 '상품화 완료된 테크베이 차 합격·출고 자동'(simple.techbay_auto_out, 처음 값 켬)으로 켜고 끈다.
// 그 앞에 상품화 완료됐는데 남은 칸을 닫는다(대표 2026-12-21, closeSpDoneCells): 관제 칸은 관제가 닫은 시각, 그 밖엔 상품화 완료 시각.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { repairOrder, rscLog, userRole, vehicle, workOrder, workStep } from "@/db/schema";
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

/** 상품화 완료로 닫은 칸 메모 */
export const SP_DONE_NOTE = "상품화 완료로 회사 처리";

type SpLive = { status?: string; doneAt?: string; doneSeen?: string; readAt?: string; at?: string };
/** 상품화 완료 시각: 상품화 앱 완료 시각 → 밖에서 끝난 주문의 완료 시각 → 우리가 완료를 처음 본 시각 */
export function spDoneTime(payload: unknown): Date | null {
  const p = (payload ?? {}) as { live?: SpLive; outside?: { completedAt?: string } };
  const l = p.live;
  if (l?.status !== "completed") return null;
  const kst = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v) ? new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v.replace(" ", "T")}+09:00`) : null);
  for (const v of [l.doneAt, p.outside?.completedAt, l.doneSeen, l.readAt, l.at]) {
    const d = kst(v);
    if (d && !Number.isNaN(d.getTime())) return d;
  }
  return null;
}

/**
 * 남은 칸 닫는 계획(대표 2026-12-21 266소4055): 상품화 완료된 차의 안 끝난 칸.
 * 관제 칸(관제 작업과 짝)은 관제가 닫았을 때만(관제 기록 완료 시각, 출고 자동 완료 포함 — '출고 자동 완료 칸 안 채움'은 진행 중인 차에만), 아직이면 기다린다.
 * 사람이 시작한 칸 = 대신 끝냄(작업자 그대로, 끝 = 상품화 완료 시각),
 * 사람이 시작하지 않은 칸(부품 칸은 견적 승인 때 저절로 시작) = 회사 처리(작업자 없음, 시작 그대로·없으면 완료 시각, 평가 제외)
 */
/** 관제가 닫은 작업: 완료 시각·시작 시각·완료한 관제 작업자(출고 자동 완료면 null) */
export type RscDone = { at: Date; start: Date | null; worker: string | null };
export type SpDoneStep = { id: string; startedAt: Date; endedAt: Date; how: "ours" | "rsc" | "company"; worker: string | null };
/**
 * 칸마다(대표 2026-12-21 "관제 값으로 정리하고 관제가 값이 없으면 회사계정으로"):
 * - ours: 우리 앱에서 사람이 시작한 칸 = 대신 끝냄(작업자·시작 그대로), 끝 = 관제 완료 시각(관제 칸) 또는 상품화 완료 시각
 * - rsc: 우리 앱에서 시작 안 한 관제 칸을 관제가 작업자 이름으로 끝냄 = 관제 값(관제 시작·끝·작업자)
 * - company: 그 밖(앱에만 칸·관제 출고 자동 완료 등 관제에 작업자 없음) = 회사 처리(작업자 없음·0분·평가 제외)
 * 관제 칸인데 관제가 아직 안 닫았으면 기다린다
 */
export function spDonePlan(cells: { id: string; rscTaskId: number | null; startedAt: Date | null; endedAt: Date | null; assignee: string | null }[], doneAt: Date, rscDone: Map<number, RscDone> = new Map(), userOf: (n: string | null) => string | null = () => null): SpDoneStep[] {
  return cells
    .filter((c) => !c.endedAt && (c.rscTaskId == null || rscDone.has(c.rscTaskId)))
    .map((c) => {
      const r = c.rscTaskId != null ? rscDone.get(c.rscTaskId) : undefined;
      const at = r?.at ?? doneAt;
      const who = r ? userOf(r.worker) : null;
      const how: SpDoneStep["how"] = c.assignee ? "ours" : who ? "rsc" : "company";
      const start = c.startedAt ?? (how === "rsc" ? (r?.start ?? at) : at);
      const end = new Date(Math.max(at.getTime(), start.getTime()));
      return { id: c.id, startedAt: start, endedAt: end, how, worker: how === "ours" ? c.assignee : who };
    });
}

/** 상품화 완료됐는데 우리 앱 칸이 남은 테크베이 차: 남은 칸을 상품화 완료 시각으로 닫는다. 닫은 칸 수 */
export async function closeSpDoneCells(db: Db, now = new Date()) {
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, repairOrderId: workOrder.repairOrderId, plate: vehicle.plateNo, createdAt: workOrder.createdAt })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(inArray(workOrder.status, ["planned", "working"]));
  let n = 0;
  for (const w of wos) {
    const o = await techbayOrderOfRo(db, w.repairOrderId);
    const doneAt = o ? spDoneTime(o.payload) : null;
    // 상품화 완료 뒤에 만든 지시서(재입고 등)는 그 완료와 상관없는 새 일이라 건드리지 않는다
    if (!doneAt || w.createdAt.getTime() > doneAt.getTime()) continue;
    const cells = await db.select().from(workStep).where(and(eq(workStep.workOrderId, w.id), isNull(workStep.endedAt)));
    // 관제가 닫은 작업(완료 기록): 작업 번호 → 마지막 완료 시각
    const ids = [...new Set(cells.map((c) => c.rscTaskId).filter((x): x is number => x != null))];
    const logs = ids.length ? await db.select({ t: rscLog.rscTaskId, ev: rscLog.event, at: rscLog.at, worker: rscLog.worker, auto: rscLog.auto }).from(rscLog).where(and(eq(rscLog.kind, "task"), inArray(rscLog.rscTaskId, ids))) : [];
    const rscDone = new Map<number, RscDone>();
    for (const l of logs.filter((x) => x.ev === "completed").sort((a, b) => a.at.getTime() - b.at.getTime())) {
      const st = logs.filter((x) => x.t === l.t && x.ev === "started" && x.at.getTime() <= l.at.getTime()).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      rscDone.set(l.t!, { at: l.at, start: st?.at ?? null, worker: l.auto ? null : l.worker });
    }
    const { nameMap } = await import("@/modules/partner/rsc-follow");
    const { followOpts } = await import("@/modules/partner/rsc-follow-state");
    const userOf = await nameMap(db, await followOpts(db));
    const plan = spDonePlan(cells, doneAt, rscDone, userOf);
    if (!plan.length) continue;
    const { recalcSteps } = await import("./cell-recalc");
    for (const x of plan) {
      const c = cells.find((y) => y.id === x.id)!;
      const tag = x.how === "ours" ? `${SP_DONE_NOTE}(대신 끝냄, 작업자 그대로)` : x.how === "rsc" ? "상품화 완료로 관제 값 받음" : SP_DONE_NOTE;
      const note = [c.note, tag].filter(Boolean).join(" / ");
      await db
        .update(workStep)
        .set(
          x.how === "ours"
            ? { endedAt: x.endedAt, endedBy: null, note }
            : x.how === "rsc"
              ? { startedAt: x.startedAt, endedAt: x.endedAt, assignee: x.worker, startedBy: x.worker, endedBy: x.worker, note }
              : { startedAt: x.startedAt, endedAt: x.endedAt, endedBy: null, rscAuto: true, actualMinutes: 0, note },
        )
        .where(and(eq(workStep.id, x.id), isNull(workStep.endedAt)));
    }
    const timed = plan.filter((x) => x.how !== "company").map((x) => x.id);
    if (timed.length) await recalcSteps(db, timed, now);
    const label = (id: string) => {
      const c = cells.find((y) => y.id === id)!;
      return `${c.part ?? ""} ${c.process}`.trim();
    };
    await writeAudit(db, { actorId: null, action: "work.sp_done_close", entityType: "work_order", entityId: w.docNo, after: { doneAt: doneAt.toISOString(), rsc: plan.filter((x) => x.how === "rsc").map((x) => label(x.id)), company: plan.filter((x) => x.how === "company").map((x) => label(x.id)), finishFor: plan.filter((x) => x.how === "ours").map((x) => label(x.id)) } });
    const { completeWorkIfDone } = await import("./work");
    await completeWorkIfDone(db, w, now);
    n += plan.length;
  }
  return n;
}

let running = false;

/** 1분 보고마다: 켜져 있고 대상 차가 있을 때만. 출고한 차 수 */
export async function techbayAutoOutTick(db: Db, now = new Date()) {
  if (running) return 0;
  running = true;
  try {
    // 상품화 완료됐는데 남은 우리 칸은 상품화 완료 시각으로 닫는다(대표 2026-12-21, 자동 출고 설정과 상관없이)
    await closeSpDoneCells(db, now).catch(() => 0);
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
