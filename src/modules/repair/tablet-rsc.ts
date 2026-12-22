// 작업장 태블릿·휴대폰 → 관제 보내기(대표 2026-12-10 결정 "관제앱 - 시작(장소 선택), 끝, 대기 토글").
// 테크베이 차(관제를 따르는 차)의 칸을 누르면 먼저 그 작업자 본인 관제 계정으로 관제에 보내고, 관제가 받아들였을 때만 우리 앱 칸도 바꾼다.
// 관제가 원본이라 관제가 거절하면 우리 앱도 그대로 둔다(작업자에게 까닭을 보여 줌).
// 설정 › 작업장 태블릿 '관제로 보내기'(끔·시범·모두)가 그 작업자에게 켜져 있고, 내 계정에 관제 계정을 넣은 사람만 테크베이 차 칸을 누른다.
// 연달아 정한 횟수(처음 2번) 실패하면 그 작업자 보내기를 멈추고 대표에게 알린다. 내 계정에서 관제 계정을 다시 저장하면 풀린다.
import { seoulDate } from "@/modules/platform/time";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, repairOrder, rscLog, vehicle, workOrder, workplace, workStep } from "@/db/schema";
import { notifyRole } from "@/modules/platform/notify";
import { workerRsc } from "@/modules/partner/rsc-mine";
import { rscClient } from "@/modules/partner/rsc-service";
import { RscError } from "@/modules/partner/rsc";
import { followCache, followsRo } from "@/modules/partner/rsc-follow-state";
import { rscSendsFor, type TabletCfg } from "./tablet-rules";
import { WorkError } from "./work";
import { processLabel } from "./work-rules";
import { josa } from "@/modules/platform/josa";
import { BODY_WORK, isBodyPart } from "./parts-task";
import type { BodyChange } from "./body-auto-store";
import type { BodyMove } from "./body-auto";

const KEY = "work.tablet.rsc";
type State = { fails?: Record<string, number>; stopped?: Record<string, string>; /** 우리 작업자 → 관제 작업자 번호(대신 끝냄 worker_id) */ wid?: Record<string, number> };

async function load(db: Db): Promise<State> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as State;
}
async function save(db: Db, st: State) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: st as Record<string, unknown>, updatedBy: null })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: st as Record<string, unknown>, updatedAt: new Date() } });
}

/** 내 계정에서 관제 계정을 다시 저장하면 멈춘 보내기를 푼다 */
export async function clearRscStop(db: Db, userId: string) {
  const st = await load(db);
  if (!st.stopped?.[userId] && !st.fails?.[userId]) return;
  delete st.stopped?.[userId];
  delete st.fails?.[userId];
  await save(db, st);
}

/** 이 작업자가 테크베이 차 칸을 눌러 관제로 보낼 수 있나(설정 켬·관제 계정 있음·멈추지 않음) */
export async function rscReady(db: Db, cfg: TabletCfg, userId: string | null) {
  if (!userId || !rscSendsFor(cfg, userId)) return false;
  const [u] = await db.select({ pw: appUser.rscPasswordEnc }).from(appUser).where(eq(appUser.id, userId));
  if (!u?.pw) return false;
  return !(await load(db)).stopped?.[userId];
}

/** 관제 자리 이름 맞추기(띄어쓰기·대소문자 무시) */
export const sameLoc = (a: string, b: string) => a.replace(/\s/g, "").toLowerCase() === b.replace(/\s/g, "").toLowerCase();

type Cell = { id?: string; rscTaskId: number | null; process: string; part: string | null; rscLocal?: boolean };

/**
 * 테크베이 차면 관제에 먼저 보낸다. 관제를 따르지 않는 차면 아무것도 안 하고 false.
 * 보낼 수 없거나 관제가 거절하면 WorkError(우리 앱은 바꾸지 않음)
 */
/**
 * 우리 작업자의 관제 작업자 번호: 그 사람 관제 계정으로 '작업자 목록'을 읽어 내 번호(me.id). 한 번 알면 기억한다.
 * 관제 계정이 없거나 읽지 못하면 null(관제는 보낸 계정 이름으로 끝을 남김)
 */
