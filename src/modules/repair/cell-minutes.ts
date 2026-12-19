// 공정 칸 시간(대표 2026-12-17 "작업자가 있는 칸은 작업시간만", 2026-12-19 "공정칸의 작업시간은 작업자 출퇴근 시간을 기준으로"):
// 작업 공정판·작업장 태블릿·휴대폰 '내 작업'과 칸 끝내기가 같이 쓴다.
// 끝난 칸 = 끝낼 때 저장한 작업 시간. 작업 중 칸 = 같은 방식으로 지금까지 센 값(퇴근 뒤·휴게·휴일에는 멈춤).
// 재는 법: 칸마다 그 작업자 출근~퇴근 안, 휴게(점심·오전·오후·저녁) 뺌. 다른 칸과 겹쳐도 나누지 않는다
// (대표 2026-12-19: 겹친 시간 고려는 작업시간 분석에 해당). 담당이 없는 칸은 설정 업무 시간 방식.
import type { Db } from "@/db/client";
import { addDays, seoulDate } from "@/modules/platform/time";
import { workerDays } from "@/modules/staff/punch";
import type { WorkHours } from "./parts-task";
import { attendanceRaw, ownMinutes, workMinutes } from "./work-rules";

export type MinCell = { id: string; process?: string; startedAt: Date | null; endedAt: Date | null; assignee: string | null; actualMinutes?: number | null; stdMinutes?: number };

const wall = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60_000));

/** 한 작업자의 칸들(targets, 아직 안 끝났거나 지금 끝내는 칸)을 칸마다 시작~now 로 잰다(그 작업자 출퇴근 안, 휴게 뺌) */
export async function workerMinutes(db: Db, who: string, targets: { id: string; start: Date; std: number }[], hours: WorkHours, isOpen: (iso: string) => boolean, now = new Date()): Promise<Map<string, number>> {
  if (!targets.length) return new Map();
  const lo = new Date(Math.min(...targets.map((t) => t.start.getTime())));
  const days = hours.on ? await workerDays(db, who, addDays(seoulDate(lo), -1), seoulDate(now)) : new Map();
  const dayOf = (iso: string) => days.get(iso);
  // 출퇴근 기록이 없는 날·근무시간 밖에서만 한 칸은 0(대표 2026-12-18)
  return ownMinutes(targets.map((t) => ({ id: t.id, start: t.start, end: null })), now, (a, b) => attendanceRaw(a, b, hours, dayOf, () => false));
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
