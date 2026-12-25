// 파츠×작업 공정(대표 2026-12-05 "3묶음 공정을 파츠×작업 공정으로", "테크베이 아닌 차도 테크베이 파츠×작업 데이터를 학습하여 나눔").
// - 작업은 관제와 같은 6가지(탈거·부품·판금·샌딩·조색/도장·장착)를 파츠마다 한 칸씩. 관제에 짝이 없는 외주·보정·재작업은 차 단위 칸(part=null).
// - 견적 줄 → 파츠: 손상 부위(+줄 이름의 작은 부품 낱말)를 관제 파츠 종류로. 학습한 짝이 표본 기준(처음 3건)을 넘으면 그것,
//   아니면 이름 규칙(범퍼 앞·뒤, 가니시, 도어캐치, 사이드미러, 램프·그릴 등은 기타 부품, 나머지 패널은 차체).
// - 견적 줄 종류 → 작업: 학습한 (파츠, 종류)의 작업 묶음이 있으면 그것, 아니면 처음 값(탈부착=탈거+장착, 판금=판금+샌딩, 도장=샌딩+조색/도장 …).
// - 모든 짝은 설정 › 작업·검사 기준 › 파츠×작업에서 보이고 고칠 수 있다(대표 원칙 2026-12-04 "모든 규칙은 설정에서").
// - 막음 없음: 차례는 알림으로만(대표 2026-12-05 "우리 앱은 막힘없이").
import { DEFAULT_ALIASES, fixWords } from "./sub-alias";
import { PROCESSES, workKind, type Process, type StepDraft } from "./work-rules";

/** 관제 작업 이름(우리 표준 이름: 관제 '탈착' = 탈거, rscTaskName) → 우리 작업(공정 키) 처음 값. 설정 › 테크베이 › 관제 따라 진행의 '관제 작업 → 우리 공정' 표가 먼저(rscProc) */
export const RSC_TASK_KEY: Record<string, Process> = { 탈거: "detach", 부품: "parts", 판금: "sheet", 샌딩: "putty", "조색/도장": "paint", 장착: "assemble" };
/**
 * 관제 작업 이름 → 파츠×작업 공정(대표 2026-12-09 "박힌 기준을 설정으로"). 설정 표(관제 이름 → 우리 공정 목록)에
 * 처음 값과 다른 공정만 골랐으면 그 첫 공정(조색·마스킹·도장·건조는 조색/도장), 아니면 처음 값
 */
export function rscProc(name: string, map?: Record<string, string[]>): Process | undefined {
  const set = (map?.[name] ?? []).map((x) => OLD_TO_NEW[x]).filter((p) => !!p && (PART_TASKS as string[]).includes(p));
  const def = RSC_TASK_KEY[name];
  // 여러 공정을 골랐으면 처음 값이 그 안에 있을 때 처음 값 그대로(공정 단위 진행에서 한 관제 작업이 여러 공정을 끝내는 경우)
  return def && (!set.length || set.includes(def)) ? def : (set[0] ?? def);
}
/** 공정 → 관제 표준 작업 이름(파츠×작업이 아는 이름) */
export const rscNameOfProc = (p: Process) => Object.keys(RSC_TASK_KEY).find((k) => RSC_TASK_KEY[k] === p);
/** 파츠마다 하는 작업(차례대로) */
export const PART_TASKS: Process[] = ["detach", "parts", "sheet", "putty", "paint", "assemble"];
/** 차 단위 작업(관제에 짝이 없음) */
export const CAR_TASKS: Process[] = ["outsource", "calibrate", "rework"];
export const isPartTask = (p: string) => (PART_TASKS as string[]).includes(p);
/** 한 작업 칸의 자주 검사·기록을 어느 공정 기준에서 가져오나(조색/도장 = 조색·마스킹·도장·건조 기준을 함께) */
export const SUB_PROCS: Partial<Record<string, Process[]>> = { paint: ["color", "mask", "paint", "dry"] };
export const subProcs = (p: string): Process[] => SUB_PROCS[p] ?? (p in PROCESSES ? [p as Process] : []);

/** 관제 파츠 종류(우리 표준 이름: 관제 '가니쉬' = 가니시, rscPartName). 순서 = 관제 화면 순서 */
export const RSC_PARTS = ["앞범퍼", "차체", "뒷범퍼", "가니시", "도어캐치", "사이드미러", "기타 부품"] as const;
export const BODY_PART = "차체";
/** 관제 '차량전체' = 떼어내는 부품 없이 차 전체로만 작업할 때 이름(대표 2026-12-06) → 우리는 차체와 같게 본다 */
export const WHOLE_CAR = "차량전체";
export const partOrder = (p: string | null) => {
  if (!p) return 99;
  const i = (RSC_PARTS as readonly string[]).indexOf(p);
  return i < 0 ? 50 : i;
};

/** 줄 이름에서 찾는 작은 부품 낱말 처음 값(관제는 이런 것을 차체와 따로 파츠로 둔다). 설정 › 작업·검사 기준 › 파츠×작업에서 고침(대표 2026-12-09) */
export const SMALL_WORDS: Record<string, string[]> = {
  catch: ["캐치", "손잡이", "핸들"],
  garnish: ["가니쉬", "가니시"],
  mirror: ["미러"],
  lamp: ["램프", "라이트"],
  grille: ["그릴"],
  molding: ["몰딩"],
  emblem: ["엠블럼", "엠블렘"],
  spoiler: ["스포일러"],
  wheel: ["휠"],
};
export type SmallWords = Record<string, string[]>;
/**
 * 작은 부품 낱말을 품고 있지만 작은 부품이 아닌 말(대표 2026-12-25 51루1411 '휠하우스'가 '휠'에 걸려 떼는 부품 그림이 모두 바퀴).
 * 줄 이름에서 이 말을 먼저 지운 뒤 작은 부품 낱말을 찾는다. 설정 › 파츠×작업 › 작은 부품 낱말 '작은 부품 아닌 말'(small.not)
 */
export const SMALL_NOT = ["휠하우스", "휠가이드", "휠아치"];
/** 저장 값 다듬기: 아는 종류만, 낱말은 앞뒤 빈칸 없이 20자까지(빈 목록 = 그 종류는 찾지 않음). not = 작은 부품 아닌 말 */
export function cleanSmall(raw: unknown): SmallWords {
  if (!raw || typeof raw !== "object") return { ...SMALL_WORDS, not: [...SMALL_NOT] };
  const d = raw as Record<string, unknown>;
  const out: SmallWords = {};
  for (const k of Object.keys(SMALL_WORDS)) {
    const v = d[k];
    out[k] = Array.isArray(v) ? [...new Set(v.map((w) => String(w).replace(/\s+/g, "").slice(0, 20)).filter(Boolean))].slice(0, 20) : [...SMALL_WORDS[k]];
  }
  const not = d.not;
  out.not = Array.isArray(not) ? [...new Set(not.map((w) => String(w).replace(/\s+/g, "").slice(0, 20)).filter(Boolean))].slice(0, 20) : [...SMALL_NOT];
  return out;
}
export const SMALL_LABEL: Record<string, string> = { catch: "도어캐치·손잡이", garnish: "가니시", mirror: "사이드미러", lamp: "램프", grille: "그릴", molding: "몰딩", emblem: "엠블럼", spoiler: "스포일러", wheel: "휠" };

/**
 * 뒷범퍼/리어램프 세트 줄(대표 2026-12-24 55가7729): 견적·종이는 "뒷범퍼/리어램프(양쪽) 탈부착" 한 줄(금액 하나).
 * 공정 칸은 세트 때문에 새 규칙을 두지 않고 기존 규칙(떼어낸 부품은 각각 파츠)대로: 세트 줄을 뒷범퍼 줄과 리어램프 줄 두 부품으로 읽는다.
 * bumper·lamp = 각 부품 쪽 줄 이름, tag = 램프 이름(예: 리어램프(양쪽))
 */
export function lampSet(name: string): { bumper: string; lamp: string; tag: string } | null {
  const m = /^\s*(뒷범퍼)\s*\/\s*([^/]*램프[^/]*?)\s+(탈부착.*)$/.exec(name);
  return m ? { bumper: `${m[1]} ${m[3]}`, lamp: `${m[2].trim()} 탈부착`, tag: m[2].trim() } : null;
}
/** 세트 줄을 그 파츠 쪽 이름으로: 범퍼 파츠면 범퍼 쪽, 그 밖엔 램프 쪽. 세트 줄이 아니면 그대로 */
export function setHalfName(name: string, part: string | null | undefined): string {
  const s = lampSet(name);
  return s ? (/범퍼/.test(part ?? "") ? s.bumper : s.lamp) : name;
}
/** 세트 줄 램프 쪽의 공임 코드(리어램프 탈부착: 표준 시간·작업 종류를 이 코드로 읽음) */
export const SET_LAMP_CODE = "RI-taillamp";

/** 견적 줄의 파츠 열쇠: 손상 부위 id(없으면 이름의 범퍼 낱말) + 작은 부품 낱말. 예: "l_f_door:catch", "f_bumper", "-:lamp" */
export function lineKey(l: { name: string }, damagePart: string | null | undefined, small: SmallWords = SMALL_WORDS): string {
  const set = lampSet(l.name);
  if (set) return lineKey({ name: set.bumper }, damagePart, small);
  let part = damagePart || "";
  if (!part) {
    if (/앞\s*범퍼|프론트\s*범퍼/.test(l.name)) part = "f_bumper";
    else if (/(뒷|뒤|리어)\s*범퍼/.test(l.name)) part = "r_bumper";
  }
  const flat = l.name.replace(/\s+/g, "");
  // 작은 부품 아닌 말(휠하우스 등)은 지우고 찾는다. 저장 값에 not 이 없으면(처음 값 그대로) 처음 값
  const bare = (small.not ?? SMALL_NOT).reduce((t, w) => (w ? t.split(w).join(" ") : t), flat);
  // 램프 받침(브래킷) 판금은 차에 붙은 철판을 펴는 일 → 램프(기타 부품)가 아니라 차체(대표 2026-12-24 포터 리어램프)
  if (/_(head|tail)lamp$/.test(part) && /브래킷|브라켓|받침/.test(flat) && /판금/.test(flat)) return `${part}:bracket`;
  const kind = Object.keys(SMALL_WORDS).find((k) => (small[k] ?? []).some((w) => w && bare.includes(w)));
  // 범퍼 위 작은 부품(범퍼 몰딩 등)도 관제는 범퍼에 넣지 않고 따로 둔다
  return `${part || "-"}${kind ? `:${kind}` : ""}`;
}

