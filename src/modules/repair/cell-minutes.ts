// 공정 칸 시간(대표 2026-12-17 "작업자가 있는 칸은 작업시간만", "제안대로 진행", "작업자별 시간은 중복시간을 고려"):
// 작업 공정판·작업장 태블릿·휴대폰 '내 작업'과 칸 끝내기가 같이 쓴다.
// 끝난 칸 = 끝낼 때 저장한 작업 시간. 작업 중 칸 = 같은 방식으로 지금까지 센 값(퇴근 뒤·휴게·휴일에는 멈춤).
// 재는 법: 그 작업자 출근~퇴근 안, 휴게(점심·오전·오후·저녁) 뺌. 한 사람이 칸 여러 개를 겹쳐 하고 있던 동안은
// 그 칸들이 표준 시간 비율로 나눠 가진다(한 사람 시간을 두 번 세지 않음). 담당이 없는 칸은 설정 업무 시간 방식.
import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Db } from "@/db/client";
import { appConfig, workStep } from "@/db/schema";
import { isBusinessDay } from "@/modules/platform/business-days";
import { loadShopCalendar } from "@/modules/platform/calendar";
import { loadPartsTask } from "./parts-task-store";
import { addDays, seoulDate } from "@/modules/platform/time";
import { workerDays } from "@/modules/staff/punch";
import type { WorkHours } from "./parts-task";
import { attendanceMinutes, attendanceRaw, sharedMinutes, workMinutes } from "./work-rules";

export type MinCell = { id: string; process?: string; startedAt: Date | null; endedAt: Date | null; assignee: string | null; actualMinutes?: number | null; stdMinutes?: number };

const wall = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60_000));

/**
 * 한 작업자의 칸들(targets, 아직 안 끝났거나 지금 끝내는 칸)을 now 까지 잰다. 그 사람의 다른 칸(다른 차 포함)과 겹친 동안은 나눠 가진다.
 * 겹침을 볼 칸: 그 사람이 시작했거나 맡은 칸 중 targets 가장 이른 시작 뒤에 끝났거나 아직 안 끝난 칸(부품 칸·진행만·관제만 칸 뺌)
 */
export async function workerMinutes(db: Db, who: string, targets: { id: string; start: Date; std: number }[], hours: WorkHours, isOpen: (iso: string) => boolean, now = new Date()): Promise<Map<string, number>> {
  if (!targets.length) return new Map();
  const lo = new Date(Math.min(...targets.map((t) => t.start.getTime())));
  const others = await db
    .select({ id: workStep.id, start: workStep.startedAt, end: workStep.endedAt, std: workStep.stdMinutes, process: workStep.process, stat: workStep.stat, startedBy: workStep.startedBy, assignee: workStep.assignee })
    .from(workStep)
    .where(and(or(eq(workStep.assignee, who), eq(workStep.startedBy, who)), lte(workStep.startedAt, now), or(isNull(workStep.endedAt), gt(workStep.endedAt, lo)), ne(workStep.process, "parts")));
  const ids = new Set(targets.map((t) => t.id));
  const cells = [
    ...targets.map((t) => ({ id: t.id, start: t.start, end: null as Date | null, std: t.std })),
    ...others
      .filter((o) => !ids.has(o.id) && o.start && (o.startedBy ?? o.assignee) === who && o.stat !== "follow" && o.stat !== "rsc_only")
      .map((o) => ({ id: o.id, start: o.start!, end: o.end, std: o.std })),
  ];
  const days = hours.on ? await workerDays(db, who, addDays(seoulDate(lo), -1), seoulDate(now)) : new Map();
  const dayOf = (iso: string) => days.get(iso);
  const startOf = new Map(targets.map((t) => [t.id, t.start]));
  return sharedMinutes(cells, [...ids], now, (a, b) => attendanceRaw(a, b, hours, dayOf, isOpen), (id) => attendanceMinutes(startOf.get(id)!, now, hours, dayOf, isOpen));
}

/** 칸 id → 작업 분. 시작하지 않은 칸은 없음 */
export async function cellMinutes(db: Db, cells: MinCell[], hours: WorkHours, isOpen: (iso: string) => boolean, now = new Date()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const live = new Map<string, { id: string; start: Date; std: number }[]>();
  for (const c of cells) {
    if (!c.startedAt) continue;
    // 부품 칸은 작업이 아니라 발주(시작)~입고(끝)다(대표 2026-12-17 "부품의 시간은 작업시간과 상관없다. 발주/입고로 봐야"): 달력 시간 그대로
    if (c.process === "parts") {
      out.set(c.id, wall(c.startedAt, c.endedAt ?? now));
      continue;
    }
    if (c.endedAt) {
      out.set(c.id, c.actualMinutes ?? wall(c.startedAt, c.endedAt));
      continue;
    }
    if (!c.assignee) {
      out.set(c.id, workMinutes(c.startedAt, now, hours, isOpen));
      continue;
    }
    live.set(c.assignee, [...(live.get(c.assignee) ?? []), { id: c.id, start: c.startedAt, std: c.stdMinutes ?? 0 }]);
  }
  await Promise.all(
    [...live.entries()].map(async ([who, ts]) => {
      for (const [id, v] of await workerMinutes(db, who, ts, hours, isOpen, now)) out.set(id, v);
    }),
  );
  return out;
}

