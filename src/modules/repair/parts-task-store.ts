// 파츠×작업 짝 설정·학습(app_config 'work.parts_task', 대표 2026-12-05).
// 학습: 관제 기록(rsc_log)이 있는 테크베이 수리 건마다 승인 견적 줄(열쇠·종류)과 관제 파츠별 작업을 모아 learn() 한다.
// 매일 새벽(미니 PC 1분 보고)과 설정 화면 '지금 학습' 단추로. 대표가 고친 짝은 학습보다 먼저 쓴다.
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Db } from "@/db/client";
import { appConfig, auditLog, estimate, estimateLine, repairOrder, roDamage, rscLog, vehicle, workOrder, workStep } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { ROLES, type Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { notifyRole } from "@/modules/platform/notify";
import { UserError } from "@/modules/platform/errors";
import { DEFAULT_SHEET_ONLY, DEFAULT_AHEAD, DEFAULT_BODY_AUTO, type BodyAutoCfg, isBodyPart, type AheadCfg, CELL_CHECK_EVERY, DEFAULT_CELL_CHECK, type CellCheckCfg, DEFAULT_CELL_STATS, DEFAULT_JAM, type JamCfg, type CellStatCfg, cellStat, planCells, type PlanCell, type RscPartRef, type LineKind, DEFAULT_PARTS_TASK, DEFAULT_WORK_HOURS, EMPTY_LEARNED, learn, lineKey, cleanSmall, cellKey, namedLines, partOf, rscProc, rscNameOfProc, PART_TASKS, RSC_PARTS, type LearnSample, type PartsTaskCfg, type WorkHours } from "./parts-task";
import { processLabel, workKind, type Process } from "./work-rules";
import { followedRoIds } from "@/modules/partner/rsc-follow-state";

/** 탈부착으로 볼 수 있는 견적 줄 종류(설정 고르기) */
export const DETACH_KIND_CHOICES = ["detach", "part"] as const satisfies readonly LineKind[];

const KEY = "work.parts_task";
type Actor = { id: string; roles: readonly Role[] };

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function normHours(raw: unknown): WorkHours {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (v: unknown, def: string) => (typeof v === "string" && TIME.test(v) ? v : def);
  // 휴게 칸은 빈 값(없음)도 받는다. 예전 저장 값에 없던 칸(오전·오후·저녁)은 처음 값
  const opt = (k: keyof WorkHours) => (typeof d[k] === "string" && (d[k] === "" || TIME.test(d[k] as string)) ? (d[k] as string) : (DEFAULT_WORK_HOURS[k] as string));
  return {
    on: d.on === undefined ? DEFAULT_WORK_HOURS.on : d.on !== false,
    start: t(d.start, DEFAULT_WORK_HOURS.start),
    end: t(d.end, DEFAULT_WORK_HOURS.end),
    breakStart: opt("breakStart"),
    breakEnd: opt("breakEnd"),
    amStart: opt("amStart"),
    amEnd: opt("amEnd"),
    pmStart: opt("pmStart"),
    pmEnd: opt("pmEnd"),
    dinnerStart: opt("dinnerStart"),
    dinnerEnd: opt("dinnerEnd"),
    holidayWork: d.holidayWork === "approved" ? "approved" : "schedule",
    // 2026-12-21 전에 저장된 'overtime'은 그때의 처음 값이라 새 처음 값 '기본급 포함'으로 읽는다(대표 결정). 그 뒤 고른 값은 offDayPayV 2
    offDayPay: d.offDayPay === "holiday" ? "holiday" : d.offDayPay === "overtime" && d.offDayPayV === 2 ? "overtime" : "base",
    offDayPayV: 2,
    otOrderFull: d.otOrderFull !== false,
  };
}

export function normCellCheck(raw: unknown): CellCheckCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const every = Number(d.everyMin);
  return {
    band: d.band !== false,
    notify: Array.isArray(d.notify) ? (ROLES as readonly string[]).filter((r) => r !== "tablet" && (d.notify as unknown[]).includes(r)) : [...DEFAULT_CELL_CHECK.notify],
    everyMin: (CELL_CHECK_EVERY as readonly number[]).includes(every) ? every : DEFAULT_CELL_CHECK.everyMin,
    missing: d.missing !== false,
    extra: d.extra !== false,
    startedExtra: d.startedExtra !== false,
    keep: Array.isArray(d.keep) ? [...new Set((d.keep as unknown[]).map((x) => String(x).replace(/\s+/g, "")).filter(Boolean))] : [],
  };
}

function normJam(raw: unknown): JamCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const warnMin = num(d.warnMin, DEFAULT_JAM.warnMin, 10, 2880);
  return {
    on: d.on === undefined ? DEFAULT_JAM.on : d.on !== false,
    warnMin,
    jamMin: Math.max(warnMin, num(d.jamMin, DEFAULT_JAM.jamMin, 10, 4320)),
    warnCells: num(d.warnCells, DEFAULT_JAM.warnCells, 0, 99),
    jamCells: num(d.jamCells, DEFAULT_JAM.jamCells, 0, 99),
  };
}

export function normAhead(raw: unknown): AheadCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (d.need && typeof d.need === "object" ? d.need : null) as Record<string, unknown> | null;
  const need: Record<string, Process[]> = {};
  for (const p of PART_TASKS) {
    const v = n?.[p];
    // 자기보다 뒤 공정은 앞 공정이 될 수 없다(차례가 꼬이면 아무것도 시작 못 함)
    need[p] = Array.isArray(v) ? PART_TASKS.filter((x) => v.includes(x) && PART_TASKS.indexOf(x) < PART_TASKS.indexOf(p)) : [...(DEFAULT_AHEAD.need[p] ?? [])];
  }
  return {
    on: d.on === undefined ? DEFAULT_AHEAD.on : d.on !== false,
    need,
    unstarted: d.unstarted === "warn" ? "warn" : "block",
    started: d.started === "block" || d.started === "warn" ? d.started : "ask",
    bodyDetach: d.bodyDetach === true,
  };
}

function normBodyAuto(raw: unknown): BodyAutoCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { on: d.on === undefined ? DEFAULT_BODY_AUTO.on : d.on !== false, send: d.send === undefined ? DEFAULT_BODY_AUTO.send : d.send !== false };
}