/** 이름 규칙(학습 전·표본 모자랄 때) */
export function rulePart(key: string): string {
  const [part, small] = key.split(":");
  if (small === "bracket") return BODY_PART;
  if (small === "catch") return "도어캐치";
  if (small === "garnish") return "가니시";
  if (small === "mirror" || /_mirror$/.test(part)) return "사이드미러";
  if (small) return "기타 부품";
  if (part === "f_bumper") return "앞범퍼";
  if (part === "r_bumper") return "뒷범퍼";
  if (/_(headlamp|taillamp)$/.test(part) || part === "grille" || /_wheel$/.test(part)) return "기타 부품";
  return BODY_PART;
}

/** 견적 줄 종류 → 작업 처음 값 */
export type LineKind = ReturnType<typeof workKind>;
export const KIND_LABEL: Record<LineKind, string> = { detach: "탈부착", part: "부품 교환", sheet: "판금", paint: "도장", outsource: "외주", calibrate: "보정", etc: "기타" };
export const DEFAULT_KIND_TASKS: Record<LineKind, Process[]> = {
  detach: ["detach", "assemble"],
  part: ["detach", "parts", "assemble"],
  sheet: ["sheet", "putty"],
  paint: ["putty", "paint"],
  outsource: ["outsource"],
  calibrate: ["calibrate"],
  etc: ["assemble"],
};
/** 차 단위로 두는 줄 종류 */
const CAR_KINDS: LineKind[] = ["outsource", "calibrate"];

export type Learned = {
  /** 줄 열쇠 → 관제 파츠(n=그 열쇠가 나온 테크베이 차 수, share=그중 그 파츠가 있던 비율 %) */
  parts: Record<string, { part: string; n: number; share: number }>;
  /** "파츠|종류" → 관제가 그 파츠에 붙인 작업(비율 기준을 넘은 것), n=차 수 */
  tasks: Record<string, { tasks: Process[]; n: number }>;
  at: string | null;
  cars: number;
};
export type PartsTaskCfg = {
  /** 대표가 고친 짝(학습보다 먼저) */
  parts: Record<string, string>;
  tasks: Record<string, Process[]>;
  learned: Learned;
  /** 학습 값을 쓰는 최소 표본(차 수) */
  minSamples: number;
  /** 작업을 넣는 비율 기준(%) */
  taskShare: number;
  /** 아무도 안 잡은 칸 알림(시간). 0=알리지 않음 */
  claimAlertHours: number;
  /** 작업 시간 잴 때 쓰는 업무 시간(대표 2026-12-06 '업무 밖 시간은 빼고 재기'). 영업일(설정 › 영업일·휴무일)만 센다 */
  hours: WorkHours;
  /** 파츠가 2개 이상이면 모든 파츠에 탈거·장착, 차체 하나뿐이면 탈거·장착 없음(대표 2026-12-19 공정 칸 규칙) */
  allDetach: boolean;
  /** 떼는·교환 줄(탈부착·부품)이 갈 관제 파츠가 없으면 우리 파츠로 나눈다(대표 2026-12-19 "트렁크도 우리 파츠로", 앱에만 칸) */
  ownParts: boolean;
  /** 교환한 그 부품만 칠하는 도장 줄은 샌딩 없이 도장만(대표 2026-12-19). 한 파츠에 교환 안 한 부품 줄이 섞이면 줄마다 칸을 합쳐 샌딩도 켬 */
  exPaintOnly?: boolean;
  /** 판금 줄 이름에 이 낱말이 있으면 도장 없는 판금: 판금 칸만(샌딩·도장 없음, 대표 2026-12-24). 비우면 판금 줄은 늘 설정 표대로 */
  sheetOnly?: string[];
  /** 우리 파츠 이름: 범퍼 낱말이 있어도 범퍼로 보지 않는 작은 부품 낱말(그런 줄은 기타 부품) */
  notBumper: string[];
  /** 통계·평가 구분(대표 2026-12-07): common=차체 샌딩·조색/도장은 공통(판당 시간), rscOnly=우리 규칙으로는 생기지 않는 관제 칸은 관제만 */
  stats: CellStatCfg;
  /** 탈부착으로 보는 견적 줄 종류(대표 2026-12-07 "견적항목을 기준으로", "교체도 탈부착에 들어가야"). 작업 그림의 탈부착 칸·관제만 구분에 쓴다 */
  detachKinds: LineKind[];
  /** 작업 보드 정체 구간 기준(대표 2026-12-07 "정체구간을 단계별로 배경색으로", "원활은?") */
  jam: JamCfg;
  /** 작은 부품 낱말(대표 2026-12-09 "박힌 기준을 설정으로") */
  small: SmallWords;
  /** 앞 공정 기준(대표 2026-12-14 "앞 공정 완료여부를 판단할 기준", "판단 방법을 설정에") */
  ahead: AheadCfg;
  /** 앱만 칸(대표 2026-12-14): 관제에 없는 우리 칸 중 견적 줄 이름에 그 작업이 적힌 칸은 지우지 않고 우리 앱에만 둔다(관제로 안 보냄) */
  appOnly: boolean;
  /** 관제만 표시(대표 2026-12-14 "앱에만처럼 관제만도"): 관제에만 있고 우리 견적으로는 생기지 않을 칸에 표시 */
  rscOnlyMark: boolean;
  /**
   * 판 줄은 차체로(대표 2026-12-14 180두8049 오판): 작은 부품 낱말이 없는 판 줄(도어·펜더·후드 등)은 학습과 상관없이 이름 규칙(차체, 범퍼는 범퍼).
   * 램프 줄(헤드램프·리어램프)도 늘 기타 부품(대표 2026-12-14 05노5249).
   * 학습은 작은 부품 줄에만 쓴다. 대표가 직접 고친 짝은 그대로 먼저
   */
  panelBody: boolean;
  /** 학습 쓰기(대표 2026-12-14 "학습을 끄고 기준만으로"): 처음 끔. 끄면 배운 짝은 설정 화면에 제안으로만 보이고 칸 만들기엔 안 씀 */
  useLearned: boolean;
  /** 공정 칸 확인(작업 공정 띠·알림) 기준(대표 2026-12-15 "박힌 기준은 설정으로") */
  cellCheck: CellCheckCfg;
  /** 차체 탈거·장착 자동(대표 2026-12-22) */
  bodyAuto: BodyAutoCfg;
};
/**
 * 견적 줄 이름에 그 작업이 직접 적혔나(대표 2026-12-14 앱만 칸 기준). 탈부착 줄 = 탈거·장착, 부품(교환) 줄 = 부품, 판금 줄 = 판금, 도장 줄 = 조색/도장.
 * 샌딩·차체 따라 붙인 탈거·장착처럼 규칙이 짐작으로 넣은 칸은 이름이 적힌 칸이 아니다
 */
export const NAMED_TASKS: Record<LineKind, Process[]> = { detach: ["detach", "assemble"], part: ["parts"], sheet: ["sheet"], paint: ["paint"], outsource: [], calibrate: [], etc: [] };
/** 이 칸을 이름으로 적은 견적 줄들. linePart = 그 줄의 파츠(차체 칸이 다른 파츠 탈부착 줄을 따라 이은 경우는 빼려고) */
export function namedLines<L extends { category: string; name: string; laborCode?: string | null }>(cell: { part: string | null; process: string }, lines: L[], linePart: (l: L) => string): L[] {
  return lines.filter((l) => {
    if (!NAMED_TASKS[workKind(l)].includes(cell.process as Process)) return false;
    const lp = linePart(l) === WHOLE_CAR ? BODY_PART : linePart(l);
    const cp = cell.part === WHOLE_CAR ? BODY_PART : cell.part;
    // 차체 칸은 차체 줄만(떼는 파츠 따라 만든 차체 탈거·장착은 짐작)
    return cp !== BODY_PART || lp === BODY_PART;
  });
}
/** 견적으로 생길 칸 열쇠 '파츠|작업'(관제만 판단용). 차량전체 = 차체 */
export const cellKey = (part: string | null, process: string) => `${part === WHOLE_CAR ? BODY_PART : (part ?? "")}|${process}`;
/**
 * 앞 공정 기준(대표 2026-12-14, 관제 차 80대·파츠 194개 기록으로 만든 관계도): 공정을 시작하려면 같은 파츠에서 끝나 있어야 할 공정.
 * 그 파츠에 있는 칸만 본다(새 부품 파츠는 판금·샌딩 칸이 없으니 도장 때 탈거·부품만). 다른 파츠는 보지 않는다(파츠끼리는 정해진 차례 없음).
 * 부품은 탈거와 함께 시작한다(관제가 입고 때 둘을 같이 시작) → 탈거·부품은 앞 공정 없음.
 * 판단: unstarted = 앞 공정이 시작 전일 때(block 막음 · warn 알리고 시작), started = 앞 공정이 작업 중일 때(ask '대신 끝내고 시작' 묻기 · block 막음 · warn 알리고 시작)
 */