async function rscWorkerId(db: Db, userId: string, f?: typeof fetch) {
  const st = await load(db);
  if (st.wid?.[userId] != null) return st.wid[userId];
  const mine = await workerRsc(db, userId, f).catch(() => null);
  const id = mine ? await mine.myWorkerId().catch(() => null) : null;
  if (id != null) await save(db, { ...(await load(db)), wid: { ...((await load(db)).wid ?? {}), [userId]: id } });
  return id;
}

/** 우리 직원의 관제 작업자 번호(관제 따라가기가 작업자를 우리 담당으로 되돌릴 때) */
export const rscWorkerIdOf = (db: Db, userId: string, f?: typeof fetch) => rscWorkerId(db, userId, f);

/** 관제 409(그 파츠를 다른 작업자가 잡음)를 쉬운 말로. 관제는 파츠마다 한 사람만 잡는다 */
/** 관제가 권한 없다고 거절(401·403) */
const denied = (e: unknown) => /\((401|403)/.test(e instanceof Error ? e.message : String(e));
const heldMsg = (e: unknown) => /\(409/.test(e instanceof Error ? e.message : String(e));

export async function rscTap(db: Db, cfg: TabletCfg, woId: string, cell: Cell, what: "start" | "finish" | "takeover" | "continue" | "unstart" | "reopen", workerId: string, placeName: string | null, f?: typeof fetch, now = new Date(), opts: { credit?: string } = {}) {
  const [w] = await db.select({ roId: workOrder.repairOrderId, plate: vehicle.plateNo }).from(workOrder).innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId)).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(workOrder.id, woId));
  if (!w || !(await followsRo(db, w.roId, now))) return false;
  const label = `${cell.part ?? ""} ${processLabel(cell.process)}`.trim();
  // 아직 관제 짝도 '앱에만' 표시도 없는 칸: 누른 자리에서 그 차를 관제와 맞춘 뒤 보낸다(대표 2026-12-22 "공정칸이 눌러질 때마다").
  // 짝이 있는 칸은 예전대로 바로 보낸다(누를 때 늦어지지 않게)
  if (!cell.rscLocal && cell.rscTaskId == null && cell.id) {
    const { rscSyncRo } = await import("@/modules/partner/rsc-follow");
    await rscSyncRo(db, w.roId, now, f, true).catch(() => null);
    const [x] = await db.select({ rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal }).from(workStep).where(eq(workStep.id, cell.id));
    if (!x) throw new WorkError(`${label} 칸이 관제와 맞추며 바뀌었습니다. 화면을 새로 본 뒤 다시 눌러 주세요`);
    cell.rscTaskId = x.rscTaskId;
    cell.rscLocal = x.rscLocal;
  }
  // 앱만 칸(관제에 없는 작업, 대표 2026-12-14)은 우리 앱에만 기록한다
  if (cell.rscLocal) return false;
  // 대신 끝냄(대표 2026-12-14): 잡지 않고 끝낸다(관제 화면의 남이 잡은 파츠 '완료'와 같음, 관리자 아니어도 됨).
  // 먼저 누른 사람 관제 계정으로, 그 계정이 없거나(관제 보내기 꺼짐 포함) 관제가 권한 없다고 거절하면 회사 관제 계정으로 다시
  const take = what === "takeover";
  const ready = await rscReady(db, cfg, workerId);
  if (!take && !ready) throw new WorkError("테크베이 차는 관제가 원본입니다. 관제 보내기가 켜져 있고 내 계정에 관제 계정을 넣은 사람만 누릅니다(설정 › 작업장 태블릿, 내 계정)");
  const own = ready ? await workerRsc(db, workerId, f) : null;
  let company = take && !own;
  const rsc = own ?? (take ? await rscClient(db, f) : null);
  if (!rsc) throw new WorkError("내 계정에 관제 계정을 먼저 넣어 주세요");
  // 우리 쪽 사정(아직 짝 없음·관제 차를 모름)은 관제 실패로 세지 않는다(점검 ⑨: 작업자 보내기가 엉뚱하게 멈추지 않게)
  if (cell.rscTaskId == null) throw new WorkError(`${label} 칸이 아직 관제 작업과 짝지어지지 않았습니다. 잠시 뒤(관제를 다시 읽은 뒤) 누르거나 관제에서 직접 눌러 주세요`);
  // 관제 차 번호: 관제 따라가기가 고른 차(재입고·같은 번호판 구분, pickRscCar) → 이 수리 건의 관제 기록. 번호판만으로는 고르지 않는다
  const [log] = await db.select({ v: rscLog.rscVehicleId }).from(rscLog).where(and(eq(rscLog.repairOrderId, w.roId), isNotNull(rscLog.rscVehicleId))).orderBy(desc(rscLog.at)).limit(1);
  const vid = (await followCache(db)).ids?.[woId] ?? log?.v ?? null;
  if (vid == null) throw new WorkError(`관제에서 ${w.plate} 차를 아직 맞추지 못했습니다. 잠시 뒤(관제를 다시 읽은 뒤) 누르거나 관제에서 직접 눌러 주세요`);
  // 차체 판금·샌딩·도장 시작 전 차체 탈거(자동 칸) 끝을 먼저(대표 2026-12-22): 관제는 파츠 안 앞 작업이 끝나야 다음 작업을 연다.
  // 회사 관제 계정으로 잡지 않고 끝, 작업자 = 이 차체 작업을 시작하는 사람(차체 탈거 끝 = 차체 작업 첫 시작)
  if (what === "start" && cell.id && isBodyPart(cell.part) && BODY_WORK.includes(cell.process as never)) await closeBodyDetach(db, woId, cell.rscTaskId, vid, workerId, f);
  try {
    const d = await rsc.detail(vid);
    const t = d.tasks.find((x) => x.id === cell.rscTaskId);
    if (!t) throw new RscError(`관제에서 ${label} 작업을 찾지 못했습니다(관제에서 작업이 바뀌었을 수 있음)`);
    // 보내기 전 관제와 맞추기(대표 2026-12-15 "우리 앱을 기준으로"): 관제에서 이미 다른 상태면 회사 관제 계정으로 먼저 바꾼다(변경은 회사 계정, 동작은 작업자 계정)
    if (what === "start" && (t.completedAt || t.claimed)) {
      const wid = await rscWorkerId(db, workerId, f);
      const co = await rscClient(db, f);
      // 관제에서 이미 끝남 → 완료 취소(진행 중으로) 뒤 작업자를 나로. 관제에서 이미 시작됨 → 작업자만 나로(시작 시각 그대로)
      if (t.completedAt) await co.cancelComplete(t.partId, t.id);
      if (wid != null) await co.reassign(t.partId, t.id, wid);
      await verifyAfter(db, rsc, vid, t.id, "start", label, w.roId, now);
      return true;
    }
    // 관제에서 칸만 열린 시작(입고 이동 '코튼'·앞 작업 끝날 때 저절로 시작 등, 잡은 사람·작업 시작 없음)은 우리 앱 값과 다르다
    // → 회사 계정으로 시작 취소(관제는 시작 시각을 비우고 '대기'로, 2026-12-18 관제 기록 start_cancelled 로 확인) 뒤 우리 작업자로 시작(대표 2026-12-18 30너3763 "우리 앱의 값으로").
    // 취소가 거절되면 예전처럼 그대로 시작만 보낸다(작업 시작 시각·작업자는 우리 값으로 바뀜)
    if (what === "start" && !t.completedAt && !t.claimed && t.startedAt) await (await rscClient(db, f)).cancelStart(t.partId, t.id).catch(() => {});
    // 관제에서 이미 끝난 칸을 끝냄: 보낼 것 없음(이미 맞음)
    if ((what === "finish" || what === "takeover") && t.completedAt) return true;
    if (what === "start") {
      let loc = t.partLocationId ?? null;
      if (placeName) {
        const hit = (await rsc.locations()).find((l) => sameLoc(l.name, placeName));
        if (!hit) throw new RscError(`관제에 '${placeName}' 자리가 없습니다(우리 앱 작업장 이름을 관제 자리 이름과 같게)`);
        loc = hit.id;
      }
      if (loc == null) throw new RscError("관제에서 파츠의 지금 자리를 알 수 없어 시작을 보내지 못했습니다. 자리를 골라 주세요");
      await rsc.claim(t.partId, loc);
    } else if (what === "finish") await rsc.finish(t.partId, t.id, t.taskTypeId ?? null, t.partLocationId ?? null);
    else if (what === "takeover") {
      // 잡지 않고 끝. 관제 작업자 = 우리 앱에 끝낸 사람으로 남는 사람(대신 끝냄 = 원래 작업자, 이어 받아 끝 = 누른 사람)
      const wid = await rscWorkerId(db, opts.credit ?? workerId, f);
      try {
        await rsc.finish(t.partId, t.id, t.taskTypeId ?? null, t.partLocationId ?? null, wid);
      } catch (e) {
        if (company || !denied(e)) throw e;
        company = true;
        await (await rscClient(db, f)).finish(t.partId, t.id, t.taskTypeId ?? null, t.partLocationId ?? null, wid);
      }
    }
    else if (what === "continue") {
      // 이어서 작업(대표 2026-12-14 "이어서 하기는 회사 계정으로 작업자 변경"): 관제는 파츠마다 한 사람만 잡아 내 계정 잡기는 거절된다.
      // 회사 관제 계정으로 관제 '작업자 변경'을 보내 작업자만 나로(시작 시각 그대로)
      const wid = await rscWorkerId(db, workerId, f);
      if (wid == null) throw new WorkError("관제에서 내 작업자 번호를 알 수 없어 이어서 작업을 보내지 못했습니다. 내 계정의 관제 계정을 확인해 주세요");
      await (await rscClient(db, f)).reassign(t.partId, t.id, wid);
    } else if (what === "reopen") {
      // 끝 되돌리기(대표 2026-12-14): 관제 '완료 취소'. 관제가 이미 완료가 아니면 보내지 않음.
      // 관제는 관리 권한 계정만 받아 주므로 회사 관제 계정(설정 › 테크베이 › 관제)으로 보낸다(대표 2026-12-14 "관리자로 수정하게"). 누른 사람은 우리 앱 기록에 남는다
      if (t.completedAt) await (cfg.undoBy === "self" ? rsc : await rscClient(db, f)).cancelComplete(t.partId, t.id);
    } else {
      // 시작 되돌리기(길게 눌러 대기로): 관제 '시작 취소'를 회사 관제 계정으로(대표 2026-12-14 "길게 눌러 취소는 관리자 계정으로, 우리 앱엔 작업자 기록"). 관제가 이미 대기면 보내지 않음
      if (!t.completedAt && (t.claimed || t.workStartedAt)) await (cfg.undoBy === "self" ? rsc : await rscClient(db, f)).cancelStart(t.partId, t.id);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 완료 취소는 관제가 관리 권한 계정만 받아 준다 → 작업자 거절은 실패로 세지 않고(보내기 멈춤 없음) 공장장에게 부탁하게
    if (what === "unstart") throw new WorkError(`관제에서 시작 취소를 하지 못했습니다: ${msg}. 회사 관제 계정(설정 › 테크베이 › 관제)의 고치기 권한을 확인하거나 관제에서 직접 되돌려 주세요`);
    if (what === "reopen") throw new WorkError(`관제에서 완료 취소를 하지 못했습니다: ${msg}. 회사 관제 계정(설정 › 테크베이 › 관제)의 고치기 권한을 확인하거나 관제에서 직접 되돌려 주세요`);
    if (e instanceof WorkError) throw e;
    if (what === "continue") throw new WorkError(`관제에 작업자 변경을 보내지 못해 그대로 두었습니다: ${msg}. 회사 관제 계정(설정 › 테크베이 › 관제)의 고치기 권한을 확인하거나 관제 작업 보드에서 '작업자 변경'을 해 주세요`);
    if (take) throw new WorkError(`관제에 대신 끝냄을 보내지 못해 그대로 두었습니다: ${msg}. 회사 관제 계정(설정 › 테크베이 › 관제)을 확인하거나 관제에서 직접 '완료'를 눌러 주세요`);
    // 관제는 파츠마다 한 사람만 잡는다(409): 실패로 세지 않고 쉬운 말로
    if (heldMsg(e)) {
      const holder = await rsc.detail(vid).then((d) => d.tasks.find((x) => x.partId === d.tasks.find((y) => y.id === cell.rscTaskId)?.partId && x.claimed)?.claimedBy ?? null).catch(() => null);
      throw new WorkError(`관제에서 이 파츠(${cell.part ?? label})를 ${holder ? `${holder} 님이` : "다른 작업자가"} 잡고 있어 ${what === "finish" ? "끝을" : "시작을"} 보내지 못했습니다. 그 사람이 끝낸 뒤 누르거나, 작업 중인 칸을 눌러 '대신 끝냄'을 쓰세요`);
    }
    const st = await load(db);
    const n = (st.fails?.[workerId] ?? 0) + 1;
    st.fails = { ...(st.fails ?? {}), [workerId]: n };
    if (n >= cfg.failStop) {
      st.stopped = { ...(st.stopped ?? {}), [workerId]: now.toISOString() };
      const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, workerId));
      await notifyRole(db, "owner", `${u?.name ?? "작업자"} 님의 관제 보내기가 ${n}번 연달아 실패해 멈췄습니다: ${msg}. 본인이 내 계정에서 관제 계정을 다시 저장하면 다시 보냅니다`, `rsc-send-stop-${workerId}-${now.toISOString().slice(0, 10)}`, "/settings/tablet");
    }
    await save(db, st);
    throw new WorkError(`관제에 보내지 못해 그대로 두었습니다: ${msg}.${n >= cfg.failStop ? " (연달아 실패해 관제 보내기를 멈췄습니다. 관제에서 직접 눌러 주세요)" : ""}`);
  }
  // 보낸 뒤 다시 읽어 확인(대표 2026-12-15): 관제가 우리 앱과 다르면 공장장에게 알림(막지 않음)
  if (what !== "continue") await verifyAfter(db, rsc, vid, cell.rscTaskId, what, label, w.roId, now);
  const st = await load(db);
  if (st.fails?.[workerId]) {
    delete st.fails[workerId];
    await save(db, st);
  }
  return true;
}

