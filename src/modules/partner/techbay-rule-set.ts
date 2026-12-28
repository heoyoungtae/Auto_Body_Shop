// 테크베이 요청 줄을 읽는 기본 낱말표와, 설정 › 테크베이에서 고친 것(더한 낱말·뺀 낱말)을 합치는 곳.
// 대표 결정(2026-12-03): 기본 규칙도 고칠 수 있게(낱말 더하기·빼기), 줄·묶음·전체를 원래대로 되돌릴 수 있게.
// 앱 원본 낱말표는 그대로 두고 고친 것만 따로 저장한다(app_config techbay.rules). 화면과 서버가 같이 쓴다(DB 없음).
import { ALL_WORDS, DEFAULT_TEXT_RULES, FR_WORDS, KIND_WORDS, PART_WORDS, plainWords, SIDE_WORDS, type TextRules } from "@/modules/repair/damage-text";
import type { ZoneKind } from "@/modules/repair/damage-text";

export type ReqMethod = "partial" | "paint" | "replace" | "detach" | "pdr" | "polish" | "sheet";

/** 요청 방법 낱말(위에서부터 먼저 맞음) */
export const METHOD_WORDS: [ReqMethod, string][] = [
  ["replace", "교환|교체|신품|새것으로"],
  ["partial", "판금|복원|용접|부식제거|녹제거|펴"],
  ["pdr", "덴트|pdr|무도장"],
  ["paint", "도색|도장|페인트|칠|터치업|붓터치"],
  ["detach", "재조립|탈부착|유격|체결|재장착|장착"],
  ["partial", "수리"],
  ["polish", "광택|폴리싱|컴파운드|기스제거|흠집제거"],
  // 판금만(도장 없이, 대표 2026-12-24 88라6343 '도색 없이 최대한 조정'): 저장 이름(method:7)을 지키려고 끝에 두고, 읽는 차례는 METHOD_ORDER 로 교환 다음
  ["sheet", "도색없이|도장없이|도색안함|도장안함"],
];
/** 요청 방법을 읽는 차례(METHOD_WORDS 번호). 판금만은 '도색'·'판금' 낱말보다 먼저 봐야 '도색 없이'가 도장으로 읽히지 않는다 */
export const METHOD_ORDER: number[] = [0, 7, 1, 2, 3, 4, 5, 6];
/** 램프 받침(브래킷)으로 읽는 낱말: 헤드램프·리어램프 줄에서만 세부 부위 '브래킷'(램프를 떼고 받침을 고침) */
export const LAMP_BRACKET_WORDS = "철판|받침|브래킷|브라켓";
/** 큰 판에 붙은 작은 부품(정규식 조각, 이름) */
export const SUB_WORDS: [string, string][] = [
  ["가니시|가니쉬", "가니시"],
  ["클래딩", "클래딩"],
  ["트림", "트림"],
  ["몰딩", "몰딩"],
  ["스키드플레이트|스키드", "스키드플레이트"],
  ["스포일러", "스포일러"],
  ["상부커버", "상부 커버"],
  ["하부커버", "하부 커버"],
  ["미러커버", "상부 커버"],
  ["하단라디에이터그릴|라디에이터하단그릴|하단그릴|로어그릴", "하단 그릴"],
  // 내캐치 = 차 안에서 문 여는 손잡이(인사이드 핸들). 도어 판이 아니라 그 손잡이만 칠·탈부착(대표 2026-12-24 50도8376)
  ["내캐치|인사이드핸들|실내손잡이|안쪽손잡이", "내캐치"],
  // 휠하우스 커버(라이너)·휠가이드 = 펜더·뒤펜더 안쪽 플라스틱 덮개. 판이 아니라 그 부품만 교환·탈부착(대표 2026-12-24 350노2648 '운 앞 휠 하우스 커버')
  ["휠하우스커버|휠하우스라이너|휠하우스가이드|휠가이드|펜더라이너|휀더라이너|휀다라이너", "라이너(휠하우스 커버)"],
  // 언더커버 = 범퍼 아래 차 밑 플라스틱 덮개. 판이 아니라 그 부품만 탈부착·교환, 부위 이름이 없으면 범퍼(대표 2026-12-28 51루1411 '전방 중앙 언더커버 고정키 분실')
  ["언더커버|하부언더커버|엔진언더커버|엔진커버하부", "언더커버"],
];
/** 부위 이름 없이 부품만 적었을 때 붙일 큰 부위 */
export const SUB_HOME: Record<string, string> = { 스키드플레이트: "범퍼", 스포일러: "트렁크", 내캐치: "도어", 언더커버: "범퍼" };
export const SCOPE_PART_WORDS = "부분|스팟|일부";
export const INNER_WORDS = "내부|안쪽|내판|안쪽면";