export type AheadCfg = {
  on: boolean;
  need: Record<string, Process[]>;
  unstarted: "block" | "warn";
  started: "ask" | "block" | "warn";
  /** 차체 판금·샌딩·도장의 앞 공정에 차체 탈거를 넣나(대표 2026-12-22 "차체의 탈거는 앞공정으로 보지 않는다"). 처음 값 false */
  bodyDetach?: boolean;
};
export const DEFAULT_AHEAD: AheadCfg = {
  on: true,
  bodyDetach: false,
  need: { detach: [], parts: [], sheet: ["detach"], putty: ["detach", "sheet"], paint: ["detach", "parts", "sheet", "putty"], assemble: ["detach", "parts", "sheet", "putty", "paint"] },
  unstarted: "block",
  started: "ask",
};
export type AheadItem<T> = { cell: T; started: boolean; block: boolean };
/** 이 칸을 시작하기 전에 남은 앞 공정(같은 파츠 줄의 칸만 넘길 것). block = 기준이 막으라고 한 칸 */
export function aheadOf<T extends { id: string; process: string; part?: string | null; startedAt?: unknown; endedAt?: unknown; state?: string; stat?: string | null; rscOnly?: boolean }>(cfg: AheadCfg, row: (T | null)[], target: T): AheadItem<T>[] {
  if (!cfg.on) return [];
  // 차체 탈거는 차체 판금·샌딩·도장의 앞 공정이 아니다(대표 2026-12-22, 설정 › 앞 공정 기준). 차체 탈거·장착은 다른 파츠로 저절로 채운다
  const bodyWork = isBodyPart(target.part ?? null) && BODY_WORK.includes(target.process as Process) && !cfg.bodyDetach;
  const need = (cfg.need[target.process] ?? []).filter((p) => !(bodyWork && p === "detach"));
  const started = (c: T) => (c.state ? c.state === "now" : !!c.startedAt);
  const done = (c: T) => (c.state ? c.state === "done" : !!c.endedAt);
  return row
    // 관제만 칸은 실제 작업이 아니라 다른 칸의 앞 공정으로 세지 않는다(대표 2026-12-14). 관제만 칸 자신은 앞 공정을 기다린다
    .filter((c): c is T => !!c && c.id !== target.id && need.includes(c.process as Process) && !done(c) && c.stat !== "rsc_only" && !c.rscOnly)
    .sort((a, b) => PART_TASKS.indexOf(a.process as Process) - PART_TASKS.indexOf(b.process as Process))
    .map((c) => ({ cell: c, started: started(c), block: started(c) ? cfg.started === "block" : cfg.unstarted === "block" }));
}
/** 대기 칸 = 앞 작업이 끝났는데 아직 시작 안 한 칸. 작업(열)마다 가장 오래 기다린 시간(시작~지금 그대로)·대기 칸 수로 원활·주의·정체 */
export type JamCfg = { on: boolean; warnMin: number; jamMin: number; warnCells: number; jamCells: number };
export const DEFAULT_JAM: JamCfg = { on: true, warnMin: 120, jamMin: 240, warnCells: 3, jamCells: 5 };
export type CellStatCfg = { common: boolean; rscOnly: boolean };
export const DEFAULT_CELL_STATS: CellStatCfg = { common: true, rscOnly: true };
export const EMPTY_LEARNED: Learned = { parts: {}, tasks: {}, at: null, cars: 0 };
/** 업무 시간과 휴게(대표 2026-12-17 "설정에 휴게시간: 점심, 저녁(연장근로 때), 오전 휴게, 오후 휴게"). breakStart·breakEnd = 점심. 빈 칸 = 없음 */
export type WorkHours = {
  on: boolean;
  start: string;
  end: string;
  breakStart: string;
  breakEnd: string;
  amStart?: string;
  amEnd?: string;
  pmStart?: string;
  pmEnd?: string;
  /** 저녁: 업무 끝 뒤(연장근로)에 일할 때만 빠진다 */
  dinnerStart?: string;
  dinnerEnd?: string;
  /**
   * 쉬는 날(휴일·토요일 등) 출근을 어떻게 셀지(대표 2026-12-19 "휴일 출근했는데 작업시간이 0"):
   * schedule = 영업일처럼 업무 시작~끝 안 실제 근무(그 뒤는 승인된 연장만), approved = 승인된 휴일근무(연장) 구간만
   */
  holidayWork?: HolidayWork;
  /**
   * 일요일이 아닌 정기 쉬는 요일(토요일 등) 출근의 급여. 공휴일·일요일·가게 휴무는 늘 휴일근로.
   * base = 기본급에 포함(대표 2026-12-21 "토요일 근무는 별도 연장지시가 없는 한 기본급여에 포함"): 승인된 연장(지시·신청) 구간만 연장근로,
   * overtime = 출근한 시간 모두 연장근로(대표 2026-12-19, 휴일수당 없음), holiday = 휴일근로수당
   */
  offDayPay?: OffDayPay;
  /**
   * 연장 지시 인정(대표 2026-12-21 "연장근무 지시를 하면 퇴근시간이 지시시간보다 이르더라도 그 시간은 인정"): true = 그날 출근했으면
   * 지시한 끝 시각까지 인정(임금만, 근태 표·급여). false = 실제 퇴근까지만. 공정 작업시간(작업시간 분석)은 늘 실제 출퇴근
   */
  otOrderFull?: boolean;
  /** offDayPay 저장 표시(2 = 2026-12-21 뒤 저장). 없으면 예전 'overtime'을 새 처음 값으로 읽는다 */
  offDayPayV?: number;
};
export type OffDayPay = "base" | "overtime" | "holiday";
export type HolidayWork = "schedule" | "approved";
export const DEFAULT_WORK_HOURS: WorkHours = { on: true, start: "09:00", end: "18:00", breakStart: "12:00", breakEnd: "13:00", amStart: "", amEnd: "", pmStart: "", pmEnd: "", dinnerStart: "18:00", dinnerEnd: "18:30", holidayWork: "schedule", offDayPay: "base", otOrderFull: true };
/** 그날을 '정해진 업무 시간이 있는 날'로 셀지: 영업일, 또는 쉬는 날이라도 휴일 출근을 영업일처럼 세는 설정 */
export const scheduledDay = (businessDay: boolean, h?: Pick<WorkHours, "holidayWork"> | null) => businessDay || (h?.holidayWork ?? "schedule") === "schedule";
/**
 * 공정 칸 확인(대표 2026-12-15): 진행 중인 테크베이 차의 칸이 견적·규칙과 어긋나면 작업 공정 화면 위 띠와 알림으로.
 * '관제만 몇 칸 이상' 기준은 대표 지시로 없앰(관제만은 규칙대로 맞게 나뉜 칸이라 확인할 것이 아님)
 */
export type CellCheckCfg = {
  /** 작업 공정 화면 위 띠(권한표 '작업 배정'이 있는 사람에게) */
  band: boolean;
  /** 알림 받을 역할(비우면 알림 없음) */
  notify: string[];
  /** 점검·알림 간격(분) */
  everyMin: number;
  /** 지금 규칙으로 생겨야 하는데 없는 칸 */
  missing: boolean;
  /** 규칙에 없는 앱만 칸(시작 전) */
  extra: boolean;
  /** 규칙에 없는데 시작한 앱만 칸 */
  startedExtra: boolean;
  /** 지금 칸 그대로 둘 차(차량번호): 칸 계획을 쓰지 않아 확인·다시 맞추기·관제 읽기가 칸을 만들거나 지우지 않음(대표 2026-12-24 "1294는 작업 중이므로 새 규칙 적용하지 말고") */
  keep: string[];
};
export const CELL_CHECK_EVERY = [10, 15, 20, 30, 60, 120] as const;
export const DEFAULT_CELL_CHECK: CellCheckCfg = { band: true, notify: ["plant_manager"], everyMin: 10, missing: true, extra: true, startedExtra: true, keep: [] };
/**
 * 차체 탈거·장착 자동(대표 2026-12-22 "차체의 탈거, 장착은 사람이 누를 필요가 없다", "차체의 탈거·장착은 떼는 부품의 모든 탈거·장착을 포함").
 * 파츠가 2개 이상인 차의 차체 탈거·장착 칸은 사람이 누르지 않고 다른 파츠 칸으로 채운다(시각·작업자·장소). 관제가 차체 하나뿐인 차의 관제만 칸은 그대로.
 * send = 테크베이 차는 채운 순간 관제에도 보냄(시작 = 그 작업자 관제 계정, 끝·취소 = 회사 관제 계정+작업자)
 */
export type BodyAutoCfg = { on: boolean; send: boolean };
export const DEFAULT_BODY_AUTO: BodyAutoCfg = { on: true, send: true };
export const DEFAULT_NOT_BUMPER = ["브라켓", "브래킷", "마크", "엠블럼", "엠블렘", "범퍼립", "프론트립"];
/** 도장 없는 판금으로 보는 견적 줄 낱말(띄어쓰기 빼고 봄). 앱이 만드는 줄 이름은 '… 판금(도장 없이)' */
export const DEFAULT_SHEET_ONLY = ["도장없이", "도색없이", "무도장"];
export const DEFAULT_PARTS_TASK: PartsTaskCfg = { parts: {}, tasks: {}, learned: EMPTY_LEARNED, minSamples: 3, taskShare: 50, claimAlertHours: 2, hours: DEFAULT_WORK_HOURS, allDetach: true, exPaintOnly: true, sheetOnly: DEFAULT_SHEET_ONLY, ownParts: true, notBumper: DEFAULT_NOT_BUMPER, stats: DEFAULT_CELL_STATS, detachKinds: ["detach", "part"], jam: DEFAULT_JAM, small: { ...SMALL_WORDS, not: SMALL_NOT }, ahead: DEFAULT_AHEAD, appOnly: true, rscOnlyMark: true, panelBody: true, useLearned: false, cellCheck: DEFAULT_CELL_CHECK, bodyAuto: DEFAULT_BODY_AUTO };

