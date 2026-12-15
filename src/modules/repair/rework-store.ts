// 보증 재작업 DB 쪽(대표 2026-12-07). 규칙·문구는 rework-rules.ts.
// 설정 app_config 'techbay.rework'(설정 › 테크베이 › 재접수·보증), 수리 건 repair_order.rework, 견적 줄 estimate_line.warranty_won.
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, complaint, consultation, customer, inspection, portalOrder, repairOrder, repairStatement, roDamage, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate } from "@/modules/platform/time";
import {
  cleanReworkConfig,
  guessDefect,
  hintText,
  isReworkMode,
  isReworkVia,
  memoHits,
  priorInWarranty,
  REWORK_MODES,
  REWORK_VIA,
  reworkIssues,
  type PriorRo,
  type Rework,
  type ReworkConfig,
} from "./rework-rules";
import { currentOut } from "./parts-out-rules";
import { reasonFromMemo, reworkMemo } from "@/modules/partner/rework-memo";

export class ReworkError extends UserError {}
type Actor = { id: string; roles: readonly Role[] };
const KEY = "techbay.rework";
const clean = (s: string | null | undefined) => (s ?? "").trim() || null;

export async function loadReworkConfig(db: Db): Promise<ReworkConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return cleanReworkConfig(c?.data);
}

/** 설정 › 테크베이 › 재접수·보증(공장장·대표). 공장장이 바꾸면 대표에게 알린다 */
export async function saveReworkConfig(db: Db, actor: Actor, next: ReworkConfig, now = new Date()) {
  if (!can(actor, "diag.confirm")) throw new ReworkError("재접수·보증 설정은 공장장·대표가 고칩니다");
  const before = await loadReworkConfig(db);
  const data = cleanReworkConfig(next);
  if (!data.words.length) throw new ReworkError("재접수로 볼 낱말을 하나 이상 적어 주세요");
  if (!data.defects.length) throw new ReworkError("흠 종류를 하나 이상 적어 주세요");
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "rework.config", entityType: "app_config", entityId: KEY, before, after: data });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", "테크베이 재접수·보증 설정을 바꿨습니다", `rework-config:${now.toISOString()}`, "/settings/techbay?tab=rework");
}

/** 같은 차의 수리 건(이 수리 건 빼고): 출고일·보증 끝나는 날 */
export async function vehicleRos(db: Db, vehicleId: string, exceptRoId?: string | null): Promise<(PriorRo & { out: boolean })[]> {
  const ros = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, inAt: repairOrder.inAt, partsOut: repairOrder.partsOut })
    .from(repairOrder)
    .where(and(eq(repairOrder.vehicleId, vehicleId), exceptRoId ? ne(repairOrder.id, exceptRoId) : undefined))
    .orderBy(desc(repairOrder.inAt))
    .limit(20);
  if (!ros.length) return [];
  const sts = await db
    .select({ ro: repairStatement.repairOrderId, deliveredAt: repairStatement.deliveredAt, snapshot: repairStatement.snapshot, createdAt: repairStatement.createdAt })
    .from(repairStatement)
    .where(and(inArray(repairStatement.repairOrderId, ros.map((r) => r.id)), isNotNull(repairStatement.deliveredAt)))
    .orderBy(desc(repairStatement.createdAt));
  return ros.map((r) => {
    const st = sts.find((s) => s.ro === r.id);
    const w = ((st?.snapshot as { warranty?: { until?: string }[] } | null)?.warranty ?? []).map((x) => x?.until ?? "").filter(Boolean).sort();
    return { id: r.id, docNo: r.docNo, status: r.status, inOn: seoulDate(r.inAt), deliveredOn: st?.deliveredAt ? seoulDate(st.deliveredAt) : null, warrantyUntil: w.at(-1) ?? null, out: !!currentOut(r.partsOut) };
  });
}