export function normPartsTask(raw: unknown): PartsTaskCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const parts: Record<string, string> = {};
  for (const [k, v] of Object.entries((d.parts ?? {}) as Record<string, unknown>)) if (typeof v === "string" && v.trim()) parts[k.slice(0, 60)] = v.trim().slice(0, 20);
  const tasks: Record<string, Process[]> = {};
  for (const [k, v] of Object.entries((d.tasks ?? {}) as Record<string, unknown>)) if (Array.isArray(v)) tasks[k.slice(0, 60)] = PART_TASKS.filter((p) => v.includes(p));
  const l = (d.learned ?? null) as PartsTaskCfg["learned"] | null;
  return {
    parts,
    tasks,
    learned: l && typeof l === "object" && l.parts && l.tasks ? { parts: l.parts, tasks: l.tasks, at: l.at ?? null, cars: l.cars ?? 0 } : EMPTY_LEARNED,
    minSamples: num(d.minSamples, DEFAULT_PARTS_TASK.minSamples, 1, 50),
    taskShare: num(d.taskShare, DEFAULT_PARTS_TASK.taskShare, 10, 100),
    claimAlertHours: num(d.claimAlertHours, DEFAULT_PARTS_TASK.claimAlertHours, 0, 72),
    hours: normHours(d.hours),
    allDetach: d.allDetach !== false,
    exPaintOnly: d.exPaintOnly !== false,
    sheetOnly: Array.isArray(d.sheetOnly) ? [...new Set((d.sheetOnly as unknown[]).map((w) => String(w).replace(/\s+/g, "").slice(0, 20)).filter(Boolean))].slice(0, 30) : [...DEFAULT_SHEET_ONLY],
    ownParts: d.ownParts !== false,
    notBumper: Array.isArray(d.notBumper) ? [...new Set((d.notBumper as unknown[]).map((w) => String(w).replace(/\s+/g, "").slice(0, 20)).filter(Boolean))].slice(0, 30) : [...DEFAULT_PARTS_TASK.notBumper],
    detachKinds: Array.isArray(d.detachKinds) ? DETACH_KIND_CHOICES.filter((k) => (d.detachKinds as unknown[]).includes(k)) : [...DEFAULT_PARTS_TASK.detachKinds],
    jam: normJam(d.jam),
    small: cleanSmall(d.small),
    ahead: normAhead(d.ahead),
    appOnly: d.appOnly !== false,
    rscOnlyMark: d.rscOnlyMark !== false,
    panelBody: d.panelBody !== false,
    useLearned: d.useLearned === true,
    cellCheck: normCellCheck(d.cellCheck),
    bodyAuto: normBodyAuto(d.bodyAuto),
    stats: { ...DEFAULT_CELL_STATS, ...Object.fromEntries(Object.entries((d.stats ?? {}) as Record<string, unknown>).filter(([k, v]) => k in DEFAULT_CELL_STATS && typeof v === "boolean")) },
  };
}

export async function loadPartsTask(db: Db): Promise<PartsTaskCfg> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return normPartsTask(c?.data);
}

async function put(db: Db, next: PartsTaskCfg, actorId: string | null, now: Date) {
  await db.insert(appConfig).values({ key: KEY, data: next, updatedBy: actorId, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actorId, updatedAt: now } });
}

const mustEdit = (a: Actor) => {
  if (!can(a, "settings.edit")) throw new UserError("파츠×작업 짝은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

/** 대표가 고친 짝·기준 저장. 빈 값 = 학습(또는 이름 규칙)으로 */
export async function savePartsTask(db: Db, actor: Actor, input: { parts: Record<string, string>; tasks: Record<string, string[]>; minSamples: number; taskShare: number; claimAlertHours: number; hours?: WorkHours; allDetach?: boolean; exPaintOnly?: boolean; sheetOnly?: string[]; ownParts?: boolean; notBumper?: string[]; stats?: CellStatCfg; detachKinds?: LineKind[]; jam?: JamCfg; small?: Record<string, string[]>; ahead?: AheadCfg; appOnly?: boolean; rscOnlyMark?: boolean; panelBody?: boolean; useLearned?: boolean; cellCheck?: CellCheckCfg; bodyAuto?: BodyAutoCfg }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadPartsTask(db);
  const parts = Object.fromEntries(Object.entries(input.parts).filter(([, v]) => v && (RSC_PARTS as readonly string[]).includes(v)));
  const tasks = Object.fromEntries(Object.entries(input.tasks).map(([k, v]) => [k, PART_TASKS.filter((p) => v.includes(p))] as const).filter(([, v]) => v.length));
  const hours = input.hours ?? cur.hours;
  if (hours.on) {
    if (hours.end <= hours.start) throw new UserError("업무 시간을 확인해 주세요(끝이 시작보다 뒤)");
    // 휴게: 시작·끝을 둘 다 적거나 둘 다 비움, 끝이 시작보다 뒤. 점심·오전·오후는 업무 시간 안, 저녁은 업무 끝 뒤(연장근로 때만 빠짐)
    const pairs: [string, string | undefined, string | undefined, "in" | "after"][] = [
      ["점심", hours.breakStart, hours.breakEnd, "in"],
      ["오전 휴게", hours.amStart, hours.amEnd, "in"],
      ["오후 휴게", hours.pmStart, hours.pmEnd, "in"],
      ["저녁", hours.dinnerStart, hours.dinnerEnd, "after"],
    ];
    for (const [name, a, b, where] of pairs) {
      if (!a && !b) continue;
      if (!a || !b || b <= a) throw new UserError(`${name} 시간을 확인해 주세요(시작·끝을 둘 다, 끝이 시작보다 뒤)`);
      if (where === "in" && (a < hours.start || b > hours.end)) throw new UserError(`${name}은 업무 시간(${hours.start}~${hours.end}) 안이어야 합니다`);
      if (where === "after" && a < hours.end) throw new UserError(`저녁은 업무 끝(${hours.end}) 뒤여야 합니다(연장근로 때만 뺌)`);
    }
  }
  const next = normPartsTask({ ...cur, parts, tasks, minSamples: input.minSamples, taskShare: input.taskShare, claimAlertHours: input.claimAlertHours, hours, allDetach: input.allDetach ?? cur.allDetach, exPaintOnly: input.exPaintOnly ?? cur.exPaintOnly, sheetOnly: input.sheetOnly ?? cur.sheetOnly, ownParts: input.ownParts ?? cur.ownParts, notBumper: input.notBumper ?? cur.notBumper, stats: input.stats ?? cur.stats, detachKinds: input.detachKinds ?? cur.detachKinds, jam: input.jam ?? cur.jam, small: input.small ?? cur.small, ahead: input.ahead ?? cur.ahead, appOnly: input.appOnly ?? cur.appOnly, rscOnlyMark: input.rscOnlyMark ?? cur.rscOnlyMark, panelBody: input.panelBody ?? cur.panelBody, useLearned: input.useLearned ?? cur.useLearned, cellCheck: input.cellCheck ?? cur.cellCheck, bodyAuto: input.bodyAuto ?? cur.bodyAuto });
  await put(db, next, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: "work.parts_task", entityType: "app_config", entityId: KEY, before: { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, hours: cur.hours, allDetach: cur.allDetach, exPaintOnly: cur.exPaintOnly, sheetOnly: cur.sheetOnly, ownParts: cur.ownParts, notBumper: cur.notBumper, stats: cur.stats, detachKinds: cur.detachKinds, jam: cur.jam, small: cur.small, ahead: cur.ahead, appOnly: cur.appOnly, rscOnlyMark: cur.rscOnlyMark, panelBody: cur.panelBody, useLearned: cur.useLearned, cellCheck: cur.cellCheck, bodyAuto: cur.bodyAuto }, after: { parts: next.parts, tasks: next.tasks, minSamples: next.minSamples, taskShare: next.taskShare, claimAlertHours: next.claimAlertHours, hours: next.hours, allDetach: next.allDetach, exPaintOnly: next.exPaintOnly, sheetOnly: next.sheetOnly, ownParts: next.ownParts, notBumper: next.notBumper, stats: next.stats, detachKinds: next.detachKinds, jam: next.jam, small: next.small, ahead: next.ahead, appOnly: next.appOnly, rscOnlyMark: next.rscOnlyMark, panelBody: next.panelBody, useLearned: next.useLearned, cellCheck: next.cellCheck, bodyAuto: next.bodyAuto } });
  const rulesOf = (c: PartsTaskCfg) => JSON.stringify([c.parts, c.tasks, c.panelBody, c.useLearned, c.small, c.allDetach, c.exPaintOnly, c.sheetOnly, c.ownParts, c.notBumper, c.useLearned ? c.learned : null, c.minSamples]);
  // 통계·평가 구분·칸 규칙을 바꾸면 지난 칸에도 바로 반영(보고서가 같은 기준으로 다시 셈)
  if (JSON.stringify(cur.stats) !== JSON.stringify(next.stats) || rulesOf(cur) !== rulesOf(next) || cur.bodyAuto.on !== next.bodyAuto.on)
    for (const w of await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.mode, "parts"))) await refreshCellStats(db, w.id, next);
  // 업무 시간·휴게가 바뀌면 끝난 공정 칸 작업 시간을 새 기준으로 다시 잰다(대표 2026-12-18 "작업시간 계산은 모두 이것과 연동")
  if (JSON.stringify(cur.hours) !== JSON.stringify(next.hours)) await import("./cell-recalc").then((m) => m.recalcAll(db, { id: actor.id, roles: [...actor.roles] }, now));
  // 칸 만드는 규칙이 바뀌면 진행 중인 테크베이 차의 시작 전 칸을 저절로 다시 맞춘다(대표 2026-12-14). 시작한 칸은 그대로
  if (rulesOf(cur) !== rulesOf(next)) return realignCells(db, actor.id, now);
  return null;
}