/** 관제 작업이 우리가 보낸 대로 바뀌었나(순수 함수). 모르면 true */
export function rscLooksDone(t: { claimed?: boolean; workStartedAt: Date | null; completedAt: Date | null } | undefined, what: string): boolean {
  if (!t) return false;
  if (what === "start") return !t.completedAt && (!!t.claimed || !!t.workStartedAt);
  if (what === "finish" || what === "takeover") return !!t.completedAt;
  if (what === "reopen") return !t.completedAt;
  if (what === "unstart") return !t.completedAt && !t.claimed && !t.workStartedAt;
  return true;
}

async function verifyAfter(db: Db, rsc: { detail: (vid: number) => Promise<{ tasks: { id: number; claimed?: boolean; workStartedAt: Date | null; completedAt: Date | null }[] }> }, vid: number, taskId: number, what: string, label: string, roId: string, now: Date) {
  const d = await rsc.detail(vid).catch(() => null);
  if (!d) return;
  const t = d.tasks.find((x) => x.id === taskId);
  if (rscLooksDone(t, what)) return;
  // 차 한 대에 하루 한 건(대표 2026-12-16 "알림이 너무 많다")
  const word = what === "start" ? "시작" : what === "finish" || what === "takeover" ? "끝" : what === "reopen" ? "완료 취소" : "시작 취소";
  await notifyRole(db, "plant_manager", `${label}: 관제에 ${word}${josa(word, "을")} 보냈는데 다시 읽어 보니 관제가 우리 앱과 다릅니다. 관제 작업 보드에서 확인해 주세요`, `rsc-verify-${roId}-${seoulDate(now)}`, `/repairs/${roId}`);
}

