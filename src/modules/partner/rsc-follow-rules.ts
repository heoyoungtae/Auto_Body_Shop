// 관제 기록 → 우리 공정 진행(계산만, 대표 2026-12-05 "관제를 읽어들여 우리 공정을 진행").
// - 우리 공정마다 대응하는 관제 작업(설정 대응표)이 있으면: 그 작업을 가진 파츠가 모두 끝나면 끝, 하나라도 하고 있으면 작업 중.
// - 대응하는 관제 작업이 없는 공정(외주·연마·보정, 또는 관제에 그 작업이 없는 차): 차례상 다음 관제 작업이 끝날 때 함께 끝.
//   다음이 없으면 관제 작업이 모두 끝날 때.
// - 담당 = 끝낸 사람(출고 자동 완료처럼 없으면 시작한 사람). 재작업은 건드리지 않는다.
//   우리 앱에서 이미 끝낸 공정도 관제가 끝났으면 관제 값으로 소급한다(대표 2026-12-05, 바뀌기 전·후는 변경 기록에).
import { isProcess, minutesBetween, PROCESSES, splitMinutes } from "@/modules/repair/work-rules";
import type { RscDetail, RscDetailTask } from "./rsc";

export type FollowStep = { id: string; process: string; seq: number; stdMinutes: number | null; startedAt: Date | null; endedAt: Date | null; assignee: string | null };
export type FollowUpdate = { id: string; process: string; rscTasks: string[]; start?: Date; end?: Date; worker: string | null; minutes?: number };

const rank = (p: string) => (isProcess(p) ? PROCESSES[p].rank : 99);
const done = (t: RscDetailTask) => !!t.completedAt || t.status === "완료";
/** 작업 중 = 관제에서 누가 잡았을 때(대표 2026-12-11, 잡은 사람 칸이 있는 응답만. 부품은 사람이 잡지 않아 상태로) */
const doing = (t: RscDetailTask) => !done(t) && (t.claimKnown && t.name !== "부품" ? !!t.claimed : !!t.workStartedAt || t.status === "진행중" || t.status === "진행 중");

/** 관제 작업 하나를 한 사람: 완료한 사람, 없으면 시작한 사람 */
function workerOf(d: RscDetail, taskId: number) {
  const ev = d.events.filter((e) => e.taskId === taskId && e.worker).sort((a, b) => b.at.getTime() - a.at.getTime());
  return ev.find((e) => e.event === "completed")?.worker ?? ev.find((e) => e.event === "started")?.worker ?? null;
}

