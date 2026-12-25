// 약속 점검(대표 2026-12-25 "빈틈과 헛점, 버그를 어떻게 찾아서 단단한 앱으로"): 지난 버그의 대부분은 규칙을 바꿨는데 옛 자리가
// 따라오지 않았거나, 같은 일을 여러 곳에서 따로 계산해서 생겼고, 대표가 화면을 보고서야 찾았다. 그래서 '늘 지켜져야 할 약속'을 적어 두고
// 매일 새벽(jobs 'promise_check') 운영 자료 전체를 대조한다. 고치지는 않고 어긋난 것만 모은다(promise_finding).
// 새로 어긋난 것이 생기면 개발자 Q&A 로 자동으로 묻는다(대표 "개발자에게 묻기 자동 보내기") — 직원·대표 알림은 보내지 않는다.
// 무엇을 볼지·자동으로 물을지는 설정 › 서버 '약속 점검'(app_config server.promise_check). 새 원칙을 정하면 여기에 약속을 한 줄 더한다.
import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, estimate, promiseFinding, repairOrder, vehicle, workOrder, workStep } from "@/db/schema";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { seoulDateTime } from "./time";

export class PromiseError extends UserError {}

export const PROMISES = [
  { key: "wo_estimate", label: "작업 지시서는 수리 건의 마지막 승인 견적을 본다", why: "변경 견적 뒤 옛 견적을 읽던 버그(335부1065)" },
  { key: "cell_plan", label: "진행 중 테크베이 차의 공정 칸은 지금 규칙의 칸 계획과 같다", why: "공정 칸 확인 띠를 차 한 대씩이 아니라 모든 차에(46라1614·88어1294 등)" },
  { key: "cell_stat", label: "진행 중 차의 칸 구분(관제만·차체 따라감·판 수)은 지금 규칙으로 다시 매긴 값과 같다", why: "규칙을 바꾸고 칸을 다시 매기지 않던 빈틈(관제만 26칸)" },
  { key: "app_dup", label: "한 지시서에 같은 파츠·같은 작업·같은 견적 줄의 앱 칸은 하나다", why: "같은 일 칸이 둘 생기던 버그(88어1294 부품 칸)" },
  { key: "wo_open_done", label: "칸이 다 끝난 작업 지시서는 바로 닫힌다", why: "지시서가 안 닫히던 버그(30너3763)" },
] as const;
export type PromiseKey = (typeof PROMISES)[number]["key"];
const KEYS = PROMISES.map((p) => p.key) as readonly string[];
export const promiseLabel = (k: string) => PROMISES.find((p) => p.key === k)?.label ?? k;

/** 끝난 지시서 가운데 '마지막 승인 견적' 약속을 볼 기간 */
export const DONE_DAYS = 30;
/** 칸이 다 끝나고 이만큼(분) 지나도 열려 있으면 어긋남. 닫는 일은 1분마다 한다(closeDoneWorkTick). 10분은 대표 2026-12-25 확인 */
export const OPEN_DONE_MIN = 10;

const CFG_KEY = "server.promise_check";
export type PromiseCfg = { off: PromiseKey[]; ask: boolean };
export const DEFAULT_PROMISE_CFG: PromiseCfg = { off: [], ask: true };

export function normPromiseCfg(raw: unknown): PromiseCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    off: Array.isArray(d.off) ? (d.off.filter((k) => typeof k === "string" && KEYS.includes(k)) as PromiseKey[]) : [],
    ask: d.ask !== false,
  };
}
export async function loadPromiseCfg(db: Db): Promise<PromiseCfg> {
  const [r] = await db.select().from(appConfig).where(eq(appConfig.key, CFG_KEY));
  return normPromiseCfg(r?.data);
}
type Actor = { id: string; roles: readonly Role[] };
const mustOwner = (a: Actor) => {
  if (!a.roles.includes("owner")) throw new PromiseError("대표만 바꿀 수 있습니다");
};
export async function savePromiseCfg(db: Db, actor: Actor, cfg: PromiseCfg, now = new Date()) {
  mustOwner(actor);
  const data = normPromiseCfg(cfg);
  await db.insert(appConfig).values({ key: CFG_KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "promise.settings", entityType: "promise_check", entityId: null, after: data });
}

export type Finding = { check: PromiseKey; target: string; label: string; detail: string; href: string | null };

type Wo = { id: string; docNo: string; ro: string; est: string | null; status: string; plate: string | null; completedAt: Date | null };
const labelOf = (w: Pick<Wo, "plate" | "docNo">) => (w.plate ? `${w.plate} · ${w.docNo}` : w.docNo);
const href = (w: Pick<Wo, "id">) => `/work/${w.id}`;