/** 메모 낱말 + 재접수 메모 표시('불량1'·'사유1', 대표 2026-12-10: 설정 낱말을 예전에 저장해 '불량'이 없어도 잡는다) */
function memoWords(memo: string | null | undefined, list: readonly string[]) {
  const hits = memoHits(memo, list);
  const m = reworkMemo(memo);
  const tags = [...m.bad.map((b) => `불량${b.no}`), ...m.why.map((w) => `사유${w.no}`)].filter((t) => !hits.includes(t));
  return [...hits, ...tags];
}

/** 상담(테크베이 주문)이 재접수로 보이는가: 메모 낱말('불량N'·설정 낱말)이 있을 때만. 같은 차 보증 기간 안 지난 수리 건은 곁들임 */
export async function reworkHintOf(db: Db, consultationId: string, now = new Date()) {
  const cfg = await loadReworkConfig(db);
  if (!cfg.on) return null;
  const [c] = await db.select({ vehicleId: consultation.vehicleId }).from(consultation).where(eq(consultation.id, consultationId));
  const [o] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.consultationId, consultationId));
  const [own] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, consultationId));
  const words = memoWords((o?.payload as { memo?: string } | null)?.memo, cfg.words);
  // 부품대기로 나가 있는 수리 건은 재입고(이어 받기)라 보증 재작업 후보에서 뺀다(대표 2026-12-07)
  const prior = c?.vehicleId ? priorInWarranty((await vehicleRos(db, c.vehicleId, own?.id)).filter((p) => !p.out), seoulDate(now)) : [];
  // 지난 수리 건만으로는 재접수(보증)로 보지 않는다(대표 2026-12-14 "지난 수리가 있다고 보증 수리일 수는 없다"). 메모 표시가 있을 때만, 지난 수리 건은 곁들여 보인다
  if (!words.length) return null;
  return { words, prior, text: hintText({ words, prior }) };
}

/** 아직 불러오지 않은 주문(상품화접수 목록 줄): 번호판·메모로 본다 */
export async function reworkHintForOrder(db: Db, o: { plateNo: string; memo?: string | null }, now = new Date()) {
  const cfg = await loadReworkConfig(db);
  if (!cfg.on) return null;
  const words = memoWords(o.memo, cfg.words);
  const plate = (o.plateNo ?? "").replace(/\s/g, "");
  const [v] = plate ? await db.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.plateNo, plate)) : [];
  const prior = v ? priorInWarranty((await vehicleRos(db, v.id)).filter((p) => !p.out), seoulDate(now)) : [];
  // 지난 수리 건만으로는 재접수(보증)로 보지 않는다(대표 2026-12-14 "지난 수리가 있다고 보증 수리일 수는 없다"). 메모 표시가 있을 때만, 지난 수리 건은 곁들여 보인다
  if (!words.length) return null;
  return { words, prior, text: hintText({ words, prior }) };
}

/** 불러올 때 공장장에게 알림(대표 2026-12-07 "막지 말고 알림") */
export async function notifyReworkHint(db: Db, consultationId: string, docNo: string, plate: string, now = new Date()) {
  const h = await reworkHintOf(db, consultationId, now);
  if (!h) return null;
  await notifyRole(db, "plant_manager", `재접수(보증 재작업)일 수 있음: ${plate} 상담 ${docNo} — ${h.text}`, `rework-hint-${consultationId}`, `/consults/${consultationId}`);
  return h;
}

export type ReworkInput = { mode: string; priorRoId: string; reason: string; via: string; from: string; badReqs?: number[]; defectGuess?: string | null };

/**
 * 보증 재작업으로 정하기(입고 전 확인에서 고른 것, 또는 수리 건 화면). 불만 처리부(F-06-02)에 자동 접수하고
 * 지난 수리 건·이 수리 건을 잇는다. 까닭은 비워도 된다(상담원 할 일로 남음). 견적은 reworkEstimate 로 맞춘다
 */