export function planFollow(steps: FollowStep[], d: RscDetail, map: Record<string, string[]>): FollowUpdate[] {
  const tasksOf = (p: string) => d.tasks.filter((t) => (map[t.name] ?? []).includes(p));
  const live = steps.filter((s) => s.process !== "rework").sort((a, b) => rank(a.process) - rank(b.process) || a.seq - b.seq);
  type St = { start?: Date; end?: Date; worker: string | null; tasks: RscDetailTask[] };
  const state = new Map<string, St>();
  for (const s of live) {
    const ts = tasksOf(s.process);
    if (!ts.length) continue;
    const starts = ts.map((t) => t.workStartedAt ?? (done(t) || doing(t) ? t.startedAt : null)).filter((x): x is Date => !!x);
    const start = starts.length ? new Date(Math.min(...starts.map((x) => x.getTime()))) : undefined;
    if (ts.every(done)) {
      const last = [...ts].sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
      const end = last[0].completedAt ?? undefined;
      const worker = last.map((t) => workerOf(d, t.id)).find(Boolean) ?? null;
      state.set(s.id, { start: start ?? end, end, worker, tasks: ts });
    } else if (ts.some(doing)) {
      const now = ts.filter(doing).sort((a, b) => (b.workStartedAt?.getTime() ?? 0) - (a.workStartedAt?.getTime() ?? 0));
      state.set(s.id, { start, worker: now[0].claimKnown ? (now[0].claimedBy ?? null) : workerOf(d, now[0].id), tasks: ts });
    }
  }
  // 대응하는 관제 작업이 없는 공정: 차례상 다음 관제 작업이 끝날 때 함께
  const allDone = d.tasks.length > 0 && d.tasks.every(done);
  const lastEnd = d.tasks.map((t) => t.completedAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
  for (const [i, s] of live.entries()) {
    if (tasksOf(s.process).length) continue;
    const next = live.slice(i + 1).find((x) => tasksOf(x.process).length && rank(x.process) >= rank(s.process));
    const n = next ? state.get(next.id) : undefined;
    if (next ? n?.end : allDone && lastEnd) {
      const end = next ? n!.end! : new Date(lastEnd);
      state.set(s.id, { start: end, end, worker: next ? n!.worker : null, tasks: [] });
    }
  }
  // 같은 관제 작업을 나눠 받는 공정(조색·마스킹·도장·건조)은 실제 시간을 표준 시간 비율로 나눈다
  const byKey = new Map<string, FollowStep[]>();
  for (const s of live) {
    const st = state.get(s.id);
    if (!st?.end || !st.tasks.length) continue;
    const k = st.tasks.map((t) => t.id).sort().join(",");
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  const minutes = new Map<string, number>();
  for (const group of byKey.values()) {
    const st = state.get(group[0].id)!;
    const total = st.start && st.end ? minutesBetween(st.start, st.end) : 0;
    splitMinutes(total, group.map((g) => g.stdMinutes ?? 0)).forEach((m, i) => minutes.set(group[i].id, m));
  }
  const out: FollowUpdate[] = [];
  for (const s of live) {
    const st = state.get(s.id);
    if (!st) continue;
    // 우리 앱에서 이미 끝낸 공정도 관제가 끝났으면 관제 값으로 소급(대표 2026-12-05). 관제가 아직 안 끝났으면 그대로 둔다
    if (!st.end && (s.startedAt || s.endedAt)) continue;
    out.push({ id: s.id, process: s.process, rscTasks: [...new Set(st.tasks.map((t) => t.name))], start: st.start, end: st.end, worker: st.worker, minutes: st.end ? (minutes.get(s.id) ?? 0) : undefined });
  }
  return out;
}

/** 이 공정이 받는 관제 작업 이름(화면 표시용). 없으면 빈 글 */
export function rscNameOf(process: string, map: Record<string, string[]>) {
  return Object.entries(map)
    .filter(([, ps]) => ps.includes(process))
    .map(([k]) => k)
    .join("·");
}

const WEEK = 7 * 86_400_000;
/**
 * 같은 번호판 관제 차 가운데 이 수리 건의 차(대표 2026-12-07, 03소8346 재접수: 출고 2시간 뒤 같은 번호판으로 관제 차가 새로 생김).
 * 새것부터 보며 수리 건보다 7일 넘게 먼저 생긴 차(예전 입고)는 뺀다. 그리고 이 수리 건 뒤에 같은 차로 연 수리 건(laterRoAts)이 있고
 * 관제 차가 생긴 때가 그 뒤 수리 건에 더 가까우면 그 뒤 수리 건의 차로 본다(앞 건 기록에 새 관제 차 공정이 섞이지 않게).
 * 생긴 때를 모르는 관제 차는 예전처럼 이 수리 건 것으로 본다
 */
export function pickRscCar<T extends { createdAt: Date | null }>(newestFirst: readonly T[], roAt: Date, otherRoAts: readonly Date[] = [], notBefore: Date | null = null): T | null {
  for (const d of newestFirst) {
    // 부품대기 재입고(대표 2026-12-07): 먼저 출고한 뒤에 생긴 관제 차만 이 방문 것. 생긴 때를 모르면 고르지 않는다
    if (notBefore && (!d.createdAt || d.createdAt.getTime() < notBefore.getTime())) continue;
    if (!d.createdAt) return d;
    const c = d.createdAt.getTime();
    if (c < roAt.getTime() - WEEK) continue;
    const mine = Math.abs(c - roAt.getTime());
    // 같은 차의 다른 수리 건(앞·뒤 모두)에 더 가까운 관제 차는 그 건 것: 재접수 건이 관제에 새 차가 아직 없을 때 앞 건 관제 차를 따라가지 않게
    if (otherRoAts.some((t) => t.getTime() !== roAt.getTime() && c >= t.getTime() - WEEK && Math.abs(c - t.getTime()) < mine)) continue;
    return d;
  }
  return null;
}

/**
 * 우리 앱 기준(대표 2026-12-15 "우리 앱을 기준으로 한다는 원칙"): 관제 값을 우리 칸에 어떻게 받나.
 * - follow: 예전처럼 관제를 따라감(설정에서 '우리 앱 기준'을 끔)
 * - fill: 상품화가 먼저 완료된 주문 — 우리 칸이 빈 곳만 관제 값으로 채움, 관제에는 아무것도 안 보냄
 * - fix: 진행 중인 차 — 관제 값을 받지 않고 회사 관제 계정으로 관제를 우리 칸에 맞춤
 * - keep: 우리 공정은 끝났고 상품화는 아직 — 받지도 보내지도 않음
 */
export type BasisMode = "follow" | "fill" | "fix" | "keep";
export function basisMode(o: { appBasis: boolean; fillDone: boolean }, c: { spDone: boolean; woDone: boolean }): BasisMode {
  if (!o.appBasis) return "follow";
  if (c.spDone) return o.fillDone ? "fill" : "keep";
  if (c.woDone) return "keep";
  return "fix";
}

/** 관제 값으로 우리 빈 칸만 채우기(fill): 이미 적힌 값은 그대로 */
export function fillOnly(s: { startedAt: Date | null; endedAt: Date | null; assignee: string | null }, u: { start?: Date; end?: Date }, uid: string | null) {
  const set: { startedAt?: Date; endedAt?: Date; assignee?: string; startedBy?: string | null; endedBy?: string } = {};
  if (!s.startedAt && (u.start ?? u.end)) {
    set.startedAt = (u.start ?? u.end) as Date;
    set.startedBy = uid;
  }
  if (!s.endedAt && u.end) {
    set.endedAt = u.end;
    if (uid) set.endedBy = uid;
  }
  if (!s.assignee && uid) set.assignee = uid;
  return set;
}

/**
 * 진행 중인 차(fix): 관제가 우리 칸과 다르면 회사 관제 계정으로 무엇을 보내나(순수 함수).
 * - 관제는 끝, 우리는 안 끝남 → 완료 취소(우리가 시작도 안 했으면 시작 취소도)
 * - 관제는 시작, 우리는 시작 전 → 시작 취소
 * - 관제는 다른 사람이 잡음, 우리 담당 있음 → 작업자를 우리 담당으로
 * - 관제는 대기, 우리는 작업 중 → 보내지 않음(우리 칸 그대로, 관제 잡기는 작업자 계정 몫)
 * 관제 시각이 grace 안이면(방금 우리 앱에서 보낸 것일 수 있음) 이번엔 기다린다
 */
export type FixAct = { kind: "none" | "wait" | "cancelComplete" | "reassign"; alsoStart?: boolean } | { kind: "cancelStart" };
export function fixPlan(s: { startedAt: Date | null; endedAt: Date | null; assignee: string | null }, u: { start?: Date; end?: Date; auto: boolean; follow?: boolean; reset?: boolean }, uid: string | null, now: Date, graceMs: number): FixAct {
  if (u.auto) return { kind: "none" };
  const t = u.end ?? u.start;
  if (u.end) {
    if (s.endedAt) return { kind: "none" };
    if (t && now.getTime() - t.getTime() < graceMs) return { kind: "wait" };
    return { kind: "cancelComplete", alsoStart: !s.startedAt };
  }
  if (u.reset) return { kind: "none" };
  if (u.start && !s.startedAt) {
    if (now.getTime() - u.start.getTime() < graceMs) return { kind: "wait" };
    return { kind: "cancelStart" };
  }
  if (u.follow && s.assignee && uid !== s.assignee) return { kind: "reassign" };
  return { kind: "none" };
}