/** 이 지시서의 관제 차 번호(관제 따라가기가 고른 차 → 이 수리 건 관제 기록). 테크베이 차가 아니면 null */
async function rscCarOf(db: Db, woId: string, now: Date) {
  const [w] = await db.select({ roId: workOrder.repairOrderId }).from(workOrder).where(eq(workOrder.id, woId));
  if (!w || !(await followsRo(db, w.roId, now))) return null;
  const [log] = await db.select({ v: rscLog.rscVehicleId }).from(rscLog).where(and(eq(rscLog.repairOrderId, w.roId), isNotNull(rscLog.rscVehicleId))).orderBy(desc(rscLog.at)).limit(1);
  const vid = (await followCache(db)).ids?.[woId] ?? log?.v ?? null;
  return vid == null ? null : { roId: w.roId, vid };
}

/** 차체 탈거 자동 칸이 관제에서 아직 안 끝났으면 회사 관제 계정으로 끝(잡지 않고). 그 칸이 자동 칸일 때만 */
async function closeBodyDetach(db: Db, woId: string, taskId: number | null, vid: number, workerId: string, f?: typeof fetch) {
  const [det] = await db
    .select({ rscTaskId: workStep.rscTaskId, stat: workStep.stat, manual: workStep.bodyManual, part: workStep.part })
    .from(workStep)
    .where(and(eq(workStep.workOrderId, woId), eq(workStep.process, "detach"), inArray(workStep.part, ["차체", "차량전체"])));
  if (!det || det.stat !== "follow" || det.manual || det.rscTaskId == null) return;
  const co = await rscClient(db, f);
  const d = await co.detail(vid);
  const t = d.tasks.find((x) => x.id === det.rscTaskId);
  const mine = taskId == null ? null : d.tasks.find((x) => x.id === taskId);
  // 같은 관제 파츠(차체)의 탈거만
  if (!t || t.completedAt || (mine && mine.partId !== t.partId)) return;
  const wid = await rscWorkerId(db, workerId, f);
  await co.finish(t.partId, t.id, t.taskTypeId ?? null, t.partLocationId ?? null, wid);
}

