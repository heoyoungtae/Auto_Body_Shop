// 결과보고서 창(작업 보드·태블릿·휴대폰)의 '상품화 완료'(대표 2026-12-11 "상품화 완료를 우리 앱에서", "작업 보드의 결과보고서에 두면").
// 대표 2026-12-12: 태블릿·휴대폰 결과보고서 창에도 둔다. 태블릿은 이름 고르기(PIN·얼굴 확인)로 고른 사람, 휴대폰·작업 보드는 로그인한 본인으로 권한을 본다.
// 누를 수 있는 사람은 설정 › 작업장 태블릿 '상품화 완료 누르기'(처음 공장장·대표, '+'로 역할·직원 더함).
// 상품화 앱의 '상품화 완료' 단추와 같은 요청을 우리 서버의 상품화 앱 로그인으로 보낸다(techbay.ts completeOrder).
// 막는 것(상품화 앱을 새로 읽어 봄): 결과를 안 고른 항목, 사진·동영상 없는 작업완료 항목(상품화 앱과 같은 기준, 설정으로 막음·알림·안 봄), 아직 상품화 앱에 다 안 간 우리 결과보고서.
// 안 끝난 작업 칸은 앞 공정 기준(설정 › 작업·검사 기준, 대표 2026-12-14 "상품화 완료에도 기존 조건에 더해 앞 공정 기준을")을 따른다:
// 시작도 안 한 칸 = '시작 전이면'(막음/알림), 작업 중인 칸 = '작업 중이면'(대신 끝내고 완료 물음/막음/알림). 기준을 끄면 예전처럼 알리기만.
// 그대로 두면 상품화 완료 뒤 관제가 남은 작업을 작업자 없이 끝내 작업 시간·평가가 틀어진다.
import { plateBlocker } from "./plate-check";
import { accDiff, accDiffText, accFromSp, accSuggest, type AccRule } from "./accident-repairs";
import { and, eq, isNull, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notification, portalOrder, repairOrder, vehicle, workOrder, workReport, workStep } from "@/db/schema";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { mergePayload, techbayClient } from "@/modules/partner/service";
import { completeGaps, TechbayError } from "@/modules/partner/techbay";
import { rscSyncRo } from "@/modules/partner/rsc-follow";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
import type { Role } from "@/modules/auth/roles";
import { techbayOrderOfRo } from "./item-link-store";
import { accDamages } from "./accident-damages";
import { isPartTask } from "./parts-task";
import { finishForComplete, loadTablet } from "./tablet";
import { loadPartsTask } from "./parts-task-store";
import { mayCompleteSp, mayFinishFor } from "./tablet-rules";
import { can } from "@/modules/auth/permissions";
import { processLabel } from "./work-rules";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: readonly Role[] | readonly string[] };
/** finish = 상품화 완료 때 원래 작업자 이름으로 대신 끝낼 작업 중 칸(앞 공정 기준 '작업 중이면 대신 끝내고 시작 물음') */
export type SpCompleteCheck = { plate: string; blockers: string[]; warns: string[]; done: boolean; finish: string[] };

const short = (xs: string[]) => (xs.length > 3 ? `${xs.slice(0, 3).join(", ")} 외 ${xs.length - 3}개` : xs.join(", "));

async function mayComplete(db: Db, actor: Actor) {
  const cfg = await loadTablet(db);
  if (!mayCompleteSp(cfg, { id: actor.id, roles: actor.roles as string[] })) throw new UserError("상품화 완료는 설정 › 작업장 태블릿 '상품화 완료 누르기'에 체크된 사람만 누릅니다");
  return cfg;
}

type Step = typeof workStep.$inferSelect;
const cellName = (s: Pick<Step, "part" | "process">) => `${s.part ? `${s.part} ` : ""}${processLabel(s.process)}`;

