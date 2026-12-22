// 수리 사진 공정 나누기(대표 2026-12-09 "진행"): 찍은 시각을 작업 공정 칸의 시작~끝(테크베이 차는 관제 값)에 맞춘다.
// 첫 작업 시작 전 = 진단, 모든 작업 끝난 뒤 출고 검사자가 올린 사진 = 출고 검사(대표 2026-12-09 "손상 전은 진단, 완성은 출고검사", 2026-12-13 "출고검사 당사자가 올린 사진"), 그 사이는 그 시각에 하던 작업(같은 파츠 먼저, 나중에 시작한 것 먼저).
// 작업과 작업 사이 빈 시간은 바로 앞에 끝난 작업으로 본다. 부품 칸(부품 기다림)은 사진 칸으로 쓰지 않고, 첫 작업 시작 직후(판금·샌딩·도장 전) 사진은 작업 전(대표 2026-12-13). 시각이 없으면 '작업 중'. 직원이 고친 공정(photo_meta.stage)이 있으면 그것이 먼저.
// 장소는 관제 이동 기록(rsc_log move)으로 찍은 시각에 그 파츠가 있던 자리.

/** 사진 기록 화면의 칸(입고·진단은 사진 자리로, 작업 사진만 시각으로 나눈다) */
export const STAGES = {
  intake: "입고",
  close: "진단",
  detach: "탈거",
  parts: "부품",
  sheet: "판금",
  putty: "샌딩",
  paint: "조색/도장",
  assemble: "장착",
  work: "작업 중",
  inspect: "출고 검사",
} as const;
export type Stage = keyof typeof STAGES;
export const isStage = (s: unknown): s is Stage => typeof s === "string" && s in STAGES;
/** 예전 칸 이름(손상 전·완성)으로 고쳐 둔 값 읽기 */
export const stageOf = (s: unknown): Stage | null => (s === "before" ? "close" : s === "done" ? "inspect" : isStage(s) ? s : null);
/** 작업 공정 칸 */
export const WORK_STAGES: Stage[] = ["detach", "parts", "sheet", "putty", "paint", "assemble", "work"];
/** 직원이 작업 사진에 고를 수 있는 칸(작업 전 사진은 진단, 끝난 뒤 사진은 출고 검사) */
export const FIX_STAGES: Stage[] = ["close", ...WORK_STAGES, "inspect"];
/** 목록 '단계별 사진' 4칸 */
export const GROUPS = { intake: ["intake"], close: ["close"], work: ["detach", "parts", "sheet", "putty", "paint", "assemble", "work"], inspect: ["inspect"] } as const satisfies Record<string, Stage[]>;
export const GROUP_LABEL = { intake: "입고", close: "진단", work: "작업", inspect: "검사" } as const;

/** 공정 칸 이름 → 사진 칸(조색·마스킹·건조는 도장으로, 연마도 도장으로, 외주·보정·재작업은 작업 중) */
export function stageOfProcess(p: string): Stage {
  if (p === "detach" || p === "parts" || p === "sheet" || p === "putty" || p === "assemble") return p;
  if (p === "paint" || p === "color" || p === "mask" || p === "dry" || p === "polish") return "paint";
  return "work";
}

export type StepSpan = { id: string; process: string; part: string | null; startedAt: Date | null; endedAt: Date | null; /** 출고 때 관제가 저절로 완료한 칸 */ auto?: boolean; /** 관제 파츠 번호(같은 이름 파츠 구분, prefer 에 "p번호"로 맞춤) */ pid?: number | null; /** 이 칸을 한 사람(우리 칸 담당 id·관제에서 끝낸 사람 이름) — 사진 올린 사람과 맞춤 */ who?: readonly string[] };

/** 사진 칸으로 쓰지 않는 공정: 부품(부품 기다림·도착, 사람이 차에서 하는 작업이 아님) */
const NOT_PHOTO = new Set(["parts", "rework"]);
/** 손대는 작업(판금·샌딩·도장 무리): 이 작업이 시작되기 전 사진은 '작업 전'일 수 있고, 모두 끝난 뒤 사진은 '출고 검사' */
const WORK = new Set(["sheet", "putty", "paint", "color", "mask", "dry", "polish"]);

/**
 * 믿을 만한 작업 시각만 남긴다(대표 2026-12-09 "관제의 시작과 끝이 나중에 눌러진 경우는?", 2026-12-13 정밀 검토):
 * 출고 때 저절로 완료한 칸, 시작~끝이 burst 분 안인 칸(함께 누름)은 뺀다.
 * 여러 파츠를 한꺼번에 끝으로 누른 칸은 쓴다: 운영 관제 50대에서 완료 칸 48%가 이렇게 눌렸고 대부분 한 사람이 차 한 대를 실제로 1~2시간 일한 것(2026-12-13 확인).
 * doubt = 뺀 칸이 있음
 */
