// 작업장 태블릿 서버 쪽(대표 2026-12-10). 설정 읽기·저장, 이름 줄, 차마다 한 줄 보드, 칸 누르기(시작·끝·대기로 되돌리기).
// 태블릿 계정이 로그인한 기기에서 작업자 이름을 고르면, 그 작업자 이름으로 우리 앱 칸을 누른다(기록·감사 로그에는 작업자와 태블릿 계정이 같이 남음).
// 테크베이 차(관제 따라가기)는 관제가 원본이다. 관제 보내기(설정)가 그 작업자에게 켜져 있을 때만 태블릿에서 누를 수 있다.
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, MAIN_BRANCH_ID, purchaseLine, purchaseOrder, userRole, workDay, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { listWorkplaces } from "@/modules/platform/branch";
import { UserError } from "@/modules/platform/errors";
import { loadPolicy } from "@/modules/platform/policy";
import { seoulDate } from "@/modules/platform/time";
import { loadPeopleBasis } from "@/modules/staff/people-basis-store";
import { skillOf } from "@/modules/staff/people-basis";
import { currentLevels } from "@/modules/staff/service";
import { boardChecks, partsBoard, type BoardCar } from "./parts-board";
import { aheadOf, PART_TASKS } from "./parts-task";
import { loadPartsTask } from "./parts-task-store";
import { rscPartInfo } from "./rsc-part-tags";
import { finishCells, mustBeforePass, mustFinishable, mustNotSpDone, reopenCells, reopenWorkOrder, startCells, WorkError } from "./work";
import { processLabel } from "./work-rules";
import { mayFinishFor, mayTakeover, normTablet, TABLET_DEFAULTS, type TabletCfg } from "./tablet-rules";
import { rscTap } from "./tablet-rsc";
import { josa } from "@/modules/platform/josa";

const KEY = "work.tablet";
type Actor = { id: string; roles: Role[] };

export async function loadTablet(db: Db): Promise<TabletCfg> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return c ? normTablet(c.data) : { ...TABLET_DEFAULTS };
}