/** 이 줄 열쇠의 관제 파츠와 근거 */
/** 판 줄 열쇠 = 작은 부품 낱말이 없는 줄(예 "r_r_door", "f_bumper"). 이름 규칙이 차체·범퍼·램프 등으로 정한다 */
export const isPanelKey = (key: string) => !key.includes(":");
/** 배운 짝을 쓰지 않고 이름 규칙으로 정하는 열쇠: 판 줄 + 램프 줄(대표 2026-12-14 05노5249 리어램프 탈부착이 뒷범퍼로 감 → 늘 기타 부품) */
export const ruleKey = (key: string) => isPanelKey(key) || key.endsWith(":lamp") || key.endsWith(":bracket");
export function partOf(key: string, cfg: PartsTaskCfg): { part: string; from: "set" | "learned" | "rule" } {
  if (cfg.parts[key]) return { part: cfg.parts[key], from: "set" };
  const l = cfg.learned.parts[key];
  if (cfg.useLearned && l && l.n >= cfg.minSamples && !(cfg.panelBody !== false && ruleKey(key))) return { part: l.part, from: "learned" };
  return { part: rulePart(key), from: "rule" };
}
export function tasksOf(part: string, kind: LineKind, cfg: PartsTaskCfg): { tasks: Process[]; from: "set" | "learned" | "rule" } {
  const k = `${part}|${kind}`;
  if (cfg.tasks[k]?.length) return { tasks: cfg.tasks[k], from: "set" };
  const l = cfg.learned.tasks[k];
  if (cfg.useLearned && l && l.n >= cfg.minSamples && l.tasks.length) return { tasks: l.tasks, from: "learned" };
  return { tasks: DEFAULT_KIND_TASKS[kind], from: "rule" };
}

/** 도장 없는 판금 줄인가(줄 이름에 낱말, 띄어쓰기 빼고) */
export const isSheetOnly = (name: string, words: readonly string[]) => {
  const flat = name.replace(/\s+/g, "");
  return words.some((w) => w && flat.includes(w));
};

export type CellLine = { id: string; category: string; laborMinutes: number; name: string; laborCode?: string | null; key: string; damageId?: string | null };
export type CellDraft = StepDraft & { part: string | null };

/** 견적 줄 그대로(파츠×작업 칸 만들기 입력). damageId = 같은 부위 번호 줄끼리 한 파츠로 묶을 때 */
/** 떼는·교환 줄이 차체 판 줄일 때 우리 파츠 이름(대표 2026-12-19 "트렁크도 우리 파츠로"): 범퍼 낱말이면 범퍼, 아니면 기타 부품(관제 이름) */
export function ownPartName(name: string, notBumper: readonly string[] = DEFAULT_NOT_BUMPER): string {
  const flat = name.replace(/\s+/g, "");
  if (!notBumper.some((w) => w && flat.includes(w))) {
    if (/앞\s*범퍼|프론트\s*범퍼/.test(name)) return "앞범퍼";
    if (/(뒷|뒤|리어)\s*범퍼/.test(name)) return "뒷범퍼";
  }
  return "기타 부품";
}
/** 이름에 범퍼가 있어도 범퍼로 보지 않는 작은 부품 낱말 처음 값(예: '뒷범퍼 브라켓' 교환 = 기타 부품) */
/** 관제 파츠(테크베이 차): 번호·이름과 그 파츠가 맡은 요청의 견적 줄 */
/** procs = 관제 그 파츠에 있는 작업(우리 이름). 차체에 부품 칸이 있으면 교환 줄을 차체에 둔 관제를 따른다 */
export type RscPartRef = { id: number; name: string; lineIds: string[]; procs?: string[] };
/** 칸 계획 한 칸: rscPart = 그 칸이 속한 관제 파츠 번호(우리 파츠·일반 차는 null) */
export type PlanCell = CellDraft & { rscPart: number | null };
const sameName = (a: string | null, b: string | null) => (a === WHOLE_CAR ? BODY_PART : a) === (b === WHOLE_CAR ? BODY_PART : b);

/**
 * 견적 줄 → 파츠×작업 칸(대표 2026-12-19 정한 공정 칸 규칙, 모두 설정 › 작업·검사 기준 › 파츠×작업에서 보이고 고침).
 * 파츠
 * - 테크베이 차(rscParts 있음): 관제 파츠 그대로. 줄은 그 요청을 맡은 관제 파츠(차체 아닌 파츠 먼저)로, 없으면 이름이 같은 관제 파츠로.
 * - 떼는·교환 줄(탈부착·부품)이 갈 관제 파츠가 없으면 우리 파츠(앱에만, ownParts): 범퍼 낱말이면 범퍼, 아니면 기타 부품.
 * - 그 밖의 줄(판금·도장 등)은 맡은 관제 파츠, 없으면 차체. 일반 차도 같다: 파츠 = 차체 + 떼는·교환 줄 부품.
 * 작업
 * - 줄 종류마다 설정 표(처음 값: 탈부착=탈거·장착, 교환=탈거·부품·장착, 판금·복원=판금·샌딩, 도장=샌딩·도장). 한 파츠의 줄들은 합치고 같은 작업은 한 칸.
 * - 파츠가 2개 이상이면 모든 파츠에 탈거·장착, 차체 하나뿐이면 탈거·장착 없음(allDetach).
 * - 외주·보정은 차 단위, 기타 줄은 설정 표대로.
 */