/** 공정 칸 확인 문구(대표 2026-12-16 "'규칙'이라 하면 헷갈린다, 까닭을 정확히"). 띠·알림·설정 화면이 같이 쓴다 */
export const CHECK_TEXT = {
  missing: "견적엔 있는데 칸이 없음",
  extra: { estimate: "견적 변경으로 빠진 작업(시작 전)", rule: "설정 기준 변경으로 빠진 작업(시작 전)" },
  started: { estimate: "견적 변경으로 빠진 작업인데 시작한 칸", rule: "설정 기준 변경으로 빠진 작업인데 시작한 칸" },
} as const;
export type CellCheck = {
  woId: string;
  docNo: string;
  plate: string | null;
  roId: string;
  issues: string[];
  /** '다시 맞추기'로 정리되는 것이 있는 차(빠진 칸·시작 전 규칙에 없는 칸). 시작한 칸만 걸린 차는 false(대표 2026-12-16 "다시 맞춰지지도 않는데 다시 맞추기 나오면 잘못") */
  fixable: boolean;
  /** 규칙에 없는데 시작한 칸: 띠의 차 줄에서 '실제로 함(견적에 줄)·안 함(칸 지움)'으로 정리 */
  started: { id: string; label: string; why: StaleCell["why"] }[];
};
/**
 * 칸 스스로 점검(대표 2026-12-14 "매번 수정과 업데이트를 반복할 수 없다"): 진행 중인 테크베이 차마다
 * 지금 규칙으로 생겨야 하는데 없는 칸, 규칙에 없는 앱만 칸(견적에 없는 파츠 등)을 찾는다. 무엇을 볼지는 설정 › 파츠×작업 '공정 칸 확인'.
 * 관제만 칸은 보지 않는다(대표 2026-12-15: 관제만은 규칙대로 나뉜 칸이라 확인할 것이 아님)
 */
export async function cellChecks(db: Db, now = new Date(), cfg?: CellCheckCfg): Promise<CellCheck[]> {
  cfg ??= (await loadPartsTask(db)).cellCheck;
  if (!cfg.missing && !cfg.extra && !cfg.startedExtra) return [];
  const cars = await missingRuleCells(db, now);
  const name = (x: { part: string; process: string }) => `${x.part} ${processLabel(x.process as Process)}`;
  const byWhy = (xs: StaleCell[], text: Record<StaleCell["why"], string>) =>
    (["estimate", "rule"] as const).flatMap((w) => {
      const ys = xs.filter((x) => x.why === w);
      return ys.length ? [`${text[w]}: ${ys.map(name).join(", ")}`] : [];
    });
  return cars
    .map((c) => ({
      woId: c.woId,
      docNo: c.docNo,
      plate: c.plate,
      roId: c.roId,
      fixable: (cfg.missing && c.cells.length > 0) || (cfg.extra && c.extra.length > 0),
      started: cfg.startedExtra ? c.startedExtra.map((x) => ({ id: x.id, label: name(x), why: x.why })) : [],
      issues: [
        ...(cfg.missing && c.cells.length ? [`${CHECK_TEXT.missing}: ${c.cells.map(name).join(", ")}`] : []),
        ...(cfg.extra ? byWhy(c.extra, CHECK_TEXT.extra) : []),
        ...(cfg.startedExtra ? byWhy(c.startedExtra, CHECK_TEXT.started) : []),
      ],
    }))
    .filter((c) => c.issues.length);
}

/** 정한 간격마다 정한 역할에게 알림(같은 내용은 한 번만, 설정 › 파츠×작업 '공정 칸 확인') */
export async function cellCheckTick(db: Db, now = new Date()) {
  const cfg = (await loadPartsTask(db)).cellCheck;
  if ((now.getUTCHours() * 60 + now.getUTCMinutes()) % cfg.everyMin !== 5 % cfg.everyMin) return 0;
  await dropEstimateGoneCells(db, now);
  if (!cfg.notify.length) return 0;
  const list = await cellChecks(db, now, cfg);
  for (const c of list) {
    const sig = createHash("sha1").update(c.issues.join("|")).digest("hex").slice(0, 10);
    for (const role of cfg.notify) await notifyRole(db, role as Role, `${c.plate ?? c.docNo} 공정 칸 확인 필요 — ${c.issues.join(" / ")}`.slice(0, 300), `cell-check-${c.woId}-${sig}`, `/work/${c.woId}`);
  }
  return list.length;
}

/**
 * 견적에서 빠진 앱에만 칸 지우기(대표 2026-12-24 "견적에서 빠졌으면 시작을 했더라도 지워야지, 앱에만 해당되고 관제에 있으면 그대로"):
 * 칸의 견적 줄이 지금 승인 견적에 하나도 없는 앱에만 칸(관제 칸 아님)은 시작·끝났어도 지운다. 변경 견적 승인 때(rebaseWorkOrder)도 지우고,
 * 그 전에 남은 칸은 공정 칸 확인 간격마다 여기서 지운다. 사진이 붙은 칸은 사진을 잃지 않게 남긴다(띠에서 정리). 지운 칸 기록은 감사 기록에
 */
export async function dropEstimateGoneCells(db: Db, now = new Date()) {
  let n = 0;
  for (const c of await missingRuleCells(db, now)) {
    const ids = c.startedExtra.filter((x) => x.why === "estimate").map((x) => x.id);
    if (!ids.length) continue;
    const rows = await db.select().from(workStep).where(and(inArray(workStep.id, ids), eq(workStep.workOrderId, c.woId), eq(workStep.rscLocal, true), isNull(workStep.rscTaskId)));
    const gone = rows.filter((s) => !s.photos.length);
    if (!gone.length) continue;
    await db.delete(workStep).where(inArray(workStep.id, gone.map((s) => s.id)));
    n += gone.length;
    await writeAudit(db, {
      actorId: null,
      action: "work.drop_estimate_gone",
      entityType: "work_order",
      entityId: c.docNo,
      before: { cells: gone.map((s) => ({ cell: `${s.part ?? ""} ${processLabel(s.process as Process)}`.trim(), startedAt: s.startedAt?.toISOString() ?? null, startedBy: s.startedBy, endedAt: s.endedAt?.toISOString() ?? null, endedBy: s.endedBy, actualMinutes: s.actualMinutes })) },
      after: { reason: "견적에서 빠진 앱에만 칸" },
    });
    await refreshCellStats(db, c.woId);
  }
  return n;
}

/** 승인 견적 줄의 열쇠 만들기(손상 부위 id 불러옴) */
export async function lineKeys(db: Db, lines: { id: string; damageId: string | null; name: string }[], small?: Record<string, string[]>) {
  small ??= (await loadPartsTask(db)).small;
  const ids = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
  const dm = ids.length ? await db.select({ id: roDamage.id, part: roDamage.part }).from(roDamage).where(inArray(roDamage.id, ids)) : [];
  const partOf = new Map(dm.map((d) => [d.id, d.part]));
  return new Map(lines.map((l) => [l.id, lineKey(l, l.damageId ? partOf.get(l.damageId) : null, small)]));
}

