// 최종 검사 한 번 누르기(대표 2026-12-11 "결과 보고서/수리 보고서, 상품화 완료/최종검사").
// 작업 공정 화면의 보고서 창 아래 단추: 테크베이 차 = '상품화 완료', 일반 차 = '최종 검사'. 누르면 고른 최종 검사자로 합격 기록이 남는다.
// 보험 차는 이 단추로 하지 않고 정식 최종 검사 화면(/repairs/[id]/inspect)을 연다(누를 때 앱이 수리 건의 자비·보험으로 가름).
// 작업 칸이 아직 남아 있으면(관제가 늦게 닫는 테크베이 차 등) 검사자를 맡겨 두었다가, 마지막 칸이 끝나는 때 합격으로 적는다.
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, inspection, repairOrder, userRole, workOrder, workStep } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";

type Actor = { id: string; roles: Role[] };
const INSPECTORS: Role[] = rolesFor("inspect.do");
const pendKey = (roId: string) => `qc.pending:${roId}`;
type Pending = { inspector: string; by: string; at: string; via: "report" | "sp" };

/** 최종 검사자로 고를 수 있는 사람: 최종 검사 권한(품질·공장장·대표)이 있는 재직 직원 */
export async function inspectorChoices(db: Db) {
  const rows = await db
    .selectDistinct({ id: appUser.id, name: appUser.name })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), inArray(userRole.role, INSPECTORS)));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

async function lastWo(db: Db, roId: string) {
  const [w] = await db.select().from(workOrder).where(eq(workOrder.repairOrderId, roId)).orderBy(desc(workOrder.createdAt)).limit(1);
  return w ?? null;
}

/** 누르기 전 보여 줄 것: 자비·보험, 남은 칸, 검사자가 이 차를 작업했는지 */
export async function quickInspectInfo(db: Db, roId: string) {
  const [ro] = await db.select({ status: repairOrder.status, insurance: repairOrder.insurance }).from(repairOrder).where(eq(repairOrder.id, roId));
  if (!ro) throw new UserError("수리 건을 찾지 못했습니다");
  const w = await lastWo(db, roId);
  const steps = w ? await db.select({ a: workStep.assignee, e: workStep.endedBy, ended: workStep.endedAt }).from(workStep).where(eq(workStep.workOrderId, w.id)) : [];
  const workers = [...new Set(steps.flatMap((s) => [s.a, s.e]).filter((x): x is string => !!x))];
  const [p] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, pendKey(roId)));
  const [done] = await db.select({ id: inspection.id }).from(inspection).where(and(eq(inspection.repairOrderId, roId), eq(inspection.result, "pass")));
  return {
    status: ro.status,
    insurance: ro.insurance !== "self",
    left: steps.filter((s) => !s.ended).length,
    workers,
    pending: (p?.data as Pending | undefined) ?? null,
    passed: !!done || ["ready", "delivered"].includes(ro.status),
    choices: await inspectorChoices(db),
  };
}

/** 합격 기록(검사 대기인 차). 검사자가 이 차를 작업했으면 그 사실을 독립성 메모로 남긴다(막지 않음) */
async function writePass(db: Db, roId: string, inspector: string, by: string, via: Pending["via"], now: Date) {
  const [ro] = await db.select({ docNo: repairOrder.docNo, status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId));
  const w = await lastWo(db, roId);
  if (!ro || !w || ro.status !== "inspecting") return false;
  const steps = await db.select({ a: workStep.assignee, e: workStep.endedBy }).from(workStep).where(eq(workStep.workOrderId, w.id));
  const worked = steps.some((s) => s.a === inspector || s.e === inspector);
  const prev = await db.select({ round: inspection.round }).from(inspection).where(eq(inspection.repairOrderId, roId)).orderBy(desc(inspection.round)).limit(1);
  const round = (prev[0]?.round ?? 0) + 1;
  const how = via === "sp" ? "상품화 완료로 검사" : "수리 보고서 검토로 검사";
  await db.transaction(async (tx) => {
    // 진행 중이던 정식 검사 회차가 있으면 그대로 두지 않고 이 합격으로 닫는다
    await tx.delete(inspection).where(and(eq(inspection.repairOrderId, roId), isNull(inspection.result)));
    await tx.insert(inspection).values({ repairOrderId: roId, workOrderId: w.id, round, inspector, independenceNote: worked ? `${how}(검사자가 이 차 작업에 참여)` : how, startedAt: now, passed: ["quick"], result: "pass", judgedAt: now });
    await tx.update(repairOrder).set({ status: "ready", updatedAt: now }).where(eq(repairOrder.id, roId));
    await tx.delete(appConfig).where(eq(appConfig.key, pendKey(roId)));
  });
  await writeAudit(db, { actorId: by, action: "inspect.quick", entityType: "repair_order", entityId: ro.docNo, after: { round, inspector, via, worked } });
  await notifyRole(db, "advisor", `최종 검사 합격: ${ro.docNo} — 고객에게 완료 안내를 보내고 인도 일시를 정하세요`, `qc-pass-${ro.docNo}-${round}`, `/repairs/${roId}/delivery`);
  return true;
}

/**
 * 최종 검사(자비 차·테크베이 상품화 완료): 검사 대기면 바로 합격, 작업 칸이 남았으면 검사자를 맡겨 두고 마지막 칸이 끝날 때 합격.
 * 보험 차는 정식 검사 화면에서(여기서는 하지 않음)
 */
export async function quickInspect(db: Db, actor: Actor, roId: string, inspector: string, via: Pending["via"], now = new Date()): Promise<"passed" | "pending"> {
  if (!actor.roles.some((r) => INSPECTORS.includes(r))) throw new UserError("최종 검사는 품질 담당·공장장·대표가 누릅니다");
  const info = await quickInspectInfo(db, roId);
  if (info.passed) throw new UserError("이미 최종 검사에 합격한 차입니다");
  if (info.insurance) throw new UserError("보험 차는 정식 최종 검사 화면에서 검사합니다");
  if (info.status === "cancelled") throw new UserError("취소된 수리 건입니다");
  if (!info.choices.some((c) => c.id === inspector)) throw new UserError("최종 검사자를 골라 주세요(최종 검사 권한이 있는 직원)");
  if (info.status === "inspecting" && (await writePass(db, roId, inspector, actor.id, via, now))) return "passed";
  const p: Pending = { inspector, by: actor.id, at: now.toISOString(), via };
  await db.insert(appConfig).values({ key: pendKey(roId), data: p, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: p, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "inspect.quick_pending", entityType: "repair_order", entityId: roId, after: { inspector, via, left: info.left } });
  return "pending";
}

/** 마지막 작업 칸이 끝나 검사 대기가 된 때: 맡겨 둔 검사자가 있으면 바로 합격(work.ts completeIfDone) */
export async function passIfPending(db: Db, roId: string, now = new Date()) {
  const [p] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, pendKey(roId)));
  if (!p) return false;
  const d = p.data as Pending;
  return writePass(db, roId, d.inspector, d.by, d.via, now);
}

/** 맡겨 둔 최종 검사가 있는 수리 건(작업 공정 화면 표시) */
export async function pendingInspections(db: Db, roIds: string[]) {
  if (!roIds.length) return new Set<string>();
  const rows = await db.select({ key: appConfig.key }).from(appConfig).where(inArray(appConfig.key, roIds.map(pendKey)));
  return new Set(rows.map((r) => r.key.slice("qc.pending:".length)));
}