/** home: 직접 더한 작은 부품(sub:이름)만 — 부위 이름 없이 그 부품만 적었을 때 붙일 큰 부위 낱말(앞·뒤·좌우는 글에서 읽음) */
export type RuleOverride = { add?: string[]; remove?: string[]; home?: string };
export type RuleOverrides = Record<string, RuleOverride>;
export type RuleRowDef = { key: string; group: string; defaults: string };

/** 고칠 수 있는 줄. key 는 저장 이름이라 바꾸지 않는다 */
export const RULE_ROWS: RuleRowDef[] = [
  ...METHOD_ORDER.map((i) => ({ key: `method:${i}`, group: "요청 방법", defaults: METHOD_WORDS[i][1] })),
  { key: "scope:part", group: "도장 범위·함께 하는 일", defaults: SCOPE_PART_WORDS },
  { key: "scope:inner", group: "도장 범위·함께 하는 일", defaults: INNER_WORDS },
  { key: "side:l", group: "좌우·앞뒤", defaults: `${SIDE_WORDS.l}|운` },
  { key: "side:r", group: "좌우·앞뒤", defaults: `${SIDE_WORDS.r}|조` },
  { key: "side:both", group: "좌우·앞뒤", defaults: SIDE_WORDS.both },
  { key: "fr:f", group: "좌우·앞뒤", defaults: FR_WORDS.f },
  { key: "fr:r", group: "좌우·앞뒤", defaults: FR_WORDS.r },
  { key: "fr:both", group: "좌우·앞뒤", defaults: FR_WORDS.both },
  { key: "pos:all", group: "좌우·앞뒤", defaults: ALL_WORDS },
  ...PART_WORDS.map((p) => ({ key: `part:${p.part}`, group: "부위 이름", defaults: p.words.length ? DEFAULT_TEXT_RULES.parts.find(([, g]) => g === p.part)![0] : "" })),
  ...SUB_WORDS.map(([w, name]) => ({ key: `sub:${name}`, group: "작은 부품", defaults: w })),
  { key: "lamp:bracket", group: "작은 부품", defaults: LAMP_BRACKET_WORDS },
  ...(["C", "R", "W", "D", "S"] as ZoneKind[]).map((k) => ({ key: `kind:${k}`, group: "손상 종류", defaults: KIND_WORDS[k] })),
];
const BUILTIN_SUBS = new Set(SUB_WORDS.map(([, n]) => n));
/** 부위 없이 부품만 적었을 때 붙일 큰 부위(직접 더한 작은 부품에서 고름). 값은 부위 낱말 그대로 읽힌다 */
export const SUB_HOME_CHOICES: [string, string][] = [
  ["범퍼", "범퍼(앞·뒤는 글에서)"],
  ["트렁크", "트렁크·테일게이트"],
  ["후드", "후드"],
  ["도어", "도어(앞뒤·좌우는 글에서)"],
  ["펜더", "앞펜더(좌우는 글에서)"],
  ["쿼터", "뒤펜더(쿼터, 좌우는 글에서)"],
  ["사이드미러", "사이드미러(좌우는 글에서)"],
  ["사이드실", "사이드실(좌우는 글에서)"],
  ["루프", "루프"],
  ["그릴", "그릴"],
  ["헤드램프", "헤드램프(좌우는 글에서)"],
  ["리어램프", "리어램프(좌우는 글에서)"],
];
/** 설정에서 직접 더한 작은 부품 줄인가(sub:이름, 앱 기본 작은 부품이 아님) */
export const isCustomSub = (key: string) => key.startsWith("sub:") && !BUILTIN_SUBS.has(key.slice(4)) && key.length > 4 && key.length <= 24;
export const ruleRow = (key: string): RuleRowDef | undefined => RULE_ROWS.find((r) => r.key === key) ?? (isCustomSub(key) ? { key, group: "작은 부품", defaults: "" } : undefined);
/** 직접 더한 작은 부품: [이름, 낱말(이름 포함), 붙일 부위] — 먼저 더한 것부터 */
export function customSubs(ov?: RuleOverrides | null): { name: string; words: string[]; home: string }[] {
  if (!ov) return [];
  return Object.entries(ov)
    .filter(([k, o]) => isCustomSub(k) && o.home !== undefined)
    .map(([k, o]) => {
      const name = k.slice(4);
      return { name, words: [...new Set([normWord(name), ...(o.add ?? []).map(normWord)].filter(Boolean))], home: o.home ?? "" };
    });
}

