// 공정 칸 시간(대표 2026-12-17 "작업자가 있는 칸은 작업시간만", "제안대로 진행", "작업자별 시간은 중복시간을 고려"):
// 작업 공정판·작업장 태블릿·휴대폰 '내 작업'과 칸 끝내기가 같이 쓴다.
// 끝난 칸 = 끝낼 때 저장한 작업 시간. 작업 중 칸 = 같은 방식으로 지금까지 센 값(퇴근 뒤·휴게·휴일에는 멈춤).
// 재는 법: 그 작업자 출근~퇴근 안, 휴게(점심·오전·오후·저녁) 뺌. 한 사람이 칸 여러 개를 겹쳐 하고 있던 동안은
// 그 칸들이 표준 시간 비율로 나눠 가진다(한 사람 시간을 두 번 세지 않음). 담당이 없는 칸은 설정 업무 시간 방식.
import { and, eq, gt, isNull, lte, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { workStep } from "@/db/schema";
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