/** 학습 표본: 관제 기록이 있는 테크베이 수리 건 */
export async function learnSamples(db: Db): Promise<LearnSample[]> {
  const logs = await db
    .select({ ro: rscLog.repairOrderId, part: rscLog.partName, task: rscLog.task })
    .from(rscLog)
    .where(and(eq(rscLog.kind, "task"), isNotNull(rscLog.repairOrderId), isNotNull(rscLog.partName), isNotNull(rscLog.task)));
  const byRo = new Map<string, Map<string, Set<string>>>();
  for (const l of logs) {
    const m = byRo.get(l.ro!) ?? new Map<string, Set<string>>();
    m.set(l.part!, (m.get(l.part!) ?? new Set()).add(l.task!));
    byRo.set(l.ro!, m);
  }
  const out: LearnSample[] = [];
  // 관제 작업 이름은 설정 대응표로 파츠×작업이 아는 이름으로 맞춘다(대표 2026-12-09)
  const { followOpts } = await import("@/modules/partner/rsc-follow-state");
  const map = (await followOpts(db)).map;
  const canon = (n: string) => {
    const p = rscProc(n, map);
    return (p && rscNameOfProc(p)) || n;
  };
  for (const [ro, parts] of byRo) {
    const [e] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, ro), inArray(estimate.status, ["accepted", "partial"]))).orderBy(desc(estimate.rev)).limit(1);
    if (!e) continue;
    const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true)));
    if (!lines.length) continue;
    const keys = await lineKeys(db, lines);
    out.push({ lines: lines.map((l) => ({ key: keys.get(l.id)!, kind: workKind(l) })), rsc: [...parts].map(([part, tasks]) => ({ part, tasks: [...new Set([...tasks].map(canon))] })) });
  }
  return out;
}

/** 지금 학습(설정 단추·매일 새벽). 표본 수를 돌려준다 */
export async function learnNow(db: Db, actor: Actor | null, now = new Date()) {
  if (actor) mustEdit(actor);
  const cur = await loadPartsTask(db);
  const samples = await learnSamples(db);
  const learned = learn(samples, cur.taskShare, 60, now);
  await put(db, { ...cur, learned }, actor?.id ?? null, now);
  await writeAudit(db, { actorId: actor?.id ?? null, action: "work.parts_learn", entityType: "app_config", entityId: KEY, after: { cars: learned.cars, parts: Object.keys(learned.parts).length, tasks: Object.keys(learned.tasks).length } });
  return learned.cars;
}

/** 미니 PC 1분 보고: 매일 새벽 3시 10분(서울)에 한 번 */
export async function partsLearnTick(db: Db, now = new Date()) {
  if (now.getUTCHours() !== 18 || now.getUTCMinutes() !== 10) return;
  await learnNow(db, null, now).catch(() => {});
}

/** 칸 계획 한 대: 우리 규칙 칸(관제 파츠별), 관제 작업 번호 → 관제 파츠 번호 */
export type WoPlan = { cells: PlanCell[]; partOfTask: Map<number, number> };
/**
 * 작업 지시서 하나의 칸 계획(대표 2026-12-19 공정 칸 규칙): 지시서 견적의 승인 줄 + 관제 파츠(관제 칸이 있으면)로 planCells.
 * 관제 파츠는 지금 칸의 관제 작업 번호 → 관제 기록(rsc_log)의 파츠 번호, 이름은 칸 이름. rscParts 를 주면 그것을 쓴다(관제 읽을 때).
 * 견적이 없으면 null(판단 안 함)
 */
export async function woPlan(db: Db, wo: { id: string; ro: string; est?: string | null }, cfg: PartsTaskCfg, steps?: { rscTaskId: number | null; part: string | null; process?: string }[], rscParts?: { id: number; name: string; procs?: string[] }[], taskParts?: Map<number, number>): Promise<WoPlan | null> {
  let est = wo.est;
  if (est === undefined) est = (await db.select({ est: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, wo.id)))[0]?.est ?? null;
  if (!est) return null;
  // 지금 칸 그대로 둘 차(설정 › 파츠×작업 › 공정 칸 확인): 계획 없음 = 칸을 만들거나 지우지 않음
  if (cfg.cellCheck.keep.length) {
    const [v] = await db.select({ plate: vehicle.plateNo }).from(workOrder).innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId)).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(eq(workOrder.id, wo.id));
    if (v?.plate && cfg.cellCheck.keep.includes(v.plate.replace(/\s+/g, ""))) return null;
  }
  const lines = (await db.select().from(estimateLine).where(eq(estimateLine.estimateId, est)).orderBy(asc(estimateLine.seq))).filter((l) => l.approved !== false);
  if (!lines.length) return null;
  const keys = await lineKeys(db, lines, cfg.small);
  steps ??= await db.select({ rscTaskId: workStep.rscTaskId, part: workStep.part, process: workStep.process }).from(workStep).where(eq(workStep.workOrderId, wo.id));
  const { rscPartInfo, rscPartLines } = await import("./rsc-part-tags");
  const { partOf } = await rscPartInfo(db, steps.map((s) => ({ rscTaskId: s.rscTaskId })), []);
  // 방금 읽은 관제 작업 → 관제 파츠(관제 기록은 작업 이벤트가 있어야 생겨, 아직 아무도 안 잡은 작업은 없을 수 있음)
  if (taskParts) for (const [t, p] of taskParts) partOf.set(t, p);
  let parts = rscParts;
  if (!parts) {
    const m = new Map<number, string>();
    for (const s of steps) if (s.rscTaskId != null && partOf.has(s.rscTaskId) && s.part && !m.has(partOf.get(s.rscTaskId)!)) m.set(partOf.get(s.rscTaskId)!, s.part);
    parts = [...m].map(([id, name]) => ({ id, name }));
  }
  // 요청 줄은 계획하는 그 견적에서 찾는다(변경 견적 잇기 때 지시서는 아직 옛 견적, 대표 2026-12-25 335부1065 부품 칸이 앞범퍼로 감)
  const byPart = await rscPartLines(db, wo.id, wo.ro, parts.map((p) => p.id), est);
  // 관제 파츠마다 있는 작업(관제 읽을 때 주면 그것, 아니면 지금 관제 칸)
  const procsOf = (id: number) => [...new Set(steps!.filter((s) => s.rscTaskId != null && partOf.get(s.rscTaskId) === id && s.process).map((s) => s.process!))];
  const refs: RscPartRef[] = parts.map((p) => ({ id: p.id, name: p.name, lineIds: byPart.get(p.id) ?? [], procs: p.procs ?? procsOf(p.id) }));
  return { cells: planCells(lines.map((l) => ({ ...l, key: keys.get(l.id) ?? "-" })), cfg, refs), partOfTask: partOf };
}
/** 관제 칸 하나가 우리 규칙에서 갖는 작업들(그 관제 파츠의 계획 칸). 파츠 번호를 모르면 같은 이름 파츠들 */
export function wantOf(plan: WoPlan, c: { rscTaskId: number | null; part: string | null }): Set<string> {
  const pid = c.rscTaskId != null ? plan.partOfTask.get(c.rscTaskId) : undefined;
  const mine = pid != null ? plan.cells.filter((x) => x.rscPart === pid) : plan.cells.filter((x) => x.part && cellKey(x.part, "") === cellKey(c.part, ""));
  return new Set(mine.map((x) => x.process));
}
/**
 * 계획 칸을 지금 칸에 맞대기: 관제 파츠 칸은 그 관제 파츠의 관제 칸(같은 작업) 또는 같은 이름·작업의 앱 칸, 우리 파츠 칸은 같은 이름·작업의 앱 칸.
 * missing = 지금 없는 계획 칸, stale = 계획에 없는 앱만 칸, app = 관제 칸이 아닌 계획 칸 열쇠(앱에만으로 둘 칸)
 */
