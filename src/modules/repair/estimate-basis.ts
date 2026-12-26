// 견적 기준(설정 › 견적 기준, 대표 원칙 2026-12-04 "내장된 기준은 알 수 없으므로 모든 규칙은 설정에서 관리").
// 부위 차례: 진단 번호(1번, 2번…)와 견적 줄이 이 차례로 놓인다(대표 2026-12-04 "견적항목 번호 붙일 때 우선 순위도 설정").
// 같은 번호 안 차례: 한 번호 안의 견적 줄을 놓는 차례(처음 값은 예전 앱 차례 탈부착 → 판금 → 도장 → 부분 도장 → 부품 → 기타).
// 화면과 서버가 같이 쓰므로 DB를 부르지 않는다. 저장·불러오기는 estimate-basis-store.ts.
import { BODY_PARTS, BODY_WORD_ORDER, DEFAULT_BODY_WORDS, DEFAULT_SHARED_BODY, isPart, normSharedBody, type BodyWords, type SharedBody } from "./body-map";
import type { LaborCat } from "./labor";
import { type CatRule, DEFAULT_CAT_RULES, normCatRules, normCodeCats } from "./line-cat-rules";

/** 처음 부위 차례: 앞에서 뒤로, 같은 자리면 운전석 먼저(앞 → 앞쪽 옆 → 가운데 → 뒤쪽 옆 → 뒤) */
export const DEFAULT_PART_ORDER: string[] = [
  // 앞에서 뒤로, 같은 자리면 운전석 먼저(대표 2026-12-04 "앞에서 뒤로 운전석에서 조수석")
  // 앞
  "f_bumper",
  "grille",
  "l_headlamp",
  "r_headlamp",
  "hood",
  "windshield",
  // 앞쪽 옆
  "l_f_fender",
  "r_f_fender",
  "l_f_wheel",
  "r_f_wheel",
  "l_mirror",
  "r_mirror",
  "l_a_pillar",
  "r_a_pillar",
  // 가운데
  "l_f_door",
  "r_f_door",
  "l_b_pillar",
  "r_b_pillar",
  "roof",
  "l_sill",
  "r_sill",
  "l_r_door",
  "r_r_door",
  // 뒤쪽 옆
  "l_c_pillar",
  "r_c_pillar",
  "l_d_pillar",
  "r_d_pillar",
  "l_quarter",
  "r_quarter",
  "l_r_wheel",
  "r_r_wheel",
  "l_bed",
  "r_bed",
  "bed_floor",
  // 뒤
  "rear_glass",
  "trunk",
  "bed_gate",
  "l_taillamp",
  "r_taillamp",
  "r_bumper",
  // 안쪽 골격(대표 2026-12-10): 겉 부위 다음에 앞에서 뒤로, 운전석 먼저
  "radiator_support",
  "front_panel",
  "cross_member",
  "l_inside",
  "r_inside",
  "l_f_member",
  "r_f_member",
  "l_f_wheelhouse",
  "r_f_wheelhouse",
  "dash_panel",
  "floor_panel",
  "l_r_wheelhouse",
  "r_r_wheelhouse",
  "l_r_member",
  "r_r_member",
  "package_tray",
  "trunk_floor",
  "rear_panel",
];