export function trustSpans(steps: readonly StepSpan[], burst: number): { spans: StepSpan[]; doubt: boolean } {
  const b = burst * 60_000;
  const out = steps.filter((s) => {
    if (!s.startedAt) return false;
    if (s.auto) return false;
    if (!s.endedAt) return true;
    if (b > 0 && s.endedAt.getTime() - s.startedAt.getTime() < b) return false;
    return true;
  });
  const started = steps.filter((s) => s.startedAt && !NOT_PHOTO.has(s.process)).length;
  return { spans: out, doubt: out.filter((s) => !NOT_PHOTO.has(s.process)).length < started };
}

/** 나누기 기준(설정 › 테크베이 › 관제 따라가기). before = 첫 작업 시작 뒤 이 분 안(판금·샌딩·도장 전)에 찍은 사진은 '작업 전'(진단).
 *  allDone = 그 차의 작업 칸이 장착까지 모두 끝남(시작 안 한 칸 포함해 따짐). false 면 아직 남은 작업이 있어 '출고 검사'로 보지 않는다
 *  (대표 2026-12-13 "도장이 끝나도 장착이 남아 있다": 작업자는 자기 공정 중이나 끝낸 뒤 찍는다) */
export type StageOpts = {
  before?: number;
  allDone?: boolean;
  /** 사진을 올린 사람이 이 차의 출고 검사자(대표 2026-12-13 "출고검사 당사자가 공정이 완료된 뒤에 올린 사진"). 아니면 다 끝난 뒤 사진도 마지막 작업(장착) 사진 */
  inspector?: boolean;
  /** 사진을 올린 사람(id·이름). 그 사람이 한 칸을 먼저 본다(대표 2026-12-22 "탈거 두 건이 동정일 샌딩 같은데") */
  by?: readonly string[];
  /** 올린 사람이 찍은 뒤 이 분 안에 시작한 같은 파츠 칸은 그 칸 사진(사진부터 찍고 칸을 늦게 누름, 설정) */
  after?: number;
  /** 올린 사람 칸을 찾을 칸들: 함께 누름(시작=끝)으로 trustSpans 에서 뺀 칸도 넣는다(출고 자동 완료만 뺌).
   *  작업자는 일을 하고 칸 시작·끝을 같이 누르며 그때 사진을 찍는다(123나2239 김은주 장착 11:39~11:39·사진 11:39, 대표 2026-12-22 "정밀하게 검토") */
  mine?: readonly StepSpan[];
};

/**
 * 찍은 시각 → 칸. margin = 작업이 끝난 뒤 이 분까지 찍은 사진은 그 작업 사진으로 본다(설정).
 * prefer = 사진이 붙은 파츠(결과보고서 항목 요N 이 맡은 관제 파츠들, 없으면 사진이 붙은 공정 칸의 파츠) — 같은 파츠 작업을 먼저 고른다
 * 부품 칸(부품 기다림)은 사진 칸으로 쓰지 않는다(대표 2026-12-13 10라0363 '부품 12장'은 작업 전 사진이었음)
 */