type PlanStep = { id: string; part: string | null; process: string; rscTaskId: number | null; rscLocal?: boolean; lineIds?: string[]; startedAt?: Date | null; endedAt?: Date | null };
/**
 * 계획 칸마다 맡을 지금 칸(없으면 null). 공정 칸 확인·관제 맞추기·변경 견적 잇기가 같은 짝짓기를 쓴다(대표 2026-12-22 07구0708
 * "이어 붙이려면 근거가 있어야": 잇기가 이름만 보고 앰블럼 줄을 다른 기타 부품(클래딩) 관제 칸에 붙였다).
 * 관제 파츠 칸은 그 관제 파츠의 관제 칸(같은 작업) 또는 같은 이름·작업의 앱 칸, 우리 파츠 칸은 같은 이름·작업의 앱 칸
 */
export function pairPlan<S extends PlanStep>(plan: WoPlan, steps: S[]) {
  const used = new Set<string>();
  const pairs: { cell: PlanCell; step: S | null; rsc: boolean }[] = [];
  const ordered = [...plan.cells.filter((c) => c.rscPart != null), ...plan.cells.filter((c) => c.rscPart == null)];
  for (const c of ordered) {
    if (!c.part) continue;
    const byRsc = c.rscPart != null ? steps.find((s) => !used.has(s.id) && s.rscTaskId != null && plan.partOfTask.get(s.rscTaskId) === c.rscPart && s.process === c.process) : undefined;
    // 같은 이름 우리 파츠가 여럿이면(같은 진단의 다른 부품, 대표 2026-12-24) 견적 줄이 겹치는 칸 먼저
    const own = (x: S) => !used.has(x.id) && x.rscTaskId == null && x.process === c.process && cellKey(x.part, "") === cellKey(c.part, "");
    const s = byRsc ?? steps.find((x) => own(x) && (x.lineIds ?? []).some((id) => c.lineIds.includes(id))) ?? steps.find(own);
    if (s) used.add(s.id);
    pairs.push({ cell: c, step: s ?? null, rsc: !!byRsc });
  }
  // 규칙이 바뀌어 다른 파츠로 간 칸: 같은 견적 줄·같은 작업을 이미 시작·끝낸 앱만 칸이 있으면 그 칸이 그 일(같은 일을 두 번 만들지 않음)
  for (const p of pairs.filter((x) => !x.step)) {
    const s = steps.find((x) => !used.has(x.id) && x.rscLocal && x.rscTaskId == null && (x.startedAt || x.endedAt) && x.process === p.cell.process && (x.lineIds ?? []).some((id) => p.cell.lineIds.includes(id)));
    if (s) { used.add(s.id); p.step = s; }
  }
  return { pairs, used };
}
export function matchPlan<S extends PlanStep>(plan: WoPlan, steps: S[]) {
  const { pairs, used } = pairPlan(plan, steps);
  const missing = pairs.filter((p) => !p.step).map((p) => p.cell);
  const app = new Set(pairs.filter((p) => !p.rsc).map((p) => cellKey(p.cell.part, p.cell.process)));
  const stale = steps.filter((s) => s.rscLocal && s.part && !used.has(s.id));
  return { missing, stale, app };
}

/**
 * 칸마다 저장된 통계·평가 구분(stat·판 수)과 지금 규칙으로 다시 정한 값이 다른 칸(refreshCellStats 가 고칠 칸). 바꾸지 않는다.
 * 약속 점검(대표 2026-12-25)이 '규칙이 바뀌었는데 다시 매기지 않은 칸'을 찾을 때도 쓴다
 */
export async function cellStatDiffs(db: Db, woId: string, cfg?: PartsTaskCfg) {
  const steps = await db.select({ id: workStep.id, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds, rscTaskId: workStep.rscTaskId, statFixed: workStep.statFixed, stat: workStep.stat, panels: workStep.panels, startedAt: workStep.startedAt }).from(workStep).where(eq(workStep.workOrderId, woId));
  if (!steps.some((s) => s.part)) return [];
  const ids = [...new Set(steps.flatMap((s) => s.lineIds))];
  const lines = ids.length ? await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(inArray(estimateLine.id, ids)) : [];
  const kindOf = new Map(lines.map((l) => [l.id, workKind(l)]));
  const full = cfg ?? (await loadPartsTask(db));
  // 관제만 판단: 관제 칸이 있으면 우리 규칙 칸 계획(관제 파츠별)과 견준다
  let plan: WoPlan | null = null;
  if (steps.some((s) => s.rscTaskId != null)) {
    const [w] = await db.select({ ro: workOrder.repairOrderId, est: workOrder.estimateId }).from(workOrder).where(eq(workOrder.id, woId));
    if (w) plan = await woPlan(db, { id: woId, ro: w.ro, est: w.est }, full, steps);
  }
  // 차체 탈거·장착 자동(대표 2026-12-22): 차체 말고 탈거·장착 칸이 있는 파츠가 있으면(파츠 2개 이상)
  const bodyAuto = full.bodyAuto.on && steps.some((s) => s.part && !isBodyPart(s.part) && (s.process === "detach" || s.process === "assemble"));
  const out: { id: string; part: string | null; process: string; now: { stat: string | null; panels: number | null }; want: ReturnType<typeof cellStat> }[] = [];
  for (const s of steps) {
    const want = cellStat(s, s.lineIds.map((i) => kindOf.get(i)).filter((k): k is NonNullable<typeof k> => !!k), full.stats, plan && s.rscTaskId != null ? wantOf(plan, s) : null, bodyAuto);
    if (want.stat === (s.stat ?? null) && want.panels === (s.panels ?? null)) continue;
    out.push({ id: s.id, part: s.part, process: s.process, now: { stat: s.stat ?? null, panels: s.panels ?? null }, want });
  }
  return out;
}

/**
 * 작업 지시서 칸들의 통계·평가 구분(stat·판 수)을 다시 정한다(대표 2026-12-07). 칸·작업 기록은 건드리지 않는다.
 * 칸을 만들거나 견적 줄이 바뀌거나(관제 읽기·변경 견적) 칸을 끝낼 때 부른다. 바꾼 칸 수
 */
export async function refreshCellStats(db: Db, woId: string, cfg?: PartsTaskCfg): Promise<number> {
  let n = 0;
  for (const d of await cellStatDiffs(db, woId, cfg)) {
    await db.update(workStep).set({ stat: d.want.stat, panels: d.want.panels }).where(eq(workStep.id, d.id));
    n++;
  }
  await startPartsAtApproval(db, woId);
  return n;
}

/**
 * 부품 칸 시작 = 견적 승인 때(대표 2026-12-19 "부품은 견적승인으로 시작되고 작업자가 끝을 누른다"; 12-10 "발주서 보내면 시작" =
 * 수리 건 자동 발주가 생기는 견적 승인 때). 아직 시작 안 한 부품 칸을 그 칸 견적 줄이 든 견적의 승인 시각(없으면 지시서 견적, 그것도 없으면 지금)으로.
 * 관제만 칸은 실제 하지 않는 칸이라 두고, 담당은 비워 둔다(도착은 누구나 끝). 칸이 바뀔 때마다(refreshCellStats) 부른다. 시작한 칸 수
 */
