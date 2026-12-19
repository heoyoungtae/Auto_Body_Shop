// 작업(STD-04): 공정 목록·순서·자주 검사. 화면과 서버가 함께 쓴다.
// 공정 흐름(5절): 탈거 → 부품 → 판금 → 샌딩(퍼티·서페이서) → 조색/도장 → 장착(조립·작동 확인) → 최종 검사(STD-05).
// 2026-12-05 대표: 테크베이 관제와 같은 파츠×작업으로 바꾼다. 작업 이름은 관제와 같게(탈거·부품·판금·샌딩·조색/도장·장착),
// 관제에 짝이 없는 외주·보정·재작업은 차 단위 작업. 조색·마스킹·건조는 예전 12공정·3묶음(백업 방식)에서만 따로 쓴다.
// 덴트·광택 작업은 하지 않는다(대표 2026-11-22). 도장 마무리(연마) 공정은 없앴다(대표 2026-12-05): 자주 검사 한 줄을 조색/도장으로 옮김.
// 지난 기록의 'polish' 공정 줄은 그대로 읽을 수 있게 남긴다.

export const PROCESSES = {
  detach: { label: "탈거", rank: 1, checks: ["커넥터 분리 전 배터리(-) 차단", "부품·볼트·클립을 수리 건 바구니에 보관", "부품 수량 일치·분해 중 손상 없음"], photo: true, std: "재사용 불가 클립 교환 목록을 메모에 적습니다." },
  parts: { label: "부품", rank: 1, checks: ["부품 번호·수량이 견적과 같음", "부품 손상·변형 없음"], photo: false, std: "교환 부품이 왔는지 확인합니다." },
  outsource: { label: "외주(계측·특수 작업)", rank: 1, checks: ["외주 결과지 받음", "결과지 내용을 공장장에게 보고"], photo: true, std: "결과지를 사진으로 올립니다." },
  // 이름은 "판금"(대표 2026-12-16 "용접은 용접을 했을 때만 넣어라": 앱엔 용접 기록 칸이 없어 모든 판금을 용접으로 보이게 했음)
  sheet: { label: "판금", rank: 2, checks: ["단차·간격이 반대편과 같음", "용접은 제조사 지정 방식(스폿·MIG·브레이징)", "용접부 방청·실러 처리"], photo: true, std: "용접했으면 방식을 메모에 적습니다(선택)." },
  putty: { label: "샌딩", rank: 3, checks: ["퍼티 두께 제품 기준(통상 3mm) 이하", "단계별 샌딩·가이드 코트 사용", "핀홀·샌딩 자국·가장자리 단차 없음"], photo: true, std: "" },
  color: { label: "조색", rank: 3, checks: ["컬러 코드 배합에서 시작", "시편을 인접 패널과 자연광·색도등에서 비교", "배합 기록 저장"], photo: true, std: "시편 사진과 배합(도료 회사·배합 번호·로트)을 남깁니다. 퍼티·마스킹과 함께 진행할 수 있습니다." },
  mask: { label: "마스킹", rank: 4, checks: ["유리·고무·센서·번호판 덮음", "백 마스킹으로 테두리 자국 방지", "누락 부위 없음"], photo: false, std: "" },
  paint: { label: "조색/도장", rank: 6, checks: ["도장 부스 안에서 작업·온습도 기록", "도료 TDS의 도막 두께·플래시 타임 준수", "먼지·흘러내림·오렌지 필 없음", "먼지·흐름 자국은 클리어층 안에서만 다듬음(스월·버닝 없음)"], photo: true, std: "다친 판만 칠합니다. 옆 판까지 번지게 칠하지 않습니다." },
  dry: { label: "건조", rank: 7, checks: ["TDS의 온도·시간 준수", "건조 전 이동하지 않음"], photo: false, std: "온도와 시간을 적습니다." },
  polish: { label: "도장 마무리(연마)", rank: 8, checks: ["먼지 자국·흐름 자국을 클리어층 두께 안에서만 연마", "연마 자국(스월)·버닝 없음"], photo: true, std: "새로 칠한 면만 다듬습니다." },
  calibrate: { label: "센서·카메라 보정", rank: 9, checks: ["경고등 꺼짐", "센서·카메라 기능 확인", "보정 결과지 받음(외주면 결과지)"], photo: true, std: "결과지를 사진으로 올립니다." },
  assemble: { label: "장착", rank: 10, checks: ["분해 역순 조립·볼트 체결", "등화·센서·카메라 작동 확인", "커버 걷기 전 실내 확인·세차"], photo: true, std: "" },
  rework: { label: "재작업(검사 불합격)", rank: 11, checks: ["불합격 항목을 고침", "그 작업으로 영향받은 부분 확인"], photo: true, std: "최종 검사의 불합격 내용을 고칩니다. 끝나면 다시 검사합니다." },
} as const;
export type Process = keyof typeof PROCESSES;
/** 없앤 공정(지난 기록 보기만): 도장 마무리(연마) 대표 2026-12-05 */
export const RETIRED_PROCESSES: readonly string[] = ["polish"];
/** 파츠×작업 방식에만 있는 작업(3묶음에 넣지 않음) */
export const PARTS_ONLY_PROCESSES: readonly string[] = ["parts"];
/** 3묶음(백업 방식)에 나누는 공정 */
/** 받침 따라 은/는 */
const topicOf = (w: string) => {
  const c = w.charCodeAt(w.length - 1);
  return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? "은" : "는");
};
export const GROUP_PROCESSES = (Object.keys(PROCESSES) as Process[]).filter((p) => !RETIRED_PROCESSES.includes(p) && !PARTS_ONLY_PROCESSES.includes(p));
export const isProcess = (s: string): s is Process => s in PROCESSES;
export const processLabel = (p: string) => (isProcess(p) ? PROCESSES[p].label : p);

