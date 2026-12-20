// 차종 표(대표 2026-12-20 "진행", "모두 확인하여 처음부터 제대로"): 제조사 → 차종(세대) → 부분변경 세 단계.
// 차의 이름(우리 차량 칸 글, 상품화 앱 차 이름 "기아 더 뉴 쏘렌토 (17년~20년)", 관제 "기아 / K5")을 이 표의 한 줄에 짝짓는 규칙. 화면과 서버가 같이 쓴다(DB 없음).
// 원칙(대표 2026-12-11 "짐작해서 읽는 짓은 하지 않는다"): 한 줄로 딱 정해질 때만 짝짓는다. 둘 이상 걸리면 짝짓지 않고 '짝 확인'에 올린다.
// 차례:
//  1) 상품화 앱 차 이름(이름 + 판매 기간)이 있으면: 그 이름의 부분변경 → 그 차종.
//  2) 부분변경 이름(다른 이름 포함)으로 시작하고 연식이 그 기간 안: 그 부분변경 → 그 차종.
//  3) 차종 이름(다른 이름 포함): 세대는 글 안의 세대 코드 → 차에 적힌 세대 → 판매 기간·연식으로. 부분변경은 연식이 한 기간에만 들면.
// 연식은 생산 끝 해 다음 해까지 그 세대·부분변경으로 본다(늦게 등록한 차).

export type MakerRow = { id: string; name: string; aliases: string[] };
export type ModelRow = { id: string; makerId: string; name: string; gen: string | null; yearFrom: number | null; yearTo: number | null; aliases: string[]; inactive?: boolean };
export type FlRow = { id: string; modelId: string; name: string; yearFrom: number | null; yearTo: number | null; aliases: string[]; power?: string | null };
export type Table = { makers: MakerRow[]; models: ModelRow[]; fls: FlRow[] };

export type CarText = { maker?: string | null; model?: string | null; year?: number | null; generation?: string | null; srcName?: string | null; fuel?: string | null };
export type Why = "empty" | "maker" | "none" | "gen" | "many";
export type CarMatch = { modelId: string; flId: string | null; by: "src" | "fl" | "gen" | "saved" | "year" | "only" } | { modelId: null; flId: null; why: Why };

/** 판매 이름 앞에 붙는 말(띄어쓰기 뺀 꼴). 긴 것부터 뗀다 */
export const LEAD_WORDS = ["디올뉴", "더올뉴", "올더뉴", "베리뉴", "올뉴", "더뉴", "뷰티풀", "뉴"];
/** 동력(대표 2026-12-20 "동력이 다르면 부품도 달라지는 경우가 있으므로 처음부터 나눈다", 다섯 가지): 부분변경 줄을 동력마다 따로 둔다.
 *  비면(null) 엔진(휘발유·경유·LPG·CNG — 차량의 연료 칸으로 구분). 마일드 하이브리드(48V)는 부품이 엔진 차와 같아 엔진으로 본다 */
export const POWERS = { hev: "하이브리드", phev: "플러그인 하이브리드", ev: "전기", fcev: "수소전기" } as const;
export const ENGINE = "엔진";
export type Power = keyof typeof POWERS;
export const isPower = (s: string | null | undefined): s is Power => !!s && s in POWERS;
export const powerText = (p: string | null | undefined) => (isPower(p) ? POWERS[p] : ENGINE);
/** 이름 속 동력 말 → 동력(없으면 null = 엔진) */
export function powerOf(name: string): Power | null {
  if (/플러그인|PHEV/i.test(name)) return "phev";
  if (/수소|넥쏘|FCEV/i.test(name)) return "fcev";
  if (/하이브리드|hybrid|HEV/i.test(name)) return "hev";
  if (/일렉트릭|electric|\bEV\b|e-tron|전기/i.test(name)) return "ev";
  return null;
}
/**
 * 연료 칸 고르기(대표 2026-12-20 '연료 표기 법정으로'): 자동차 등록 통계의 연료 구분(휘발유·경유·LPG·CNG·하이브리드·전기·수소·기타).
 * 플러그인 하이브리드는 등록상 하이브리드지만 부품이 달라(충전구·배터리) 따로 고른다
 */
