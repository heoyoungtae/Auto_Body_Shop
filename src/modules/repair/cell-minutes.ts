// 공정 칸 시간(대표 2026-12-17 "작업자가 있는 칸은 작업시간만", "제안대로 진행"): 작업 공정판·작업장 태블릿·휴대폰 '내 작업'이 같이 쓴다.
// 끝난 칸 = 끝낼 때 저장한 작업 시간(그 작업자 출퇴근 안, 휴게·휴일 뺌, 같이 시작한 칸끼리 표준 시간 비율로 나눔).
// 작업 중 칸 = 같은 방식으로 지금까지 센 값. 퇴근 뒤·휴게·휴일에는 숫자가 멈춘다. 담당이 없는 칸은 설정 업무 시간 방식.
import type { Db } from "@/db/client";
import { addDays, seoulDate } from "@/modules/platform/time";
import { workerDays } from "@/modules/staff/punch";
import { attendanceMinutes, splitMinutes, workMinutes } from "./work-rules";

type Hours = { on: boolean; start: string; end: string; breakStart: string; breakEnd: string };
export type MinCell = { id: string; startedAt: Date | null; endedAt: Date | null; assignee: string | null; actualMinutes?: number | null; stdMinutes?: number };

const wall = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60_000));

/** 칸 id → 작업 분. 시작하지 않은 칸은 없음 */
export async function cellMinutes(db: Db, cells: MinCell[], hours: Hours, isOpen: (iso: string) => boolean, now = new Date()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const live = new Map<string, MinCell[]>();
  for (const c of cells) {
    if (!c.startedAt) continue;
    if (c.endedAt) {
      out.set(c.id, c.actualMinutes ?? wall(c.startedAt, c.endedAt));
      continue;
    }
    if (!c.assignee) {
      out.set(c.id, workMinutes(c.startedAt, now, hours, isOpen));
      continue;
    }
    // 한 사람이 한 번에 시작한 칸들은 끝낼 때처럼 묶어서 재고 표준 시간 비율로 나눈다
    const k = `${c.startedAt.getTime()}|${c.assignee}`;
    live.set(k, [...(live.get(k) ?? []), c]);
  }
  if (!live.size) return out;
  const today = seoulDate(now);
  const days = new Map<string, Awaited<ReturnType<typeof workerDays>>>();
  if (hours.on) {
    const first = new Map<string, Date>();
    for (const g of live.values()) {
      const who = g[0].assignee!;
      const t = g[0].startedAt!;
      if (!first.has(who) || t < first.get(who)!) first.set(who, t);
    }
    await Promise.all([...first.entries()].map(async ([who, t]) => days.set(who, await workerDays(db, who, addDays(seoulDate(t), -1), today))));
  }
  for (const g of live.values()) {
    const who = g[0].assignee!;
    const total = attendanceMinutes(g[0].startedAt!, now, hours, (iso) => days.get(who)?.get(iso), isOpen);
    const parts = g.length > 1 ? splitMinutes(total, g.map((c) => c.stdMinutes ?? 0)) : [total];
    g.forEach((c, i) => out.set(c.id, parts[i]));
  }
  return out;
}