export async function saveTablet(db: Db, actor: Actor, input: Partial<TabletCfg>, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("작업장 태블릿 설정은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const cur = await loadTablet(db);
  const next = normTablet({ ...cur, ...input });
  await db
    .insert(appConfig)
    .values({ key: KEY, data: next, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "work.tablet", entityType: "app_config", entityId: KEY, before: cur, after: next });
  return next;
}

/** 이 계정으로 태블릿 화면을 쓸 수 있나(설정이 켜져 있고, 고른 태블릿 계정이거나 대표·공장장) */
export function tabletAllowed(cfg: TabletCfg, user: Actor) {
  return cfg.on && (cfg.accounts.includes(user.id) || user.roles.includes("tablet") || can(user, "work.assign"));
}

/** 오늘 출근을 누르고 아직 퇴근하지 않았나(설정 '출근해야 칸을 누름') */
export async function clockedIn(db: Db, userId: string, now = new Date()) {
  const [r] = await db.select({ userId: workDay.userId }).from(workDay).where(and(eq(workDay.userId, userId), eq(workDay.day, seoulDate(now)), isNull(workDay.outAt)));
  return !!r;
}

/** 휴대폰 '내 작업'을 쓸 수 있나(태블릿과 휴대폰 둘 다 켜져 있고, 작업하는 사람) */
export function phoneAllowed(cfg: TabletCfg, user: Actor) {
  return cfg.on && cfg.phone && (can(user, "work.do") || can(user, "work.assign"));
}

export async function rolesOfUser(db: Db, userId: string): Promise<Role[]> {
  return (await db.select({ role: userRole.role }).from(userRole).where(eq(userRole.userId, userId))).map((r) => r.role as Role);
}

export type TabletWorker = { id: string; name: string; skills: string[]; inToday: boolean };

/**
 * 이름 줄(대표 2026-12-10 "휴대폰 출근 찍은 공정 작업자 이름 한 줄", "이름(역량 공정)"): 일하는 기술자 중 오늘 출근하고 퇴근 안 찍은 사람 먼저.
 * 괄호 안 = 역량표에서 혼자 맡는 단계 이상인 작업
 */
export async function tabletWorkers(db: Db, now = new Date()): Promise<TabletWorker[]> {
  const techs = await db
    .select({ id: appUser.id, name: appUser.name })
    .from(appUser)
    .innerJoin(userRole, eq(userRole.userId, appUser.id))
    .where(and(eq(appUser.active, true), eq(userRole.role, "technician")));
  if (!techs.length) return [];
  const day = seoulDate(now);
  const inRows = await db
    .select({ userId: workDay.userId })
    .from(workDay)
    .where(and(eq(workDay.day, day), isNull(workDay.outAt), inArray(workDay.userId, techs.map((t) => t.id))));
  const inSet = new Set(inRows.map((r) => r.userId));
  const [book, levels, pol] = await Promise.all([loadPeopleBasis(db), currentLevels(db), loadPolicy(db)]);
  const minSolo = pol["competency.min_solo_level"];
  const seen = new Set<string>();
  return techs
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    .map((t) => {
      const lv = levels.get(t.id) ?? {};
      const skills = PART_TASKS.filter((p) => {
        const sk = skillOf(book, p);
        return sk ? (lv[sk] ?? 0) >= minSolo : false;
      }).map((p) => processLabel(p));
      return { id: t.id, name: t.name, skills, inToday: inSet.has(t.id) };
    })
    .sort((a, b) => Number(b.inToday) - Number(a.inToday) || a.name.localeCompare(b.name, "ko"));
}

/** 이 작업자가 이 작업을 혼자 맡을 수 없으면 true(역량표, 직무가 없는 작업은 열어 둠) */
export async function lockTest(db: Db) {
  const [book, levels, pol] = await Promise.all([loadPeopleBasis(db), currentLevels(db), loadPolicy(db)]);
  const minSolo = pol["competency.min_solo_level"];
  return (worker: string | null, process: string) => {
    if (!worker || process === "parts") return false; // 부품 칸은 누구나(대표 2026-12-10)
    const sk = skillOf(book, process);
    return !!sk && (levels.get(worker)?.[sk] ?? 0) < minSolo;
  };
}

export type TabletCell = BoardCar["cells"][number] & { workplaceId: string | null; workplace: string | null; endedBy: string | null; endedName: string | null; rscLocal?: boolean; rscOnly?: boolean; mark?: "app" | "rsc" | null; /** 끝낼 때 저장한 작업 시간(근무시간 기준, 분) */ actualMinutes?: number | null; stdMinutes?: number };
export type TabletCar = Omit<BoardCar, "cells"> & { cells: TabletCell[] };

/** 차마다 한 줄 보드(작업 보드와 같은 차·칸에 작업장·끝낸 사람을 더함) */
export async function tabletBoard(db: Db, now = new Date(), branchId?: string | null): Promise<TabletCar[]> {
  const cars = await partsBoard(db, now, branchId);
  const ids = cars.flatMap((c) => c.cells.map((x) => x.id));
  if (!ids.length) return [];
  const extra = await db
    .select({ id: workStep.id, workplaceId: workStep.workplaceId, endedBy: workStep.endedBy, rscLocal: workStep.rscLocal, rscTaskId: workStep.rscTaskId, stat: workStep.stat, actualMinutes: workStep.actualMinutes, stdMinutes: workStep.stdMinutes })
    .from(workStep)
    .where(inArray(workStep.id, ids));
  const ex = new Map(extra.map((e) => [e.id, e]));
  // 앱만·관제만 표시(대표 2026-12-14, 설정 › 작업·검사 기준 › 파츠×작업): 테크베이 차만. 관제만 = 칸 구분 rsc_only(관제 따라가기가 매김)
  const ptCfg = await loadPartsTask(db);
  const wps = await listWorkplaces(db, { branchId: branchId ?? MAIN_BRANCH_ID });
  const wpName = new Map(wps.map((w) => [w.id, w.name]));
  const enders = [...new Set(extra.map((e) => e.endedBy).filter((x): x is string => !!x))];
  const names = enders.length ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, enders)) : [];
  const nm = new Map(names.map((n) => [n.id, n.name]));
  return cars.map((c) => ({
    ...c,
    cells: c.cells.map((x) => {
      const e = ex.get(x.id);
      const wp = e?.workplaceId ?? null;
      const endedBy = e?.endedBy ?? null;
      const rscOnly = !!c.rsc && e?.stat === "rsc_only";
      const mark: "app" | "rsc" | null = x.mark === "app" ? "app" : x.mark === "rsc" && ptCfg.rscOnlyMark ? "rsc" : null;
      return { ...x, workplaceId: wp, workplace: wp ? (wpName.get(wp) ?? null) : null, endedBy, endedName: endedBy ? (nm.get(endedBy) ?? null) : null, rscLocal: !!e?.rscLocal, rscOnly, mark, actualMinutes: e?.actualMinutes ?? null, stdMinutes: e?.stdMinutes ?? 0 };
    }),
  }));
}