export const WO_STATUS_LABEL = { planned: "작업 대기", working: "작업 중", done: "작업 끝·검사 대기", cancelled: "닫음(수리 없이 출고)" } as const;
export const STEP_STATUS_LABEL = { waiting: "대기", ready: "시작 가능", started: "작업 중", done: "끝" } as const;

type ApprovedLine = { id: string; category: string; laborMinutes: number; name: string; laborCode?: string | null };
export type StepDraft = { process: Process; lineIds: string[]; stdMinutes: number };

/**
 * 견적 줄이 어떤 일인지(공정을 고를 때). 항목 구분 8가지(대표 2026-12-02)를 일 종류로 바꾼다:
 * 도색·부분도색 = 도장, 복원 = 판금(휠 도장 줄은 도장), 범퍼 오버홀 = 코드로(판금·도장·탈부착), 기타 중 외주 줄 = 외주.
 */
export function workKind(l: Pick<ApprovedLine, "category" | "name" | "laborCode">): "detach" | "part" | "sheet" | "paint" | "outsource" | "calibrate" | "etc" {
  const code = l.laborCode ?? "";
  // 줄 이름이 '탈부착'이거나 탈부착 공임 코드(RI-·RR-)면 구분이 무엇이든 탈부착(대표 2026-12-07: 범퍼 오버홀·기타로 구분된
  // '앞범퍼 탈부착' 줄이 도장으로 읽혀 탈거·장착이 '관제만'으로 보였다). 부품 줄은 그대로 부품
  if (l.category !== "part" && (/^(RI-|RR-)/.test(code) || /탈부착|탈착|탈거/.test(l.name))) return "detach";
  switch (l.category) {
    case "detach":
    case "part":
    case "sheet":
    case "paint":
      return l.category;
    case "spot":
      return "paint";
    case "restore":
      return /^(PNT-|SPOT|MAT-)/.test(code) ? "paint" : "sheet";
    case "bumper":
      return /^SHT-/.test(code) ? "sheet" : /^(RI-|RR-)/.test(code) ? "detach" : "paint";
    case "outsource":
      return "outsource";
  }
  if (/^OUT-/.test(code) || /외주/.test(l.name)) return "outsource";
  return /보정|센서|카메라/.test(l.name) ? "calibrate" : "etc";
}

/** (백업 방식: 12공정·3묶음) 승인한 견적 줄 → 공정. 승인하지 않은 줄은 넣지 않는다(STD-04 4절 1). 도장이 있으면 마스킹·조색·건조를, 판금이면 퍼티를 붙인다.
 *  도장 마무리(연마)는 없앴다(대표 2026-12-05) */