async function workOrders(db: Db, now: Date): Promise<Wo[]> {
  const since = new Date(now.getTime() - DONE_DAYS * 86_400_000);
  return db
    .select({ id: workOrder.id, docNo: workOrder.docNo, ro: workOrder.repairOrderId, est: workOrder.estimateId, status: workOrder.status, plate: vehicle.plateNo, completedAt: workOrder.completedAt })
    .from(workOrder)
    .innerJoin(repairOrder, eq(repairOrder.id, workOrder.repairOrderId))
    .leftJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId))
    .where(or(inArray(workOrder.status, ["planned", "working"]), and(eq(workOrder.status, "done"), gte(workOrder.completedAt, since))));
}
const open = (w: Wo) => w.status === "planned" || w.status === "working";

/** 작업 지시서 견적 = 그 수리 건에서 고객이 승인한 견적 가운데 마지막 차례(rev) */
export async function checkWoEstimate(db: Db, wos: Wo[]): Promise<Finding[]> {
  const ros = [...new Set(wos.map((w) => w.ro))];
  if (!ros.length) return [];
  const ests = await db
    .select({ id: estimate.id, ro: estimate.repairOrderId, rev: estimate.rev, docNo: estimate.docNo })
    .from(estimate)
    .where(and(inArray(estimate.repairOrderId, ros), inArray(estimate.status, ["accepted", "partial"])));
  const out: Finding[] = [];
  for (const w of wos) {
    const mine = ests.filter((e) => e.ro === w.ro).sort((a, b) => b.rev - a.rev);
    if (!mine.length) continue;
    if (w.est === mine[0].id) continue;
    const cur = mine.find((e) => e.id === w.est);
    out.push({ check: "wo_estimate", target: w.id, label: labelOf(w), detail: `지시서 견적 ${cur ? `${cur.docNo} ${cur.rev}차` : "(승인 견적 아님)"}, 마지막 승인 견적 ${mine[0].docNo} ${mine[0].rev}차`, href: href(w) });
  }
  return out;
}

/** 공정 칸 확인(설정 › 파츠×작업)과 같은 셈을 진행 중인 모든 테크베이 차에. 띠·알림 켬/끔과 상관없이 셋 다 본다 */
export async function checkCellPlan(db: Db, now: Date): Promise<Finding[]> {
  const { cellChecks, loadPartsTask } = await import("@/modules/repair/parts-task-store");
  const cfg = (await loadPartsTask(db)).cellCheck;
  const list = await cellChecks(db, now, { ...cfg, missing: true, extra: true, startedExtra: true });
  return list.map((c) => ({ check: "cell_plan" as const, target: c.woId, label: c.plate ? `${c.plate} · ${c.docNo}` : c.docNo, detail: c.issues.join(" / "), href: `/work/${c.woId}` }));
}

/** 저장된 칸 구분(stat·판 수)이 지금 규칙으로 다시 매긴 값과 다른 칸. 진행 중 지시서만(끝난 차는 대표가 '소급 말고 이후부터'로 정한 규칙이 있어 보지 않음) */
export async function checkCellStat(db: Db, wos: Wo[]): Promise<Finding[]> {
  const { cellStatDiffs, loadPartsTask } = await import("@/modules/repair/parts-task-store");
  const { processLabel } = await import("@/modules/repair/work-rules");
  const cfg = await loadPartsTask(db);
  const keep = new Set(cfg.cellCheck.keep);
  const STAT: Record<string, string> = { rsc_only: "관제만", follow: "차체 따라감", common: "공통" };
  const st = (x: { stat: string | null; panels: number | null }) => `${x.stat ? (STAT[x.stat] ?? x.stat) : "보통"}${x.panels ? ` ${x.panels}판` : ""}`;
  const out: Finding[] = [];
  for (const w of wos.filter(open)) {
    // 지금 칸 그대로 둘 차(설정 › 파츠×작업 › 공정 칸 확인)는 규칙을 적용하지 않기로 한 차
    if (w.plate && keep.has(w.plate.replace(/\s+/g, ""))) continue;
    const diffs = await cellStatDiffs(db, w.id, cfg);
    if (!diffs.length) continue;
    const detail = diffs.map((d) => `${d.part ?? "-"} ${processLabel(d.process)}: 저장 ${st(d.now)} → 지금 규칙 ${st(d.want)}`).join(", ");
    out.push({ check: "cell_stat", target: w.id, label: labelOf(w), detail, href: href(w) });
  }
  return out;
}