/** 사람이 적은 낱말을 읽는 모양으로(띄어쓰기 빼고 소문자) */
export const normWord = (w: string) => w.toLowerCase().replace(/\s+/g, "");
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 한 줄의 지금 낱말: 기본 − 뺀 것 + 더한 것 */
export function rowWords(def: string, o?: RuleOverride) {
  const rm = new Set((o?.remove ?? []).map(normWord));
  const pieces = def ? def.split("|") : [];
  const kept = pieces.filter((p) => !rm.has(plainWords(p)[0] ?? p));
  const keptPlain = kept.map((p) => plainWords(p)[0] ?? p);
  const added = [...new Set((o?.add ?? []).map(normWord).filter((w) => w && !keptPlain.includes(w)))];
  return { kept, keptPlain, added, removed: pieces.map((p) => plainWords(p)[0] ?? p).filter((p) => rm.has(p)) };
}
function rowSource(def: string, o?: RuleOverride, drop?: string) {
  const r = rowWords(def, o);
  return [...r.kept.filter((p) => p !== drop), ...r.added.filter((w) => w !== drop).map(esc)].join("|");
}

/** home: 부위 없이 그 작은 부품만 적었을 때 붙일 큰 부위 낱말 */
export type CompiledRules = { text: TextRules; method: [ReqMethod, string][]; scopePart: string; inner: string; sub: [string, string][]; home: Record<string, string>; lampBracket: string };
export const DEFAULT_RULES: CompiledRules = { text: DEFAULT_TEXT_RULES, method: METHOD_ORDER.map((i) => METHOD_WORDS[i]), scopePart: SCOPE_PART_WORDS, inner: INNER_WORDS, sub: SUB_WORDS, home: SUB_HOME, lampBracket: LAMP_BRACKET_WORDS };

const cache = new Map<string, CompiledRules>();
/** 고친 것을 합친 낱말표. 고친 것이 없으면 기본표 그대로 */
export function compileRules(ov?: RuleOverrides | null): CompiledRules {
  if (!ov || !Object.keys(ov).length) return DEFAULT_RULES;
  const k = JSON.stringify(ov);
  const hit = cache.get(k);
  if (hit) return hit;
  const src = (key: string, drop?: string) => rowSource(ruleRow(key)?.defaults ?? "", ov[key], drop);
  const has = (key: string, w: string) => {
    const r = rowWords(ruleRow(key)?.defaults ?? "", ov[key]);
    return r.keptPlain.includes(w) || r.added.includes(w);
  };
  const c: CompiledRules = {
    text: {
      parts: DEFAULT_TEXT_RULES.parts.map(([, g]) => [src(`part:${g}`), g]),
      side: { both: src("side:both"), l: src("side:l", "운"), r: src("side:r", "조") },
      fr: { both: src("fr:both"), f: src("fr:f"), r: src("fr:r") },
      all: src("pos:all"),
      kind: { C: src("kind:C"), R: src("kind:R"), W: src("kind:W"), D: src("kind:D"), S: src("kind:S") },
      abbr: { l: has("side:l", "운"), r: has("side:r", "조") },
    },
    method: METHOD_ORDER.map((i) => [METHOD_WORDS[i][0], src(`method:${i}`)]),
    scopePart: src("scope:part"),
    inner: src("scope:inner"),
    // 직접 더한 작은 부품을 먼저(더 자세한 이름: '번호판 가니시'가 '가니시'보다 먼저 맞게, 대표 2026-12-21)
    sub: [...customSubs(ov).map((c): [string, string] => [c.words.map(esc).join("|"), c.name]), ...SUB_WORDS.map(([, name]): [string, string] => [src(`sub:${name}`), name])],
    home: { ...SUB_HOME, ...Object.fromEntries(customSubs(ov).filter((c) => c.home).map((c) => [c.name, c.home])) },
    lampBracket: src("lamp:bracket"),
  };
  if (cache.size > 50) cache.clear();
  cache.set(k, c);
  return c;
}

/** 저장된 값 다듬기(모르는 줄·빈 값 버림) */
export function cleanOverrides(raw: unknown): RuleOverrides {
  const out: RuleOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ruleRow(k) || !v || typeof v !== "object") continue;
    const list = (x: unknown) => (Array.isArray(x) ? [...new Set(x.map((w) => normWord(String(w))).filter((w) => w && w.length <= 20))].slice(0, 50) : []);
    const add = list((v as RuleOverride).add);
    const remove = list((v as RuleOverride).remove);
    // 직접 더한 작은 부품은 붙일 부위(home, 없으면 '')가 있으면 낱말이 없어도 남긴다(이름이 곧 낱말)
    if (isCustomSub(k)) {
      const h = (v as RuleOverride).home;
      if (typeof h === "string" && (h === "" || SUB_HOME_CHOICES.some(([w]) => w === h))) out[k] = { ...(add.length ? { add } : {}), home: h };
      continue;
    }
    if (add.length || remove.length) out[k] = { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) };
  }
  return out;
}