export async function startPartsAtApproval(db: Db, woId: string, now = new Date()) {
  const cells = await db
    .select({ id: workStep.id, lineIds: workStep.lineIds })
    .from(workStep)
    .where(and(eq(workStep.workOrderId, woId), eq(workStep.process, "parts"), isNull(workStep.startedAt), isNull(workStep.endedAt), or(isNull(workStep.stat), ne(workStep.stat, "rsc_only"))));
  if (!cells.length) return 0;
  const lineIds = [...new Set(cells.flatMap((c) => c.lineIds))];
  const lines = lineIds.length
    ? await db.select({ id: estimateLine.id, at: estimate.approvedAt }).from(estimateLine).innerJoin(estimate, eq(estimate.id, estimateLine.estimateId)).where(inArray(estimateLine.id, lineIds))
    : [];
  const atOf = new Map(lines.map((l) => [l.id, l.at]));
  const [w] = await db.select({ at: estimate.approvedAt }).from(workOrder).innerJoin(estimate, eq(estimate.id, workOrder.estimateId)).where(eq(workOrder.id, woId));
  for (const c of cells) {
    const ats = c.lineIds.map((id) => atOf.get(id)).filter((x): x is Date => !!x);
    const at = ats.length ? new Date(Math.max(...ats.map((x) => x.getTime()))) : (w?.at ?? now);
    await db.update(workStep).set({ startedAt: at }).where(and(eq(workStep.id, c.id), isNull(workStep.startedAt)));
  }
  return cells.length;
}

export type DroppedRow = { at: Date; docNo: string; plate: string | null; part: string; process: string; lines: string[]; /** 앱만 칸으로 남김 */ kept: boolean };
/**
 * 관제가 지운 칸 보고서(읽기만, 대표 2026-12-14 "정확도·신뢰도 검증"): 관제 따라가기 기록(work.rsc)에서 지운 칸과 앱만으로 남긴 칸을 모은다.
 * lines = 지금 승인 견적에서 그 파츠·작업을 이름으로 적은 줄(있으면 앱만 기준으로는 남겼을 칸)
 */
export async function droppedReport(db: Db, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const logs = await db.select({ at: auditLog.at, doc: auditLog.entityId, after: auditLog.after }).from(auditLog).where(and(eq(auditLog.action, "work.rsc"), gte(auditLog.at, since))).orderBy(desc(auditLog.at));
  const raw: { at: Date; doc: string; part: string; process: string; local: boolean }[] = [];
  for (const l of logs) {
    const a = (l.after ?? {}) as { cells?: Record<string, unknown>[] };
    for (const c of a.cells ?? []) {
      const t = typeof c.drop === "string" ? c.drop : typeof c.local === "string" ? c.local : null;
      if (!t || !l.doc) continue;
      const i = t.lastIndexOf(" ");
      raw.push({ at: l.at, doc: l.doc, part: t.slice(0, i), process: t.slice(i + 1), local: typeof c.local === "string" });
    }
  }
  const docs = [...new Set(raw.map((r) => r.doc))];
  const wos = docs.length ? await db.select({ doc: workOrder.docNo, ro: workOrder.repairOrderId, plate: vehicle.plateNo }).from(workOrder).innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId)).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(workOrder.docNo, docs)) : [];
  const woOf = new Map(wos.map((w) => [w.doc, w]));
  const cfg = await loadPartsTask(db);
  const roIds = [...new Set(wos.map((w) => w.ro))];
  const ests = roIds.length ? await db.select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev }).from(estimate).where(and(inArray(estimate.repairOrderId, roIds), inArray(estimate.status, ["accepted", "partial"]))) : [];
  const last = new Map<string, { id: string; rev: number }>();
  for (const e of ests) if (!last.has(e.ro) || last.get(e.ro)!.rev < e.rev) last.set(e.ro, e);
  const estIds = [...last.values()].map((e) => e.id);
  const lines = estIds.length ? await db.select({ id: estimateLine.id, estimateId: estimateLine.estimateId, name: estimateLine.name, category: estimateLine.category, laborCode: estimateLine.laborCode, damageId: estimateLine.damageId }).from(estimateLine).where(and(inArray(estimateLine.estimateId, estIds), eq(estimateLine.approved, true))) : [];
  const keys = await lineKeys(db, lines, cfg.small);
  const linePart = (l: (typeof lines)[number]) => partOf(keys.get(l.id) ?? "-", cfg).part;
  const rows: DroppedRow[] = raw.map((r) => {
    const w = woOf.get(r.doc);
    const e = w ? last.get(w.ro) : undefined;
    const mine = e ? lines.filter((l) => l.estimateId === e.id && linePart(l) === r.part) : [];
    return { at: r.at, docNo: r.doc, plate: w?.plate ?? null, part: r.part, process: r.process, lines: [...new Set(namedLines({ part: r.part, process: r.process }, mine, linePart).map((l) => l.name))], kept: r.local };
  });
  const byProc: Record<string, { all: number; named: number }> = {};
  for (const r of rows.filter((x) => !x.kept)) {
    const b = (byProc[r.process] ??= { all: 0, named: 0 });
    b.all++;
    if (r.lines.length) b.named++;
  }
  return { days, rows, byProc, kept: raw.filter((r) => r.local).length };
}

export type MatchCar = { docNo: string; plate: string | null; match: number; app: string[]; rsc: string[]; /** 파츠 어긋남: '관제 파츠 작업 ← 우리 파츠' */ moved: string[] };
/**
 * 칸 일치 기록(대표 2026-12-14 "우리 앱이 정한 칸과 관제가 정한 칸의 일치 여부를 기록 관리하여 원인 파악과 개선에"):
 * 관제를 따르는 지시서의 파츠 칸마다 일치(관제 작업과 짝)·앱만(rsc_local)·관제만(구분 rsc_only)을 센다.
 * 짝 의심 = 같은 차에서 같은 작업이 앱만(파츠 A)·관제만(파츠 B)으로 갈린 것 → 파츠 짝(설정 › 파츠×작업)을 고칠 후보
 */