export function planCells(lines: CellLine[], cfg: PartsTaskCfg, rscParts: readonly RscPartRef[] = []): PlanCell[] {
  // 뒷범퍼/리어램프 세트 줄은 두 부품 줄(같은 줄 번호)로 읽어 아래 규칙을 그대로 탄다(세트만의 규칙 없음)
  lines = lines.flatMap((l) => {
    const s = lampSet(l.name);
    if (!s) return [l];
    return [{ ...l, name: s.bumper }, { ...l, name: s.lamp, laborCode: SET_LAMP_CODE, laborMinutes: 0, key: lineKey({ name: s.lamp }, "r_taillamp", cfg.small) }];
  });
  type G = { name: string; rscPart: number | null; lines: CellLine[] };
  const groups: G[] = rscParts.map((p) => ({ name: p.name, rscPart: p.id, lines: [] }));
  const ownKey = new Map<string, G>();
  const ownList: { key: string; tags: string[]; g: G }[] = [];
  const car: PlanCell[] = [];
  // 한 줄이 관제 파츠 여럿에 들어 있으면(진단 하나에 요청 둘: 앞범퍼 교체 + 하단 그릴 교체) 줄 이름이 가리키는 파츠 먼저,
  // 없으면 차체 아닌 첫 파츠(대표 2026-12-24 823다8890 그릴 줄이 관제 기타 부품이 아니라 앞범퍼로 셈)
  // 맡은 요청이 없는 관제 파츠(차체 말고)를 이름으로 딱 가리키는 줄은 그 파츠로(대표 2026-12-25 335부1065 '진행'):
  // 가니시(클래딩)를 떼려고 관제가 앞범퍼를 따로 두면 요청은 가니시에만 붙는다. 그래도 '앞범퍼 탈부착' 줄은 앞범퍼 일이다.
  // 이름이 딱 같을 때만(작업 낱말·운전석/조수석·빈칸 뺌). '앞범퍼(클래딩) 탈부착'·'… 앞범퍼 클래딩' 교환 줄은 요청 파츠에 그대로
  const noReq = rscParts.filter((p) => !p.lineIds.length && !sameName(p.name, BODY_PART));
  const byRsc = (l: CellLine) => {
    const mine = rscParts.filter((p) => p.lineIds.includes(l.id));
    const named = mine.length && noReq.length ? noReq.find((p) => isOwnLine(p.name, l.name)) : undefined;
    if (named) return named;
    const want = mine.length > 1 ? partOf(l.key, cfg).part : null;
    return (want ? mine.find((p) => !sameName(p.name, BODY_PART) && sameName(p.name, want)) : undefined) ?? mine.find((p) => !sameName(p.name, BODY_PART)) ?? mine[0];
  };
  const groupOf = (id: number) => groups.find((g) => g.rscPart === id)!;
  const body = () => {
    let g = groups.find((x) => sameName(x.name, BODY_PART));
    if (!g) groups.push((g = { name: BODY_PART, rscPart: null, lines: [] }));
    return g;
  };
  const detachLike = (k: LineKind) => k === "detach" || k === "part";
  // 부품 통째 교환 줄(작은 부품·'범퍼로 보지 않는 낱말' 아님): 그 부품을 칠하는 도장 줄은 샌딩 없이 도장만(대표 2026-12-19)
  // 작은 부품 낱말은 표준 이름으로 고친 뒤 본다('가니쉬' = 가니시: 설정 낱말에 표준 이름만 있어도 가니쉬 교환을 판 통째 교환으로 보지 않게, 대표 2026-12-24)
  const wholeEx = (l: CellLine) => workKind(l) === "part" && !l.key.includes(":") && lineKey({ name: fixWords(l.name, DEFAULT_ALIASES.words) }, "x", cfg.small) === "x" && !(cfg.notBumper ?? DEFAULT_NOT_BUMPER).some((w) => w && l.name.replace(/\s+/g, "").includes(w));
  const bodyOnly = rscParts.length > 0 && rscParts.every((p) => sameName(p.name, BODY_PART));
  // 떼는·교환 줄을 먼저 놓아 우리 파츠를 만든 뒤 나머지 줄(같은 이름 파츠로 감)
  const ordered = [...lines.filter((l) => detachLike(workKind(l))), ...lines.filter((l) => !detachLike(workKind(l)))];
  const etc: [G, CellLine][] = [];
  for (const l of ordered) {
    const kind = workKind(l);
    if (CAR_KINDS.includes(kind)) {
      const k = car.find((c) => c.process === kind);
      if (k) { if (!k.lineIds.includes(l.id)) k.lineIds.push(l.id); k.stdMinutes += l.laborMinutes; }
      else car.push({ part: null, rscPart: null, process: kind as Process, lineIds: [l.id], stdMinutes: l.laborMinutes });
      continue;
    }
    const rp = byRsc(l);
    let name = partOf(l.key, cfg).part;
    if (cfg.ownParts !== false && detachLike(kind) && sameName(name, BODY_PART)) name = ownPartName(l.name, cfg.notBumper);
    let g: G;
    // 견적 줄이 이미 관제 파츠(차체 포함)에 들어 있으면 그 파츠, 어느 관제 파츠에도 없을 때만 우리 파츠로 뺀다(대표 2026-12-19).
    // 다만 관제가 차체 하나뿐인데 떼는·교환 줄이 있으면(차체 단독 탈거·장착은 모순) 그 줄은 우리 파츠로 뺀다
    // 그렇게 뺀 교환 부품을 칠하는 줄(같은 진단 번호)도 그 파츠로 간다
    const exOwn = bodyOnly && !detachLike(kind) && l.damageId ? [...ownKey.values()].find((x) => x.lines.some((y) => wholeEx(y) && y.damageId === l.damageId)) : undefined;
    // 교환(부품) 줄은 떼어 내 바꾸는 것이라 차체에 둘 수 없다(대표 2026-12-19 "부품은 탈부착을 전체로 하는 것"):
    // 관제가 그 줄을 차체에 두었거나 어느 파츠에도 없으면 떼어 낸 파츠로(범퍼는 같은 이름 관제 파츠, 그 밖엔 우리 파츠)
    // 다만 관제가 그 요청을 차체에 두고 차체에 부품 칸까지 만들었으면 관제를 따른다(대표 2026-12-24 "관제에 해당 요청이 있고 그 칸이 존재하면 예외")
    const exBody = kind === "part" && cfg.ownParts !== false && (!rp || (sameName(rp.name, BODY_PART) && !rp.procs?.includes("parts")));
    if (exOwn) g = exOwn;
    else if (rp && !exBody && !(bodyOnly && detachLike(kind) && cfg.ownParts !== false)) g = groupOf(rp.id);
    else {
      // 우리 파츠는 이름이 아니라 부위 번호로 찾는다: 범퍼는 이름 하나로, 작은 부품은 같은 부위 번호끼리 한 파츠.
      // 같은 이름 찾기는 관제 파츠에만 쓴다(대표 2026-12-24 "떼는 부품이 3개면 파츠도 3개" 내캐치 세 짝이 도어캐치 하나로 합쳐지던 것)
      const key = `${name}|${name === "앞범퍼" || name === "뒷범퍼" ? "" : (l.damageId ?? l.id)}`;
      let same = groups.filter((x) => x.rscPart != null && sameName(x.name, name) && !(exBody && sameName(x.name, "기타 부품")));
      // 도어캐치 하나에는 도어 한 짝의 줄만(대표 2026-12-25 '진행'): 같은 도어 줄을 가진 도어캐치, 없으면 아직 줄 없는 도어캐치
      if (name === CATCH_PART) {
        const door = doorOf(l);
        const at = same.find((x) => x.lines.some((y) => doorOf(y) === door)) ?? same.find((x) => !x.lines.length);
        same = at ? [at] : [];
      }
      // 같은 부위 번호여도 다른 부품이면 다른 파츠(대표 2026-12-24 88어1294 적재함 뒷문 스티커·4X4 엠블럼 "떼어낸 부품은 각각 파츠").
      // 같은 부품의 탈부착 줄·교환 줄은 한 파츠: 줄 이름에서 작업 낱말을 뗀 부품 이름이 서로 들어 있으면 같은 부품(교환 줄은 앞에 차종이 붙음)
      const tag = itemTag(l.name);
      const bases = ownList.filter((x) => x.key === key);
      const byName = key.endsWith("|") || !detachLike(kind) || !tag;
      const mine = byName ? bases[0]?.g : bases.find((x) => !x.tags.length || x.tags.some((t) => sameItem(t, tag)))?.g;
      if (mine) { const e = ownList.find((x) => x.g === mine)!; if (tag && !e.tags.includes(tag)) e.tags.push(tag); }
      if (mine) g = mine;
      else if (same.length) g = same[0];
      else if (!detachLike(kind) || sameName(name, BODY_PART)) g = body();
      else {
        g = { name, rscPart: null, lines: [] };
        ownKey.set(key, g);
        ownList.push({ key, tags: tag ? [tag] : [], g });
        groups.push(g);
      }
    }
    if (kind === "etc") etc.push([g, l]);
    else g.lines.push(l);
  }
  // 통째 교환한 부품의 열쇠(같은 열쇠의 도장 줄 = 새 부품을 칠함)
  const exKeys = (g: G) => new Set(g.lines.filter(wholeEx).map((l) => l.key));
  const out: PlanCell[] = [];
  const cellsOf = new Map<G, Map<Process, PlanCell>>();
  const add = (g: G, p: Process, l: CellLine | null, minutes: number) => {
    const m = cellsOf.get(g) ?? new Map<Process, PlanCell>();
    cellsOf.set(g, m);
    const c = m.get(p) ?? { part: g.name, rscPart: g.rscPart, process: p, lineIds: [], stdMinutes: 0 };
    if (!m.has(p)) { m.set(p, c); out.push(c); }
    if (l && !c.lineIds.includes(l.id)) c.lineIds.push(l.id);
    c.stdMinutes += minutes;
    return c;
  };
  for (const g of groups)
    for (const l of g.lines) {
      const kind = workKind(l);
      const m = l.laborMinutes;
      let tasks = tasksOf(g.name, kind, cfg).tasks;
      // 도장 줄이 통째 교환한 그 부품을 칠하면 도장만(대표 2026-12-19). 줄마다 칸을 정해 합치므로(합집합) 칠하지 않는 줄(램프 탈부착·그릴 교환)은
      // 샌딩을 켜지 않고, 교환 안 한 판을 칠하는 도장 줄·판금 줄이 있을 때만 샌딩(대표 2026-12-24 67러3099·823다8890 "도장이 없는데 왜 샌딩")
      if (kind === "paint" && cfg.exPaintOnly !== false && exKeys(g).has(l.key)) tasks = tasks.filter((t) => t !== "putty");
      // 도장 없는 판금 줄(이름에 '도장 없이' 등): 판금 칸만. 같은 파츠에 도장 줄이 있으면 그 줄이 샌딩·도장을 켠다(합집합)
      if (kind === "sheet" && isSheetOnly(l.name, cfg.sheetOnly ?? DEFAULT_SHEET_ONLY)) tasks = tasks.filter((t) => t !== "putty" && t !== "paint");
      const main: Process | null = kind === "detach" ? null : kind === "part" ? "parts" : kind === "sheet" ? "sheet" : kind === "paint" ? "paint" : "assemble";
      for (const t of tasks) {
        let mins = 0;
        if (kind === "detach") mins = t === "detach" ? Math.round(m / 2) : t === "assemble" ? m - Math.round(m / 2) : 0;
        else if (t === main) mins = m;
        add(g, t, l, mins);
      }
      if (main && !tasks.includes(main)) add(g, main, l, m);
    }
  // 일반 차: 떼는 파츠가 있으면 차체도 파츠(관제 모양)
  const live = groups.filter((g) => cellsOf.has(g) || g.rscPart != null);
  if (!rscParts.length && live.some((g) => !sameName(g.name, BODY_PART)) && !live.some((g) => sameName(g.name, BODY_PART))) live.push(body());
  if (cfg.allDetach !== false) {
    if (live.length >= 2) {
      // 파츠 2개 이상: 모든 파츠에 탈거·장착(표준 시간 0). 줄 없는 파츠(차체 등)는 떼는 줄에 잇는다
      const linelessOf = (g: G) => !g.lines.length && !sameName(g.name, BODY_PART);
      const held = new Set(groups.filter((g) => !sameName(g.name, BODY_PART)).flatMap((g) => g.lines.map((l) => l.id)));
      const picked = pickOffLines(live.filter((g) => linelessOf(g) && g.rscPart != null).map((g) => ({ id: g.rscPart!, name: g.name })), lines, held, cfg);
      const offIds = [...new Set(groups.flatMap((g) => g.lines.filter((l) => detachLike(workKind(l))).map((l) => l.id)))];
      for (const g of live)
        for (const p of ["detach", "assemble"] as Process[]) {
          const c = cellsOf.get(g)?.get(p) ?? add(g, p, null, 0);
          if (c.lineIds.length) continue;
          const own = g.lines.filter((l) => detachLike(workKind(l))).map((l) => l.id);
          // 차체 아닌 파츠에 줄이 하나도 없으면 그 파츠를 가리키는 떼는 줄만(남의 요청 줄을 받지 않음, 대표 2026-12-25 51루1411)
          c.lineIds.push(...(own.length ? own : g.lines.length && !sameName(g.name, BODY_PART) ? g.lines.map((l) => l.id) : linelessOf(g) ? (g.rscPart != null ? (picked.get(g.rscPart) ?? []) : []) : offIds));
        }
    } else
      for (const g of live)
        if (sameName(g.name, BODY_PART)) {
          // 차체 하나뿐: 탈거·장착 없음
          for (const p of ["detach", "assemble"] as Process[]) {
            const c = cellsOf.get(g)?.get(p);
            if (c) { out.splice(out.indexOf(c), 1); cellsOf.get(g)!.delete(p); }
          }
        }
  }
  // 기타 줄: 설정 표대로(처음 값 장착)
  for (const [g, l] of etc) for (const t of tasksOf(g.name, "etc", cfg).tasks) add(g, t, l, t === "assemble" ? l.laborMinutes : 0);
  const rank = (p: string) => (p in PROCESSES ? PROCESSES[p as Process].rank : 99);
  return [...out, ...car].sort((a, b) => rank(a.process) - rank(b.process) || partOrder(a.part) - partOrder(b.part) || (a.rscPart ?? 1e12) - (b.rscPart ?? 1e12));
}
/** 차체(차량 전체 포함)인지 */
export const isBodyName = (part: string | null) => sameName(part, BODY_PART);
/**
 * 맡은 견적 줄이 없는 차체 아닌 관제 파츠(요청 없는 도어캐치, 요청은 있는데 견적 줄이 없는 기타 부품)의 탈거·장착 칸에 이을 줄
 * (대표 2026-12-25 51루1411 '진행'): 그 차 탈부착 줄 전부가 아니라 이름 규칙으로 그 파츠를 가리키는 떼는 줄만(도어캐치 ← '… 도어 캐치/트림 탈부착').
 * 기타 부품은 이름만으론 어느 부품인지 모르므로 잇지 않는다(빈 칸 = 견적 근거 없음, 진행표·공정 칸 확인이 알림). 차체는 예전처럼 그 차 떼는 줄 전부
 */