/** 안 끝난 작업 칸을 앞 공정 기준으로 나눠 막을 것·알릴 것을 더하고, 완료 때 대신 끝낼 작업 중 칸을 돌려준다 */
async function leftCells(db: Db, roId: string, actor: Actor, blockers: string[], warns: string[]) {
  const open = (
    await db
      .select({ s: workStep })
      .from(workStep)
      .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
      .where(and(eq(workOrder.repairOrderId, roId), isNull(workStep.endedAt), isNull(workStep.waitParts)))
  )
    .map((r) => r.s)
    // 관제만 칸은 실제 작업이 아니라 남은 칸으로 세지 않는다(관제가 출고 때 끝냄). 앱만 칸은 실제 작업이라 센다(대표 2026-12-14)
    .filter((s) => isPartTask(s.process) && s.stat !== "rsc_only");
  const finish: Step[] = [];
  if (!open.length) return { finish };
  const ahead = (await loadPartsTask(db)).ahead;
  if (!ahead.on) {
    warns.push(`안 끝난 작업 ${open.length}개(${short(open.map(cellName))}). 상품화 완료하면 관제가 남은 작업을 작업자 없이 끝낼 수 있어 작업 시간·평가가 틀어집니다`);
    return { finish };
  }
  const wait = open.filter((s) => !s.startedAt);
  const busy = open.filter((s) => s.startedAt);
  if (wait.length) {
    const t = `시작도 안 한 작업 ${wait.length}개(${short(wait.map(cellName))})`;
    if (ahead.unstarted === "block") blockers.push(`${t}. 작업을 하고 끝내거나, 안 하는 작업이면 작업 보드에서 칸을 정리해 주세요(설정 › 작업·검사 기준 › 앞 공정 기준)`);
    else warns.push(`${t}. 상품화 완료하면 관제가 작업자 없이 끝낼 수 있어 작업 시간·평가가 틀어집니다`);
  }
  if (busy.length) {
    const t = `작업 중인 작업 ${busy.length}개(${short(busy.map(cellName))})`;
    if (ahead.started === "block") blockers.push(`${t}. 작업자가 먼저 끝내 주세요(설정 › 작업·검사 기준 › 앞 공정 기준)`);
    else if (ahead.started === "warn") warns.push(`${t}. 상품화 완료하면 관제가 작업자 없이 끝낼 수 있어 작업 시간·평가가 틀어집니다`);
    else if (!mayFinishFor(await loadTablet(db), actor.roles as string[], can({ roles: actor.roles as Role[] }, "work.assign")))
      blockers.push(`${t}. 대신 끝낼 수 있는 사람(설정 › 작업장 태블릿 '이어 받아 끝내기')이 아니라 상품화 완료를 할 수 없습니다. 작업자가 먼저 끝내 주세요`);
    else {
      warns.push(`${t}${josa(t, "은")} 상품화 완료 때 원래 작업자 이름으로 대신 끝냅니다`);
      finish.push(...busy);
    }
  }
  return { finish };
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
  // 상품화 읽기 → 요청 다시 맞추기 → 관제 읽기 → 칸 맞추기 → 검사(대표 2026-12-15). 바뀐 요청은 여기서 먼저 반영한다
  const { syncReportNow } = await import("@/modules/partner/result-photos");
  await syncReportNow(db, { roId }, f).catch(() => null);
  const tb = await techbayClient(db, null, f);
  const det = await tb.orderRaw(o.extId);
  if (!det) throw new UserError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 인증번호로 다시 로그인)");
  const status = String(det.status ?? "");
  if (status === "completed") return { plate: ro.plate, blockers: ["이미 상품화 완료된 주문입니다"], warns, done: true, finish: [] };
  if (status !== "reception_completed") blockers.push(`상품화 주문이 아직 입고완료 상태가 아닙니다(${String(det.status_display ?? status) || "알 수 없음"})`);
  const [rep] = await db.select({ spState: workReport.spState, spNote: workReport.spNote }).from(workReport).where(eq(workReport.repairOrderId, roId));
  if (rep?.spState === "queued") blockers.push(cfg.spSend ? "저장한 결과보고서가 아직 상품화 앱으로 가는 중입니다(1분 안에 감). 잠시 뒤 다시 눌러 주세요" : "저장한 결과보고서가 상품화 앱에 안 갔습니다(설정 › 작업장 태블릿 '상품화 앱으로 결과보고서 보내기'가 꺼져 있음)");
  if (rep?.spState === "failed") blockers.push(`결과보고서 상품화 앱 보내기가 멈춰 있습니다(${rep.spNote ?? "까닭 모름"}). 위 '다시 보내기'를 먼저 눌러 주세요`);
  // 다른 차 사진 같은 것을 확인하지 않았으면 막는다(대표 2026-12-13 "상품화 완료 버튼을 누를 때 확인받으면")
  const plateWhy = await plateBlocker(db, roId);
  if (plateWhy) blockers.push(plateWhy);
  // 상품화 앱과 같은 기준(대표 2026-12-15 "상품화 앱과 똑같이"), 막을지·알릴지는 설정 › 작업장 태블릿 › 상품화 완료 조건
  const gaps = completeGaps(det);
  const put = (mode: string, t: string) => (mode === "block" ? blockers.push(t) : mode === "warn" ? warns.push(t) : 0);
  if (gaps.none.length) put(cfg.spGate.none, `결과를 안 고른 항목 ${gaps.none.length}개: ${short(gaps.none)}`);
  if (gaps.noMedia.length) put(cfg.spGate.noMedia, `작업완료인데 사진·동영상이 없는 항목 ${gaps.noMedia.length}개: ${short(gaps.noMedia)}`);
  // 관제에서 이미 끝난 칸이 있을 수 있으니 이 차 관제를 바로 읽어 칸을 맞춘 뒤 남은 칸을 센다(대표 2026-12-15). 못 읽으면 막지 않고 알림
  const rs = await rscSyncRo(db, roId, new Date(), f).catch(() => ({ ok: false, error: "관제를 읽지 못했습니다" }));
  if (rs && !rs.ok) warns.push(`관제를 읽지 못해 우리 칸 기준으로 셉니다(${rs.error ?? "까닭 모름"})`);
  const accWarn = await accDiffWarn(db, roId, cfg.acc, det);
  if (accWarn) warns.push(accWarn);
  const { finish } = await leftCells(db, roId, actor, blockers, warns);
  return { plate: ro.plate, blockers, warns, done: false, finish: finish.map(cellName) };
}

