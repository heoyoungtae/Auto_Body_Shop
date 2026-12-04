// 견적 기준(설정 › 견적 기준, 대표 원칙 2026-12-04 "내장된 기준은 알 수 없으므로 모든 규칙은 설정에서 관리").
// 부위 차례: 진단 번호(1번, 2번…)와 견적 줄이 이 차례로 놓인다(대표 2026-12-04 "견적항목 번호 붙일 때 우선 순위도 설정").
// 같은 번호 안 차례: 한 번호 안의 견적 줄을 놓는 차례(처음 값은 예전 앱 차례 탈부착 → 판금 → 도장 → 부분도색 → 부품 → 기타).
// 화면과 서버가 같이 쓰므로 DB를 부르지 않는다. 저장·불러오기는 estimate-basis-store.ts.
import { BODY_PARTS, isPart } from "./body-map";

/** 처음 부위 차례: 차를 한 바퀴 도는 차례(앞 → 운전석 옆 → 뒤 → 조수석 옆 → 지붕·적재함) */
export const DEFAULT_PART_ORDER: string[] = [
  // 앞
  "f_bumper",
  "grille",
  "l_headlamp",
  "r_headlamp",
  "hood",
  "windshield",
  // 운전석 옆(앞에서 뒤로)
  "l_f_fender",
  "l_mirror",
  "l_a_pillar",
  "l_f_door",
  "l_b_pillar",
  "l_r_door",
  "l_c_pillar",
  "l_d_pillar",
  "l_sill",
  "l_quarter",
  "l_f_wheel",
  "l_r_wheel",
  // 뒤
  "trunk",
  "rear_glass",
  "l_taillamp",
  "r_taillamp",
  "r_bumper",
  // 조수석 옆(뒤에서 앞으로, 차를 한 바퀴 돌며)
  "r_quarter",
  "r_d_pillar",
  "r_c_pillar",
  "r_r_door",
  "r_b_pillar",
  "r_f_door",
  "r_a_pillar",
  "r_mirror",
  "r_f_fender",
  "r_sill",
  "r_r_wheel",
  "r_f_wheel",
  // 위·적재함
  "roof",
  "l_bed",
  "r_bed",
  "bed_gate",
  "bed_floor",
];

/** 부위가 차의 어느 쪽인지(설정 표의 묶음 머리). 차례와 상관없이 부위마다 정해져 있다 */
export const PART_AREAS = {
  front: "앞",
  left: "운전석 옆",
  rear: "뒤",
  right: "조수석 옆",
  top: "위·적재함",
} as const;
export type PartArea = keyof typeof PART_AREAS;
export function areaOf(part: string): PartArea {
  if (["f_bumper", "grille", "l_headlamp", "r_headlamp", "hood", "windshield"].includes(part)) return "front";
  if (["trunk", "rear_glass", "l_taillamp", "r_taillamp", "r_bumper"].includes(part)) return "rear";
  if (["roof", "bed_floor", "l_bed", "r_bed", "bed_gate"].includes(part)) return "top";
  if (part.startsWith("l_")) return "left";
  if (part.startsWith("r_")) return "right";
  return "top";
}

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
  paint: { label: "도색", cats: ["paint"] },
  spot: { label: "부분도색", cats: ["spot"] },
  part: { label: "부품", cats: ["part"] },
  etc: { label: "기타", cats: ["etc"] },
} as const;
export type CatStep = keyof typeof CAT_STEPS;
export const DEFAULT_CAT_ORDER: CatStep[] = ["detach", "sheet", "paint", "spot", "part", "etc"];
export const isCatStep = (s: string): s is CatStep => s in CAT_STEPS;

export type EstimateBasis = { partOrder: string[]; catOrder: CatStep[] };
export const DEFAULT_BASIS: EstimateBasis = {
  partOrder: DEFAULT_PART_ORDER,
  catOrder: DEFAULT_CAT_ORDER,
};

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
