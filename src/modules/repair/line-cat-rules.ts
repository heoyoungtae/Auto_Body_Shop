// 견적 항목 구분 기준(대표 2026-12-08 "기존 규칙에 구분을 정하는 기준은 어디에?" → "제안대로 진행").
// 예전에는 앱 안에 박혀 있던 것을 설정 › 견적 기준 › 항목 구분 기준에서 보고 고친다.
//  ① 진단 조건별 구분: 줄 종류·부위·그 번호 진단(수리 방법·도장 범위·작은 부품)으로 구분을 정하는 표. 위에서부터 보고 처음 맞는 줄을 쓴다
//  ② 공임 항목별 구분: 공임 코드마다 구분(처음 값 = 코드 머리로 정하던 그대로, catOf)
//  ③ 낱말: 코드 없이 손으로 적은 줄(estimate-basis CatWords)
// 순서: 부품 줄은 늘 부품 → ① → ② → ③(번호 = 적용 차례, 대표 2026-12-08). 이 파일은 순수 함수만 둔다(estimate-rules 가 불러 쓰므로 그쪽을 불러오지 않는다).
import { baseMethod } from "./method-reg";
import { methodOfWorks, tidyWorks } from "./works";
import { GROUP_LABEL, LABOR_CATS, partGroup, type LaborCat, type PartGroup } from "./labor";

/** 줄 종류(공임 코드 머리로 안다) */
export const LINE_KINDS = { sheet: "판금", paint: "도장(재료비·내판·부분 포함)", ri: "탈부착(도장·판금 때)", rr: "탈부착(교환)" } as const;
export type LineKind = keyof typeof LINE_KINDS;
export const LINE_KIND_KEYS = Object.keys(LINE_KINDS) as LineKind[];
/** 그 번호 진단의 수리 방법(rules.ts METHODS 중 견적 줄이 생기는 것) */
// 할 작업 체크(대표 2026-12-12) 뒤로는 작업에서 읽는다: 교환이 있으면 교환, 없고 판금이 있으면 판금, 도장만이면 도장, 탈부착만이면 탈부착
export const RULE_METHODS = { partial: "판금 있음(교환 없음)", paint: "도장만(판금·교환 없음)", replace: "교환 있음", detach: "탈부착만" } as const;
export type RuleMethod = keyof typeof RULE_METHODS;
export const SCOPES = { any: "상관없음", full: "한판", part: "판 일부" } as const;
export const SMALLS = { any: "상관없음", yes: "작은 부품", no: "작은 부품 아님" } as const;
export const PART_GROUPS = Object.keys(GROUP_LABEL) as PartGroup[];

export type CatRule = {
  id: string;
  on: boolean;
  name: string;
  /** 줄 부위(비면 모든 부위) */
  parts: PartGroup[];
  /** 줄 종류(하나 이상) */
  kinds: LineKind[];
  /** 그 번호 진단의 수리 방법(비면 상관없음) */
  methods: RuleMethod[];
  scope: keyof typeof SCOPES;
  small: keyof typeof SMALLS;
  cat: LaborCat;
  /** 업체 단가표 고객 id(비면 모든 견적) */
  rates: string[];
};
export const CAT_RULES_MAX = 40;

/** 처음 값 = 예전에 앱 안에 있던 규칙 그대로(대표 2026-12-02 범퍼 오버홀·부분도색), 범퍼 탈부착 줄은 꺼 둔 채(대표 2026-12-08) */
export const DEFAULT_CAT_RULES: CatRule[] = [
  { id: "bumper-ovh", on: true, name: "범퍼를 판금하고 한판 도장까지 하면 그 범퍼의 판금·도장·탈부착 줄", parts: ["bumper"], kinds: ["sheet", "paint", "ri", "rr"], methods: ["partial"], scope: "full", small: "no", cat: "bumper", rates: [] },
  { id: "part-paint", on: true, name: "판 일부만 칠하는 도장 줄", parts: [], kinds: ["paint"], methods: [], scope: "part", small: "any", cat: "spot", rates: [] },
  { id: "small-paint", on: true, name: "작은 부품(몰딩·가니시·스포일러) 도장 줄", parts: [], kinds: ["paint"], methods: [], scope: "any", small: "yes", cat: "spot", rates: [] },
  { id: "bumper-detach", on: false, name: "도장·판금 때 떼었다 붙이는 범퍼 탈부착 줄(교환 때는 아님)", parts: ["bumper"], kinds: ["ri"], methods: [], scope: "any", small: "any", cat: "bumper", rates: [] },
];