export function namedOffLines<L extends { id: string; key: string; category: string; name: string; laborCode?: string | null }>(partName: string, lines: readonly L[], cfg: PartsTaskCfg): string[] {
  if (sameName(partName, BODY_PART) || NAMED_BY_LINE.includes(partName)) return [];
  return lines
    .filter((l) => {
      const k = workKind(l);
      if (k !== "detach" && k !== "part") return false;
      // 범퍼는 줄 이름의 범퍼 낱말로도('뒷범퍼,리어램프 탈부착'은 진단이 리어램프여도 뒷범퍼를 뗌)
      return sameName(partOf(l.key, cfg).part, partName) || ((partName === "앞범퍼" || partName === "뒷범퍼") && ownPartName(l.name, cfg.notBumper) === partName);
    })
    .map((l) => l.id);
}
const CATCH_PART = "도어캐치";
/** 그 줄의 도어(줄 열쇠의 부위 번호). 부위를 모르면 줄마다 따로 */
const doorOf = (l: { id: string; key: string }) => {
  const d = l.key.split(":")[0];
  return d && d !== "-" ? d : l.id;
};
/** 줄 이름이 그 파츠를 딱 가리키나(작업 낱말·운전석/조수석·빈칸을 빼면 같음): '앞범퍼 탈부착' = 앞범퍼, '앞범퍼(클래딩) 탈부착' ≠ 앞범퍼 */
export function isOwnLine(partName: string, lineName: string): boolean {
  const bare = (n: string) => lineTag(fixWords(n, DEFAULT_ALIASES.words)).replace(/운전석|조수석|양쪽|[·,]?\s*재조립/g, "").replace(/\s+/g, "");
  return bare(partName) === bare(lineName);
}
/** 범퍼와 램프를 한 줄로 적은 세트('뒷범퍼/리어램프(양쪽) 탈부착', '뒷범퍼,리어램프 탈부착'): 두 부품 일이라 두 파츠에 함께 붙는다 */
export const isLampSetLine = (name: string) => /범퍼\s*[/,·+]\s*[^/]*(램프|라이트)/.test(name);
/**
 * 맡은 견적 줄이 없는 차체 아닌 관제 파츠마다 이을 떼는 줄(대표 2026-12-25 '진행' "견적 한 줄은 한 파츠").
 * - 다른 파츠(차체 말고)가 이미 맡은 줄(held)은 붙이지 않는다: 제 줄이 없는 범퍼는 비워 둔다. 범퍼·램프 세트 줄은 두 부품 일이라 예외
 * - 도어캐치 하나에는 도어 한 짝의 줄만. 관제는 어느 도어인지 알려 주지 않으므로 관제 파츠 번호 차례 ↔ 견적 줄 차례로 잇고,
 *   이미 도어 한 짝이 붙어 있는 도어캐치(fixed: 파츠 번호 → 그 칸들의 줄)는 그 도어를 지킨다. 남는 도어캐치는 비워 둔다
 */
export function pickOffLines<L extends { id: string; key: string; category: string; name: string; laborCode?: string | null }>(
  parts: readonly { id: number; name: string }[],
  lines: readonly L[],
  held: ReadonlySet<string>,
  cfg: PartsTaskCfg,
  fixed: ReadonlyMap<number, readonly string[]> = new Map(),
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const nameOf = new Map(lines.map((l) => [l.id, l.name]));
  const free = (name: string) => [...new Set(namedOffLines(name, lines, cfg))].filter((id) => !held.has(id) || isLampSetLine(nameOf.get(id) ?? ""));
  for (const p of parts) if (p.name !== CATCH_PART) out.set(p.id, free(p.name));
  const catches = parts.filter((p) => p.name === CATCH_PART).sort((a, b) => a.id - b.id);
  if (!catches.length) return out;
  const doors = new Map<string, string[]>();
  for (const l of lines) if (!doors.get(doorOf(l))?.includes(l.id) && free(CATCH_PART).includes(l.id)) doors.set(doorOf(l), [...(doors.get(doorOf(l)) ?? []), l.id]);
  const take = (id: number, door: string) => {
    out.set(id, doors.get(door)!);
    doors.delete(door);
  };
  for (const p of catches) {
    const now = [...doors].filter(([, ids]) => ids.some((id) => fixed.get(p.id)?.includes(id))).map(([d]) => d);
    if (now.length === 1) take(p.id, now[0]);
  }
  for (const p of catches) {
    if (out.has(p.id)) continue;
    const [next] = doors.keys();
    if (next) take(p.id, next);
    else out.set(p.id, []);
  }
  return out;
}
/** 일반 차·지시서 처음 칸(관제 파츠를 아직 모름): 이름 규칙으로 파츠를 정해 칸을 만든다 */
export function buildCells(lines: CellLine[], cfg: PartsTaskCfg): CellDraft[] {
  return planCells(lines, cfg).map(({ rscPart: _r, ...c }) => c);
}

/** 학습 표본: 테크베이 차 하나 = 견적 줄(열쇠·종류)과 관제 파츠별 작업 */
export type LearnSample = { lines: { key: string; kind: LineKind }[]; rsc: { part: string; tasks: string[] }[] };

/**
 * 관제 기록으로 학습(대표 2026-12-05).
 * - 파츠: 열쇠마다 그 열쇠가 나온 차들에서 관제 파츠가 있던 비율(share)과, 모든 차에서의 비율 대비 높이(lift)를 본다.
 *   share 가 기준(처음 60%) 이상인 파츠 중 lift 가 가장 큰 것(차체처럼 늘 있는 파츠보다 그 열쇠에 붙는 파츠를 고름).
 * - 작업: (파츠, 종류)마다 그 파츠에 관제가 붙인 작업이 차의 taskShare% 이상이면 넣는다.
 */
