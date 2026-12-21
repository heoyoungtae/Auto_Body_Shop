// 쓰는 수리 방법(대표 2026-12-10 "외주 진단은 사실상 안 한다. 설정에서 끌 수 있나", "수리 방법을 추가할 수도 있나" → '진행').
// 설정 › 견적 기준 › 수리 방법에서 방법마다 켬·끔, 이름, 색을 고치고 새 방법을 더한다.
// 기본 6가지는 지우지 못한다(이름·색·켬끔만). 새 방법은 '하는 일'로 기본 방법 하나를 골라 견적 줄·작업 공정이 그 방법과 같게 만들어진다.
// 새 방법 키는 '<기본 방법>~<번호>'(예: partial~1)라 설정을 읽지 않아도 하는 일을 안다.
// 끈 방법은 고르는 목록과 범례에서 빠지고, 이미 그 방법으로 넣은 진단 줄은 그대로 보인다.
// 이 파일은 화면(브라우저)과 서버 둘 다에서 쓴다. 서버는 method-store.ts 가, 화면은 _methods.tsx 가 지금 값을 채운다.

import { DEFAULT_WORK_DEFS, normWorkDefs, type WorkDef } from "./works";

/** 기본 수리 방법. 덴트(PDR)·광택은 하지 않는다(대표 2026-11-22). none = 고치지 않고 안내만(광택 업체 등).
 * paint = 판금 없이 도장만(긁힘 등). 요청·손상에 판금이 없으면 판금 공임이 붙지 않게(대표 2026-12-01) */
export const METHODS = { partial: "부분 판금+도장", paint: "도장만(판금 없음)", replace: "교환+도장", detach: "탈부착(도장 없음)", outsource: "외주 진단 후 결정", none: "수리 안 함(다른 업체 안내)" } as const;
/** 차 그림에서 수리 방법을 나타내는 색(밝은·어두운 화면 모두 읽히는 중간 밝기) */
export const METHOD_COLORS: Record<keyof typeof METHODS, string> = { partial: "#e08a1e", paint: "#0b84c6", replace: "#d4433b", detach: "#4f8a3c", outsource: "#7a52c7", none: "#8a8f98" };
export type BaseMethod = keyof typeof METHODS;
export const BASE_METHODS = Object.keys(METHODS) as BaseMethod[];
export const isBaseMethod = (s: string): s is BaseMethod => s in METHODS;

/** 방법마다 들어 있는 작업(설정 화면에 보임). 새 방법은 이 가운데 하나를 '하는 일'로 고른다 */
export const METHOD_WORK: Record<BaseMethod, string> = {
  partial: "판금 · 도장",
  paint: "도장",
  replace: "부품 교환 · 도장",
  detach: "탈부착",
  outsource: "외주 진단(프레임 계측)",
  none: "작업 없음(안내만)",
};

export type MethodDef = { key: string; name: string; color: string; on: boolean; builtin: boolean };