export const FUELS = ["휘발유", "경유", "LPG", "CNG", "하이브리드", "플러그인 하이브리드", "전기", "수소", "기타"] as const;
const FUEL_WORDS: Record<string, string> = { 가솔린: "휘발유", 디젤: "경유", 엘피지: "LPG", lpg: "LPG", cng: "CNG", 수소전기: "수소" };
/** 예전 표기(가솔린·디젤)·영문을 법정 표기로 */
export const fuelText = (s: string | null | undefined) => {
  const t = (s ?? "").trim();
  return FUEL_WORDS[t] ?? FUEL_WORDS[t.toLowerCase()] ?? t;
};
/** 차량 연료 칸(상품화 연료) → 동력. 연료를 모르면 undefined(이름으로 판단), 휘발유·경유·LPG 등이면 null(엔진) */
export function powerOfFuel(fuel: string | null | undefined): Power | null | undefined {
  const f = (fuel ?? "").trim();
  if (!f) return undefined;
  if (/플러그인|phev|plug/i.test(f)) return "phev";
  if (/수소|hydrogen|fcev/i.test(f)) return "fcev";
  if (/하이브리드|hybrid/i.test(f)) return "hev";
  if (/전기|electric|^ev$/i.test(f)) return "ev";
  return null;
}

/** 비교용 꼴: 띄어쓰기·괄호·가운뎃점 빼고 영문 소문자 */
export const norm = (s: string | null | undefined) => (s ?? "").replace(/[\s()·\-_/]/g, "").toLowerCase();
const tokens = (s: string) => s.split(/[\s()·,]+/).map(norm).filter(Boolean);

/** 앞말(더 뉴·올 뉴 …)과 글 안의 제조사 이름(더 뉴 '기아' 레이)을 뗀다 */
export function stripLead(t: string, makerWords: string[] = []): string {
  let s = t;
  for (let again = true; again; ) {
    again = false;
    for (const w of [...LEAD_WORDS, ...makerWords])
      if (w && s.startsWith(w) && s.length > w.length) {
        s = s.slice(w.length);
        again = true;
      }
  }
  return s;
}

/** 짧은 영문·숫자 이름(ES·X5·G80)은 바로 뒤에 영문·숫자가 붙으면 다른 차(ES ≠ ES300h). 띄어 쓴 낱말("GV70 FL")이면 그 이름 */
function startsName(text: string, name: string, words: string[]): boolean {
  if (!name || !text.startsWith(name)) return false;
  if (/^[a-z0-9]+$/.test(name) && name.length <= 4) return !/^[a-z0-9]/.test(text.slice(name.length)) || words.includes(name);
  return true;
}
/** 연식이 기간 안인지(끝 해 다음 해까지). 연식이나 기간을 모르면 맞는 것으로 본다 */
export const inYears = (r: { yearFrom: number | null; yearTo: number | null }, y: number | null | undefined) => !y || ((r.yearFrom == null || y >= r.yearFrom) && (r.yearTo == null || y <= r.yearTo + 1));

/** 상품화 앱 차 이름 "기아 더 뉴 쏘렌토 (17년~20년)" → 앞 이름과 기간. 기간이 없으면 null */
export function splitSrcName(s: string | null | undefined): { head: string; from: number; to: number | null } | null {
  const m = (s ?? "").trim().match(/^(.*?)\s*\((\d{2,4})년\s*~\s*(?:(\d{2,4})년|현재)\)$/);
  if (!m) return null;
  const y = (x: string) => (x.length === 4 ? +x : +x > 50 ? 1900 + +x : 2000 + +x);
  return { head: m[1].trim(), from: y(m[2]), to: m[3] ? y(m[3]) : null };
}

/** 제조사 이름(다른 이름 포함) → 제조사 줄 */
export function findMaker(name: string | null | undefined, makers: MakerRow[]): MakerRow | undefined {
  const n = norm(name);
  if (!n) return undefined;
  return makers.find((m) => norm(m.name) === n || m.aliases.some((a) => norm(a) === n));
}
/** 글 맨 앞의 제조사 이름(가장 긴 것)과 나머지 */
export function leadMaker(text: string, makers: MakerRow[]): { maker?: MakerRow; rest: string } {
  const t = text.trim();
  let best: { maker: MakerRow; len: number } | undefined;
  for (const m of makers)
    for (const w of [m.name, ...m.aliases])
      if (w && t.startsWith(`${w} `) && (!best || w.length > best.len)) best = { maker: m, len: w.length };
  return best ? { maker: best.maker, rest: t.slice(best.len).trim() } : { rest: t };
}
const flNames = (f: FlRow) => [f.name, ...f.aliases];