export async function matchReport(db: Db, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, plate: vehicle.plateNo, ro: workOrder.repairOrderId })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(workOrder.mode, "parts"), gte(workOrder.updatedAt, since)));
  const cfg = await loadPartsTask(db);
  const raw = wos.length ? await db.select({ id: workStep.id, wo: workStep.workOrderId, part: workStep.part, process: workStep.process, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, stat: workStep.stat, statFixed: workStep.statFixed, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt, rscAuto: workStep.rscAuto }).from(workStep).where(inArray(workStep.workOrderId, wos.map((w) => w.id))) : [];
  // 전수 점검(대표 2026-12-14 "판정 기준의 정확도"): 저장된 구분이 아니라 지금 기준으로 다시 판정해 센다(읽기만, 끝난 차도)
  const lineIds = [...new Set(raw.flatMap((x) => x.lineIds ?? []))];
  const ls = lineIds.length ? await db.select({ id: estimateLine.id, category: estimateLine.category, name: estimateLine.name, laborCode: estimateLine.laborCode }).from(estimateLine).where(inArray(estimateLine.id, lineIds)) : [];
  const kindOf = new Map(ls.map((l) => [l.id, workKind(l)]));
  let restat = 0;
  const byProc: Record<string, { match: number; app: number; rsc: number; moved: number }> = {};
  const pairs = new Map<string, { app: string; rsc: string; process: string; cars: number }>();
  const cars: MatchCar[] = [];
  for (const w of wos) {
    const all = raw.filter((x) => x.wo === w.id);
    if (!all.some((x) => x.part && PART_TASKS.includes(x.process as Process) && (x.rscTaskId != null || x.rscLocal))) continue; // 관제를 따르지 않는 차
    const plan = all.some((x) => x.rscTaskId != null) ? await woPlan(db, { id: w.id, ro: w.ro }, cfg, all) : null;
    const mine = all
      .filter((x) => x.part && PART_TASKS.includes(x.process as Process))
      .map((x) => {
        const want = cellStat(x, (x.lineIds ?? []).map((i) => kindOf.get(i)).filter((k): k is NonNullable<typeof k> => !!k), cfg.stats, plan && x.rscTaskId != null ? wantOf(plan, x) : null, cfg.bodyAuto.on && all.some((y) => y.part && !isBodyPart(y.part) && (y.process === "detach" || y.process === "assemble"))).stat;
        if ((want ?? null) !== (x.stat ?? null)) restat++;
        return { ...x, stat: want };
      });
    const car: MatchCar = { docNo: w.docNo, plate: w.plate, match: 0, app: [], rsc: [], moved: [] };
    for (const x of mine) {
      const b = (byProc[x.process] ??= { match: 0, app: 0, rsc: 0, moved: 0 });
      const name = `${x.part} ${x.process}`;
      if (x.rscLocal) { b.app++; car.app.push(name); }
      else if (x.stat === "rsc_only") { b.rsc++; car.rsc.push(name); }
      else if (x.rscTaskId != null) { b.match++; car.match++; }
    }
    const seen = new Set<string>();
    for (const a of mine.filter((x) => x.rscLocal))
      for (const r of mine.filter((x) => x.stat === "rsc_only" && x.process === a.process && x.part !== a.part)) {
        const k = `${a.part}|${r.part}|${a.process}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const p = pairs.get(k) ?? { app: a.part!, rsc: r.part!, process: a.process, cars: 0 };
        p.cars++;
        pairs.set(k, p);
      }
    cars.push(car);
  }
  return { days, cars, byProc, pairs: [...pairs.values()].sort((a, b) => b.cars - a.cars), restat };
}

/** 지금은 생기지 않는 앱만 칸. why = 까닭(대표 2026-12-16 "무슨 규칙? 정확한 설명"): estimate = 칸의 견적 줄이 지금 견적에 없음(견적 변경), rule = 견적 줄은 그대로인데 설정 기준이 바뀜 */
export type StaleCell = { id: string; part: string; process: string; why: "estimate" | "rule" };
export type MissingCar = {
  woId: string;
  docNo: string;
  plate: string | null;
  roId: string;
  cells: { part: string; process: Process; lineIds: string[]; stdMinutes: number }[];
  /** 지금 규칙으로는 생기지 않는 앱만 칸(시작 전) → 다시 맞출 때 뺀다(대표 2026-12-14 05노5249 뒷범퍼) */
  extra: StaleCell[];
  /** 지금 규칙엔 없는데 이미 시작한 앱만 칸 → 그대로 두고 알림만 */
  startedExtra: StaleCell[];
};
/**
 * 지난 규칙으로 지워진 우리 칸 찾기(대표 2026-12-14 빈틈 점검 "이미 지워진 칸"): 진행 중인 테크베이 차만,
 * 승인 견적에 우리 규칙을 돌려 생길 파츠 칸 가운데 지금 없는 칸. 끝난 차는 보지 않는다.
 */
export async function missingRuleCells(db: Db, now = new Date()): Promise<MissingCar[]> {
  const wos = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, ro: workOrder.repairOrderId, est: workOrder.estimateId, plate: vehicle.plateNo })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(and(eq(workOrder.mode, "parts"), inArray(workOrder.status, ["planned", "working"])));
  const tb = await followedRoIds(db, wos.map((w) => w.ro), now);
  const mine = wos.filter((w) => tb.has(w.ro) && w.est);
  if (!mine.length) return [];
  const cfg = await loadPartsTask(db);
  const lines = await db.select({ id: estimateLine.id, estimateId: estimateLine.estimateId }).from(estimateLine).where(inArray(estimateLine.estimateId, mine.map((w) => w.est!)));
  const steps = await db.select({ id: workStep.id, wo: workStep.workOrderId, part: workStep.part, process: workStep.process, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt, stat: workStep.stat }).from(workStep).where(inArray(workStep.workOrderId, mine.map((w) => w.id)));
  const out: MissingCar[] = [];
  for (const w of mine) {
    const own = steps.filter((x) => x.wo === w.id);
    const nowLines = new Set(lines.filter((l) => l.estimateId === w.est).map((l) => l.id));
    const car = await ruleDiffOf(db, w, cfg, own, nowLines);
    if (car) out.push(car);
  }
  return out;
}

type DiffStep = { id: string; part: string | null; process: string; rscTaskId: number | null; rscLocal: boolean; lineIds: string[]; startedAt: Date | null; endedAt: Date | null; stat: string | null };
/** 한 대의 계획과 지금 칸 차이(공정 칸 확인·다시 맞추기·관제 읽기가 같은 계산을 쓴다). 차이가 없거나 계획이 없으면 null */
async function ruleDiffOf(db: Db, w: { id: string; docNo: string; ro: string; est: string | null; plate: string }, cfg: PartsTaskCfg, own: DiffStep[], nowLines: Set<string>, taskParts?: Map<number, number>): Promise<MissingCar | null> {
  const plan = await woPlan(db, { id: w.id, ro: w.ro, est: w.est }, cfg, own, undefined, taskParts);
  if (!plan) return null;
  const m = matchPlan(plan, own);
  // 뒷 공정이 이미 진행된 칸은 만들지 않는다(대표 2026-12-31 "뒷 공정이 진행되었다면 만들지 말고"): 같은 파츠(견적 줄이 겹치는 칸)에서
  // 이 작업을 앞 공정으로 두는 작업(설정 › 앞 공정 기준)이 시작·끝났으면 그 일은 이미 지나간 것으로 본다. 관제만 칸은 실제 작업이 아니라 세지 않는다
  const passed = (d: { part: string | null; process: string; lineIds: string[] }) =>
    own.some((x) => {
      if (!(x.startedAt || x.endedAt) || x.stat === "rsc_only") return false;
      if (!(cfg.ahead.need[x.process] ?? []).includes(d.process as Process)) return false;
      if (cellKey(x.part, "") !== cellKey(d.part, "")) return false;
      return !d.lineIds.length || !x.lineIds.length || x.lineIds.some((id) => d.lineIds.includes(id));
    });
  const cells = m.missing.filter((d) => d.part && PART_TASKS.includes(d.process) && !passed(d)).map((d) => ({ part: d.part!, process: d.process, lineIds: d.lineIds, stdMinutes: d.stdMinutes }));
  const why = (x: { lineIds: string[] }): StaleCell["why"] => (x.lineIds.length && !x.lineIds.some((id) => nowLines.has(id)) ? "estimate" : "rule");
  // 부품 칸은 견적 승인 때 시작하므로(대표 2026-12-19) 끝(도착)을 누르기 전이면 아직 손대지 않은 칸으로 본다
  const untouched = (x: { process: string; startedAt: Date | null; endedAt: Date | null }) => !x.endedAt && (!x.startedAt || x.process === "parts");
  const extra = m.stale.filter(untouched).map((x) => ({ id: x.id, part: x.part!, process: x.process, why: why(x) }));
  // 차체 탈거·장착 자동 칸은 앱이 채운 칸이라 '시작한 칸' 경고에서 뺀다(대표 2026-12-22, 파츠가 줄어 차체만 남은 차)
  const startedExtra = m.stale.filter((x) => !untouched(x) && x.stat !== "follow").map((x) => ({ id: x.id, part: x.part!, process: x.process, why: why(x) }));
  if (!cells.length && !extra.length && !startedExtra.length) return null;
  return { woId: w.id, docNo: w.docNo, plate: w.plate, roId: w.ro, cells, extra, startedExtra };
}

/**
 * 관제 읽을 때 그 차 한 대를 계획대로 맞춘다(대표 2026-12-31 QA-2612-0002·0004: 처음 읽기 때 맞추지 않아 기타 부품 판금 칸이 빠지고
 * 램프 줄 장착 칸이 남음). 진행 중인 지시서만, 빠진 칸은 앱만으로 더하고 시작 전 남는 앱만 칸은 뺀다. 시작한 칸은 두고 띠에만
 */
/** taskParts = 방금 읽은 관제 작업 → 관제 파츠(관제 읽기가 줌). 계획 계산은 공정 칸 확인과 같다 */
export async function realignWo(db: Db, woId: string, taskParts?: Map<number, number>) {
  const [w] = await db
    .select({ id: workOrder.id, docNo: workOrder.docNo, ro: workOrder.repairOrderId, est: workOrder.estimateId, plate: vehicle.plateNo, status: workOrder.status, mode: workOrder.mode })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(eq(workOrder.id, woId));
  if (!w || w.mode !== "parts" || !w.est || (w.status !== "planned" && w.status !== "working")) return null;
  const cfg = await loadPartsTask(db);
  const own = await db.select({ id: workStep.id, part: workStep.part, process: workStep.process, rscTaskId: workStep.rscTaskId, rscLocal: workStep.rscLocal, lineIds: workStep.lineIds, startedAt: workStep.startedAt, endedAt: workStep.endedAt, stat: workStep.stat }).from(workStep).where(eq(workStep.workOrderId, woId));
  const nowLines = new Set((await db.select({ id: estimateLine.id }).from(estimateLine).where(eq(estimateLine.estimateId, w.est))).map((l) => l.id));
  const car = await ruleDiffOf(db, { ...w, est: w.est }, cfg, own, nowLines, taskParts);
  if (!car) return null;
  const r = await realignOne(db, car, null);
  return r.cells || r.removed ? { cells: car.cells.map((x) => `${x.part} ${processLabel(x.process)}`), removed: car.extra.map((x) => `${x.part} ${processLabel(x.process)}`) } : null;
}

/**
 * 앱만 칸 다시 맞추기(대표 2026-12-14): 빠진 우리 칸은 앱만으로 더하고(관제에 같은 작업이 생기면 관제 읽을 때 이어짐),
 * 지금 규칙으로 생기지 않는 시작 전 앱만 칸은 뺀다. 시작한 칸은 두고 목록에만. 대표만
 */
export async function restoreRuleCells(db: Db, actor: Actor, now = new Date()) {
  mustEdit(actor);
  return realignCells(db, actor.id, now);
}

/**
 * 규칙에 없는데 시작한 칸 지우기(대표 2026-12-16 252오7071 앞범퍼 판금): 견적이 바뀌어 지금 규칙엔 없는 앱만 칸을
 * 실제로 하지 않았을 때 공장장·대표가 작업 공정 띠에서 지운다(확인 창). 관제로 보낸 적 없는 앱만 칸만. 사진이 붙은 칸은 지우지 않는다
 */
export async function dropStartedExtra(db: Db, actor: Actor, woId: string, cellId: string, now = new Date()) {
  if (!can(actor, "work.assign")) throw new UserError("시작한 칸 지우기는 공장장·대표가 합니다(권한표 '작업 배정')");
  const car = (await missingRuleCells(db, now)).find((c) => c.woId === woId);
  const x = car?.startedExtra.find((s) => s.id === cellId);
  if (!car || !x) throw new UserError("이미 정리됐거나 지금 규칙에 있는 칸입니다. 화면을 새로 보세요");
  const [s] = await db.select().from(workStep).where(and(eq(workStep.id, cellId), eq(workStep.workOrderId, woId), eq(workStep.rscLocal, true)));
  if (!s) throw new UserError("지울 수 있는 칸이 아닙니다(관제에 있는 칸)");
  if (s.photos.length) throw new UserError("사진이 붙은 칸은 지우지 않습니다. 사진을 먼저 빼 주세요");
  await db.delete(workStep).where(eq(workStep.id, cellId));
  const label = `${x.part} ${processLabel(x.process as Process)}`;
  await writeAudit(db, {
    actorId: actor.id,
    action: "work.drop_started_extra",
    entityType: "work_order",
    entityId: car.docNo,
    before: { cell: label, startedAt: s.startedAt?.toISOString() ?? null, startedBy: s.startedBy, endedAt: s.endedAt?.toISOString() ?? null, endedBy: s.endedBy, actualMinutes: s.actualMinutes },
    after: { reason: "견적·규칙에 없고 실제로 하지 않음" },
  });
  await refreshCellStats(db, woId);
  return label;
}

/** 앱만 칸 다시 맞추기 본체(대표 버튼·규칙 바꿀 때 저절로, 대표 2026-12-14 "매번 수정과 업데이트를 반복할 수 없다") */
async function realignCells(db: Db, actorId: string | null, now: Date) {
  const cars = await missingRuleCells(db, now);
  let n = 0;
  let removed = 0;
  for (const c of cars) {
    const r = await realignOne(db, c, actorId);
    n += r.cells;
    removed += r.removed;
  }
  return { cars: cars.length, cells: n, removed };
}

/** 한 대: 시작 전 남는 앱만 칸은 빼고 빠진 칸은 앱만으로 더한다 */
async function realignOne(db: Db, c: MissingCar, actorId: string | null) {
  let removed = 0;
  let n = 0;
  if (c.extra.length) {
    await db.delete(workStep).where(and(inArray(workStep.id, c.extra.map((x) => x.id)), eq(workStep.rscLocal, true), or(isNull(workStep.startedAt), eq(workStep.process, "parts")), isNull(workStep.endedAt)));
    removed = c.extra.length;
    await writeAudit(db, { actorId, action: "work.realign_cells", entityType: "work_order", entityId: c.docNo, after: { removed: c.extra.map((x) => `${x.part} ${processLabel(x.process)}`) } });
  }
  if (c.cells.length) {
    const [m] = await db.select({ seq: workStep.seq }).from(workStep).where(eq(workStep.workOrderId, c.woId)).orderBy(desc(workStep.seq)).limit(1);
    let seq = m?.seq ?? 0;
    for (const x of c.cells) {
      await db.insert(workStep).values({ workOrderId: c.woId, seq: ++seq, process: x.process, part: x.part, lineIds: x.lineIds, stdMinutes: x.stdMinutes, rscLocal: true });
      n++;
    }
    await writeAudit(db, { actorId, action: "work.restore_cells", entityType: "work_order", entityId: c.docNo, after: { cells: c.cells.map((x) => `${x.part} ${processLabel(x.process)}`) } });
  }
  if (removed || n) await refreshCellStats(db, c.woId);
  return { cells: n, removed };
}


/**
 * 회사 근무 시간·휴게만 바꾼다(대표 2026-12-18, 전 직원 근태 화면 ✎). 값은 이 설정 하나(파츠×작업 '업무 시간')라
 * 근태 표·연장·급여·작업시간 분석·공정 칸이 같이 따른다. 끝난 공정 칸은 저장할 때 새 기준으로 다시 잰다(recalcAll)
 */
export async function saveWorkHours(db: Db, actor: Actor, h: Pick<WorkHours, "start" | "end" | "breakStart" | "breakEnd" | "dinnerStart" | "dinnerEnd">, now = new Date()) {
  const cur = await loadPartsTask(db);
  await savePartsTask(db, actor, { parts: cur.parts, tasks: cur.tasks, minSamples: cur.minSamples, taskShare: cur.taskShare, claimAlertHours: cur.claimAlertHours, hours: { ...cur.hours, ...h } }, now);
}