/**
 * 차체 탈거·장착 자동 칸을 관제에 보낸다(대표 2026-12-22 카드 '시작·끝을 그 순간마다').
 * 시작 = 그 작업자 본인 관제 계정으로 잡기(계정이 없거나 거절되면 회사 계정으로 잡고 작업자 변경), 끝·완료 취소·시작 취소 = 회사 관제 계정(+작업자 번호).
 * 관제가 이미 그 상태면 보내지 않는다. 테크베이 차가 아니거나 관제 짝이 없으면 아무것도 안 함
 */
export async function rscBodyAuto(db: Db, woId: string, x: Pick<BodyChange, "part" | "process" | "rscTaskId" | "workerId" | "workplaceId">, m: BodyMove, f?: typeof fetch, now = new Date()) {
  if (x.rscTaskId == null) return false;
  const car = await rscCarOf(db, woId, now);
  if (!car) return false;
  const label = `${x.part ?? ""} ${processLabel(x.process)}`.trim();
  const co = await rscClient(db, f);
  const d = await co.detail(car.vid);
  const t = d.tasks.find((y) => y.id === x.rscTaskId);
  if (!t) throw new RscError(`관제에서 ${label} 작업을 찾지 못했습니다`);
  const wid = x.workerId ? await rscWorkerId(db, x.workerId, f) : null;
  if (m === "start") {
    if (t.completedAt) return true;
    if (t.claimed || t.workStartedAt) {
      if (wid != null) await co.reassign(t.partId, t.id, wid);
    } else {
      let loc = t.partLocationId ?? null;
      if (x.workplaceId) {
        const [wp] = await db.select({ name: workplace.name }).from(workplace).where(eq(workplace.id, x.workplaceId));
        const hit = wp ? (await co.locations()).find((l) => sameLoc(l.name, wp.name)) : undefined;
        if (hit) loc = hit.id;
      }
      if (loc == null) throw new RscError("관제에서 파츠의 지금 자리를 알 수 없어 시작을 보내지 못했습니다");
      const { loadTablet } = await import("./tablet");
      const own = x.workerId && (await rscReady(db, await loadTablet(db), x.workerId)) ? await workerRsc(db, x.workerId, f).catch(() => null) : null;
      let done = false;
      if (own)
        try {
          await own.claim(t.partId, loc);
          done = true;
        } catch (e) {
          if (!denied(e) && !heldMsg(e)) throw e;
        }
      if (!done) {
        await co.claim(t.partId, loc);
        if (wid != null) await co.reassign(t.partId, t.id, wid);
      }
    }
  } else if (m === "finish") {
    if (t.completedAt) return true;
    await co.finish(t.partId, t.id, t.taskTypeId ?? null, t.partLocationId ?? null, wid);
  } else if (m === "reopen") {
    if (!t.completedAt) return true;
    await co.cancelComplete(t.partId, t.id);
  } else {
    if (t.completedAt || !(t.claimed || t.workStartedAt)) return true;
    await co.cancelStart(t.partId, t.id);
  }
  await verifyAfter(db, co, car.vid, t.id, m, label, car.roId, now);
  return true;
}
