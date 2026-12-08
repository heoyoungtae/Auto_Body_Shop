// 수리 사진 공정 나누기(대표 2026-12-09 "진행"): 찍은 시각을 작업 공정 칸의 시작~끝(테크베이 차는 관제 값)에 맞춘다.
// 첫 작업 시작 전 = 진단, 모든 작업 끝난 뒤(여유 시간 지나서) = 출고 검사(대표 2026-12-09 "손상 전은 진단, 완성은 출고검사"), 그 사이는 그 시각에 하던 작업(같은 파츠 먼저, 나중에 시작한 것 먼저).
// 작업과 작업 사이 빈 시간은 바로 앞에 끝난 작업으로 본다. 시각이 없으면 '작업 중'. 직원이 고친 공정(photo_meta.stage)이 있으면 그것이 먼저.
// 장소는 관제 이동 기록(rsc_log move)으로 찍은 시각에 그 파츠가 있던 자리.

/** 사진 기록 화면의 칸(입고·진단은 사진 자리로, 작업 사진만 시각으로 나눈다) */
export const STAGES = {
  intake: "입고",
  close: "진단",
  detach: "탈착",
  parts: "부품",
  sheet: "판금",
  putty: "샌딩",
  paint: "조색/도장",
  assemble: "부착",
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

export type StepSpan = { id: string; process: string; part: string | null; startedAt: Date | null; endedAt: Date | null; /** 출고 때 관제가 저절로 완료한 칸 */ auto?: boolean };

/**
 * 믿을 만한 작업 시각만 남긴다(대표 2026-12-09 "관제의 시작과 끝이 나중에 눌러진 경우는?"):
 * 출고 때 저절로 완료한 칸, 시작~끝이 burst 분 안인 칸(함께 누름), burst 분 안에 끝이 3칸 이상 몰린 칸(몰아 누름)은 뺀다.
 * doubt = 뺀 칸이 있음(화면에 '관제 시각 의심')
 */
export function trustSpans(steps: readonly StepSpan[], burst: number): { spans: StepSpan[]; doubt: boolean } {
  const b = burst * 60_000;
  const ends = steps.filter((s) => s.endedAt && !s.auto).map((s) => s.endedAt!.getTime());
  const out = steps.filter((s) => {
    if (!s.startedAt) return false;
    if (s.auto) return false;
    if (!s.endedAt) return true;
    const e = s.endedAt.getTime();
    if (b > 0 && e - s.startedAt.getTime() < b) return false;
    if (b > 0 && ends.filter((x) => Math.abs(x - e) <= b).length >= 3) return false;
    return true;
  });
  const started = steps.filter((s) => s.startedAt && s.process !== "rework").length;
  return { spans: out, doubt: out.filter((s) => s.process !== "rework").length < started };
}

/**
 * 찍은 시각 → 칸. margin = 작업이 끝난 뒤 이 분까지 찍은 사진은 그 작업 사진으로 본다(설정).
 * prefer = 사진이 붙은 공정 칸의 파츠(같은 파츠 작업을 먼저 고른다)
 */
export function stageAt(t: Date | null, steps: readonly StepSpan[], margin: number, prefer?: string | null): { stage: Stage; stepId: string | null } {
  if (!t) return { stage: "work", stepId: null };
  const ss = steps.filter((s) => s.startedAt && !(s.process === "rework"));
  if (!ss.length) return { stage: "work", stepId: null };
  const tt = t.getTime();
  const m = margin * 60_000;
  const first = Math.min(...ss.map((s) => s.startedAt!.getTime()));
  if (tt < first) return { stage: "close", stepId: null };
  const allEnded = ss.every((s) => s.endedAt);
  const last = allEnded ? Math.max(...ss.map((s) => s.endedAt!.getTime())) : Infinity;
  if (tt > last + m) return { stage: "inspect", stepId: null };
  const pick = (xs: StepSpan[]) =>
    [...xs].sort((a, b) => Number(b.part === prefer) - Number(a.part === prefer) || b.startedAt!.getTime() - a.startedAt!.getTime())[0];
  const now = ss.filter((s) => s.startedAt!.getTime() <= tt && tt <= (s.endedAt ? s.endedAt.getTime() + m : Infinity));
  if (now.length) {
    const s = pick(now);
    return { stage: stageOfProcess(s.process), stepId: s.id };
  }
  // 작업 사이 빈 시간: 바로 앞에 끝난 작업
  const prev = ss.filter((s) => s.endedAt && s.endedAt.getTime() <= tt).sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime());
  if (prev.length) {
    const top = prev.filter((s) => s.endedAt!.getTime() === prev[0].endedAt!.getTime());
    const s = pick(top);
    return { stage: stageOfProcess(s.process), stepId: s.id };
  }
  return { stage: "work", stepId: null };
}

export type MoveLite = { part: string | null; to: string | null; at: Date };
/** 찍은 시각에 그 파츠(없으면 차)가 있던 자리. 이동 기록이 없으면 null */
export function placeAt(t: Date | null, moves: readonly MoveLite[], part: string | null): string | null {
  if (!t) return null;
  const tt = t.getTime();
  const before = moves.filter((x) => x.to && x.at.getTime() <= tt).sort((a, b) => b.at.getTime() - a.at.getTime());
  const hit = part ? before.find((x) => x.part === part) : before[0];
  return hit?.to ?? null;
}