/**
 * 교환/판금 다름 알림(막지 않음, 대표 2026-12-14): '판금/도색' 묶음이 있는 주문에서 상품화 앱 값이 우리 값(저장한 값, 없으면 진단)과 다를 때.
 * 빈 체크도 여기에 든다(진단엔 있는데 상품화 앱은 없음)
 */
export async function accDiffWarn(db: Db, roId: string, rule: AccRule, det: Record<string, unknown>): Promise<string | null> {
  const painting = (Array.isArray(det.groups) ? det.groups : []).some((g) => (g as Record<string, unknown>)?.type === "painting");
  if (!painting) return null;
  const res = det.result && typeof det.result === "object" ? (det.result as Record<string, unknown>) : {};
  const theirs = accFromSp(res.accident_repairs);
  // 상품화 앱에 아무 표시도 없으면 다르다고 알리지 않는다(대표 2026-12-14)
  if (!theirs.length) return null;
  const [row] = await db.select({ acc: workReport.acc }).from(workReport).where(eq(workReport.repairOrderId, roId));
  let ours = row?.acc ?? null;
  if (!ours) {
    if (!rule.on) return null;
    const ds = await accDamages(db, roId);
    ours = accSuggest(ds, rule);
  }
  const d = accDiff(ours, theirs);
  if (!d.length) return null;
  return `교환/판금이 상품화 앱과 다릅니다: ${accDiffText(d)}. 결과보고서 아래 차 그림에서 확인하고 저장하면 우리 값으로 고쳐 보냅니다`;
}

/**
 * 상품화 앱이 상품화 완료를 거절했을 때(대표 2026-12-15): 원문을 기록하고, 누른 사람과 설정한 역할에게 그 문구를 알린다(같은 차·같은 문구 한 번).
 * 문구로 까닭을 알기 어려우면 다시 읽어 우리 검사로 까닭을 찾아 함께 적고, 그래도 없으면 상품화 앱에서 직접 확인하라고 한다. 창에 띄울 글을 돌려준다
 */