/** 같은 지시서에 파츠·작업·견적 줄이 모두 같은 앱 칸(관제 칸 아님)이 둘 이상. 진행 중 지시서만 */
export async function checkAppDup(db: Db, wos: Wo[]): Promise<Finding[]> {
  const ids = wos.filter(open).map((w) => w.id);
  if (!ids.length) return [];
  const steps = await db
    .select({ wo: workStep.workOrderId, part: workStep.part, process: workStep.process, lineIds: workStep.lineIds })
    .from(workStep)
    .where(and(inArray(workStep.workOrderId, ids), isNull(workStep.rscTaskId), sql`${workStep.part} is not null`));
  const { processLabel } = await import("@/modules/repair/work-rules");
  const groups = new Map<string, { wo: string; part: string; process: string; n: number }>();
  for (const s of steps) {
    const k = `${s.wo}|${s.part}|${s.process}|${[...s.lineIds].sort().join(",")}`;
    const g = groups.get(k) ?? { wo: s.wo, part: s.part!, process: s.process, n: 0 };
    g.n++;
    groups.set(k, g);
  }
  const out: Finding[] = [];
  for (const w of wos) {
    const dups = [...groups.values()].filter((g) => g.wo === w.id && g.n > 1);
    if (dups.length) out.push({ check: "app_dup", target: w.id, label: labelOf(w), detail: dups.map((g) => `${g.part} ${processLabel(g.process)} ${g.n}칸`).join(", "), href: href(w) });
  }
  return out;
}

/** 칸이 모두 끝났는데 10분 넘게 열린 지시서(1분마다 닫는 장치가 있으니 남아 있으면 빈틈) */
export async function checkOpenDone(db: Db, wos: Wo[], now: Date): Promise<Finding[]> {
  const ids = wos.filter(open).map((w) => w.id);
  if (!ids.length) return [];
  const rows = await db
    .select({ wo: workStep.workOrderId, n: sql<number>`count(*)::int`, left: sql<number>`count(*) filter (where ${workStep.endedAt} is null)::int`, last: sql<string>`max(${workStep.endedAt})` })
    .from(workStep)
    .where(inArray(workStep.workOrderId, ids))
    .groupBy(workStep.workOrderId);
  const out: Finding[] = [];
  for (const r of rows) {
    if (!r.n || r.left) continue;
    const last = new Date(r.last);
    if (now.getTime() - last.getTime() < OPEN_DONE_MIN * 60_000) continue;
    const w = wos.find((x) => x.id === r.wo)!;
    out.push({ check: "wo_open_done", target: w.id, label: labelOf(w), detail: `칸 ${r.n}개 모두 끝(마지막 ${seoulDateTime(last)})인데 지시서가 열려 있음`, href: href(w) });
  }
  return out;
}