/** 부위가 차의 앞뒤 어디쯤인지(설정 표의 묶음 머리). 차례와 상관없이 부위마다 정해져 있다 */
export const PART_AREAS = {
  front: "앞",
  frontSide: "앞쪽 옆",
  middle: "가운데",
  rearSide: "뒤쪽 옆",
  rear: "뒤",
  frame: "안쪽 골격",
} as const;
export type PartArea = keyof typeof PART_AREAS;
const AREA_OF: Record<string, PartArea> = {};
for (const [area, ids] of [
  ["front", ["f_bumper", "grille", "l_headlamp", "r_headlamp", "hood", "windshield"]],
  ["frontSide", ["l_f_fender", "r_f_fender", "l_f_wheel", "r_f_wheel", "l_mirror", "r_mirror", "l_a_pillar", "r_a_pillar"]],
  ["middle", ["l_f_door", "r_f_door", "l_b_pillar", "r_b_pillar", "roof", "l_sill", "r_sill", "l_r_door", "r_r_door"]],
  ["rearSide", ["l_c_pillar", "r_c_pillar", "l_d_pillar", "r_d_pillar", "l_quarter", "r_quarter", "l_r_wheel", "r_r_wheel", "l_bed", "r_bed", "bed_floor"]],
  ["rear", ["rear_glass", "trunk", "bed_gate", "l_taillamp", "r_taillamp", "r_bumper"]],
  ["frame", ["radiator_support", "front_panel", "cross_member", "l_inside", "r_inside", "l_f_member", "r_f_member", "l_f_wheelhouse", "r_f_wheelhouse", "dash_panel", "floor_panel", "l_r_wheelhouse", "r_r_wheelhouse", "l_r_member", "r_r_member", "package_tray", "trunk_floor", "rear_panel"]],
] as const)
  for (const id of ids) AREA_OF[id] = area;
export const areaOf = (part: string): PartArea => AREA_OF[part] ?? "middle";

/** 좌우: 운전석·조수석·하나(뒷범퍼 r_bumper 는 '뒤(rear)'라는 뜻이라 조수석이 아니다) */
export function sideOf(part: string): "운전석" | "조수석" | "하나" {
  if (part === "r_bumper") return "하나";
  if (part.startsWith("l_")) return "운전석";
  if (part.startsWith("r_")) return "조수석";
  return "하나";
}

/** 같은 번호 안 차례의 묶음. 판금·복원·범퍼 오버홀은 예전처럼 한 차례로 둔다 */
export const CAT_STEPS = {
  detach: { label: "탈부착", cats: ["detach"] },
  sheet: {
    label: "판금·복원·범퍼 오버홀",
    cats: ["sheet", "restore", "bumper"],
  },
  paint: { label: "도장", cats: ["paint"] },
  spot: { label: "부분 도장", cats: ["spot"] },
  part: { label: "부품", cats: ["part"] },
  etc: { label: "기타", cats: ["etc"] },
} as const;
export type CatStep = keyof typeof CAT_STEPS;
export const DEFAULT_CAT_ORDER: CatStep[] = ["detach", "sheet", "paint", "spot", "part", "etc"];
export const isCatStep = (s: string): s is CatStep => s in CAT_STEPS;

/**
 * 견적 계산 비율과 작은 부품 낱말(대표 2026-12-01 정한 값이 처음 값, 2026-12-04 "모든 규칙은 설정에서").
 * spotPct: 부분 도장 = 판 도장(재료비 포함)의 몇 %, innerPct: 안쪽(내판) 도장 = 판 도장의 몇 %.
 * 세부 부위 이름에 낱말이 들어 있으면 작은 부품: moldingWords는 몰딩 공임, spoilerWords는 스포일러 공임, notSmallWords는 큰 판의 일부(먼저 봄).
 */
export type EstimateCalc = { spotPct: number; innerPct: number; moldingWords: string[]; spoilerWords: string[]; notSmallWords: string[]; /** 판 교환이 아닌 부품 낱말(대표 2026-12-15 05노5249 앞범퍼 브라켓 교환) */ bitWords: string[] };
export const DEFAULT_CALC: EstimateCalc = {
  spotPct: 50,
  innerPct: 50,
  moldingWords: ["가니시", "가니쉬", "몰딩", "트림", "클래딩", "스커트", "스키드", "내캐치", "휠하우스커버"],
  spoilerWords: ["스포일러"],
  notSmallWords: ["(립)", "디퓨저"],
  bitWords: ["브라켓", "브래킷", "클립", "볼트", "너트", "리벳", "그로멧", "패스너", "스크루", "고정핀"],
};
export const CALC_WORDS = {
  moldingWords: "몰딩 공임으로 보는 낱말",
  spoilerWords: "스포일러 공임으로 보는 낱말",
  notSmallWords: "작은 부품이 아닌 낱말(큰 판의 일부)",
  bitWords: "판 교환이 아닌 부품 낱말",
} as const;
export const WORDS_MAX = 30;