export function learn(samples: LearnSample[], taskShare = 50, partShare = 60, now = new Date()): Learned {
  // 차량전체는 차체로 합쳐 센다(대표 2026-12-06): 같은 후드 도장이 차마다 차체/차량전체로 갈려 표본이 나뉘지 않게
  samples = samples.map((s) => ({ ...s, rsc: s.rsc.map((r) => (r.part === WHOLE_CAR ? { ...r, part: BODY_PART } : r)) }));
  const cars = samples.length;
  const has = (s: LearnSample, part: string) => s.rsc.some((r) => r.part === part);
  const allParts = [...new Set(samples.flatMap((s) => s.rsc.map((r) => r.part)))];
  const base = new Map(allParts.map((p) => [p, samples.filter((s) => has(s, p)).length / Math.max(1, cars)]));
  const parts: Learned["parts"] = {};
  const keys = [...new Set(samples.flatMap((s) => s.lines.map((l) => l.key)))];
  for (const key of keys) {
    const mine = samples.filter((s) => s.lines.some((l) => l.key === key));
    let best: { part: string; share: number; lift: number } | null = null;
    for (const p of allParts) {
      const share = mine.filter((s) => has(s, p)).length / mine.length;
      const lift = share / (base.get(p) || 1);
      if (share * 100 < partShare) continue;
      if (!best || lift > best.lift + 1e-9 || (Math.abs(lift - best.lift) < 1e-9 && share > best.share)) best = { part: p, share, lift };
    }
    // 우연히 함께 나온 파츠(lift 1.3 미만)보다는 차체(관제가 나머지 패널을 모으는 파츠)를 고른다
    if (best && best.part !== BODY_PART && best.lift < 1.3) {
      const body = mine.filter((s) => has(s, BODY_PART)).length / mine.length;
      if (body * 100 >= partShare) best = { part: BODY_PART, share: body, lift: 1 };
    }
    if (best) parts[key] = { part: best.part, n: mine.length, share: Math.round(best.share * 100) };
  }
  const tasks: Learned["tasks"] = {};
  const tally = new Map<string, { n: number; count: Map<string, number> }>();
  for (const s of samples) {
    const seen = new Set<string>();
    for (const l of s.lines) {
      if (CAR_KINDS.includes(l.kind)) continue;
      const part = parts[l.key]?.part ?? rulePart(l.key);
      const k = `${part}|${l.kind}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const r = s.rsc.find((x) => x.part === part);
      if (!r) continue;
      const t = tally.get(k) ?? { n: 0, count: new Map() };
      t.n++;
      for (const name of new Set(r.tasks)) if (RSC_TASK_KEY[name]) t.count.set(name, (t.count.get(name) ?? 0) + 1);
      tally.set(k, t);
    }
  }
  for (const [k, t] of tally) {
    const list = PART_TASKS.filter((p) => {
      const name = Object.keys(RSC_TASK_KEY).find((x) => RSC_TASK_KEY[x] === p)!;
      return ((t.count.get(name) ?? 0) / t.n) * 100 >= taskShare;
    });
    tasks[k] = { tasks: list, n: t.n };
  }
  return { parts, tasks, at: now.toISOString(), cars };
}

/** 관제 상세(필요한 것만) */
export type RscTaskLite = { id: number; partId?: number; partName: string; name: string; status: string; startedAt: Date | null; workStartedAt: Date | null; completedAt: Date | null; /** 관제가 '누가 잡았나'를 알려 줬는지(칸이 없던 옛 응답·기록 소급이면 false) */ claimKnown?: boolean; /** 지금 잡은 사람이 있는지 */ claimed?: boolean; /** 지금 잡은 사람 이름 */ claimedBy?: string | null };
export type RscEventLite = { taskId: number; event: string; worker: string | null; auto: boolean; at: Date };
export type CellLite = { id: string; process: string; part: string | null; startedAt: Date | null; endedAt: Date | null; assignee: string | null; /** 짝지은 관제 작업 번호(대표 2026-12-06) */ rscTaskId?: number | null; /** 앱만 칸(관제에 없음, 대표 2026-12-14) */ rscLocal?: boolean; /** 칸의 견적 줄(요청 확인용) */ lineIds?: string[] };
export type CellUpdate = { id: string | null; part: string | null; process: Process; rsc: string; start?: Date; end?: Date; worker: string | null; auto: boolean; minutes?: number; /** 관제 작업 번호 */ taskId?: number; /** 관제 파츠 번호 */ partId?: number; /** 관제가 잡은 사람을 알려 줌 → 담당을 지금 잡은 사람으로 따라간다(대표 2026-12-11) */ follow?: boolean; /** 관제에선 아무도 안 잡은 대기 → 우리 칸의 작업 중·담당을 비운다(대표 2026-12-11) */ reset?: boolean };

const rDone = (t: RscTaskLite) => !!t.completedAt || t.status === "완료";
/** 잡은 사람으로 따지는 작업인지. 부품 작업은 사람이 잡지 않아(발주·도착) 예전처럼 상태로 본다 */
const byClaim = (t: RscTaskLite) => !!t.claimKnown && RSC_TASK_KEY[t.name] !== "parts";
/**
 * 작업 중 = 관제에서 누가 잡았을 때만(대표 2026-12-11 "관제 대기인데 우리 보드엔 작업 중", 운영 관제 응답으로 확인).
 * 관제는 앞 작업이 끝나면 다음 작업을 '진행중'·시작 기록(앞 작업자 이름)으로 바꿔 두지만 관제 화면에선 대기다.
 * 잡으면 작업 시작 시각(work_started_at)이 찍힌다(rscDetailOf의 claimed). 기록 소급(rsc_log)은 예전처럼 상태로 본다
 */
const rDoing = (t: RscTaskLite) => !rDone(t) && (byClaim(t) ? !!t.claimed : !!t.workStartedAt || t.status === "진행중" || t.status === "진행 중");

/**
 * 관제 → 우리 파츠×작업 칸(1:1, 시간 나누기 추정 없음).
 * - 관제 칸마다 같은 (파츠, 작업) 우리 칸을 채우고, 없으면 새 칸(id=null)으로 더한다.
 * - 관제가 출고 때 저절로 완료한 칸(작업자 없음)은 auto=true(평가에서 뺌).
 * - parks: 관제에 없는 부품 칸(견적 승인 때 저절로 시작, 도착 전)은 지우지 않고 앱만 칸으로.
 * - drops: 관제에 없는 우리 파츠 칸(시작 전)은 관제가 원본이라 뺀다(관제에 작업이 하나도 없으면 건드리지 않음). 견적에 이름이 적힌 칸은 부르는 쪽이 앱만 칸으로 남긴다.
 * - 차 단위 칸(외주·보정): 관제 작업이 모두 끝나면 함께 끝(작업자 없음). 재작업은 건드리지 않는다.
 */
/**
 * reqLines = 관제 파츠마다 그 파츠가 맡은 요청(요N)의 견적 줄. 주면 앱에만 칸은 이름만으로 관제 작업과 짝짓지 않는다
 * (대표 2026-12-22 "관제가 기타 부품 작업을 새로 만들더라도 요청 항목 연결을 확인, 같은 요청이면 합치고 다르면 새로"):
 * 그 관제 파츠의 요청 줄이 칸의 줄과 겹칠 때만 합친다. 요청 없는 관제 파츠는 기타 부품이면 합치지 않고, 딸린 파츠(범퍼 떼기 등)는 예전처럼 이름으로
 */
export function planFollowParts(cells: CellLite[], tasks: RscTaskLite[], events: RscEventLite[], reqLines?: ReadonlyMap<number, readonly string[]>) {
  const reqOk = (x: CellLite, t: RscTaskLite) => {
    if (!reqLines || !x.rscLocal) return true;
    const ls = t.partId != null ? reqLines.get(t.partId) : undefined;
    if (!ls?.length) return !NAMED_BY_LINE.includes(t.partName);
    return (x.lineIds ?? []).some((id) => ls.includes(id));
  };
  const ups: CellUpdate[] = [];
  /** 이번에 처음 짝지은 칸 → 관제 작업 번호(저장해 두고 다음부터 번호로 따라간다) */
  const links: { cellId: string; taskId: number }[] = [];
  const used = new Set<string>();
  const workerOf = (id: number) => {
    const ev = events.filter((e) => e.taskId === id).sort((a, b) => b.at.getTime() - a.at.getTime());
    const c = ev.find((e) => e.event === "completed");
    if (c) return { worker: c.worker, auto: c.auto && !c.worker };
    return { worker: ev.find((e) => e.event === "started" && e.worker)?.worker ?? null, auto: false };
  };
  for (const t of tasks) {
    const p = RSC_TASK_KEY[t.name];
    if (!p) continue;
    // 한 번 짝지은 칸은 관제 작업 번호로, 처음에는 파츠 이름·작업으로(대표 2026-12-06 번호 사슬)
    const c = cells.find((x) => !used.has(x.id) && x.rscTaskId === t.id) ?? cells.find((x) => !used.has(x.id) && x.rscTaskId == null && x.process === p && x.part === t.partName && reqOk(x, t));
    if (c) used.add(c.id);
    const claim = byClaim(t);
    // 잡은 사람으로 따지는 작업은 started_at('할 수 있게 된 때')을 작업 중 시작으로 쓰지 않는다
    const start = t.workStartedAt ?? (rDone(t) || (!claim && rDoing(t)) ? t.startedAt : null) ?? undefined;
    if (rDone(t)) {
      const end = t.completedAt ?? undefined;
      const w = workerOf(t.id);
      const s = start ?? end;
      ups.push({ id: c?.id ?? null, part: t.partName, process: p, rsc: `${t.partName} ${t.name}`, start: s, end, worker: w.worker, auto: w.auto, minutes: s && end ? Math.max(0, Math.round((end.getTime() - s.getTime()) / 60000)) : 0, taskId: t.id, partId: t.partId });
    } else if (rDoing(t)) {
      ups.push({ id: c?.id ?? null, part: t.partName, process: p, rsc: `${t.partName} ${t.name}`, start, worker: claim ? (t.claimedBy ?? null) : workerOf(t.id).worker, auto: false, taskId: t.id, partId: t.partId, follow: claim });
    } else if (c && claim && (c.startedAt || c.assignee) && !c.endedAt) {
      // 관제는 대기(아무도 안 잡음)인데 우리 칸은 작업 중·담당 있음 → 비운다(예전에 잘못 들어간 칸도 다음 읽기에 바로잡힘)
      ups.push({ id: c.id, part: t.partName, process: p, rsc: `${t.partName} ${t.name}`, worker: null, auto: false, taskId: t.id, partId: t.partId, reset: true });
    } else if (!c) ups.push({ id: null, part: t.partName, process: p, rsc: `${t.partName} ${t.name}`, worker: null, auto: false, taskId: t.id, partId: t.partId });
    if (c && c.rscTaskId !== t.id) links.push({ cellId: c.id, taskId: t.id });
  }
  const known = tasks.some((t) => RSC_TASK_KEY[t.name]);
  const drops = known ? cells.filter((c) => c.part && isPartTask(c.process) && !used.has(c.id) && !c.startedAt && !c.endedAt).map((c) => c.id) : [];
  // 관제에 없는 부품 칸(도착 전): 부품 칸은 견적 승인 때 저절로 시작하므로(대표 2026-12-19) 시작했어도 손대지 않은 칸이다.
  // 지우지 않고 앱만 칸으로 둔다(대표 2026-12-21 266소4055 "관제에 없는데 왜 앱에만으로 분류가 안 되었나" → 짝도 앱만 표시도 없어 태블릿에서 못 누름)
  const parks = known ? cells.filter((c) => c.part && c.process === "parts" && !used.has(c.id) && c.rscTaskId == null && !c.rscLocal && c.startedAt && !c.endedAt).map((c) => c.id) : [];
  const allDone = known && tasks.filter((t) => RSC_TASK_KEY[t.name]).every(rDone);
  const lastEnd = tasks.map((t) => t.completedAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
  if (allDone && lastEnd)
    for (const c of cells.filter((x) => !x.part && (x.process === "outsource" || x.process === "calibrate") && !x.endedAt))
      ups.push({ id: c.id, part: null, process: c.process as Process, rsc: "관제 작업 모두 끝", start: c.startedAt ?? new Date(lastEnd), end: new Date(lastEnd), worker: null, auto: true, minutes: 0 });
  // 앱만 칸은 실제 작업이라 관제가 끝나도 저절로 끝내지 않는다(대표 2026-12-14). 남으면 상품화 완료 창에서 알림
  return { ups, drops, links, parks };
}

/**
 * 파츠 줄 나누기(대표 2026-12-11 "태블릿에 두 번째 도어캐치가 어디 있나"): 같은 이름 파츠가 여럿이면(관제 '도어캐치' 2개 등)
 * 이름으로 한 줄에 묶지 않고 줄을 나눈다. 묶는 기준은 관제 파츠 번호(rscPart), 모르면 칸 차례대로 그 작업이 아직 없는 줄에 채운다.
 * 번호는 관제 화면과 같게 '기타 부품 #1·#2·#3'(관제 파츠 번호 차례, 대표 2026-12-12 10라0363 관제 화면으로 확인),
 * 줄마다 그 파츠가 맡은 요청 글을 짧게 tag 로 붙인다(칸의 rscTag). 이름이 하나뿐이면 예전처럼 이름 그대로 한 줄.
 */
export function partRows<T extends { part: string | null; process: string; rscPart?: number | null; rscTag?: string | null }>(cells: T[], nameOf: (p: string | null) => string = (p) => p ?? "차 전체") {
  const names = [...new Set(cells.map((c) => nameOf(c.part)))].sort((a, b) => partOrder(a) - partOrder(b));
  return names.flatMap((name) => {
    const mine = cells.filter((c) => nameOf(c.part) === name);
    const rows: { key: number | null; cells: T[] }[] = [];
    for (const c of mine.filter((x) => x.rscPart != null)) {
      // 같은 관제 파츠에 같은 작업 칸이 둘이면 숨기지 않고 줄을 나눈다(대표 2026-12-16 252오7071: 숨은 탈거 칸이 샌딩을 막음)
      let r = rows.find((x) => x.key === c.rscPart && !x.cells.some((y) => y.process === c.process));
      if (!r) rows.push((r = { key: c.rscPart!, cells: [] }));
      r.cells.push(c);
    }
    // 이름만으론 모르는 파츠(기타 부품)의 앱에만 칸은 관제 줄에 끼우지 않는다(다른 부품일 수 있음, 대표 2026-12-19 372거3960 엠블럼≠사이드스커트)
    const apart = NAMED_BY_LINE.includes(name);
    for (const c of mine.filter((x) => x.rscPart == null)) {
      let r = rows.find((x) => (!apart || x.key == null) && !x.cells.some((y) => y.process === c.process));
      if (!r) rows.push((r = { key: null, cells: [] }));
      r.cells.push(c);
    }
    // 줄 차례 = 관제 파츠 번호 차례(관제 #번호와 같게), 번호 모르는 줄은 뒤에 칸 차례대로
    rows.sort((a, b) => (a.key != null && b.key != null ? a.key - b.key : a.key != null ? -1 : b.key != null ? 1 : mine.indexOf(a.cells[0]) - mine.indexOf(b.cells[0])));
    const many = rows.length > 1;
    return rows.map((r, i) => ({
      part: name,
      name: many ? `${name} #${i + 1}` : name,
      key: many ? `${name}#${i}` : name,
      /** 같은 이름이 여럿일 때, 또는 이름만으론 모르는 파츠(기타 부품): 맡은 요청 글(짧게)·앱만이면 견적 줄 이름 */
      tag: many || NAMED_BY_LINE.includes(name) ? (r.cells.find((c) => c.rscTag)?.rscTag ?? null) : null,
      cells: r.cells,
    }));
  });
}