export async function setRework(db: Db, actor: Actor, roId: string, input: ReworkInput, now = new Date()) {
  if (!can(actor, "repair.write") && !can(actor, "consult.write")) throw new ReworkError("상담·입고를 하는 사람이 정합니다");
  let reason = clean(input.reason);
  const issues = reworkIssues({ mode: input.mode, via: input.via, reason: reason ?? "" });
  if (issues.length) throw new ReworkError(issues.join(" / "));
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) throw new ReworkError("없는 수리 건입니다");
  // 처음 정할 때 까닭을 비웠고 주문 메모에 '사유N'이 있으면 그 글을 까닭으로(들은 곳 '그쪽 앱', 대표 2026-12-10)
  let via = input.via;
  if (!reason && !r.rework) {
    const [o] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.consultationId, r.consultationId));
    const memoReason = reasonFromMemo(reworkMemo((o?.payload as { memo?: string } | null)?.memo));
    if (memoReason) {
      reason = memoReason.slice(0, 1000);
      via ||= "app";
    }
  }
  if (r.status === "delivered" || r.status === "cancelled") throw new ReworkError("출고·취소한 수리 건은 바꾸지 않습니다");
  let prior: { id: string; docNo: string } | null = null;
  if (clean(input.priorRoId)) {
    const [p] = await db.select({ id: repairOrder.id, docNo: repairOrder.docNo, vehicleId: repairOrder.vehicleId }).from(repairOrder).where(eq(repairOrder.id, input.priorRoId));
    if (!p || p.id === r.id) throw new ReworkError("지난 수리 건을 다시 골라 주세요");
    if (p.vehicleId !== r.vehicleId) throw new ReworkError("같은 차의 지난 수리 건만 고릅니다");
    prior = { id: p.id, docNo: p.docNo };
  }
  const old = r.rework as Rework | null;
  const next: Rework = {
    mode: input.mode as Rework["mode"],
    priorRoId: prior?.id ?? null,
    priorDocNo: prior?.docNo ?? null,
    reason,
    via: isReworkVia(via) ? via : null,
    from: clean(input.from),
    at: now.toISOString(),
    by: actor.id,
    complaintId: old?.complaintId ?? null,
    defects: old?.defects ?? {},
    badReqs: input.badReqs?.length ? [...new Set(input.badReqs)].slice(0, 50) : (old?.badReqs ?? []),
    defectGuess: clean(input.defectGuess) ?? old?.defectGuess ?? null,
  };
  // 불만 처리부: 처음 정할 때 한 번 접수, 까닭을 나중에 적으면 접수 단계일 때 내용을 채운다
  next.complaintId = await syncComplaint(db, actor, r, next, now);
  await db.update(repairOrder).set({ rework: next, updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: old ? "rework.update" : "rework.set", entityType: "repair_order", entityId: r.docNo, before: old ?? undefined, after: { mode: next.mode, prior: next.priorDocNo, reason: next.reason, via: next.via, from: next.from } });
  if (!old) await notifyRole(db, "plant_manager", `보증 재작업: ${r.docNo}${prior ? ` (지난 수리 ${prior.docNo})` : ""} — ${REWORK_MODES[next.mode]}`, `rework-set-${roId}`, `/repairs/${roId}#rework`);
  // 부적합 대책 보고서(F-Q-10) 자동 발행(대표 2026-12-15). 있으면 그대로, 실패해도 재작업은 막지 않는다
  const { ensureReworkNc } = await import("@/modules/quality/nc-rework");
  await ensureReworkNc(db, roId, { actorId: actor.id, now }).catch((e) => {
    if (!(e instanceof UserError)) throw e;
  });
  if (!reason && !old) await notifyRole(db, "advisor", `재접수 까닭 확인 안 됨: ${r.docNo}. 업체 담당자에게 전화·카톡으로 묻고 수리 건 화면에 적어 주세요`, `rework-reason-${roId}`, `/repairs/${roId}#rework`);
  return next;
}