/**
 * 손으로 적은 견적 줄(공임 코드 없음)의 이름으로 항목 구분을 정하는 낱말(대표 2026-12-04 "앱 안의 기준을 모두 설정으로").
 * 이 차례대로 보고 처음 걸린 구분을 쓴다. 공임 코드로 정하는 것(OVH-·RI-·SHT- 등)은 코드와 묶여 있어 그대로 둔다.
 */
export const CAT_WORD_ORDER = ["restore", "bumper", "spot", "detach", "sheet", "paint", "etc"] as const;
export type CatWordKey = (typeof CAT_WORD_ORDER)[number];
export type CatWords = Record<CatWordKey, string[]>;
export const DEFAULT_CAT_WORDS: CatWords = {
  restore: ["복원"],
  // '오버홀'만으로는 범퍼 오버홀이 아님(사이드미러 오버홀 등). 범퍼와 함께일 때만(대표 2026-12-17 "제안대로")
  bumper: ["범퍼오버홀"],
  spot: ["부분도장", "부분도색", "터치업", "붓펜"],
  detach: ["탈부착", "재조립", "탈착", "탈거", "떼었다"],
  sheet: ["판금"],
  paint: ["도장", "도색"],
  etc: ["외주", "보정", "탁송", "세차"],
};

export type EstimateBasis = { partOrder: string[]; catOrder: CatStep[]; calc: EstimateCalc; catWords: CatWords; bodyWords: BodyWords; catRules: CatRule[]; codeCats: Record<string, LaborCat>; /** 공용 그림(차급 → 그림, 설정 › 차종) */ sharedBody: SharedBody };
export const DEFAULT_BASIS: EstimateBasis = {
  partOrder: DEFAULT_PART_ORDER,
  catOrder: DEFAULT_CAT_ORDER,
  calc: DEFAULT_CALC,
  catWords: DEFAULT_CAT_WORDS,
  bodyWords: DEFAULT_BODY_WORDS,
  catRules: DEFAULT_CAT_RULES,
  codeCats: {},
  sharedBody: DEFAULT_SHARED_BODY,
};

