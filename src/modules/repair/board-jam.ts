// 작업 보드 정체 구간(대표 2026-12-07 "현재 정체구간을 단계별로 배경색으로", "원활은?", "차량별 격줄 색상도 유지").
// 대기 칸 = 앞 작업(같은 파츠의 앞 차례 작업, 차 단위 칸은 그 차의 앞 차례 작업 모두)이 끝났는데 아직 아무도 시작하지 않은 칸(잡기만 한 칸 포함).
// 기다린 시간 = 앞 작업이 마지막으로 끝난 때(앞 작업이 없으면 작업 지시서 만든 때)부터 지금까지 그대로
// (대표 2026-12-19 "대기 공정칸은 출퇴근 상관없이 시작과 끝시간으로": 업무 시간·휴게·휴일을 빼지 않음).
// 작업(열)마다 가장 오래 기다린 시간·대기 칸 수로 원활(초록)·주의(노랑)·정체(빨강). 기준은 설정 › 작업·검사 기준 › 파츠×작업.
import { PROCESSES, type Process } from "./work-rules";
import type { JamCfg } from "./parts-task";

export type JamLevel = "ok" | "warn" | "jam";
export const JAM_LABEL: Record<JamLevel, string> = { ok: "원활", warn: "주의", jam: "정체" };

export type Cell = { id: string; process: string; part: string | null; startedAt: Date | null; endedAt: Date | null };
export type Car = { createdAt: Date; cells: Cell[] };

const rank = (p: string) => (p in PROCESSES ? PROCESSES[p as Process].rank : 99);

/** 대기 시간(분) = 두 때 사이 그대로(대표 2026-12-19 "대기 공정칸은 출퇴근 상관없이 시작과 끝시간으로") */
export const waitMinutesBetween = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60_000));

/** 칸을 시작할 수 있게 된 때: 같은 파츠(차 단위 칸은 그 차 모든 칸)의 앞 차례 칸이 모두 끝난 때, 앞 칸이 없으면 작업 지시서 만든 때. 앞 칸이 남았으면 null */
export function readyAt(car: Car, c: Cell): Date | null {
  const prev = car.cells.filter((x) => x.id !== c.id && (c.part ? x.part === c.part : true) && rank(x.process) < rank(c.process));
  if (prev.some((x) => !x.endedAt)) return null;
  return prev.reduce<Date>((t, x) => (x.endedAt! > t ? x.endedAt! : t), car.createdAt);
}

/** 칸이 언제부터 기다렸나(아직 시작 안 한 칸). 기다리는 칸이 아니면 null */
export function waitSince(car: Car, c: Cell): Date | null {
  if (c.startedAt || c.endedAt) return null;
  return readyAt(car, c);
}

/**
 * 대기 시간(분) 하나의 셈. 작업 보드(기다리는 칸, 지금까지)·28. 작업시간 분석·25. 관제 기록 분석(시작한 칸, 시작까지)이 같이 쓴다.
 * 시작한 칸: 시작할 수 있게 된 때 → 시작(앞 칸보다 먼저 시작했으면 0). 시작 안 한 칸: 기다리는 중이면 지금까지. 모르면 null
 */
export function cellWait(car: Car, c: Cell, now: Date): number | null {
  if (c.startedAt) {
    const prev = car.cells.filter((x) => x.id !== c.id && (c.part ? x.part === c.part : true) && rank(x.process) < rank(c.process));
    const ready = prev.reduce<Date>((t, x) => (x.endedAt && x.endedAt > t ? x.endedAt : t), car.createdAt);
    return c.startedAt > ready ? waitMinutesBetween(ready, c.startedAt) : 0;
  }
  if (c.endedAt) return null;
  const t = readyAt(car, c);
  return t ? waitMinutesBetween(t, now) : null;
}

export function levelOf(minutes: number, cells: number, cfg: JamCfg): JamLevel {
  if (minutes >= cfg.jamMin || (cfg.jamCells > 0 && cells >= cfg.jamCells)) return "jam";
  if (minutes >= cfg.warnMin || (cfg.warnCells > 0 && cells >= cfg.warnCells)) return "warn";
  return "ok";
}

export type TaskJam = { level: JamLevel; cells: number; maxMin: number };

/**
 * 작업(열)마다 정체 단계와 칸마다 기다린 분(시작~지금 그대로)
 */
export function boardJam(cars: Car[], tasks: string[], cfg: JamCfg, now: Date) {
  const wait = new Map<string, number>();
  for (const car of cars)
    for (const c of car.cells) {
      if (c.startedAt || c.endedAt) continue;
      const w = cellWait(car, c, now);
      if (w != null) wait.set(c.id, w);
    }
  const byTask: Record<string, TaskJam> = {};
  for (const t of tasks) {
    const ws = cars.flatMap((car) => car.cells.filter((c) => c.process === t && wait.has(c.id)).map((c) => wait.get(c.id)!));
    const maxMin = ws.length ? Math.max(...ws) : 0;
    byTask[t] = { level: levelOf(maxMin, ws.length, cfg), cells: ws.length, maxMin };
  }
  return { byTask, wait };
}

/** 칸 하나의 단계(기다린 시간만으로) */
export const cellLevel = (min: number, cfg: JamCfg): JamLevel => (min >= cfg.jamMin ? "jam" : min >= cfg.warnMin ? "warn" : "ok");

/** 120 → "2시간", 90 → "1시간 30분", 40 → "40분" */
export function waitText(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}분`;
  return m >= 10 ? `${h}시간 ${m}분` : `${h}시간`;
}