/** 켜 둔 약속을 모두 대조한다(바꾸지 않음). 한 약속이 실패해도 나머지는 본다 */
export async function findBroken(db: Db, cfg: PromiseCfg, now = new Date()): Promise<{ found: Finding[]; failed: string[] }> {
  const wos = await workOrders(db, now);
  const on = (k: PromiseKey) => !cfg.off.includes(k);
  const runs: [PromiseKey, () => Promise<Finding[]>][] = [
    ["wo_estimate", () => checkWoEstimate(db, wos)],
    ["cell_plan", () => checkCellPlan(db, now)],
    ["cell_stat", () => checkCellStat(db, wos)],
    ["app_dup", () => checkAppDup(db, wos)],
    ["wo_open_done", () => checkOpenDone(db, wos, now)],
  ];
  const found: Finding[] = [];
  const failed: string[] = [];
  for (const [k, fn] of runs) {
    if (!on(k)) continue;
    try {
      found.push(...(await fn()));
    } catch (e) {
      failed.push(`${promiseLabel(k)}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    }
  }
  return { found, failed };
}

/** 개발자 Q&A 로 보낼 글. 새로 생긴 것만 자세히, 이미 알린 열린 것은 건수만 */
export function questionText(fresh: Finding[], stillOpen: number, failed: string[]) {
  const by = new Map<string, Finding[]>();
  for (const f of fresh) by.set(f.check, [...(by.get(f.check) ?? []), f]);
  const lines: string[] = [];
  for (const [k, fs] of by) {
    const p = PROMISES.find((x) => x.key === k);
    lines.push(`■ ${promiseLabel(k)} — ${fs.length}건${p ? ` (지킨 까닭: ${p.why})` : ""}`);
    for (const f of fs.slice(0, 15)) lines.push(`- ${f.label}: ${f.detail}`.slice(0, 400));
    if (fs.length > 15) lines.push(`- 그 밖에 ${fs.length - 15}건(설정 › 서버 '약속 점검')`);
  }
  if (stillOpen) lines.push("", `앞서 알린 뒤 아직 어긋난 것 ${stillOpen}건(설정 › 서버 '약속 점검')`);
  if (failed.length) lines.push("", "점검하다 멈춘 약속:", ...failed.map((x) => `- ${x}`));
  lines.push("", "할 일: 차마다 원인을 확인하고, 같은 원인이면 코드를 고친 뒤 한꺼번에 바로잡는다(지금 칸 그대로 둘 차는 빼고).");
  const title = `약속 점검: 새로 어긋난 것 ${fresh.length}건${failed.length ? `·점검 멈춤 ${failed.length}` : ""}`;
  return { title, body: lines.join("\n") };
}

/**
 * 점검 한 번: 어긋난 것을 모아 promise_finding 과 맞추고(새로 생긴 것 더함·사라진 것 닫음), 새로 생긴 것이 있으면 개발자 Q&A 로 묻는다.
 * 같은 것(약속·대상·내용이 같음)은 한 번만 묻는다. 결과 한 줄
 */
export async function runPromiseCheck(db: Db, now = new Date(), opts: { ask?: boolean } = {}) {
  const cfg = await loadPromiseCfg(db);
  const { found, failed } = await findBroken(db, cfg, now);
  const openRows = await db.select().from(promiseFinding).where(isNull(promiseFinding.resolvedAt));
  const sig = (f: { check: string; target: string; detail: string }) => `${f.check}|${f.target}|${f.detail}`;
  const seen = new Map(openRows.map((r) => [sig(r), r]));
  const fresh: Finding[] = [];
  const keepIds: string[] = [];
  for (const f of found) {
    const r = seen.get(sig(f));
    if (r) keepIds.push(r.id);
    else fresh.push(f);
  }
  if (keepIds.length) await db.update(promiseFinding).set({ lastSeen: now }).where(inArray(promiseFinding.id, keepIds));
  // 사라진 것 닫기: 끈 약속·멈춘 약속의 줄은 모르는 것이라 그대로 둔다
  const stopped = new Set([...cfg.off, ...PROMISES.filter((p) => failed.some((x) => x.startsWith(p.label))).map((p) => p.key)]);
  const gone = openRows.filter((r) => !keepIds.includes(r.id) && !stopped.has(r.check as PromiseKey)).map((r) => r.id);
  if (gone.length) await db.update(promiseFinding).set({ resolvedAt: now }).where(inArray(promiseFinding.id, gone));
  let qNo: string | null = null;
  if (fresh.length) {
    const added = await db
      .insert(promiseFinding)
      .values(fresh.map((f) => ({ ...f, firstSeen: now, lastSeen: now })))
      .returning({ id: promiseFinding.id });
    if ((opts.ask ?? true) && cfg.ask) {
      const { autoQuestion } = await import("@/modules/staff/qna");
      const t = questionText(fresh, keepIds.length, failed);
      const q = await autoQuestion(db, { title: t.title, body: t.body, screen: "/settings/server#promise" }, now);
      qNo = q.docNo;
      await db.update(promiseFinding).set({ questionId: q.id }).where(inArray(promiseFinding.id, added.map((a) => a.id)));
      const { mailQuestion } = await import("@/modules/staff/qna-mail");
      await mailQuestion(db, q.id).catch(() => "failed");
    }
  }
  return `약속 점검: 어긋남 ${found.length}건(새로 ${fresh.length}·닫힘 ${gone.length})${failed.length ? ` · 멈춘 약속 ${failed.length}` : ""}${qNo ? ` · 개발자 Q&A ${qNo}` : ""}`;
}

/** 설정 › 서버 '약속 점검' 화면 */
export async function promiseView(db: Db) {
  const cfg = await loadPromiseCfg(db);
  const rows = await db.select().from(promiseFinding).where(isNull(promiseFinding.resolvedAt));
  rows.sort((a, b) => b.firstSeen.getTime() - a.firstSeen.getTime());
  const [closed] = await db.select({ n: sql<number>`count(*)::int` }).from(promiseFinding).where(sql`${promiseFinding.resolvedAt} is not null`);
  const { jobRun } = await import("@/db/schema");
  const { desc } = await import("drizzle-orm");
  const [last] = await db.select().from(jobRun).where(eq(jobRun.job, "promise_check")).orderBy(desc(jobRun.startedAt)).limit(1);
  return {
    cfg,
    promises: PROMISES.map((p) => ({ ...p, on: !cfg.off.includes(p.key), open: rows.filter((r) => r.check === p.key).length })),
    open: rows.map((r) => ({ id: r.id, check: r.check, label: r.label, detail: r.detail, href: r.href, firstSeen: r.firstSeen.toISOString(), asked: !!r.questionId })),
    closed: closed?.n ?? 0,
    last: last ? { at: (last.finishedAt ?? last.startedAt).toISOString(), ok: last.ok, message: last.message } : null,
  };
}

/** 대표가 '지금 점검'(묻기도 설정대로) */
export async function runPromiseNow(db: Db, actor: Actor, now = new Date()) {
  mustOwner(actor);
  const msg = await runPromiseCheck(db, now);
  await writeAudit(db, { actorId: actor.id, action: "promise.run", entityType: "promise_check", entityId: null, after: { msg } });
  return msg;
}