/** 코드 머리로 정하던 구분(② 처음 값). 모르는 코드면 null */
export function baseCodeCat(code: string): LaborCat | null {
  if (!code) return null;
  if (/^(OUT-|CAL$|TOW$|WASH$)/.test(code)) return "etc";
  if (/^(RST-|SHT-wheel|PNT-wheel)/.test(code)) return "restore";
  if (code.startsWith("OVH-")) return "bumper";
  if (/^(SPOT|TOUCH|PNT-molding|PNT-spoiler)/.test(code)) return "spot";
  if (/^(PNT-|MAT-|INR-)/.test(code)) return "paint";
  if (code.startsWith("SHT-")) return "sheet";
  if (/^(RR-|RI-)/.test(code)) return "detach";
  return null;
}
/** ② 공임 코드의 구분: 설정에서 바꾼 것 → 처음 값. 업체 판금 코드(SHT-bumper:d1)는 바탕 코드(SHT-bumper)로도 본다 */
export function codeCat(code: string | null | undefined, codeCats: Record<string, LaborCat> = {}): LaborCat | null {
  if (!code) return null;
  const base = code.split(":")[0];
  return codeCats[code] ?? codeCats[base] ?? baseCodeCat(base);
}

/** 줄 종류: 코드 머리로, 코드가 없으면 이름 낱말로 */
export function lineKindOf(code: string | null | undefined, name = ""): LineKind | null {
  const c = code ?? "";
  if (c) {
    if (c.startsWith("SHT-")) return "sheet";
    if (/^(PNT-|MAT-|INR-|SPOT)/.test(c)) return "paint";
    if (c.startsWith("RI-")) return /교환/.test(name) ? "rr" : "ri";
    if (c.startsWith("RR-")) return /교환/.test(name) ? "rr" : "ri";
    return null;
  }
  const n = name.replace(/\s+/g, "");
  if (/탈부착|탈착|탈거|재조립|떼었다/.test(n)) return /교환/.test(n) ? "rr" : "ri";
  if (/판금/.test(n)) return "sheet";
  if (/도장|도색|부분도|터치업|붓펜/.test(n)) return "paint";
  return null;
}
const isGroup = (s: string): s is PartGroup => s in GROUP_LABEL;
/** 줄 부위: 코드 꼬리(SHT-bumper·RI-bumper:…) → 이름에 든 부위 이름 → 그 번호 진단 부위 */
export function lineGroupOf(code: string | null | undefined, name: string, dPart?: string | null): PartGroup | null {
  const tail = /^[A-Z]+-([a-z]+)/.exec(code ?? "")?.[1];
  if (tail && isGroup(tail)) return tail;
  if (tail === "headlamp" || tail === "taillamp" || tail === "lamp") return "lamp";
  if (!code) {
    const n = name.replace(/\s+/g, "");
    const hit = PART_GROUPS.find((g) => n.includes(GROUP_LABEL[g].replace(/\(.*\)|·.*/g, "")));
    if (hit) return hit;
  }
  return dPart ? partGroup(dPart) : null;
}

export type CatDamage = { part: string; subPart?: string | null; method: string; paintScope?: string | null; works?: string[] | null } | null | undefined;

/** 그 번호의 방법·도장 범위: 작업 체크가 있으면 작업에서(견적에 판금 줄을 손으로 넣으면 판금 있음), 없으면 예전 수리 방법 */
function damageWay(d: NonNullable<CatDamage>): { method: string; scope: "full" | "part" } {
  if (d.works?.length) {
    const w = methodOfWorks(tidyWorks(d.works));
    return { method: w.method, scope: w.paintScope };
  }
  return { method: baseMethod(d.method), scope: d.paintScope === "part" ? "part" : "full" };
}
type CatLine = { laborCode?: string | null; name?: string | null };

const hasDamageCond = (r: CatRule) => r.methods.length > 0 || r.scope !== "any" || r.small !== "any";

/** ① 한 줄이 이 규칙에 맞는가. 진단 조건과 부위가 함께 있으면 그 번호 진단도 그 부위여야 한다(앞펜더 번호에 붙은 범퍼 탈부착은 범퍼 진단이 아님) */
export function ruleMatches(r: CatRule, l: CatLine, d: CatDamage, isSmall: (sub: string | null | undefined) => boolean, rateId?: string | null): boolean {
  if (!r.on) return false;
  if (r.rates.length && !(rateId && r.rates.includes(rateId))) return false;
  const name = l.name ?? "";
  const kind = lineKindOf(l.laborCode, name);
  if (!kind || !r.kinds.includes(kind)) return false;
  const group = lineGroupOf(l.laborCode, name, d?.part);
  if (r.parts.length && !(group && r.parts.includes(group))) return false;
  if (!hasDamageCond(r)) return true;
  if (!d || (r.parts.length && !r.parts.includes(partGroup(d.part)))) return false;
  const way = damageWay(d);
  if (r.methods.length && !(r.methods as string[]).includes(way.method)) return false;
  if (r.scope !== "any" && way.scope !== r.scope) return false;
  if (r.small !== "any" && isSmall(d.subPart) !== (r.small === "yes")) return false;
  return true;
}