/** 낱말 묶음(차례가 정해진 키마다 낱말 목록). 저장된 것이 없는 키는 처음 값 */
function normWordSets<K extends string>(raw: unknown, keys: readonly K[], def: Record<K, string[]>, max = 80): Record<K, string[]> {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, Array.isArray(d[k]) || typeof d[k] === "string" ? normLongWords(d[k]).slice(0, max) : [...def[k]]])) as Record<K, string[]>;
}
export const normCatWords = (raw: unknown) => normWordSets(raw, CAT_WORD_ORDER, DEFAULT_CAT_WORDS);
export const normBodyWords = (raw: unknown): BodyWords => {
  const w = normWordSets(raw, BODY_WORD_ORDER, DEFAULT_BODY_WORDS);
  // 3도어 해치백 차형이 생기기 전(2026-12-15)에 저장한 낱말: 해치백의 '미니'는 3도어로 옮긴다(해치백을 먼저 보므로 남기면 미니가 모두 해치백)
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (d && !("hatch3" in d) && w.hatch.includes("미니")) w.hatch = w.hatch.filter((x) => x !== "미니");
  // 지프 차형이 생기기 전(2026-12-19)에 저장한 낱말: SUV 의 '랭글러'는 지프로 옮긴다(지프를 먼저 보므로 남겨도 지프지만 설정 화면에서 헷갈리지 않게)
  if (d && !("jeep" in d) && w.suv.includes("랭글러")) w.suv = w.suv.filter((x) => x !== "랭글러");
  // 미니밴 차형이 생기기 전(2026-12-24)에 저장한 낱말: 승합의 미니밴 낱말(카니발 등)은 미니밴으로 옮긴다(미니밴을 먼저 보므로 설정 화면에서 헷갈리지 않게)
  if (d && !("minivan" in d)) w.van = w.van.filter((x) => !DEFAULT_BODY_WORDS.minivan.includes(x));
  // 팰리세이드 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 팰리세이드 낱말은 팰리세이드로 옮긴다(팰리세이드를 먼저 보므로 설정 화면에서 헷갈리지 않게)
  if (d && !("palisade" in d)) w.suv = w.suv.filter((x) => !DEFAULT_BODY_WORDS.palisade.includes(x));
  // 레이 차형이 생기기 전(2026-12-25)에 저장한 낱말: 해치백의 '레이'는 레이로 옮긴다(레이를 먼저 보므로 설정 화면에서 헷갈리지 않게)
  if (d && !("ray" in d)) w.hatch = w.hatch.filter((x) => !DEFAULT_BODY_WORDS.ray.includes(x));
  // 그랜저 IG 차형이 생기기 전(2026-12-25)에 저장한 낱말: 그랜저 HG 의 IG 낱말은 그랜저 IG 로 옮긴다(IG 를 먼저 보므로 설정 화면에서 헷갈리지 않게)
  // 캐스퍼 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 '캐스퍼'는 캐스퍼로 옮긴다
  if (d && !("casper" in d)) w.suv = w.suv.filter((x) => !DEFAULT_BODY_WORDS.casper.includes(x));
  // 티볼리 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 '티볼리'는 '티볼리에어'로 바꾼다(SUV를 먼저 보므로 그대로 두면 모든 티볼리가 SUV)
  if (d && !("tivoli" in d)) w.suv = w.suv.map((x) => (x === "티볼리" ? "티볼리에어" : x));
  // 셀토스 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 '셀토스'는 셀토스로 옮긴다
  if (d && !("seltos" in d)) w.suv = w.suv.filter((x) => !DEFAULT_BODY_WORDS.seltos.includes(x));
  // 트랙스·트랙스 크로스오버 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 '트랙스'는 트랙스·트랙스 크로스오버로 옮긴다(SUV를 먼저 보므로 그대로 두면 모든 트랙스가 SUV)
  if (d && !("trax" in d)) w.suv = w.suv.filter((x) => x !== "트랙스" && !DEFAULT_BODY_WORDS.trax_crossover.includes(x));
  // 아이오닉 5 차형이 생기기 전(2026-12-25)에 저장한 낱말: SUV 의 '아이오닉5'는 아이오닉 5로 옮긴다
  if (d && !("ioniq5" in d)) w.suv = w.suv.filter((x) => !DEFAULT_BODY_WORDS.ioniq5.includes(x));
  // 베뉴·GV70·GV80 차형이 생기기 전(2026-12-26)에 저장한 낱말: SUV 의 그 낱말은 새 차형으로 옮긴다
  if (d && !("venue" in d)) w.suv = w.suv.filter((x) => !DEFAULT_BODY_WORDS.venue.includes(x) && !DEFAULT_BODY_WORDS.gv70.includes(x) && !DEFAULT_BODY_WORDS.gv80.includes(x));
  if (d && !("grandeur_ig" in d)) w.grandeur_hg = w.grandeur_hg.filter((x) => !DEFAULT_BODY_WORDS.grandeur_ig.includes(x));
  return w;
};
/** 줄 이름(띄어쓰기 뺀 것)에 그 구분의 낱말이 들었는가 */
export const nameHas = (name: string, words: readonly string[]) => words.some((w) => w && name.includes(w));

/** 낱말 목록: 쉼표·줄바꿈으로 나눈 글도 받는다. 띄어쓰기는 빼고(세부 부위도 띄어쓰기 없이 견줌), 겹친 것·빈 것은 뺀다 */
export function normWords(raw: unknown): string[] {
  const list = typeof raw === "string" ? raw.split(/[,，\n]/) : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== "string") continue;
    const w = x.replace(/\s+/g, "").slice(0, 20);
    if (w && !out.includes(w)) out.push(w);
  }
  return out.slice(0, WORDS_MAX);
}
/** 차형 낱말처럼 긴 목록(80개까지) */
const normLongWords = (raw: unknown) => {
  const list = typeof raw === "string" ? raw.split(/[,，\n]/) : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== "string") continue;
    const w = x.replace(/\s+/g, "").slice(0, 20);
    if (w && !out.includes(w)) out.push(w);
  }
  return out;
};