/** '어디서 하나요?' 고를 곳: 지점의 쓰는 작업장(차례대로) */
export async function tabletPlaces(db: Db, branchId?: string | null) {
  return (await listWorkplaces(db, { branchId: branchId ?? MAIN_BRANCH_ID, activeOnly: true }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko"))
    .map((w) => ({ id: w.id, name: w.name, kind: w.kind }));
}

type Tap = { tablet: Actor; worker: Actor; woId: string; cellId: string };

async function cellOf(db: Db, woId: string, cellId: string) {
  const [c] = await db.select().from(workStep).where(and(eq(workStep.id, cellId), eq(workStep.workOrderId, woId)));
  if (!c) throw new WorkError("칸을 찾지 못했습니다(화면을 새로 보세요)");
  return c;
}

type Step = typeof workStep.$inferSelect;

/** 이 칸의 남은 앞 공정(설정 › 작업·검사 기준 › 앞 공정 기준). 같은 파츠 줄만: 같은 이름 파츠가 여럿(기타 부품 #1·#2)이면 관제 파츠 번호로 나눈다 */
export async function aheadCells(db: Db, woId: string, c: Step) {
  const cfg = (await loadPartsTask(db)).ahead;
  if (!cfg.on || !c.part) return [];
  const same = await db.select().from(workStep).where(and(eq(workStep.workOrderId, woId), eq(workStep.part, c.part)));
  const rp = await rscPartInfo(db, same, []);
  const key = rp.of(c.rscTaskId).rscPart;
  const row = key == null ? same : same.filter((x) => { const k = rp.of(x.rscTaskId).rscPart; return k == null || k === key; });
  return aheadOf(cfg, row, c);
}

/**
 * 앞 공정 대신 끝냄(대표 2026-12-14 "앞 공정이 시작되어 있으면 대신 끝내기는 할 수 있다"): 작업 중인 앞 칸을 작업 차례대로 끝낸다.
 * 역량표는 보지 않는다. 작업자 이름은 원래 사람 그대로(대신 끝냄과 같음), 관제는 잡지 않고 끝(누른 사람 계정 먼저, 안 되면 회사 계정).
 * 관제가 하나라도 거절하면 우리 앱은 아무것도 바꾸지 않는다(관제에서 이미 끝난 앞 칸은 다음 관제 읽기 때 맞춰짐)
 */
async function finishBefore(db: Db, t: Tap, cells: Step[], cfg: TabletCfg, now: Date, f?: typeof fetch) {
  if (!mayFinishFor(cfg, t.worker.roles, can(t.worker, "work.assign"))) throw new WorkError("앞 공정을 대신 끝내는 것은 설정 › 작업장 태블릿 '이어 받아 끝내기'에서 허락한 사람(과 대표)만 합니다. 앞 공정을 먼저 끝내 주세요");
  const done: string[] = [];
  for (const c of cells) {
    if (c.endedAt || !c.startedAt) continue;
    const other = !!c.assignee && c.assignee !== t.worker.id && c.process !== "parts";
    const checks = await boardChecks(db, c.process, now);
    await mustFinishable(db, t.woId, c.process, checks, now);
    await rscTap(db, cfg, t.woId, c, other ? "takeover" : "finish", t.worker.id, null, f, now, { credit: c.assignee ?? t.worker.id });
    const who = c.assignee ?? t.worker.id;
    await finishCells(db, { id: who, roles: who === t.worker.id ? t.worker.roles : await rolesOfUser(db, who) }, t.woId, c.process, [c.id], { checks, detail: {}, note: "" }, now);
    if (c.process === "parts") await markArrived(db, c.lineIds, t.worker.id, now);
    done.push(processLabel(c.process));
  }
  return done;
}

/** 상품화 완료 전 작업 중 칸 대신 끝냄(대표 2026-12-14 "상품화 완료에도 앞 공정 기준을"): 작업 지시서마다 앞 공정 대신 끝냄과 같게 */
export async function finishForComplete(db: Db, actor: Actor, cells: Step[], now = new Date(), f?: typeof fetch) {
  const cfg = await loadTablet(db);
  const done: string[] = [];
  for (const woId of [...new Set(cells.map((c) => c.workOrderId))])
    done.push(...(await finishBefore(db, { tablet: actor, worker: actor, woId, cellId: "" }, cells.filter((c) => c.workOrderId === woId), cfg, now, f)));
  return done;
}

/** 이 칸보다 작업 차례가 앞인, 아직 안 끝난 관제만 칸(같은 파츠 줄). 작업 차례대로 */
export async function rscOnlyAhead(db: Db, woId: string, c: Step) {
  if (!c.part || !(PART_TASKS as string[]).includes(c.process)) return [];
  const same = await db.select().from(workStep).where(and(eq(workStep.workOrderId, woId), eq(workStep.part, c.part)));
  const rp = await rscPartInfo(db, same, []);
  const key = rp.of(c.rscTaskId).rscPart;
  const row = key == null ? same : same.filter((x) => { const k = rp.of(x.rscTaskId).rscPart; return k == null || k === key; });
  const at = (p: string) => (PART_TASKS as string[]).indexOf(p);
  return row.filter((x) => x.id !== c.id && x.stat === "rsc_only" && !x.endedAt && at(x.process) >= 0 && at(x.process) < at(c.process)).sort((a, b) => at(a.process) - at(b.process));
}

/**
 * 관제만 칸 건너뛰고 다음 칸 시작(대표 2026-12-18 30너3763): 앞의 관제만 칸을 시작한 작업자(역량 무관)·다음 칸 시작 시각(시작=끝)·같은 장소로 채운다.
 * 관제만 칸은 실제 작업이 아니라 작업 시간 0, 평가 제외(칸 구분 관제만 그대로). 관제에는 rscTap 이 먼저 보낸 뒤 부른다
 */
export async function fillRscOnly(db: Db, cells: Step[], workerId: string, workplaceId: string | null, at: Date, note: string) {
  for (const x of cells)
    await db
      .update(workStep)
      .set({ assignee: workerId, startedAt: at, startedBy: workerId, endedAt: at, endedBy: workerId, actualMinutes: 0, ...(workplaceId && x.process !== "parts" ? { workplaceId } : {}), note: [x.note, note].filter(Boolean).join(" / ") })
      .where(eq(workStep.id, x.id));
}

/** 시작: 고른 장소를 칸에 넣고 시작(부품 칸은 장소 없이). before = 확인 창에서 '대신 끝내고 시작'을 고른 앞 칸 */
export async function tabletStart(db: Db, t: Tap & { workplaceId: string | null; before?: string[] }, now = new Date(), f?: typeof fetch) {
  await mustNotSpDone(db, t.woId);
  const c = await cellOf(db, t.woId, t.cellId);
  // 앞 공정 기준(대표 2026-12-14): 시작 전인 앞 공정이 있으면 막고, 작업 중이면 확인 창에서 '대신 끝내고 시작'을 고른 때만
  let finished: string[] = [];
  if (!c.startedAt && !c.endedAt) {
    const items = await aheadCells(db, t.woId, c);
    const blocked = items.filter((x) => x.block);
    if (blocked.length) {
      const wait = blocked.filter((x) => !x.started).map((x) => processLabel(x.cell.process));
      const busy = blocked.filter((x) => x.started).map((x) => processLabel(x.cell.process));
      throw new WorkError(`${wait.length ? `앞 공정 ${wait.join("·")}${josa(wait.join("·"), "이")} 아직 시작 전` : `앞 공정 ${busy.join("·")}${josa(busy.join("·"), "이")} 작업 중`}이라 ${processLabel(c.process)}${josa(processLabel(c.process), "을")} 시작할 수 없습니다(설정 › 작업·검사 기준 › 앞 공정 기준)`);
    }
    const ask = (await loadPartsTask(db)).ahead.started === "ask" ? items.filter((x) => x.started) : [];
    if (ask.length) {
      const want = new Set(t.before ?? []);
      if (ask.some((x) => !want.has(x.cell.id))) throw new WorkError(`앞 공정 ${ask.map((x) => processLabel(x.cell.process)).join("·")}${josa(ask.map((x) => processLabel(x.cell.process)).join("·"), "이")} 작업 중입니다. 화면을 새로 보고 다시 눌러 '대신 끝내고 시작'을 골라 주세요`);
      finished = await finishBefore(db, t, ask.map((x) => x.cell), await loadTablet(db), now, f);
    }
  }
  let place: { id: string; name: string } | undefined;
  if (t.workplaceId && c.process !== "parts" && !c.startedAt) {
    place = (await tabletPlaces(db)).find((p) => p.id === t.workplaceId);
    if (!place) throw new WorkError("고른 장소가 작업장 목록에 없습니다(설정 › 작업장)");
  }
  // 관제만 칸 건너뛰기(대표 2026-12-18): 앞의 관제만 칸을 관제에서 차례대로 먼저 끝내야 관제가 이 칸을 시작한다(관제는 파츠의 지금 작업을 시작함)
  const skip = c.startedAt || c.endedAt ? [] : await rscOnlyAhead(db, t.woId, c);
  const tcfg = await loadTablet(db);
  for (const x of skip) await rscTap(db, tcfg, t.woId, x, "takeover", t.worker.id, null, f, now, { credit: t.worker.id });
  // 테크베이 차: 관제에 먼저 보내고, 받아들였을 때만 우리 앱도(대표 2026-12-10)
  const sent = c.startedAt ? false : await rscTap(db, tcfg, t.woId, c, "start", t.worker.id, place?.name ?? null, f, now);
  if (skip.length) await fillRscOnly(db, skip, t.worker.id, place?.id ?? c.workplaceId ?? null, now, `관제만 칸 · ${processLabel(c.process)} 시작 때 함께 채움`);
  if (place) await db.update(workStep).set({ workplaceId: place.id }).where(eq(workStep.id, c.id));
  const r = await startCells(db, t.worker, t.woId, [t.cellId], now);
  await writeAudit(db, { actorId: t.tablet.id, action: "work.tablet_tap", entityType: "work_order", entityId: t.woId, after: { cell: t.cellId, what: "start", worker: t.worker.id, workplaceId: t.workplaceId, ...(finished.length ? { finishedBefore: finished } : {}), ...(skip.length ? { rscOnlyFilled: skip.map((x) => `${x.part ?? ""} ${processLabel(x.process)}`.trim()) } : {}), ...(sent ? { rsc: true } : {}) } });
  return { ...r, finished };
}

/** 끝: 자주 검사는 하나씩 체크하지 않고 모두 이상 없음으로 적는다(대표 2026-12-11) */
export async function tabletFinish(db: Db, t: Tap & { takeover?: boolean }, now = new Date(), f?: typeof fetch) {
  await mustNotSpDone(db, t.woId);
  const c = await cellOf(db, t.woId, t.cellId);
  const checks = await boardChecks(db, c.process, now);
  const cfg = await loadTablet(db);
  // 이어 받아 끝내기(대표 2026-12-11, 설정 › 작업장 태블릿): 남이 시작한 작업 중 칸. 시작 시각·시작한 사람은 그대로, 담당·끝낸 사람은 이어 받은 사람
  const from = t.takeover && c.process !== "parts" && c.startedAt && !c.endedAt && c.assignee && c.assignee !== t.worker.id ? c.assignee : null;
  if (t.takeover && !from) throw new WorkError("이어 받을 칸이 아닙니다(화면을 새로 보세요)");
  if (from && !mayTakeover(cfg, can(t.worker, "work.assign"))) throw new WorkError("남이 시작한 칸을 이어 받아 끝내는 것은 설정 › 작업장 태블릿 '이어 받아 끝내기'에서 허용한 사람만 합니다");
  // 우리 검사에 걸리면 관제에 보내기 전에 멈춤(관제만 끝나고 우리는 작업 중으로 어긋나지 않게)
  if (!c.endedAt) await mustFinishable(db, t.woId, c.process, checks, now);
  const sent = c.endedAt ? false : await rscTap(db, cfg, t.woId, c, from ? "takeover" : "finish", t.worker.id, null, f, now);
  if (from) await db.update(workStep).set({ assignee: t.worker.id }).where(eq(workStep.id, c.id));
  const r = await finishCells(db, t.worker, t.woId, c.process, [t.cellId], { checks, detail: {}, note: "" }, now);
  // 부품 칸 끝 = 부품 도착(대표 2026-12-10). 그 칸 견적 줄의 발주 줄에 도착 시각·누른 사람. 입고 검수는 사무실이 따로
  const arrived = c.process === "parts" ? await markArrived(db, c.lineIds, t.worker.id, now) : [];
  await writeAudit(db, { actorId: t.tablet.id, action: "work.tablet_tap", entityType: "work_order", entityId: t.woId, after: { cell: t.cellId, what: from ? "takeover" : "finish", worker: t.worker.id, ...(from ? { from } : {}), ...(arrived.length ? { arrived } : {}), ...(sent ? { rsc: true } : {}) } });
  return r;
}

/** 남의 작업 중 칸(대표 2026-12-12, 휴대폰 확인 창 두 단추). 설정 '이어 받아 끝내기'에서 허락된 사람만 */
async function otherNow(db: Db, t: Tap) {
  await mustNotSpDone(db, t.woId);
  const c = await cellOf(db, t.woId, t.cellId);
  if (c.process === "parts" || !c.startedAt || c.endedAt || !c.assignee || c.assignee === t.worker.id) throw new WorkError("다른 작업자가 작업 중인 칸이 아닙니다(화면을 새로 보세요)");
  const cfg = await loadTablet(db);
  return { c, cfg, from: c.assignee };
}

/** 이어서 작업: 작업자만 나로 바뀌고 시작 시각·작업 중은 그대로. 관제는 회사 계정으로 작업자 변경(대표 2026-12-14) */
export async function tabletContinue(db: Db, t: Tap, now = new Date(), f?: typeof fetch) {
  const { c, cfg, from } = await otherNow(db, t);
  if (!mayTakeover(cfg, can(t.worker, "work.assign"))) throw new WorkError("남의 작업 중 칸을 이어서 하는 것은 설정 › 작업장 태블릿 '이어 받아 끝내기'에서 허락한 사람만 합니다");
  const sent = await rscTap(db, cfg, t.woId, c, "continue", t.worker.id, null, f, now);
  await db.update(workStep).set({ assignee: t.worker.id }).where(eq(workStep.id, c.id));
  await db.update(workOrder).set({ updatedAt: now }).where(eq(workOrder.id, t.woId));
  await writeAudit(db, { actorId: t.tablet.id, action: "work.tablet_tap", entityType: "work_order", entityId: t.woId, after: { cell: t.cellId, what: "continue", worker: t.worker.id, from, ...(sent ? { rsc: true } : {}) } });
  return { label: `${c.part ?? ""} ${processLabel(c.process)}`.trim() };
}

/** 대신 끝냄: 지금 끝, 작업자(담당·끝낸 사람) 이름은 원래 사람 그대로. 누른 사람은 감사 기록에. 관제는 잡지 않고 끝, 작업자는 원래 사람. 누른 사람 관제 계정 먼저, 없거나 거절되면 회사 계정(대표 2026-12-14) */
export async function tabletFinishFor(db: Db, t: Tap, now = new Date(), f?: typeof fetch) {
  const { c, cfg, from } = await otherNow(db, t);
  // 역량표는 보지 않는다. 대표는 설정과 상관없이(대표 2026-12-14)
  if (!mayFinishFor(cfg, t.worker.roles, can(t.worker, "work.assign"))) throw new WorkError("남의 작업 중 칸을 대신 끝내는 것은 설정 › 작업장 태블릿 '이어 받아 끝내기'에서 허락한 사람(과 대표)만 합니다");
  const checks = await boardChecks(db, c.process, now);
  await mustFinishable(db, t.woId, c.process, checks, now);
  const sent = await rscTap(db, cfg, t.woId, c, "takeover", t.worker.id, null, f, now, { credit: from });
  const r = await finishCells(db, { id: from, roles: await rolesOfUser(db, from) }, t.woId, c.process, [t.cellId], { checks, detail: {}, note: "" }, now);
  await writeAudit(db, { actorId: t.tablet.id, action: "work.tablet_tap", entityType: "work_order", entityId: t.woId, after: { cell: t.cellId, what: "finish_for", worker: t.worker.id, for: from, ...(sent ? { rsc: true } : {}) } });
  return r;
}

/**
 * 대기로 되돌리기(대표 2026-12-10 "대기 = 시작도 끝도 안 누른 상태"): 시작 시각·시작한 사람·담당을 비운다.
 * 그 시작은 작업 시간에서 빠진다. 끝난 칸은 공장장이 작업 공정 화면에서 '끝 되돌리기'로
 */
export async function tabletUnstart(db: Db, t: Tap, now = new Date(), f?: typeof fetch) {
  await mustNotSpDone(db, t.woId);
  const c = await cellOf(db, t.woId, t.cellId);
  // 작업자 되돌리기 허용(설정 › 작업장 태블릿, 대표 2026-12-14). 공장장·대표는 늘
  if (!can(t.worker, "work.assign") && !(await loadTablet(db)).undoWorker) throw new WorkError("길게 눌러 되돌리기는 공장장·대표만 합니다(설정 › 작업장 태블릿). 공장장에게 부탁하세요");
  // 부품 칸은 끝(도착)도 대기로: 도착을 취소한다(대표 2026-12-10 "대기로 되돌리면 도착 취소")
  if (c.endedAt && c.process === "parts") {
    await mustBeforePass(db, t.woId);
    // 테크베이 차는 관제에 '완료 취소'를 먼저 보내고 받아들였을 때만 우리 앱도(대표 2026-12-14 길게 누르기 고침). 관제가 거절하면 그 까닭을 보여 준다
    await rscTap(db, await loadTablet(db), t.woId, c, "reopen", t.worker.id, null, f, now);
    await db.update(workStep).set({ startedAt: null, startedBy: null, assignee: null, endedAt: null, endedBy: null, actualMinutes: null, checks: [] }).where(eq(workStep.id, c.id));
    const undone = await unmarkArrived(db, c.lineIds);
    const [w] = await db.select({ docNo: workOrder.docNo }).from(workOrder).where(eq(workOrder.id, t.woId));
    await reopenWorkOrder(db, t.woId, now);
    await writeAudit(db, {
      actorId: t.worker.id,
      action: "work.unstart",
      entityType: "work_order",
      entityId: w?.docNo ?? t.woId,
      before: { cell: `${c.part ?? ""} ${processLabel(c.process)}`.trim(), startedAt: c.startedAt?.toISOString() ?? null, endedAt: c.endedAt.toISOString(), endedBy: c.endedBy },
      after: { by: "tablet", tablet: t.tablet.id, arrivedUndone: undone },
    });
    return { label: `${c.part ?? ""} ${processLabel(c.process)}`.trim() };
  }
  // 끝난 칸(부품 아님): 끝낸 작업자 본인·공장장·대표가 길게 눌러 끝 되돌리기 → 작업 중으로(대표 2026-12-13). 관제 차는 관제가 원본
  // 테크베이 차는 관제에 '완료 취소'를 먼저 보내고 받아들였을 때만 우리 앱도(대표 2026-12-14 "길게 눌러 취소가 안된다")
  if (c.endedAt) {
    await rscTap(db, await loadTablet(db), t.woId, c, "reopen", t.worker.id, null, f, now);
    const labels = await reopenCells(db, t.worker, t.woId, [c.id], now);
    return { label: labels.join(", ") };
  }
  if (!c.startedAt) throw new WorkError("시작하지 않은 칸입니다");
  const boss = can(t.worker, "work.assign");
  if (c.process !== "parts" && c.assignee && c.assignee !== t.worker.id && !boss) throw new WorkError("다른 사람이 시작한 칸은 그 사람(또는 공장장)이 되돌립니다");
  await rscTap(db, await loadTablet(db), t.woId, c, "unstart", t.worker.id, null, f, now);
  await db.update(workStep).set({ startedAt: null, startedBy: null, assignee: null }).where(eq(workStep.id, c.id));
  const [w] = await db.select({ docNo: workOrder.docNo }).from(workOrder).where(eq(workOrder.id, t.woId));
  await db.update(workOrder).set({ updatedAt: now }).where(eq(workOrder.id, t.woId));
  await writeAudit(db, {
    actorId: t.worker.id,
    action: "work.unstart",
    entityType: "work_order",
    entityId: w?.docNo ?? t.woId,
    before: { cell: `${c.part ?? ""} ${processLabel(c.process)}`.trim(), startedAt: c.startedAt.toISOString(), assignee: c.assignee },
    after: { by: "tablet", tablet: t.tablet.id },
  });
  return { label: `${c.part ?? ""} ${processLabel(c.process)}`.trim() };
}

/** 그 견적 줄들의 발주 줄(취소 안 된 발주서)에 도착 표시. 이미 도착한 줄은 그대로. 표시한 발주 줄 id */
async function markArrived(db: Db, lineIds: string[], by: string, now: Date) {
  const ids = await poLinesOf(db, lineIds);
  const todo = ids.filter((x) => !x.arrivedAt).map((x) => x.id);
  if (todo.length) await db.update(purchaseLine).set({ arrivedAt: now, arrivedBy: by }).where(inArray(purchaseLine.id, todo));
  return todo;
}
async function unmarkArrived(db: Db, lineIds: string[]) {
  const ids = (await poLinesOf(db, lineIds)).filter((x) => x.arrivedAt).map((x) => x.id);
  if (ids.length) await db.update(purchaseLine).set({ arrivedAt: null, arrivedBy: null }).where(inArray(purchaseLine.id, ids));
  return ids;
}
async function poLinesOf(db: Db, lineIds: string[]) {
  if (!lineIds.length) return [];
  return db
    .select({ id: purchaseLine.id, arrivedAt: purchaseLine.arrivedAt })
    .from(purchaseLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseLine.orderId))
    .where(and(inArray(purchaseLine.estimateLineId, lineIds), ne(purchaseOrder.status, "cancelled")));
}

/** 오늘 0시(서울) */
export function todayStart(now = new Date()) {
  return new Date(`${seoulDate(now)}T00:00:00+09:00`);
}


/** 이름 고른 뒤 PIN 묻기(설정): 그 작업자의 잠금 PIN 이 맞나. PIN 을 정해 두지 않은 사람은 고를 수 없다 */
export async function workerPinOk(db: Db, userId: string, pin: string) {
  const { verifySecret } = await import("@/modules/auth/crypto");
  const [u] = await db.select({ pin: appUser.lockPinHash }).from(appUser).where(eq(appUser.id, userId));
  if (!u?.pin) throw new UserError("이 작업자는 잠금 PIN 이 없습니다. 내 계정 › 앱 설정에서 PIN 을 먼저 정하세요");
  return /^\d{4,6}$/.test(pin.trim()) && verifySecret(pin.trim(), u.pin);
}

/**
 * 발주서를 보내면 그 부품 칸 시작(대표 2026-12-10 "발주서 보내면 시작"). 발주 줄의 견적 줄이 걸린 부품 칸 중 아직 시작 안 한 칸.
 * 작업장 태블릿이 켜져 있고 설정 '발주서 보내면 부품 칸 시작'이 켜져 있을 때만. 담당은 비워 둔다(도착은 누구나 끝)
 */
export async function startPartsOnSend(db: Db, poId: string, actor: Actor, now = new Date()) {
  const cfg = await loadTablet(db);
  if (!cfg.on || !cfg.partsOnSend) return 0;
  const { purchaseLine, purchaseOrder, repairOrder } = await import("@/db/schema");
  const [po] = await db.select({ roId: purchaseOrder.repairOrderId, docNo: purchaseOrder.docNo }).from(purchaseOrder).where(eq(purchaseOrder.id, poId));
  if (!po?.roId) return 0;
  const lines = (await db.select({ e: purchaseLine.estimateLineId }).from(purchaseLine).where(eq(purchaseLine.orderId, poId))).map((r) => r.e).filter((x): x is string => !!x);
  if (!lines.length) return 0;
  const set = new Set(lines);
  const cells = await db
    .select({ id: workStep.id, woId: workStep.workOrderId, lineIds: workStep.lineIds })
    .from(workStep)
    .innerJoin(workOrder, eq(workOrder.id, workStep.workOrderId))
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .where(and(eq(repairOrder.id, po.roId), eq(workStep.process, "parts"), isNull(workStep.startedAt), isNull(workStep.endedAt)));
  const hit = cells.filter((c) => c.lineIds.some((l) => set.has(l)));
  for (const c of hit) {
    await db.update(workStep).set({ startedAt: now, startedBy: actor.id }).where(eq(workStep.id, c.id));
    await writeAudit(db, { actorId: actor.id, action: "work.parts_ordered", entityType: "work_order", entityId: c.woId, after: { cell: c.id, po: po.docNo } });
  }
  return hit.length;
}