/**
 * 끝난 칸의 작업 시간을 다시 잰다(대표 2026-12-18 "작업시간 계산은 모두 이것과 연동"): 작업자 출퇴근(정정 반영)·
 * 업무 시작 시각·휴게를 근태 표와 같은 기준으로. 부품 칸·작업자 모르는 관제 자동 완료·옛 추정값은 그대로. 바뀐 칸 수
 */
export async function remeasureCells(db: Db, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const rows = await db
    .select({ id: workStep.id, process: workStep.process, startedAt: workStep.startedAt, endedAt: workStep.endedAt, startedBy: workStep.startedBy, assignee: workStep.assignee, std: workStep.stdMinutes, act: workStep.actualMinutes, rscAuto: workStep.rscAuto, estimated: workStep.estimated })
    .from(workStep)
    .where(inArray(workStep.id, [...new Set(ids)]));
  const [{ hours }, cal] = await Promise.all([loadPartsTask(db), loadShopCalendar(db)]);
  const isOpen = (iso: string) => isBusinessDay(cal, iso);
  let n = 0;
  for (const r of rows) {
    const who = r.startedBy ?? r.assignee;
    if (!r.startedAt || !r.endedAt || !who || r.process === "parts" || r.rscAuto || r.estimated) continue;
    const got = (await workerMinutes(db, who, [{ id: r.id, start: r.startedAt, std: r.std ?? 0 }], hours, isOpen, r.endedAt)).get(r.id) ?? 0;
    if (got === r.act) continue;
    await db.update(workStep).set({ actualMinutes: got }).where(eq(workStep.id, r.id));
    n++;
  }
  return n;
}

/** 한 작업자의 그날(서울) 걸친 끝난 칸들을 다시 잰다 — 근태(출퇴근 정정·연장)가 확정될 때 */
export async function remeasureDay(db: Db, who: string, day: string): Promise<number> {
  const lo = new Date(`${day}T00:00:00+09:00`);
  const hi = new Date(`${addDays(day, 2)}T00:00:00+09:00`); // 자정 넘긴 근무까지
  const rows = await db
    .select({ id: workStep.id })
    .from(workStep)
    .where(and(or(eq(workStep.startedBy, who), and(isNull(workStep.startedBy), eq(workStep.assignee, who))), isNotNull(workStep.endedAt), lt(workStep.startedAt, hi), gt(workStep.endedAt, lo)));
  return remeasureCells(db, rows.map((r) => r.id));
}

const REMEASURE_KEY = "repair.cell_remeasure_sig";
/**
 * 작업 시간 기준(업무 시작·끝·휴게, 설정 › 작업·검사 기준)이 바뀌었거나 새 버전이면 끝난 칸 전부를 한 번 다시 잰다.
 * 1분 보고마다 불리지만 기준 지문이 같으면 아무것도 하지 않는다
 */
export async function remeasureTick(db: Db): Promise<number> {
  const { hours } = await loadPartsTask(db);
  const sig = createHash("sha1").update(JSON.stringify(["v1", hours])).digest("hex").slice(0, 12);
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, REMEASURE_KEY));
  if ((c?.data as { sig?: string } | undefined)?.sig === sig) return 0;
  const now = new Date();
  // 먼저 지문을 적어 두어 다음 보고가 겹쳐 돌지 않게 한다
  await db.insert(appConfig).values({ key: REMEASURE_KEY, data: { sig, running: true }, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: { sig, running: true }, updatedAt: now } });
  const rows = await db.select({ id: workStep.id }).from(workStep).where(and(isNotNull(workStep.endedAt), isNotNull(workStep.startedAt), ne(workStep.process, "parts")));
  let n = 0;
  for (let i = 0; i < rows.length; i += 200) n += await remeasureCells(db, rows.slice(i, i + 200).map((r) => r.id));
  await db.update(appConfig).set({ data: { sig, changed: n }, updatedAt: new Date() }).where(eq(appConfig.key, REMEASURE_KEY));
  return n;
}