export function stageAt(t: Date | null, steps: readonly StepSpan[], margin: number, prefer?: string | readonly string[] | null, o: StageOpts = {}): { stage: Stage; stepId: string | null } {
  if (!t) return { stage: "work", stepId: null };
  const ss = steps.filter((s) => s.startedAt && !NOT_PHOTO.has(s.process));
  // 누른 시각이 있는 칸 전부(함께 누름 포함, 출고 자동 완료 뺌): 첫 작업 시각·올린 사람 칸 찾기에 쓴다
  const pressed = (o.mine ?? ss).filter((s) => s.startedAt && !NOT_PHOTO.has(s.process) && !s.auto);
  if (!ss.length && !pressed.length) return { stage: "work", stepId: null };
  const tt = t.getTime();
  const m = margin * 60_000;
  const first = Math.min(...(pressed.length ? pressed : ss).map((s) => s.startedAt!.getTime()));
  if (tt < first) return { stage: "close", stepId: null };
  const work = (pressed.length ? pressed : ss).filter((s) => WORK.has(s.process));
  // 작업 전 사진: 탈거를 시작하고 차 앞에서 먼저 찍는 사진(판금·샌딩·도장 시작 전, before 분 안)
  const firstWork = work.length ? Math.min(...work.map((s) => s.startedAt!.getTime())) : Infinity;
  if (o.before && tt < first + o.before * 60_000 && tt < firstWork) return { stage: "close", stepId: null };
  // 출고 검사 사진: 장착까지 모든 작업이 끝난 뒤(여유 시간 지나) 출고 검사자가 올린 사진만. 그 밖은 아래에서 마지막에 끝난 작업(장착 등) 사진
  const last = ss.length && o.allDone !== false && ss.every((s) => s.endedAt) ? Math.max(...ss.map((s) => s.endedAt!.getTime())) : Infinity;
  if (o.inspector && tt > last + m) return { stage: "inspect", stepId: null };
  const want = new Set(prefer == null ? [] : typeof prefer === "string" ? [prefer] : prefer);
  // 관제 파츠 번호("p번호")가 맞으면 가장 먼저, 그다음 파츠 이름
  const score = (s: StepSpan) => (s.pid != null && want.has(`p${s.pid}`) ? 2 : want.has(s.part ?? "") ? 1 : 0);
  const pick = (xs: StepSpan[]) => [...xs].sort((a, b) => score(b) - score(a) || b.startedAt!.getTime() - a.startedAt!.getTime())[0];
  const now = ss.filter((s) => s.startedAt!.getTime() <= tt && tt <= (s.endedAt ? s.endedAt.getTime() + m : Infinity));
  // 올린 사람의 칸 먼저(대표 2026-12-22): ① 찍은 때 하던 자기 칸 ② 찍고 after 분 안에 시작한 자기 칸(같은 파츠) ③ after 분 안에 끝낸 자기 칸(같은 파츠)
  const by = new Set((o.by ?? []).filter(Boolean));
  const mineOf = (s: StepSpan) => by.size > 0 && (s.who ?? []).some((w) => by.has(w));
  const samePart = (s: StepSpan) => want.size === 0 || score(s) > 0;
  if (by.size) {
    const own = pressed.filter(mineOf);
    const nowMine = own.filter((s) => s.startedAt!.getTime() <= tt && tt <= (s.endedAt ? s.endedAt.getTime() + m : Infinity));
    if (nowMine.length) {
      const s = pick(nowMine);
      return { stage: stageOfProcess(s.process), stepId: s.id };
    }
    const a = (o.after ?? 0) * 60_000;
    const soon = a > 0 ? own.filter((s) => samePart(s) && s.startedAt!.getTime() > tt && s.startedAt!.getTime() <= tt + a) : [];
    if (soon.length) {
      const top = Math.max(...soon.map(score));
      const s = soon.filter((x) => score(x) === top).sort((x, y) => x.startedAt!.getTime() - y.startedAt!.getTime())[0];
      return { stage: stageOfProcess(s.process), stepId: s.id };
    }
    if (!now.length) {
      const before = a > 0 ? own.filter((s) => samePart(s) && s.endedAt && s.endedAt.getTime() <= tt && s.endedAt.getTime() >= tt - a) : [];
      if (before.length) {
        const top = Math.max(...before.map(score));
        const s = before.filter((x) => score(x) === top).sort((x, y) => y.endedAt!.getTime() - x.endedAt!.getTime())[0];
        return { stage: stageOfProcess(s.process), stepId: s.id };
      }
    }
  }
  if (now.length) {
    const s = pick(now);
    return { stage: stageOfProcess(s.process), stepId: s.id };
  }
  // 작업 사이 빈 시간: 바로 앞에 끝난 작업(같은 파츠 먼저)
  const prev = ss.filter((s) => s.endedAt && s.endedAt.getTime() <= tt);
  if (prev.length) {
    const top = Math.max(...prev.map(score));
    const mine = top > 0 ? prev.filter((s) => score(s) === top) : [];
    const s = [...(mine.length ? mine : prev)].sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())[0];
    return { stage: stageOfProcess(s.process), stepId: s.id };
  }
  return { stage: "work", stepId: null };
}

export type MoveLite = { part: string | null; to: string | null; at: Date; /** 관제 파츠 번호 */ pid?: number | null };
/** 찍은 시각에 그 파츠(관제 파츠 번호가 있으면 번호로, 없으면 이름, 둘 다 없으면 차)가 있던 자리. 이동 기록이 없으면 null */
export function placeAt(t: Date | null, moves: readonly MoveLite[], part: string | null, pids?: readonly number[]): string | null {
  if (!t) return null;
  const tt = t.getTime();
  const before = moves.filter((x) => x.to && x.at.getTime() <= tt).sort((a, b) => b.at.getTime() - a.at.getTime());
  const hit = pids?.length ? before.find((x) => x.pid != null && pids.includes(x.pid)) : part ? before.find((x) => x.part === part) : before[0];
  return hit?.to ?? null;
}

/** 관제 작업 하나의 장소·작업자(대표 2026-12-13 "공정 시작 때 고른 장소·작업자와 맞추면 바로 안다"). 작업 기록(rsc_log task)에서 */
export type TaskLog = { taskId: number | null; pid: number | null; event: string; worker: string | null; room: string | null; auto: boolean; at: Date };
/** done = 끝낸 사람(일한 사람), started = 시작 기록의 사람(관제는 앞 작업이 끝나면 앞 작업자 이름으로 시작 기록을 저절로 남겨, 잡은 사람과 다를 수 있음) */
export function taskWhere(logs: readonly TaskLog[], taskId: number): { pid: number | null; room: string | null; done: string | null; started: string | null } {
  const mine = logs.filter((l) => l.taskId === taskId).sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    pid: mine.find((l) => l.pid != null)?.pid ?? null,
    room: mine.find((l) => l.room)?.room ?? null,
    done: mine.find((l) => l.event === "completed" && l.worker && !l.auto)?.worker ?? null,
    started: mine.find((l) => l.event === "started" && l.worker)?.worker ?? null,
  };
}