export function buildSteps(lines: ApprovedLine[]): StepDraft[] {
  const by = new Map<Process, StepDraft>();
  const add = (p: Process, l?: ApprovedLine, minutes = 0) => {
    const s = by.get(p) ?? { process: p, lineIds: [], stdMinutes: 0 };
    if (l && !s.lineIds.includes(l.id)) s.lineIds.push(l.id);
    s.stdMinutes += minutes;
    by.set(p, s);
  };
  for (const l of lines) {
    const m = l.laborMinutes;
    const k = workKind(l);
    if (k === "detach" || k === "part") add("detach", l, k === "detach" ? Math.round(m / 2) : 0);
    if (k === "detach") add("assemble", l, m - Math.round(m / 2));
    if (k === "part") add("assemble", l);
    if (k === "sheet") {
      add("sheet", l, m);
      add("putty", l);
    }
    if (k === "paint") {
      for (const p of ["mask", "color", "paint", "dry"] as const) add(p, l, p === "paint" ? m : 0);
    }
    if (k === "outsource") add("outsource", l, m);
    if (k === "calibrate") add("calibrate", l, m);
    if (k === "etc") add("assemble", l, m);
  }
  if (by.size) add("assemble");
  return [...by.values()].sort((a, b) => PROCESSES[a.process].rank - PROCESSES[b.process].rank);
}

type StepLike = { id: string; process: string; endedAt: Date | null };

/** 차례상 앞 공정 중 아직 안 끝난 것(4절 5). 막지 않고 알림으로만 쓴다(대표 2026-12-05 "우리 앱은 막힘없이").
 *  조색은 퍼티·마스킹과 병행할 수 있어 마스킹의 앞 공정이 아니다 */
export function blockers<T extends StepLike>(steps: T[], step: T): T[] {
  const rank = (s: StepLike) => (isProcess(s.process) ? PROCESSES[s.process].rank : 99);
  const r = rank(step);
  return steps.filter((s) => s.id !== step.id && !s.endedAt && rank(s) < r && !(s.process === "color" && r < PROCESSES.paint.rank));
}

/** 공정을 끝낼 때 빠진 것(저장 전에 화면에서 보여 줌) */
/** 공정별 자주 검사·사진(설정 › 작업·검사 기준). 없으면 처음 값 */
export type ProcRules = Partial<Record<string, { checks: readonly string[]; photo: boolean }>>;
export function finishIssues(process: string, input: { checks: string[]; photos: number; detail: Record<string, string> }, procs: ProcRules = PROCESSES) {
  const out: string[] = [];
  if (!isProcess(process)) return ["알 수 없는 공정입니다"];
  const p = procs[process] ?? PROCESSES[process];
  const missing = p.checks.filter((c) => !input.checks.includes(c));
  if (missing.length) out.push(`자주 검사 ${missing.length}개를 확인하지 않았습니다: ${missing.join(", ")}`);
  if (p.photo && input.photos < 1) out.push("사진을 한 장 이상 올려야 합니다");
  // 조색(컬러 코드·배합 번호)·건조(온도·시간) 기록은 선택(대표 2026-12-02). 건조 값은 적었을 때만 범위를 본다
  if (process === "dry") {
    const bad = (v: string | undefined, min: number, max: number) => v !== undefined && v !== "" && !(Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max);
    if (bad(input.detail.tempC, 0, 150)) out.push("건조: 온도는 0~150℃로 적어 주세요");
    if (bad(input.detail.minutes, 1, 1440)) out.push("건조: 시간은 1~1,440분으로 적어 주세요");
  }
  // 판금 용접 방식은 선택(대표 2026-12-15 "왠 용접?"): 태블릿·휴대폰·작업 보드엔 적을 칸이 없어 판금 칸을 끝내지 못했다. 적으면 기록으로 남긴다
  return out;
}

export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