const pct = (v: unknown, d: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : d;
};

export function normCalc(raw: unknown): EstimateCalc {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const words = (k: keyof typeof CALC_WORDS) => (Array.isArray(d[k]) || typeof d[k] === "string" ? normWords(d[k]) : DEFAULT_CALC[k]);
  return {
    spotPct: pct(d.spotPct, DEFAULT_CALC.spotPct),
    innerPct: pct(d.innerPct, DEFAULT_CALC.innerPct),
    moldingWords: words("moldingWords"),
    spoilerWords: words("spoilerWords"),
    notSmallWords: words("notSmallWords"),
    bitWords: words("bitWords"),
  };
}

/** 저장된 부위 차례를 고른다: 모르는 부위·겹친 부위는 빼고, 빠진 부위는 처음 차례 자리 근처(앞 부위 바로 뒤)에 넣는다 */
export function normPartOrder(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of Array.isArray(raw) ? raw : []) if (typeof x === "string" && isPart(x) && !seen.has(x)) (seen.add(x), out.push(x));
  const all = [...DEFAULT_PART_ORDER, ...BODY_PARTS.map((b) => b.id).filter((id) => !DEFAULT_PART_ORDER.includes(id))];
  for (const [i, id] of all.entries()) {
    if (seen.has(id)) continue;
    // 처음 차례에서 바로 앞 부위 뒤에 끼운다(앱에 새 부위가 생겨도 엉뚱한 끝으로 가지 않게)
    const prev = all
      .slice(0, i)
      .reverse()
      .find((p) => seen.has(p));
    out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, id);
    seen.add(id);
  }
  return out;
}

export function normCatOrder(raw: unknown): CatStep[] {
  const out: CatStep[] = [];
  for (const x of Array.isArray(raw) ? raw : []) if (typeof x === "string" && isCatStep(x) && !out.includes(x)) out.push(x);
  for (const x of DEFAULT_CAT_ORDER) if (!out.includes(x)) out.push(x);
  return out;
}

export const normBasis = (raw: unknown): EstimateBasis => {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    partOrder: normPartOrder(d.partOrder),
    catOrder: normCatOrder(d.catOrder),
    calc: normCalc(d.calc),
    catWords: normCatWords(d.catWords),
    bodyWords: normBodyWords(d.bodyWords),
    catRules: normCatRules(d.catRules),
    codeCats: normCodeCats(d.codeCats),
    sharedBody: normSharedBody(d.sharedBody),
  };
};

/** 견적 줄 구분(category) → 같은 번호 안 차례 숫자 */
export function catRankOf(catOrder: readonly CatStep[] = DEFAULT_CAT_ORDER): Record<string, number> {
  const out: Record<string, number> = {};
  catOrder.forEach((s, i) => CAT_STEPS[s].cats.forEach((c) => (out[c] = i)));
  return out;
}

/** 진단 번호를 부위 차례로 다시 매길 때의 차례. 같은 부위는 지금 번호 차례를 지킨다 */
export function damagesInPartOrder<T extends { part: string; seq: number }>(ds: T[], partOrder: readonly string[] = DEFAULT_PART_ORDER): T[] {
  const rank = new Map(partOrder.map((p, i) => [p, i]));
  const r = (d: T) => rank.get(d.part) ?? 1e6;
  return [...ds].sort((a, b) => r(a) - r(b) || a.seq - b.seq);
}

/** 한 칸 옮기기(설정 화면 ▲▼). 끝이면 그대로 */
export function moveIn<T>(list: readonly T[], item: T, dir: "up" | "down"): T[] {
  const i = list.indexOf(item);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** n번째 자리로 옮기기(1부터). 범위를 넘으면 맨 앞·맨 뒤 */
export function moveTo<T>(list: readonly T[], item: T, pos: number): T[] {
  const out = list.filter((x) => x !== item);
  if (out.length === list.length) return [...list];
  out.splice(Math.max(0, Math.min(out.length, Math.round(pos) - 1)), 0, item);
  return out;
}