function matchByName(car: CarText, t: Table): CarMatch {
  const fail = (why: Why): CarMatch => ({ modelId: null, flId: null, why });
  const src = splitSrcName(car.srcName);
  let text = (car.model ?? "").trim();
  let makerRow = findMaker(car.maker, t.makers);
  if (src) {
    const lm = leadMaker(src.head, t.makers);
    makerRow ??= lm.maker;
    text = lm.rest;
  } else if (!makerRow) {
    const lm = leadMaker(text, t.makers);
    if (lm.maker) {
      makerRow = lm.maker;
      text = lm.rest;
    }
  }
  if (!text) return fail("empty");
  if (car.maker && !makerRow) return fail("maker");
  const models = t.models.filter((m) => !m.inactive && (!makerRow || m.makerId === makerRow.id));
  const modelIds = new Set(models.map((m) => m.id));
  const fls = t.fls.filter((f) => modelIds.has(f.modelId));
  const makerWords = (makerRow ? [makerRow] : t.makers).flatMap((m) => [m.name, ...m.aliases].map(norm));
  const words = tokens(text);
  const nt = norm(text);
  const bare = stripLead(nt, makerWords);
  const one = <T extends { id: string }>(xs: T[]) => (xs.length && new Set(xs.map((x) => x.id)).size === 1 ? xs[0] : undefined);
  const flHit = (f: FlRow, by: "src" | "fl"): CarMatch => ({ modelId: f.modelId, flId: f.id, by });

  // 1) 상품화 차 이름: 이름이 같은 부분변경 가운데 기간이 겹치는 것
  if (src) {
    const same = fls.filter((f) => flNames(f).some((n) => norm(n) === nt) && (f.yearFrom == null || src.to == null || f.yearFrom <= src.to) && (f.yearTo == null || f.yearTo >= src.from));
    const f = one(same);
    if (f) return flHit(f, "src");
  }
  // 차종 이름(다른 이름 포함) 가운데 가장 길게 맞는 것. 세대 코드가 앞에 온 글("LF 쏘나타")은 앞 낱말을 떼고 한 번 더
  const bodies = [bare];
  if (words.length > 1) bodies.push(stripLead(norm(words.slice(1).join("")), makerWords));
  const nameOf = (m: ModelRow) => [m.name, ...m.aliases].map(norm).filter(Boolean);
  let gens: ModelRow[] = [];
  let nameLen = 0;
  for (const b of bodies) {
    for (const m of models)
      for (const n of nameOf(m))
        if (startsName(b, n, words)) {
          if (n.length > nameLen) {
            nameLen = n.length;
            gens = [m];
          } else if (n.length === nameLen && !gens.includes(m)) gens.push(m);
        }
    if (gens.length) break;
  }
  // 2) 부분변경 이름(다른 이름 포함)으로 시작하는 것 가운데 가장 긴 것, 연식이 그 기간 안.
  //    차종 이름이 더 길게 맞으면 다른 차다(부분변경 '아이오닉' ≠ 차종 '아이오닉 6')
  {
    let best: { f: FlRow; len: number }[] = [];
    for (const f of fls)
      for (const n of flNames(f)) {
        const k = norm(n);
        const kb = stripLead(k, makerWords).length;
        if (!k || !startsName(nt, k, words) || kb < nameLen) continue;
        if (!inYears(f, car.year ?? src?.from)) continue;
        // 연식을 모르면 앞말만 붙은 판매 이름('쏘렌토'·'더 뉴 쏘렌토')으로는 세대를 못 가린다(같은 이름의 다른 세대가 있으면)
        if (!(car.year ?? src?.from) && kb === nameLen && gens.some((g) => g.id !== f.modelId)) continue;
        if (!best.length || k.length > best[0].len) best = [{ f, len: k.length }];
        else if (k.length === best[0].len) best.push({ f, len: k.length });
      }
    const f = one(best.map((b) => b.f));
    if (f) return flHit(f, "fl");
  }
  // 3) 차종: 세대는 글 안의 세대 코드 → 차에 적힌 세대 → 판매 기간·연식
  if (!gens.length) return fail("none");
  if (new Set(gens.map((g) => g.makerId)).size > 1) return fail("many");
  const year = car.year ?? src?.from ?? null;
  const pickFl = (m: ModelRow) => {
    const xs = t.fls.filter((f) => f.modelId === m.id && !!year && inYears(f, year));
    // 같은 기간에 동력별 줄이 있으면(K8 · K8 하이브리드) 연료 칸, 없으면 이름 속 동력 말로 가른다
    const fp = powerOfFuel(car.fuel);
    const want = fp === undefined ? powerOf(`${car.model ?? ""} ${car.srcName ?? ""}`) : fp;
    const ys = xs.length > 1 ? xs.filter((f) => (f.power ?? null) === want) : xs;
    return ys.length === 1 ? ys[0].id : null;
  };
  const done = (m: ModelRow, by: "gen" | "saved" | "year" | "only"): CarMatch => ({ modelId: m.id, flId: pickFl(m), by });
  if (gens.length === 1) return done(gens[0], "only");
  const code = gens.filter((g) => g.gen && words.includes(norm(g.gen)));
  if (code.length === 1) return done(code[0], "gen");
  const saved = norm(car.generation);
  const sv = saved ? gens.filter((g) => norm(g.gen) === saved) : [];
  if (sv.length === 1) return done(sv[0], "saved");
  // 판매 기간이 있으면: 판매 시작 해가 그 세대 안(세대 끝 해보다 앞)인 세대. 끝이 '현재'로 적힌 이름도 있어(쏘나타 뉴 라이즈 17년~현재) 시작 해로 본다
  if (src) {
    const st = gens.filter((g) => (g.yearFrom == null || src.from >= g.yearFrom) && (g.yearTo == null || src.from < g.yearTo));
    if (st.length === 1) return done(st[0], "year");
  }
  // 그래도 못 정하면 가장 많이 겹치는 세대(기간의 반 넘게 겹칠 때만)
  if (src) {
    const to = src.to ?? new Date().getFullYear();
    const span = to - src.from + 1;
    const ov = gens.map((g) => ({ g, n: Math.max(0, Math.min(to, g.yearTo ?? 9999) - Math.max(src.from, g.yearFrom ?? 0) + 1) })).sort((a, b) => b.n - a.n);
    if (ov[0].n * 2 > span && (ov.length < 2 || ov[1].n < ov[0].n)) return done(ov[0].g, "year");
  }
  if (!year) return fail("gen");
  const yh = gens.filter((g) => inYears(g, year));
  if (yh.length === 1) return done(yh[0], "year");
  return fail("gen");
}