const hm = (v: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
type Hours = { on: boolean; start: string; end: string; breakStart: string; breakEnd: string; amStart?: string; amEnd?: string; pmStart?: string; pmEnd?: string; dinnerStart?: string; dinnerEnd?: string };
type Span = { from: number; to: number };

/** 설정 휴게(분, 서울 자정부터): 점심·오전·오후·저녁. lunch 를 주면 점심 대신 그 값(근로계약서 휴게, null = 점심 없음) */
export function breaksOf(h: Hours, lunch?: Span | null): Span[] {
  const span = (a?: string, b?: string): Span | null => {
    const x = hm(a ?? "");
    const y = hm(b ?? "");
    return x != null && y != null && y > x ? { from: x, to: y } : null;
  };
  return [lunch === undefined ? span(h.breakStart, h.breakEnd) : lunch, span(h.amStart, h.amEnd), span(h.pmStart, h.pmEnd), span(h.dinnerStart, h.dinnerEnd)].filter((x): x is Span => !!x);
}

/**
 * 업무 시간 안의 분만 센다(대표 2026-12-06 '업무 밖 시간은 빼고 재기'): 영업일의 시작~끝, 휴게(점심·오전·오후)는 뺌. 서울 시각.
 * 업무 시간 밖에서만 한 작업(휴일·야간 특근)은 0이 되므로 그때는 실제로 걸린 분을 그대로 쓴다
 */
export function workMinutes(a: Date, b: Date, h: Hours, isOpen: (iso: string) => boolean = () => true): number {
  const wall = minutesBetween(a, b);
  const s = hm(h.start);
  const e = hm(h.end);
  if (!h.on || s == null || e == null || e <= s || wall === 0) return wall;
  const brks = breaksOf(h);
  const KST = 9 * 60 * 60_000;
  const day0 = Math.floor((a.getTime() + KST) / 86_400_000);
  const day1 = Math.floor((b.getTime() + KST) / 86_400_000);
  const ov = (x0: number, x1: number) => Math.max(0, Math.min(b.getTime(), x1) - Math.max(a.getTime(), x0));
  let ms = 0;
  for (let d = day0; d <= day1; d++) {
    const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
    if (!isOpen(iso)) continue;
    const base = d * 86_400_000 - KST;
    ms += ov(base + s * 60_000, base + e * 60_000);
    for (const br of brks) if (br.to > s && br.from < e) ms -= ov(base + Math.max(br.from, s) * 60_000, base + Math.min(br.to, e) * 60_000);
  }
  const inside = Math.max(0, Math.round(ms / 60_000));
  return inside > 0 ? inside : wall;
}

/** 작업자의 그날 근무: from~to=출근~퇴근(분, 서울 자정부터, 자정 넘기면 1440 넘음), to=null 은 퇴근 안 찍음, brk=근로계약서 휴게(undefined 면 설정 값) */
/**
 * 칸 작업 시간(분, 초 단위까지 소수, 대표 2026-12-20 "반올림이 아니라 초단위까지 계산하라"). 초 값이 저장된 분과 맞을 때만 쓰고,
 * 다른 곳에서 분만 바뀐 칸(관제 값 등)은 저장된 분을 그대로 쓴다
 */
export function exactMinutes(s: { actualMinutes: number | null; actualSeconds?: number | null }): number | null {
  if (s.actualMinutes == null) return null;
  return s.actualSeconds != null && Math.round(s.actualSeconds / 60) === s.actualMinutes ? s.actualSeconds / 60 : s.actualMinutes;
}

export type WorkerDay = { from: number; to: number | null; brk?: { from: number; to: number } | null; /** 정상 근무 구간(영업일 정해진 시작~끝, 쉬는 날 null) */ norm?: { from: number; to: number } | null };

/**
 * 그날 근무를 정상 구간(norm)으로 잘라 낸 근무(작업시간 분석 정상/연장, 대표 2026-12-20). 쉬는 날·정상 구간 밖만 일한 날은 0분짜리.
 * attendanceMs 에 넣으면 정상 시간, 전체 − 정상 = 연장·휴일 시간
 */
export function normalDay(w: WorkerDay | undefined): WorkerDay | undefined {
  if (!w) return undefined;
  if (!w.norm) return { from: w.from, to: w.from, brk: w.brk };
  const from = Math.max(w.from, w.norm.from);
  const to = Math.min(w.to ?? w.norm.to, w.norm.to);
  return { from, to: Math.max(from, to), brk: w.brk };
}

/** 작업자 출퇴근 안 분(되돌림 없음): 그 사람이 일한 때와 겹치지 않으면 0. 칸 여러 개가 겹칠 때 구간마다 재는 데 쓴다 */
export function attendanceRaw(a: Date, b: Date, h: Hours, dayOf: (iso: string) => WorkerDay | undefined, isOpen: (iso: string) => boolean = () => true): number {
  return Math.round(attendanceMs(a, b, h, dayOf, isOpen) / 60_000);
}

/** attendanceRaw 를 반올림 없이 밀리초로(초 단위 계산, 대표 2026-12-20) */
export function attendanceMs(a: Date, b: Date, h: Hours, dayOf: (iso: string) => WorkerDay | undefined, isOpen: (iso: string) => boolean = () => true): number {
  const s = hm(h.start);
  const e = hm(h.end);
  if (!h.on || s == null || e == null || e <= s || b.getTime() <= a.getTime()) return Math.max(0, b.getTime() - a.getTime());
  const KST = 9 * 60 * 60_000;
  const first = Math.floor((a.getTime() + KST) / 86_400_000);
  const last = Math.floor((b.getTime() + KST) / 86_400_000);
  const ov = (x0: number, x1: number) => Math.max(0, Math.min(b.getTime(), x1) - Math.max(a.getTime(), x0));
  let ms = 0;
  for (let d = first - 1; d <= last; d++) {
    const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
    const base = d * 86_400_000 - KST;
    const w = dayOf(iso);
    let win: { from: number; to: number } | null = null;
    if (w) win = { from: w.from, to: w.to ?? (d === last ? 2880 : Math.max(e, w.from)) };
    else if (d >= first && isOpen(iso)) win = { from: s, to: e }; // 기록 없는 영업일
    if (!win) continue;
    ms += ov(base + win.from * 60_000, base + win.to * 60_000);
    // 휴게: 점심은 근로계약서 값이 있으면 그것, 오전·오후·저녁은 설정. 저녁은 업무 끝 뒤까지 일한 날만 겹친다
    for (const br of breaksOf(h, w && w.brk !== undefined ? w.brk : undefined)) ms -= ov(base + Math.max(br.from, win.from) * 60_000, base + Math.min(br.to, win.to) * 60_000);
  }
  return Math.max(0, ms);
}

/**
 * 작업자 출퇴근으로 잰 작업 시간(대표 2026-12-06 '해당 작업자의 퇴근 시각과 출근 시각으로 계산'):
 * 날마다 그 작업자의 출근~퇴근(정정 반영) 안의 분만 세고 휴게(점심은 근로계약서, 없으면 설정 / 오전·오후·저녁은 설정)는 뺀다.
 * 퇴근을 안 찍은 날은 출근~설정 업무 끝(끝내는 날이면 지금까지), 기록이 없는 날은 설정 업무 시간(영업일만)으로 센다.
 * 그래도 0이면(근무 기록 밖에서만 함) 설정 업무 시간 방식(workMinutes)으로 돌아간다
 */
export function attendanceMinutes(a: Date, b: Date, h: Hours, dayOf: (iso: string) => WorkerDay | undefined, isOpen: (iso: string) => boolean = () => true): number {
  const inside = attendanceRaw(a, b, h, dayOf, isOpen);
  return inside > 0 ? inside : workMinutes(a, b, h, isOpen);
}

/**
 * 공정 칸 작업 시간(대표 2026-12-19 "공정칸의 작업시간은 작업자 출퇴근 시간을 기준으로"): 칸마다 시작~끝(끝 없음 = now)을
 * measure(그 작업자 출퇴근 안·휴게 뺌)로 잰다. 같은 사람의 다른 칸과 겹쳐도 나누지 않는다(겹친 시간 고려는 작업시간 분석의 몫)
 */
export function ownMinutes(cells: { id: string; start: Date; end: Date | null }[], now: Date, measure: (a: Date, b: Date) => number): Map<string, number> {
  return new Map(cells.map((c) => {
    const e = c.end ?? now;
    return [c.id, e > c.start ? Math.max(0, Math.round(measure(c.start, e))) : 0];
  }));
}

/** 부위별 작업 진행(차 그림 색): 진단 줄(손상 부위)마다 그 줄의 승인 견적 줄이 든 공정을 본다.
 *  done=그 공정이 모두 끝남, doing=하나라도 시작함(지금 공정 이름), wait=아직 시작 전, skip=승인하지 않아 고치지 않음 */
export type PartProgress = { state: "wait" | "doing" | "done" | "skip"; process: string | null };
export function damageProgress(
  damageIds: string[],
  lines: { id: string; damageId: string | null; approved: boolean | null }[],
  steps: { process: string; lineIds: string[]; seq: number; startedAt: Date | null; endedAt: Date | null }[],
): Map<string, PartProgress> {
  const out = new Map<string, PartProgress>();
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  for (const d of damageIds) {
    const mine = lines.filter((l) => l.damageId === d && l.approved === true).map((l) => l.id);
    if (!mine.length) {
      out.set(d, { state: "skip", process: null });
      continue;
    }
    const ss = ordered.filter((s) => s.lineIds.some((x) => mine.includes(x)));
    if (!ss.length || ss.every((s) => !s.startedAt && !s.endedAt)) {
      out.set(d, { state: "wait", process: ss[0]?.process ?? null });
      continue;
    }
    if (ss.every((s) => s.endedAt)) {
      out.set(d, { state: "done", process: null });
      continue;
    }
    const now = ss.find((s) => s.startedAt && !s.endedAt) ?? ss.find((s) => !s.endedAt)!;
    out.set(d, { state: "doing", process: now.process });
  }
  return out;
}

/** 간소화 '공정 3묶음'(simple.step_groups, 대표 2026-11-24): 공정을 세 묶음으로 기록한다. 재작업은 따로 한 묶음.
 * 어느 공정이 어느 묶음인지·묶음 이름은 설정 › 작업·검사 기준(work.basis groups, 대표 2026-12-05)에서 고친다. 아래는 처음 값 */
export const STEP_GROUPS = [
  { key: "prep", label: "판금 준비", sub: "탈부착·외주·판금·퍼티", processes: ["detach", "outsource", "sheet", "putty"] },
  { key: "paint", label: "도장", sub: "조색·마스킹·도장·건조", processes: ["color", "mask", "paint", "dry"] },
  { key: "finish", label: "마무리", sub: "보정·조립", processes: ["calibrate", "assemble"] },
  { key: "rework", label: "재작업", sub: "검사 불합격 고침", processes: ["rework"] },
] as const;
export type GroupKey = (typeof STEP_GROUPS)[number]["key"];
/** 설정에 둔 묶음(차례는 늘 판금 준비 → 도장 → 마무리 → 재작업) */
export type GroupCfg = { key: GroupKey; label: string; processes: string[] };
export const DEFAULT_GROUPS: GroupCfg[] = STEP_GROUPS.map((g) => ({ key: g.key, label: g.label, processes: [...g.processes] }));
type Groups = readonly GroupCfg[];
export const isGroupKey = (k: string): k is GroupKey => STEP_GROUPS.some((g) => g.key === k);
export const groupOf = (process: string, groups: Groups = DEFAULT_GROUPS): GroupKey => groups.find((g) => g.processes.includes(process))?.key ?? "finish";
export const groupLabel = (k: string, groups: Groups = DEFAULT_GROUPS) => groups.find((g) => g.key === k)?.label ?? k;
const SHORT: Partial<Record<string, string>> = { detach: "탈부착", outsource: "외주", sheet: "판금", putty: "퍼티", paint: "도장", polish: "도장 마무리", calibrate: "보정", assemble: "조립" };
/** 묶음 아래 작은 글씨(들어 있는 공정) */
export const groupSub = (g: GroupCfg) => (g.key === "rework" ? "검사 불합격 고침" : g.processes.map((p) => SHORT[p] ?? processLabel(p)).join("·"));

/**
 * 묶음 나누기가 공정 차례를 거스르지 않는지(설정 저장 때). 앞에 하는 공정(rank 작음)이 뒤 묶음에 들어가면 안 된다.
 * 문제가 없으면 null
 */
export function groupOrderIssue(groups: Groups): string | null {
  const order = STEP_GROUPS.map((g) => g.key);
  const idx = (p: Process) => order.indexOf(groupOf(p, groups));
  const ps = GROUP_PROCESSES.filter((p) => p !== "rework");
  for (const a of ps)
    for (const b of ps)
      if (PROCESSES[a].rank < PROCESSES[b].rank && idx(a) > idx(b))
        return `${topicOf(processLabel(a))} ${processLabel(b)}보다 먼저 하는 공정이라 더 뒤 묶음(${groupLabel(groupOf(a, groups), groups)})에 둘 수 없습니다`;
  for (const k of ["prep", "paint", "finish"] as const) if (!groups.find((g) => g.key === k)?.processes.length) return `${groupLabel(k, groups)} 묶음에 공정이 하나는 있어야 합니다`;
  return null;
}

/** 공정을 묶음으로 나눈다(빈 묶음은 뺌, 묶음 순서대로). open=앞 묶음이 모두 끝나 지금 할 수 있는 묶음 */
export function groupSteps<T extends { process: string; seq: number; endedAt: Date | null }>(steps: T[], groups: Groups = DEFAULT_GROUPS) {
  const out: { key: GroupKey; label: string; sub: string; steps: T[]; done: boolean; open: boolean }[] = [];
  let before = true;
  for (const k of STEP_GROUPS.map((g) => g.key)) {
    const g = groups.find((x) => x.key === k) ?? DEFAULT_GROUPS.find((x) => x.key === k)!;
    const ss = steps.filter((s) => groupOf(s.process, groups) === k).sort((a, b) => a.seq - b.seq);
    if (!ss.length) continue;
    const done = ss.every((s) => s.endedAt);
    out.push({ key: k, label: g.label, sub: groupSub(g), steps: ss, done, open: before && !done });
    if (!done) before = false;
  }
  return out;
}

/** 묶음 자주 검사 칸 값: 공정|검사 */
export const checkValue = (process: string, check: string) => `${process}|${check}`;
export const checksFor = (process: string, values: string[]) => values.filter((v) => v.startsWith(`${process}|`)).map((v) => v.slice(process.length + 1));

/** 공정별 기록 칸(묶음 끝 때 나눠 담는다) */
export const DETAIL_KEYS: Record<string, string[]> = { color: ["colorCode", "paintMaker", "mixNo", "lot"], dry: ["tempC", "minutes"], sheet: ["weld"] };

/** 묶음을 끝낼 때 빠진 것. perGroupPhoto=묶음 단위 사진의 최소 장수(정책값, 0=선택), false면 사진이 필요한 공정마다 1장 */
/** perGroupPhoto: 묶음 단위 사진이면 묶음에 있어야 하는 최소 장수(0=선택), 아니면 false(사진이 필요한 공정마다 1장) */
export function groupIssues(steps: { process: string; photos: number }[], input: { checks: string[]; detail: Record<string, string> }, perGroupPhoto: number | false, procs: ProcRules = PROCESSES) {
  const out: string[] = [];
  const total = steps.reduce((a, s) => a + s.photos, 0);
  for (const s of steps) {
    const issues = finishIssues(s.process, { checks: checksFor(s.process, input.checks), photos: perGroupPhoto !== false ? 1 : s.photos, detail: input.detail }, procs);
    for (const i of issues) out.push(i.startsWith("자주 검사") || i.startsWith("사진") ? `${processLabel(s.process)}: ${i}` : i);
  }
  if (perGroupPhoto !== false && total < perGroupPhoto && steps.some((s) => isProcess(s.process) && (procs[s.process] ?? PROCESSES[s.process]).photo)) out.push(`묶음 사진을 ${perGroupPhoto}장 이상 올려야 합니다(지금 ${total}장)`);
  return out;
}

/** 묶음 실제 시간을 공정 표준 시간 비율로 나눈다(표준 시간이 없으면 똑같이) */
export function splitMinutes(total: number, std: number[]) {
  const sum = std.reduce((a, b) => a + b, 0);
  const raw = std.map((m) => (sum ? (total * m) / sum : total / std.length));
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0 && i < out.length; i++, rest--) out[i]++;
  return out;
}

/** 작업 이름 설명줄(대표 2026-12-17 "탈거: 떼기, 장착: 달기, 탈착: 떼고 달기, 필요할 때 설명줄에 넣어라", 떼고 달기는 법정대로 탈부착) */
export const WORD_NOTE = "* 탈거: 떼기, 장착: 달기, 탈부착: 떼고 달기";