async function rejected(db: Db, actor: Actor, roId: string, plate: string, extId: string, raw: string, f?: typeof fetch): Promise<string> {
  let why: string[] = [];
  try {
    why = (await spCompleteCheck(db, actor, roId, f)).blockers;
  } catch {
    why = [];
  }
  const tail = why.length ? ` 찾은 까닭: ${why.slice(0, 2).join(" / ")}` : /변경되었습니다|새로고침/.test(raw) ? " 그사이 상품화 앱 주문이 바뀌었습니다. 창을 닫고 다시 열어 눌러 주세요" : " 우리 검사로는 까닭을 못 찾았습니다. 상품화 앱에서 이 주문을 직접 확인해 주세요";
  const text = `상품화 앱이 상품화 완료를 거절했습니다: ${raw}.${tail}`;
  await writeAudit(db, { actorId: actor.id, action: "portal.complete.reject", entityType: "repair_order", entityId: roId, after: { order: extId, plate, raw, why } });
  const title = `${plate} ${text}`.slice(0, 300);
  const key = `sp-reject-${roId}-${raw}`.slice(0, 180);
  const link = `/repairs/${roId}`;
  await notifyUser(db, actor.id, title, key, link);
  const cfg = await loadTablet(db);
  for (const role of cfg.spGate.rejectTo) await notifyRole(db, role as Role, title, key, link);
  return text;
}

const busy = new Set<string>();

/** 상품화 완료 보내기. 보낸 뒤 상품화 앱을 다시 읽어 완료됐는지 확인하고, 우리 앱에도 바로 '상품화 완료'로 적어 결과보고서를 잠근다 */
export async function spComplete(db: Db, actor: Actor, roId: string, f?: typeof fetch, now = new Date(), opt: { finish?: boolean } = {}): Promise<{ sent: boolean; finished: string[] }> {
  if (busy.has(roId)) throw new UserError("이미 보내는 중입니다");
  busy.add(roId);
  try {
    const chk = await spCompleteCheck(db, actor, roId, f);
    if (chk.blockers.length && !chk.done) throw new UserError(`상품화 완료를 보내지 않았습니다: ${chk.blockers[0]}`);
    let finished: string[] = [];
    if (!chk.done && chk.finish.length) {
      if (!opt.finish) throw new UserError(`작업 중인 작업(${short(chk.finish)})이 있습니다. 창을 다시 열어 '대신 끝내고 상품화 완료'를 눌러 주세요`);
      // 관제가 거절하면 여기서 멈춰 상품화 완료를 보내지 않는다
      const blockers: string[] = [];
      const { finish } = await leftCells(db, roId, actor, blockers, []);
      if (blockers.length) throw new UserError(`상품화 완료를 보내지 않았습니다: ${blockers[0]}`);
      finished = await finishForComplete(db, { id: actor.id, roles: actor.roles as Role[] }, finish, now, f);
    }
    const o = await techbayOrderOfRo(db, roId);
    if (!o) throw new UserError("테크베이 상품화 주문이 이어진 차가 아닙니다");
    let r: Awaited<ReturnType<Awaited<ReturnType<typeof techbayClient>>["completeOrder"]>>;
    try {
      r = await (await techbayClient(db, null, f)).completeOrder(o.extId);
    } catch (e) {
      if (!(e instanceof TechbayError)) throw e;
      throw new UserError(await rejected(db, actor, roId, chk.plate, o.extId, e.message, f));
    }
    if (!r) throw new UserError("상품화 앱 로그인이 끝났습니다(설정 › 테크베이에서 인증번호로 다시 로그인)");
    // 전에 받은 거절 알림은 처리됨(읽음)으로 닫는다
    await db.update(notification).set({ readAt: now }).where(and(like(notification.dedupeKey, `sp-reject-${roId}%`), isNull(notification.readAt)));
    // 그사이 상태 읽기가 고친 값 위에 얹는다(방금 읽은 것)
    const [cur] = await db.select({ payload: portalOrder.payload }).from(portalOrder).where(eq(portalOrder.id, o.id));
    const live = ((cur?.payload ?? {}) as { live?: Record<string, unknown> }).live ?? {};
    await mergePayload(db, o.id, { live: { ...live, status: "completed", label: r.state.label || "상품화완료", at: now.toISOString(), readAt: now.toISOString(), doneAt: now.toISOString() } });
    await writeAudit(db, { actorId: actor.id, action: "portal.complete", entityType: "repair_order", entityId: roId, after: { order: o.extId, sent: r.sent, plate: chk.plate, warns: chk.warns, ...(finished.length ? { finishedFor: finished } : {}) } });
    return { sent: r.sent, finished };
  } finally {
    busy.delete(roId);
  }
}
