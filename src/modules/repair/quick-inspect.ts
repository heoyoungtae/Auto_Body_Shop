// 최종 검사 한 번 누르기(대표 2026-12-11 "결과 보고서/수리 보고서, 상품화 완료/최종검사").
// 작업 공정 화면의 보고서 창 아래 단추: 테크베이 차 = '상품화 완료', 일반 차 = '최종 검사'. 누르면 고른 최종 검사자로 합격 기록이 남는다.
// 보험 차는 이 단추로 하지 않고 정식 최종 검사 화면(/repairs/[id]/inspect)을 연다(누를 때 앱이 수리 건의 자비·보험으로 가름).
// 작업 칸이 아직 남아 있으면(관제가 늦게 닫는 테크베이 차 등) 검사자를 맡겨 두었다가, 마지막 칸이 끝나는 때 합격으로 적는다.
import { and, desc, eq, inArray, isNull, like, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, inspection, repairOrder, userRole, workOrder, workStep } from "@/db/schema";
import { rolesFor } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import { mayCompleteSp, normTablet, TABLET_DEFAULTS } from "./tablet-rules";

type Actor = { id: string; roles: Role[] };
const INSPECTORS: Role[] = rolesFor("inspect.do");
const pendKey = (roId: string) => `qc.pending:${roId}`;
type Pending = { inspector: string; by: string; at: string; via: "report" | "sp" | "outside" };

// 설정 › 작업장 태블릿 '상품화 완료 누르기'에 든 사람(역할·＋로 더한 직원)도 최종 검사자로 같이 쓴다(대표 2026-12-12 "상품화 완료 누르기 허용된 작업자가 최종검사자로 같이")
async function spPeople(db: Db) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, "work.tablet"));
  return c ? normTablet(c.data) : TABLET_DEFAULTS;
}

/** 이 사람이 최종 검사를 할 수 있나: 권한표 '최종 검사' 역할이거나 '상품화 완료 누르기'에 든 사람 */
export async function mayInspect(db: Db, actor: { id: string; roles: readonly string[] }) {
  return actor.roles.some((r) => (INSPECTORS as string[]).includes(r)) || mayCompleteSp(await spPeople(db), actor);
}

/** 최종 검사자로 고를 수 있는 사람: 최종 검사 권한(품질·공장장·대표) + '상품화 완료 누르기'에 든 재직 직원 */
export async function inspectorChoices(db: Db) {
  const sp = await spPeople(db);
  const roles = [...new Set<string>([...INSPECTORS, ...sp.spComplete])] as Role[];
  const rows = await db
    .selectDistinct({ id: appUser.id, name: appUser.name })
    .from(appUser)
    .leftJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), or(inArray(userRole.role, roles), sp.spCompleteUsers.length ? inArray(appUser.id, sp.spCompleteUsers) : undefined)));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.id) && !!seen.add(r.id)).sort((a, b) => a.name.localeCompare(b.name, "ko"));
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
  const how = via === "sp" ? "상품화 완료로 검사" : via === "outside" ? "상품화 앱에서 완료(앱이 자동 합격, 검사자 확인 없음)" : "수리 보고서 검토로 검사";
  await db.transaction(async (tx) => {
    // 진행 중이던 정식 검사 회차가 있으면 그대로 두지 않고 이 합격으로 닫는다
    await tx.delete(inspection).where(and(eq(inspection.repairOrderId, roId), isNull(inspection.result)));
    await tx.insert(inspection).values({ repairOrderId: roId, workOrderId: w.id, round, inspector, independenceNote: worked ? `${how}(검사자가 이 차 작업에 참여)` : how, startedAt: now, passed: ["quick"], result: "pass", judgedAt: now });
    await tx.update(repairOrder).set({ status: "ready", updatedAt: now }).where(eq(repairOrder.id, roId));
    await tx.delete(appConfig).where(eq(appConfig.key, pendKey(roId)));
  });
  await writeAudit(db, { actorId: by, action: "inspect.quick", entityType: "repair_order", entityId: ro.docNo, after: { round, inspector, via, worked } });
  await notifyRole(db, "advisor", `최종 검사 합격: ${ro.docNo} — 고객에게 완료 안내를 보내고 인도 일시를 정하세요`, `qc-pass-${ro.docNo}-${round}`, `/repairs/${roId}/delivery`, { actorId: inspector });
  return true;
}

/**
 * 최종 검사(자비 차·테크베이 상품화 완료): 검사 대기면 바로 합격, 작업 칸이 남았으면 검사자를 맡겨 두고 마지막 칸이 끝날 때 합격.
 * 보험 차는 정식 검사 화면에서(여기서는 하지 않음)
 */
