// 관제 지난 기록으로 공정 ↔ 방 짝 맞추기(대표 2026-12-05 "기존 관제 데이터를 보고 공정과 작업장 짝을 맞출 수 있지 않나", '추천안으로 만들기').
// 관제는 읽기만 한다. 차마다 상세(파츠별 작업과 그 작업을 한 방 workspace_location, 이동 기록)를 읽어
// 작업(탈착·판금·샌딩·조색/도장·부착)마다 어느 방에서 했는지 센다. 결과는 추천으로만 보이고, 대표·공장장이 확인하고 적용한다.
import type { WorkplaceKind } from "@/db/schema/branch";
import type { RscDetail } from "@/modules/partner/rsc";
import { zoneOfRsc, type FloorPlan } from "./floor-plan";

/** 관제 작업 → 그 일을 하는 방의 작업장 종류(처음 값. 설정 › 배치도 '방 종류 배우기', 대표 2026-12-09) */
export const TASK_KIND: Record<string, WorkplaceKind> = { 탈착: "panel", 판금: "panel", 부착: "panel", 샌딩: "sand", "조색/도장": "paint" };
/** 방 종류를 정하는 데 쓰는 최소 작업 수·차지 비율(처음 값. 정책값 floor.learn_min·floor.learn_share_pct) */
export const LEARN_MIN = 3;
export const LEARN_SHARE = 0.5;
export type LearnOpts = { kinds: Record<string, WorkplaceKind>; min: number; share: number };
export const DEFAULT_LEARN_OPTS: LearnOpts = { kinds: TASK_KIND, min: LEARN_MIN, share: LEARN_SHARE };

export type LearnCount = { room: string; n: number };
export type FloorLearn = {
  at: string;
  cars: number;
  tasks: number;
  /** 관제 작업 → 방별 작업 수(많은 순) */
  byTask: Record<string, LearnCount[]>;
};

/** 작업을 한 방: 관제가 작업에 적은 방, 없으면 작업 시작 때 그 파츠가 있던 방(이동 기록) */
function roomOf(d: RscDetail, t: RscDetail["tasks"][number]): string | null {
  if (t.room) return t.room;
  const at = t.workStartedAt ?? t.startedAt;
  if (!at) return null;
  const mv = d.moves.filter((m) => m.partId === t.partId && m.at <= at && m.to).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  return mv?.to ?? null;
}

/** 순수 계산: 차 상세 여럿 → 작업별 방 수 */
export function learnRooms(details: RscDetail[], now = new Date()): FloorLearn {
  const by = new Map<string, Map<string, number>>();
  let tasks = 0;
  for (const d of details)
    for (const t of d.tasks) {
      if (!t.startedAt && !t.workStartedAt && !t.completedAt) continue;
      const room = roomOf(d, t);
      if (!room) continue;
      tasks++;
      const m = by.get(t.name) ?? new Map<string, number>();
      m.set(room, (m.get(room) ?? 0) + 1);
      by.set(t.name, m);
    }
  const byTask: Record<string, LearnCount[]> = {};
  for (const [task, m] of by) byTask[task] = [...m].map(([room, n]) => ({ room, n })).sort((a, b) => b.n - a.n || a.room.localeCompare(b.room, "ko"));
  return { at: now.toISOString(), cars: details.length, tasks, byTask };
}

export type ZoneLearn = { kind: WorkplaceKind | null; counts: { task: string; n: number }[]; total: number };

/** 구역마다 관제에서 한 작업 수와, 한 종류가 충분히 많으면 그 작업장 종류 */
export function zoneLearn(plan: FloorPlan, l: FloorLearn | null, o: LearnOpts = DEFAULT_LEARN_OPTS): Record<string, ZoneLearn> {
  const out: Record<string, ZoneLearn> = {};
  if (!l) return out;
  for (const [task, rooms] of Object.entries(l.byTask))
    for (const r of rooms) {
      const z = zoneOfRsc(plan, r.room);
      if (!z) continue;
      const e = (out[z.id] ??= { kind: null, counts: [], total: 0 });
      e.counts.push({ task, n: r.n });
      e.total += r.n;
    }
  for (const e of Object.values(out)) {
    e.counts.sort((a, b) => b.n - a.n);
    const kinds = new Map<WorkplaceKind, number>();
    for (const c of e.counts) if (o.kinds[c.task]) kinds.set(o.kinds[c.task], (kinds.get(o.kinds[c.task]) ?? 0) + c.n);
    const top = [...kinds].sort((a, b) => b[1] - a[1])[0];
    if (top && e.total >= o.min && top[1] / e.total >= o.share) e.kind = top[0];
  }
  return out;
}

/**
 * 공정별 작업장 종류 추천: 관제 작업에 대응한 우리 공정마다, 그 작업을 한 방들의 종류(작업 수 많은 순).
 * 대응 없는 공정·기록 없는 공정은 지금 값 그대로. 추천에 없는 지금 종류는 뒤에 남긴다(3개까지).
 */
export function suggestWpKinds(
  cur: Record<string, readonly WorkplaceKind[]>,
  map: Record<string, string[]>,
  plan: FloorPlan,
  l: FloorLearn | null,
  o: LearnOpts = DEFAULT_LEARN_OPTS,
): { kinds: Record<string, WorkplaceKind[]>; why: Record<string, string> } {
  const zl = zoneLearn(plan, l, o);
  const kinds: Record<string, WorkplaceKind[]> = Object.fromEntries(Object.entries(cur).map(([p, ks]) => [p, [...ks]]));
  const why: Record<string, string> = {};
  if (!l) return { kinds, why };
  for (const [task, procs] of Object.entries(map)) {
    const rooms = l.byTask[task] ?? [];
    const score = new Map<WorkplaceKind, number>();
    const words: string[] = [];
    for (const r of rooms) {
      const z = zoneOfRsc(plan, r.room);
      const k = z ? zl[z.id]?.kind : null;
      words.push(`${r.room} ${r.n}`);
      if (k) score.set(k, (score.get(k) ?? 0) + r.n);
    }
    if (!score.size) continue;
    const learned = [...score].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    for (const p of procs) {
      if (!kinds[p]) continue;
      kinds[p] = [...learned, ...kinds[p].filter((k) => !learned.includes(k))].slice(0, 3);
      why[p] = `관제 ${task}: ${words.slice(0, 4).join(", ")}`;
    }
  }
  return { kinds, why };
}