/** ① 진단 조건별 구분: 위에서부터 처음 맞는 규칙의 구분, 없으면 null */
export function ruleCatOf(rules: readonly CatRule[], l: CatLine, d: CatDamage, isSmall: (sub: string | null | undefined) => boolean, rateId?: string | null): LaborCat | null {
  for (const r of rules) if (ruleMatches(r, l, d, isSmall, rateId)) return r.cat;
  return null;
}

/** 규칙 한 줄 설명(화면·이력) */
export function catRuleText(r: CatRule, rateName: (id: string) => string = () => "고른 업체", catName: (c: LaborCat) => string = (c) => c): string {
  const bits = [
    r.parts.length ? r.parts.map((g) => GROUP_LABEL[g]).join("·") : "모든 부위",
    r.kinds.map((k) => LINE_KINDS[k]).join("·") + " 줄",
    r.methods.length ? `수리 방법 ${r.methods.map((m) => RULE_METHODS[m]).join("·")}` : "",
    r.scope !== "any" ? `도장 범위 ${SCOPES[r.scope]}` : "",
    r.small !== "any" ? SMALLS[r.small] : "",
    r.rates.length ? `${r.rates.map(rateName).join("·")} 견적만` : "",
  ].filter(Boolean);
  return `${bits.join(", ")} → ${catName(r.cat)}`;
}

const pickIn = <T extends string>(raw: unknown, keys: readonly T[]): T[] => (Array.isArray(raw) ? [...new Set(raw.filter((x): x is T => typeof x === "string" && (keys as readonly string[]).includes(x)))] : []);
const oneOf = <T extends string>(raw: unknown, keys: readonly T[], d: T): T => (typeof raw === "string" && (keys as readonly string[]).includes(raw) ? (raw as T) : d);

export function normCatRule(raw: unknown, fallbackId = ""): CatRule | null {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kinds = pickIn(x.kinds, LINE_KIND_KEYS);
  const cat = oneOf<LaborCat | "">(x.cat, LABOR_CATS, "");
  if (!kinds.length || !cat) return null;
  const id = typeof x.id === "string" && x.id.trim() ? x.id.trim().slice(0, 40) : fallbackId;
  if (!id) return null;
  return {
    id,
    on: x.on !== false,
    name: typeof x.name === "string" ? x.name.trim().slice(0, 80) : "",
    parts: pickIn(x.parts, PART_GROUPS),
    kinds,
    methods: pickIn(x.methods, Object.keys(RULE_METHODS) as RuleMethod[]),
    scope: oneOf(x.scope, Object.keys(SCOPES) as (keyof typeof SCOPES)[], "any"),
    small: oneOf(x.small, Object.keys(SMALLS) as (keyof typeof SMALLS)[], "any"),
    cat,
    rates: Array.isArray(x.rates) ? [...new Set(x.rates.filter((r): r is string => typeof r === "string" && !!r.trim()).map((r) => r.trim()))].slice(0, 50) : [],
  };
}
/** 저장된 규칙 목록(없으면 처음 값). 겹친 id 는 앞의 것만 */
export function normCatRules(raw: unknown): CatRule[] {
  if (!Array.isArray(raw)) return DEFAULT_CAT_RULES.map((r) => ({ ...r }));
  const out: CatRule[] = [];
  raw.forEach((x, i) => {
    const r = normCatRule(x, `r${i + 1}`);
    if (r && !out.some((o) => o.id === r.id)) out.push(r);
  });
  return out.slice(0, CAT_RULES_MAX);
}
/** ② 바꾼 코드 구분만(처음 값과 같으면 빼서 저장) */
export function normCodeCats(raw: unknown): Record<string, LaborCat> {
  const d = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: Record<string, LaborCat> = {};
  for (const [k, v] of Object.entries(d)) {
    const code = k.trim().slice(0, 40);
    if (!code || typeof v !== "string" || !(LABOR_CATS as string[]).includes(v)) continue;
    if (baseCodeCat(code) === v) continue;
    out[code] = v as LaborCat;
  }
  return out;
}