// ── 차 그림 진행 색·모양(대표 2026-12-15 "작업색, 진행색, 모양에 대해서도 설정에 두라")
export type LookShape = "circle" | "diamond" | "square" | "hexagon";
export const LOOK_SHAPES: Record<LookShape, string> = { circle: "원", diamond: "마름모", square: "네모", hexagon: "육각" };
export type SwatchShape = "circle" | "square";
export const PROGRESS_KEYS = ["wait", "doing", "done", "skip"] as const;
export type ProgressKey = (typeof PROGRESS_KEYS)[number];
export const PROGRESS_NAMES: Record<ProgressKey, string> = { wait: "작업 전", doing: "작업 중", done: "끝", skip: "안 고침(승인 안 됨)" };
export type MapLook = {
  /** 진행 색(작업 전·중·끝·안 고침). 공정 칸(작업 보드·태블릿)과 차 그림이 같이 쓴다. 처음 값은 공정 칸 작업 중·끝 색 */
  progress: Record<ProgressKey, string>;
  /** 번호 모양: 한판 도장(보통 번호)·부분 도장·결정(외주 진단·수리 안 함) */
  shapes: { full: LookShape; part: LookShape; decision: LookShape };
  /** 범례 색 표: 작업 색·진행 색 */
  legend: { work: SwatchShape; progress: SwatchShape };
  /** 공정 칸 오른쪽 위 모서리 표시 색: 앱만(관제에 없는 작업)·관제만(견적에 없는 작업) */
  marks: { app: string; rsc: string };
  /** 차 색으로 칠한 차 그림의 선 색: 차 밝기 3단계(밝은·중간·어두운 차, 대표 2026-12-16 "선화색 설정에 저장 3종류") */
  ink: Record<InkBand, string>;
  /** 고른 부위 강조 진하기(%): 강조 색을 차 바탕에 이만큼 섞는다. 낮을수록 바탕(차 색·선)이 비친다(대표 2026-12-21 "투명도를 높여서 배경이 보이도록", 30%) */
  hi: number;
};
export const INK_BANDS = ["light", "mid", "dark"] as const;
export type InkBand = (typeof INK_BANDS)[number];
export const INK_BAND_NAMES: Record<InkBand, string> = { light: "밝은 색 차(흰색·은색 등)", mid: "중간 색 차(회색 등)", dark: "어두운 색 차(검정·짙은 색)" };
export const DEFAULT_LOOK: MapLook = {
  progress: { wait: "#9aa3ab", doing: "#f0b45a", done: "#1e7a4a", skip: "#d1d5db" },
  shapes: { full: "circle", part: "diamond", decision: "square" },
  legend: { work: "circle", progress: "square" },
  marks: { app: "#a78bfa", rsc: "#22d3ee" },
  ink: { light: "#262626", mid: "#141414", dark: "#e5e7eb" },
  hi: 30,
};
export const HI_MIN = 10;
export const HI_MAX = 100;
const isShape = (x: unknown): x is LookShape => typeof x === "string" && x in LOOK_SHAPES;
const isSwatch = (x: unknown): x is SwatchShape => x === "circle" || x === "square";
export function normLook(raw: unknown): MapLook {
  const r = (raw ?? {}) as { progress?: Record<string, unknown>; shapes?: Record<string, unknown>; legend?: Record<string, unknown>; marks?: Record<string, unknown>; ink?: Record<string, unknown>; hi?: unknown };
  const col = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  const progress = Object.fromEntries(PROGRESS_KEYS.map((k) => [k, col(r.progress?.[k], DEFAULT_LOOK.progress[k])])) as MapLook["progress"];
  const sh = (k: keyof MapLook["shapes"]) => (isShape(r.shapes?.[k]) ? (r.shapes![k] as LookShape) : DEFAULT_LOOK.shapes[k]);
  const lg = (k: keyof MapLook["legend"]) => (isSwatch(r.legend?.[k]) ? (r.legend![k] as SwatchShape) : DEFAULT_LOOK.legend[k]);
  const hiN = Math.round(Number(r.hi));
  const hi = r.hi !== undefined && r.hi !== null && r.hi !== "" && Number.isFinite(hiN) ? Math.min(HI_MAX, Math.max(HI_MIN, hiN)) : DEFAULT_LOOK.hi;
  return { progress, shapes: { full: sh("full"), part: sh("part"), decision: sh("decision") }, legend: { work: lg("work"), progress: lg("progress") }, marks: { app: col(r.marks?.app, DEFAULT_LOOK.marks.app), rsc: col(r.marks?.rsc, DEFAULT_LOOK.marks.rsc) }, ink: Object.fromEntries(INK_BANDS.map((k) => [k, col(r.ink?.[k], DEFAULT_LOOK.ink[k])])) as MapLook["ink"], hi };
}

/** works = 작업(탈부착·판금·교환·도장·부분 도장) 이름·색·켬(대표 2026-12-12, works.ts), look = 진행 색·모양 */
export type MethodsCfg = { defs: MethodDef[]; works?: WorkDef[]; look?: MapLook };

const COLOR_RE = /^#[0-9a-f]{6}$/i;
export const DEFAULT_METHODS: MethodsCfg = { defs: BASE_METHODS.map((k) => ({ key: k, name: METHODS[k], color: METHOD_COLORS[k], on: true, builtin: true })), works: DEFAULT_WORK_DEFS, look: DEFAULT_LOOK };

