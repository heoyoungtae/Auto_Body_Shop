// ☆ 자주 쓰는 메뉴 차례(대표 2026-12-05 "즐겨찾기 메뉴를 사용 빈도순으로", '진행하라').
// - 계정별로 메뉴를 열 때마다 '열어 본 횟수'와 '요즘 점수'를 더한다. 요즘 점수는 정한 날 수마다 절반으로 줄어
//   예전에 많이 쓰던 메뉴가 계속 위에 남지 않는다(회사 설정 › 앱 설정, 처음 값 14일).
// - 차례: 📌 고정한 메뉴가 먼저(내가 정한 차례), 그다음 빈도순(요즘 점수 큰 것부터) 또는 내가 정한 차례.
// - 빈도순·내가 정한 차례의 회사 처음 값은 설정 › 앱 설정(회사 전체), 각자 바꾸는 것은 앱 설정 › 내 설정.
// 이 파일은 화면(브라우저)에서도 쓰는 값·계산만 둔다. 저장은 menu-fav.ts.

export const MENU_FAV_MAX = 8;
/** 횟수를 기억하는 메뉴 수(넘으면 요즘 점수 낮은 것부터 지움) */
export const MENU_USE_MAX = 120;

export const MENU_ORDERS = { freq: "많이 쓰는 차례(빈도순)", manual: "내가 정한 차례" } as const;
export type MenuOrder = keyof typeof MENU_ORDERS;
/** 요즘 점수가 절반으로 줄어드는 날 수. 0 = 줄이지 않음(처음부터 센 횟수 그대로) */
export const MENU_HALF_DAYS = [0, 7, 14, 30, 60] as const;
export const halfLabel = (d: number) => (d ? `${d}일마다 절반` : "줄이지 않음(모두 센 횟수)");

export type MenuRules = { order: MenuOrder; halfDays: number };
export const DEFAULT_MENU: MenuRules = { order: "freq", halfDays: 14 };

export function normMenuRules(v: unknown): MenuRules {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    order: o.order === "manual" ? "manual" : o.order === "freq" ? "freq" : DEFAULT_MENU.order,
    halfDays: MENU_HALF_DAYS.includes(Number(o.halfDays) as 14) && o.halfDays !== "" && o.halfDays != null ? Number(o.halfDays) : DEFAULT_MENU.halfDays,
  };
}

/** 내 ☆ 메뉴: 주소(내가 정한 차례)·📌 고정·내 차례 방식(null = 회사 처음 값) */
export type MenuFav = { hrefs: string[]; pins: string[]; order: MenuOrder | null };
export const EMPTY_FAV: MenuFav = { hrefs: [], pins: [], order: null };

const isHref = (h: unknown): h is string => typeof h === "string" && h.startsWith("/") && !h.startsWith("//") && h.length <= 300;

/** 앱 안 화면 주소만, 겹치지 않게, 최대 8개(마지막에 고른 것이 남음) */
/** 합쳐져 없어진 메뉴 주소 → 지금 메뉴(대표 2026-12-11 작업 보드·작업장 태블릿 → 작업 공정) */
export const MOVED_MENU: Record<string, string> = { "/work/board": "/work", "/work/tablet": "/work" };

export function normMenuFav(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [];
  const out: string[] = [];
  for (const h0 of list) {
    const h = typeof h0 === "string" ? (MOVED_MENU[h0] ?? h0) : h0;
    if (isHref(h) && !out.includes(h)) out.push(h);
  }
  return out.slice(-MENU_FAV_MAX);
}