async function syncComplaint(db: Db, actor: Actor, r: typeof repairOrder.$inferSelect, w: Rework, now: Date) {
  const content = [`테크베이 등 업체 재접수(보증 재작업 ${REWORK_MODES[w.mode]}) — 다시 고치는 수리 건 ${r.docNo}`, w.reason ? `까닭: ${w.reason}` : "까닭: 아직 확인 안 됨", w.via || w.from ? `들은 곳: ${[w.via ? REWORK_VIA[w.via] : "", w.from ?? ""].filter(Boolean).join(" · ")}` : ""].filter(Boolean).join("\n");
  if (w.complaintId) {
    const [c] = await db.select({ id: complaint.id, status: complaint.status }).from(complaint).where(eq(complaint.id, w.complaintId));
    if (c && c.status === "received") await db.update(complaint).set({ content, updatedAt: now }).where(eq(complaint.id, c.id));
    return c?.id ?? null;
  }
  try {
    const { receiveComplaint } = await import("@/modules/cs/service");
    const [cu] = await db.select({ name: customer.name }).from(customer).where(eq(customer.id, r.customerId));
    const made = (await receiveComplaint(db, { id: actor.id, roles: [...actor.roles] }, { channel: "partner", category: "quality", repairOrderId: w.priorRoId ?? undefined, who: w.priorRoId ? undefined : (cu?.name ?? "업체 고객"), content, wish: "무상 재작업" }, now)) as { id: string } | undefined;
    if (made?.id) await db.update(complaint).set({ warrantyRoId: r.id, updatedAt: now }).where(eq(complaint.id, made.id));
    return made?.id ?? null;
  } catch (e) {
    // 불만 처리 기능을 꺼 두었거나 접수에 실패해도 재작업 진행은 막지 않는다(대표 2026-12-04 원칙)
    if (e instanceof UserError) return null;
    throw e;
  }
}

/** 보증 재작업 취소(보통 유상 수리로). 견적 줄은 견적 화면에서 줄마다 '유상'으로 되돌린다 */
export async function clearRework(db: Db, actor: Actor, roId: string, why: string, now = new Date()) {
  if (!can(actor, "diag.confirm")) throw new ReworkError("보증 재작업 취소는 공장장·대표가 합니다");
  if (!clean(why)) throw new ReworkError("취소하는 까닭을 적어 주세요");
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r?.rework) throw new ReworkError("보증 재작업 수리 건이 아닙니다");
  await db.update(repairOrder).set({ rework: null, updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "rework.clear", entityType: "repair_order", entityId: r.docNo, before: r.rework, after: { why: clean(why) } });
}

/** 진단 줄(손상 부위)마다 흠 종류 */
export async function saveReworkDefects(db: Db, actor: Actor, roId: string, defects: Record<string, string>, now = new Date()) {
  if (!can(actor, "repair.write") && !can(actor, "diag.confirm")) throw new ReworkError("입고·진단을 하는 사람이 적습니다");
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const w = r?.rework as Rework | null;
  if (!r || !w) throw new ReworkError("보증 재작업 수리 건이 아닙니다");
  const cfg = await loadReworkConfig(db);
  const ds = new Set((await db.select({ id: roDamage.id }).from(roDamage).where(eq(roDamage.repairOrderId, roId))).map((d) => d.id));
  const next = Object.fromEntries(Object.entries(defects).filter(([k, v]) => ds.has(k) && v && (cfg.defects.includes(v) || w.defects?.[k] === v)));
  await db.update(repairOrder).set({ rework: { ...w, defects: next }, updatedAt: now }).where(eq(repairOrder.id, roId));
  await writeAudit(db, { actorId: actor.id, action: "rework.defects", entityType: "repair_order", entityId: r.docNo, before: w.defects ?? {}, after: next });
}

export type PriorWork = { what: string; who: string; at: string | null; where?: string | null; note?: string | null };