export async function quickInspect(db: Db, actor: Actor, roId: string, inspector: string, via: Pending["via"], now = new Date()): Promise<"passed" | "pending"> {
  // 상품화 완료로 함께 적을 때는 상품화 완료 권한으로 이미 확인했다(검사자는 아래에서 목록 안 사람인지 본다)
  if (via !== "sp" && !(await mayInspect(db, actor))) throw new UserError("최종 검사는 품질 담당·공장장·대표와 설정 › 작업장 태블릿 '상품화 완료 누르기'에 든 사람이 누릅니다");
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

/**
 * 상품화 앱 주문이 이미 상품화 완료인 테크베이 차(대표 2026-12-16 "상품화 완료된 것은 출고된 것"): 검사 대기면 합격으로 적는다.
 * 맡겨 둔 검사자가 있으면 그 사람, 없으면 대표 이름으로(메모에 '상품화 앱에서 완료')
 */
export async function passSpDone(db: Db, roId: string, ownerId: string, now = new Date()) {
  const [p] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, pendKey(roId)));
  const d = p?.data as Pending | undefined;
  return d ? writePass(db, roId, d.inspector, d.by, "sp", now) : writePass(db, roId, ownerId, ownerId, "outside", now);
}

/**
 * 마지막 작업 칸이 끝나 검사 대기가 된 때: 맡겨 둔 검사자가 있으면 바로 합격(work.ts completeIfDone).
 * 다만 맡긴 뒤 남은 칸을 관제가 저절로(출고 때 작업자 없이) 닫았으면 합격하지 않는다(대표 2026-12-11 점검 ⑭):
 * 실제로 안 한 작업이 있을 수 있어 검사자·공장장에게 알리고, 검사자가 확인한 뒤 '최종 검사'를 다시 누르면 합격
 */
export async function passIfPending(db: Db, roId: string, now = new Date()) {
  const [p] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, pendKey(roId)));
  if (!p) return false;
  const d = p.data as Pending;
  const w = await lastWo(db, roId);
  const auto = w ? await db.select({ part: workStep.part, process: workStep.process, at: workStep.endedAt, stat: workStep.stat }).from(workStep).where(and(eq(workStep.workOrderId, w.id), eq(workStep.rscAuto, true))) : [];
  const since = Date.parse(d.at);
  // 관제만 칸(실제로 하지 않는 칸)을 관제가 닫은 것은 확인할 일이 아니다(대표 2026-12-18)
  const late = auto.filter((x) => x.at && x.at.getTime() >= since && x.stat !== "rsc_only");
  if (late.length) {
    const [ro] = await db.select({ docNo: repairOrder.docNo }).from(repairOrder).where(eq(repairOrder.id, roId));
    const title = `최종 검사 확인 필요: ${ro?.docNo ?? ""} — 남은 작업 ${late.length}칸을 관제가 작업자 없이 닫았습니다(출고 자동 완료). 실제로 했는지 보고 작업 공정 화면에서 '최종 검사'를 다시 눌러 주세요`;
    await notifyUser(db, d.inspector, title, `qc-auto-${roId}`, "/work");
    await notifyRole(db, "plant_manager", title, `qc-auto-${roId}`, "/work");
    await writeAudit(db, { actorId: null, action: "inspect.quick_hold", entityType: "repair_order", entityId: roId, after: { inspector: d.inspector, autoClosed: late.length } });
    return false;
  }
  return writePass(db, roId, d.inspector, d.by, d.via, now);
}

/**
 * 맡겨 둔 최종 검사가 오래 기다리는 차(대표 2026-12-11 점검 ⑮): 관제를 못 읽거나 칸이 안 닫혀 끝없이 기다리지 않게,
 * 정한 시간(설정 › 테크베이 › 관제 따라가기 '자동 배정 돌아가는 시간'과 같은 값)이 지나면 검사자·공장장에게 한 번 알린다
 */
export async function pendingQcTick(db: Db, now = new Date()) {
  const rows = await db.select({ key: appConfig.key, data: appConfig.data }).from(appConfig).where(like(appConfig.key, "qc.pending:%"));
  if (!rows.length) return 0;
  const { followOpts } = await import("@/modules/partner/rsc-follow-state");
  const hours = (await followOpts(db)).fallbackHours;
  let n = 0;
  for (const r of rows) {
    const d = r.data as Pending;
    const at = Date.parse(d.at);
    if (!Number.isFinite(at) || now.getTime() - at < hours * 3600_000) continue;
    const roId = r.key.slice("qc.pending:".length);
    const [ro] = await db.select({ docNo: repairOrder.docNo, status: repairOrder.status }).from(repairOrder).where(eq(repairOrder.id, roId));
    // 검사 대기(inspecting)면 칸은 다 닫혔고 관제 자동 완료로 멈춘 것: 그때 이미 알렸다
    if (!ro || ["inspecting", "ready", "delivered", "cancelled"].includes(ro.status)) continue;
    const title = `최종 검사 대기 ${hours}시간 넘음: ${ro.docNo} — 남은 작업 칸이 닫히지 않았습니다(관제를 못 읽었거나 작업이 남음). 작업 공정 화면에서 확인해 주세요`;
    await notifyUser(db, d.inspector, title, `qc-wait-${roId}-${d.at}`, "/work");
    await notifyRole(db, "plant_manager", title, `qc-wait-${roId}-${d.at}`, "/work");
    n++;
  }
  return n;
}

/** 맡겨 둔 최종 검사가 있는 수리 건(작업 공정 화면 표시) */
export async function pendingInspections(db: Db, roIds: string[]) {
  if (!roIds.length) return new Set<string>();
  const rows = await db.select({ key: appConfig.key }).from(appConfig).where(inArray(appConfig.key, roIds.map(pendKey)));
  return new Set(rows.map((r) => r.key.slice("qc.pending:".length)));
}