/**
 * 차를 차종·부분변경에 짝짓는다. 이름으로 찾은 뒤 동력을 맞춘다(대표 2026-12-20 "시뮬레이션해보고 충분히 검토" → 연료 칸 먼저):
 * 차량 연료가 하이브리드·전기 등인데 찾은 부분변경의 동력이 다르면, 같은 차종에서 그 동력·연식에 맞는 줄이 딱 하나일 때만 그 줄로 옮긴다.
 * 없거나 여럿이면 짐작하지 않고 부분변경을 비운다(차종까지만 잇고 '짝 확인'에서 사람이 고름).
 */
export function matchCar(car: CarText, t: Table): CarMatch {
  const r = matchByName(car, t);
  if (r.modelId === null || !r.flId) return r;
  const want = powerOfFuel(car.fuel);
  if (want === undefined) return r;
  const fl = t.fls.find((f) => f.id === r.flId);
  if ((fl?.power ?? null) === want) return r;
  const year = car.year ?? splitSrcName(car.srcName)?.from ?? null;
  const same = t.fls.filter((f) => f.modelId === r.modelId && (f.power ?? null) === want && !!year && inYears(f, year));
  return { ...r, flId: same.length === 1 ? same[0].id : null };
}

export const MATCH_WHY: Record<Why | "fl", string> = {
  fl: "부분변경을 정할 수 없음(연식·동력에 맞는 줄이 없거나 여럿)",
  empty: "차종 글 없음",
  maker: "표에 없는 제조사",
  none: "표에 없는 차종",
  gen: "세대를 정할 수 없음(연식이 두 세대에 걸치거나 없음)",
  many: "제조사를 알 수 없음(같은 이름이 여러 제조사)",
};

/** 생산 연도·판매 기간 글 */
export const yearsText = (r: { yearFrom: number | null; yearTo: number | null }) => (r.yearFrom || r.yearTo ? `${r.yearFrom ?? ""}~${r.yearTo ?? ""}` : "");