/** 새 방법 키의 하는 일(기본 방법). 기본 방법은 그대로, 모르는 값은 그대로 돌려준다 */
export function baseMethod(key: string): string {
  const b = key.split("~")[0];
  return isBaseMethod(b) ? b : key;
}

/** 저장 값 → 설정(기본 6가지는 늘 있고 차례도 앞, 이름·색이 이상하면 기본) */
export function normMethods(raw: unknown): MethodsCfg {
  const list = Array.isArray((raw as { defs?: unknown })?.defs) ? ((raw as { defs: unknown[] }).defs as Record<string, unknown>[]) : [];
  const by = new Map(list.filter((x) => x && typeof x.key === "string").map((x) => [String(x.key), x]));
  const pick = (k: string, d: MethodDef): MethodDef => {
    const x = by.get(k);
    if (!x) return d;
    const name = String(x.name ?? "").trim().slice(0, 30);
    const color = String(x.color ?? "");
    return { ...d, name: name || d.name, color: COLOR_RE.test(color) ? color.toLowerCase() : d.color, on: x.on !== false };
  };
  const base = DEFAULT_METHODS.defs.map((d) => pick(d.key, d));
  const extra = list
    .filter((x) => typeof x?.key === "string" && /^[a-z]+~\d+$/.test(String(x.key)) && isBaseMethod(String(x.key).split("~")[0]))
    .map((x) => pick(String(x.key), { key: String(x.key), name: String(x.key), color: METHOD_COLORS[baseMethod(String(x.key)) as BaseMethod], on: true, builtin: false }));
  const seen = new Set<string>();
  return { defs: [...base, ...extra].filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true))), works: normWorkDefs((raw as { works?: unknown })?.works), look: normLook((raw as { look?: unknown })?.look) };
}

/** 새 방법 키(같은 하는 일 안에서 다음 번호) */
export function nextMethodKey(cfg: MethodsCfg, base: BaseMethod) {
  const n = Math.max(0, ...cfg.defs.filter((d) => d.key.startsWith(`${base}~`)).map((d) => Number(d.key.split("~")[1]) || 0));
  return `${base}~${n + 1}`;
}

// ── 지금 값(서버·화면 각각 한 벌). 회사 하나라 전역으로 둔다
let current: MethodsCfg = DEFAULT_METHODS;
let byKey = new Map(current.defs.map((d) => [d.key, d]));
export function setMethods(cfg: MethodsCfg) {
  current = cfg;
  byKey = new Map(cfg.defs.map((d) => [d.key, d]));
}
export const methodsNow = () => current;
/** 고르는 목록·범례에 보일 방법(켠 것). keep 은 이미 고른 값이라 꺼져 있어도 남긴다 */
export const methodChoices = (keep?: string | null) => current.defs.filter((d) => d.on || d.key === keep);
export const methodOn = (key: string) => byKey.get(key)?.on ?? isBaseMethod(key);
export const isMethodKey = (key: string) => byKey.has(key) || isBaseMethod(key);
export const methodName = (key: string) => byKey.get(key)?.name ?? (isBaseMethod(key) ? METHODS[key] : key);
export const methodColorOf = (key: string) => byKey.get(key)?.color ?? (isBaseMethod(baseMethod(key)) ? METHOD_COLORS[baseMethod(key) as BaseMethod] : "#8a949b");
/** 이름을 기본에서 고쳤나(태블릿 짧은 이름 대신 고친 이름을 씀) */
export const methodRenamed = (key: string) => isBaseMethod(key) && methodName(key) !== METHODS[key];

/** 작업 이름·색·켬(설정 › 견적 기준 › 수리 방법) */
export const workDefsNow = (): WorkDef[] => current.works ?? DEFAULT_WORK_DEFS;

/** 차 그림 진행 색·모양(설정 › 견적 기준 › 수리 방법 › 그림 색·모양) */
export const lookNow = (): MapLook => current.look ?? DEFAULT_LOOK;