/** 이름만으로는 무엇인지 모르는 파츠(대표 2026-12-14 358오7838): 늘 맡은 요청·견적 줄 이름을 붙여 보인다 */
export const NAMED_BY_LINE = ["기타 부품"];

/** 견적 줄 이름 → 부품 이름 딱지: 작업 낱말을 뗀다. "리어램프(양쪽) 탈부착" → "리어램프(양쪽)" */
export function lineTag(name: string) {
  return name
    .replace(/\(\s*도[장색]\s*없이\s*\)/g, " ")
    .replace(/(탈부착|탈착|탈거|부착|장착|교환|교체|한판\s*도색|부분\s*도색|부분\s*도장|도색|도장|판금|수리|오버홀)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 우리 파츠 나누기용 부품 이름: 표준 낱말로 고치고 작업 낱말·괄호·빈칸을 뗀다. "운전석 내캐치 탈부착" → "운전석내캐치" */
export function itemTag(name: string) {
  return lineTag(fixWords(name, DEFAULT_ALIASES.words)).replace(/\([^)]*\)/g, "").replace(/[\s,·]+/g, "");
}
/** 같은 부품인가: 한쪽 부품 이름이 다른 쪽에 들어 있음(교환 줄은 앞에 차종이 붙는다) */
export const sameItem = (a: string, b: string) => !!a && !!b && (a.includes(b) || b.includes(a));

/** 관제 요청 글 짧게: "뒤 범퍼 하단 일체형 클래딩(도색) - 한판도색" → "뒤 범퍼 하단 일체형 클래딩" */
export function rscShort(content: string) {
  const head = content.split(/\s+-\s+/)[0] ?? content;
  return head.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim() || content.trim();
}

/** 차 한 줄 요약(TV·현황): 파츠마다 지금 하는(없으면 다음) 작업. 예 "앞범퍼 장착·차체 샌딩" */
export function cellSummary(cells: { part: string | null; process: string; startedAt: Date | null; endedAt: Date | null }[], max = 3) {
  const label = (p: string) => (p in PROCESSES ? PROCESSES[p as Process].label : p);
  const rank = (p: string) => (p in PROCESSES ? PROCESSES[p as Process].rank : 99);
  const parts = [...new Set(cells.map((c) => c.part))].sort((a, b) => partOrder(a) - partOrder(b));
  const out: string[] = [];
  for (const part of parts) {
    const left = cells.filter((c) => c.part === part && !c.endedAt).sort((a, b) => rank(a.process) - rank(b.process));
    if (!left.length) continue;
    const now = left.find((c) => c.startedAt) ?? left[0];
    out.push(`${part ?? "차"} ${label(now.process)}`);
  }
  return out.length > max ? `${out.slice(0, max).join("·")} 외 ${out.length - max}` : out.join("·");
}

/** 차례 알림(막지 않음): 이 칸보다 차례가 앞인 같은 파츠의 안 끝난 칸 */
export function cellBefore<T extends { id: string; process: string; part: string | null; endedAt: Date | null }>(cells: T[], c: T): T[] {
  const rank = (p: string) => (p in PROCESSES ? PROCESSES[p as Process].rank : 99);
  if (!c.part) return [];
  return cells.filter((x) => x.id !== c.id && x.part === c.part && !x.endedAt && rank(x.process) < rank(c.process));
}

/** 옛 공정(백업 방식) → 새 작업. 조색·마스킹·건조·연마는 조색/도장으로 */
export const OLD_TO_NEW: Record<string, Process> = { detach: "detach", parts: "parts", outsource: "outsource", sheet: "sheet", putty: "putty", color: "paint", mask: "paint", paint: "paint", dry: "paint", polish: "paint", calibrate: "calibrate", assemble: "assemble", rework: "rework" };

// ── 칸 통계·평가 구분(대표 2026-12-07) ─────────────────────────────
export type CellStat = "follow" | "common" | "rsc_only";
export const STAT_LABEL: Record<CellStat, string> = { follow: "자동", common: "공통", rsc_only: "관제만" };
/** 평가·통계(효율·작업 시간)에서 빼는 칸 */
export const noEval = (s: { stat?: string | null; rscAuto?: boolean }) => s.stat === "follow" || s.stat === "rsc_only" || !!s.rscAuto;
const isBody = (p: string | null) => p === BODY_PART || p === WHOLE_CAR;
export const isBodyPart = isBody;
/** 차체에서 직접 하는 작업(판금·샌딩·도장): 차체 탈거 끝·차체 장착 시작의 근거 */
export const BODY_WORK: Process[] = ["sheet", "putty", "paint"];
/** 차체 탈거·장착 자동 칸인가(칸 구분 follow = 자동) */
export const isBodyAutoCell = (c: { part: string | null; process: string; stat?: string | null }) => isBody(c.part) && (c.process === "detach" || c.process === "assemble") && c.stat === "follow";
/**
 * 칸 하나의 구분과 판 수.
 * - 관제 칸(관제 번호 있음)인데 우리 규칙의 그 관제 파츠 칸(want)에 그 작업이 없으면 rsc_only(대표 2026-12-14 관제만, 12-19 공정 칸 규칙)
 * - 차체 샌딩·조색/도장 = common: 여러 판을 한 번에 → 판 수(도장 작업항목 수, 최소 1)로 판당 시간. 떼어낸 부품 칸은 개별 그대로
 * - 차체 탈거·장착 = follow(자동): 파츠가 2개 이상인 차(bodyAuto)는 다른 파츠 칸으로 저절로 채우고 작업 시간·평가에서 뺀다(대표 2026-12-22 "이미 반영된 시간").
 *   파츠가 줄어 차체만 남아도 이미 시작한 자동 칸은 자동 그대로(was)
 */
export function cellStat(c: { part: string | null; process: string; rscTaskId?: number | null; statFixed?: boolean; startedAt?: Date | null; stat?: string | null }, kinds: LineKind[], cfg: CellStatCfg = DEFAULT_CELL_STATS, want?: ReadonlySet<string> | null, bodyAuto = false): { stat: CellStat | null; panels: number | null } {
  if (c.rscTaskId != null && !c.statFixed && cfg.rscOnly && want && !want.has(c.process)) return { stat: "rsc_only", panels: null };
  if (isBody(c.part) && (c.process === "detach" || c.process === "assemble") && (bodyAuto || (c.stat === "follow" && !!c.startedAt))) return { stat: "follow", panels: null };
  if (isBody(c.part) && (c.process === "putty" || c.process === "paint") && cfg.common) return { stat: "common", panels: Math.max(1, kinds.filter((k) => k === "paint").length) };
  return { stat: null, panels: null };
}

/**
 * 칸에 이은 견적 줄 중 그 칸 작업에 맞는 줄만(대표 2026-12-12 "도어캐치 탈거·장착 칸에 왜 도장이"): 관제 파츠는 맡은 요청의 줄을
 * 통째로 잇는다(도어캐치 = '뒷도어 도장' 요청 → 탈부착·도장 줄 모두). 작업 지시서·작업 패널에는 줄 종류의 작업(DEFAULT_KIND_TASKS)에
 * 그 칸 작업이 있는 줄만 보인다. 종류 모를 줄·기타 줄은 남기고, 맞는 줄이 하나도 없으면 그대로 둔다.
 */
export function fitLineIds(process: string, ids: readonly string[], kindOf: (id: string) => LineKind | null): string[] {
  const kept = ids.filter((id) => {
    const k = kindOf(id);
    return !k || k === "etc" || (DEFAULT_KIND_TASKS[k] as string[]).includes(process);
  });
  return kept.length ? kept : [...ids];
}