/** 원인 찾기: 지난 수리 건에서 누가 어떤 공정을 했는지(관제 기록 먼저, 없으면 우리 작업 칸)·최종 검사 */
export async function priorWorkOf(db: Db, priorRoId: string) {
  const names = new Map((await db.select({ id: appUser.id, name: appUser.name }).from(appUser)).map((u) => [u.id, u.name]));
  const rsc = await db.select().from(rscLog).where(and(eq(rscLog.repairOrderId, priorRoId), eq(rscLog.kind, "task"), eq(rscLog.event, "completed"))).orderBy(asc(rscLog.at));
  const work: PriorWork[] = rsc.length
    ? rsc.map((l) => ({ what: [l.partName, l.task].filter(Boolean).join(" · "), who: l.auto ? "출고되어 자동 완료" : (l.worker ?? "—"), at: l.at.toISOString(), where: l.toLoc }))
    : (
        await db
          .select({ process: workStep.process, part: workStep.part, assignee: workStep.assignee, endedBy: workStep.endedBy, endedAt: workStep.endedAt, detail: workStep.detail })
          .from(workStep)
          .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
          .where(eq(workOrder.repairOrderId, priorRoId))
          .orderBy(asc(workStep.seq))
      ).map((s) => ({
        what: [s.part, s.process].filter(Boolean).join(" · "),
        who: names.get(s.endedBy ?? s.assignee ?? "") ?? "—",
        at: s.endedAt?.toISOString() ?? null,
        note: Object.entries(s.detail ?? {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ") || null,
      }));
  const insp = await db.select({ inspector: inspection.inspector, result: inspection.result, judgedAt: inspection.judgedAt, round: inspection.round }).from(inspection).where(eq(inspection.repairOrderId, priorRoId)).orderBy(asc(inspection.round));
  return { work, inspections: insp.map((i) => ({ who: names.get(i.inspector) ?? "—", result: i.result, at: i.judgedAt?.toISOString() ?? null, round: i.round })), fromRsc: rsc.length > 0 };
}

/** 수리 건 화면 '보증 재작업' 패널 값 */
export async function reworkView(db: Db, roId: string, now = new Date()) {
  const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  if (!r) return null;
  const w = r.rework as Rework | null;
  const cfg = await loadReworkConfig(db);
  const hint = w ? null : await reworkHintOf(db, r.consultationId, now);
  if (!w && !hint) return null;
  const ros = await vehicleRos(db, r.vehicleId, r.id);
  const prior = w?.priorRoId ? await priorWorkOf(db, w.priorRoId) : null;
  const [cp] = w?.complaintId ? await db.select({ id: complaint.id, docNo: complaint.docNo, status: complaint.status }).from(complaint).where(eq(complaint.id, w.complaintId)) : [];
  const byName = w?.by ? (await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, w.by)))[0]?.name : null;
  // 재접수 메모(대표 2026-12-10): 사유 글 → 까닭 처음 값·흠 종류 짐작(직원이 저장해야 남음)
  const [o] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.consultationId, r.consultationId));
  const m = reworkMemo((o?.payload as { memo?: string } | null)?.memo);
  const memo = { reason: reasonFromMemo(m), defect: w?.defectGuess ?? guessDefect(m.why.map((x) => x.text).join(" "), cfg) };
  return { rework: w, byName: byName ?? null, hint, ros, prior, complaint: cp ?? null, defectList: cfg.defects, memo };
}

/** 할 일: 재접수 까닭을 아직 적지 않은 보증 재작업 수리 건(출고 전) */
export async function reworkTodos(db: Db) {
  const rows = await db
    .select({ id: repairOrder.id, docNo: repairOrder.docNo, status: repairOrder.status, rework: repairOrder.rework })
    .from(repairOrder)
    .where(and(isNotNull(repairOrder.rework), inArray(repairOrder.status, ["intake", "checked", "estimating", "working", "inspecting", "ready"])));
  return rows.filter((r) => !(r.rework as Rework | null)?.reason).map((r) => ({ roId: r.id, docNo: r.docNo, ready: r.status === "ready" || r.status === "inspecting" }));
}

export { isReworkMode };