/** 저장 값 다듬기. 예전 모양(주소 배열만)도 받는다 */
export function normFavPrefs(v: unknown): MenuFav {
  const o = (Array.isArray(v) ? { hrefs: v } : v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const hrefs = normMenuFav(o.hrefs);
  const pins = normMenuFav(o.pins).filter((h) => hrefs.includes(h));
  return { hrefs, pins, order: o.order === "freq" || o.order === "manual" ? o.order : null };
}

/** 메뉴 하나의 기록: 열어 본 횟수(n)·요즘 점수(s, at 시각 기준)·마지막 연 때(at) */
export type MenuUseOne = { n: number; s: number; at: string };
export type MenuUse = Record<string, MenuUseOne>;

export function normMenuUse(v: unknown): MenuUse {
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const out: MenuUse = {};
  for (const [h, x] of Object.entries(o)) {
    if (!isHref(h) || !x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const n = Math.max(0, Math.floor(Number(r.n) || 0));
    const s = Math.max(0, Number(r.s) || 0);
    const at = typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) ? r.at : null;
    if (n && at) out[h] = { n, s, at };
  }
  return out;
}

const DAY = 24 * 3600 * 1000;

/** 지금 시각의 요즘 점수(halfDays 마다 절반). 0 이면 열어 본 횟수 그대로 */
export function scoreNow(u: MenuUseOne | undefined, now: Date, halfDays: number): number {
  if (!u) return 0;
  if (!halfDays) return u.n;
  const days = Math.max(0, (now.getTime() - Date.parse(u.at)) / DAY);
  return u.s * 0.5 ** (days / halfDays);
}

/** 메뉴를 한 번 열었다: 횟수 +1, 요즘 점수 = 줄어든 점수 + 1. 너무 많으면 점수 낮은 것부터 지움 */
export function bumpMenuUse(uses: MenuUse, href: string, now: Date, halfDays: number): MenuUse {
  if (!isHref(href)) return uses;
  const cur = uses[href];
  const s = (cur ? (halfDays ? scoreNow(cur, now, halfDays) : cur.s) : 0) + 1;
  const next: MenuUse = { ...uses, [href]: { n: (cur?.n ?? 0) + 1, s: Math.round(s * 1000) / 1000, at: now.toISOString() } };
  const keys = Object.keys(next);
  if (keys.length <= MENU_USE_MAX) return next;
  const keep = keys.sort((a, b) => scoreNow(next[b], now, halfDays || 14) - scoreNow(next[a], now, halfDays || 14)).slice(0, MENU_USE_MAX);
  return Object.fromEntries(keep.map((k) => [k, next[k]]));
}

/** 이 사람에게 쓰는 차례 방식: 내 설정 > 회사 처음 값 */
export const effectiveOrder = (fav: MenuFav, rules: MenuRules): MenuOrder => fav.order ?? rules.order;

/**
 * ☆ 메뉴를 보일 차례. 📌 고정이 먼저(내가 정한 차례), 그다음
 * 빈도순 = 요즘 점수 큰 것부터(같으면 열어 본 횟수, 그래도 같으면 내가 정한 차례), 내가 정한 차례 = 저장한 차례 그대로.
 */
export function sortMenuFav(fav: MenuFav, uses: MenuUse, rules: MenuRules, now: Date): string[] {
  const pinned = fav.hrefs.filter((h) => fav.pins.includes(h));
  const rest = fav.hrefs.filter((h) => !fav.pins.includes(h));
  if (effectiveOrder(fav, rules) === "freq") {
    const idx = new Map(rest.map((h, i) => [h, i]));
    rest.sort((a, b) => scoreNow(uses[b], now, rules.halfDays) - scoreNow(uses[a], now, rules.halfDays) || (uses[b]?.n ?? 0) - (uses[a]?.n ?? 0) || idx.get(a)! - idx.get(b)!);
  }
  return [...pinned, ...rest];
}

/**
 * 보이는 차례에서 i 번째를 한 칸 위(-1)·아래(+1)로. 📌 고정과 고정 아닌 것 사이는 넘지 않고,
 * 빈도순일 때는 📌 고정끼리만 옮긴다. 옮길 수 없으면 null. 돌려주는 값은 새로 저장할 주소 차례.
 */
export function moveMenuFav(shown: string[], fav: MenuFav, order: MenuOrder, i: number, dir: -1 | 1): string[] | null {
  const j = i + dir;
  if (i < 0 || j < 0 || i >= shown.length || j >= shown.length) return null;
  const pa = fav.pins.includes(shown[i]);
  if (pa !== fav.pins.includes(shown[j])) return null;
  if (!pa && order === "freq") return null;
  const next = shown.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
