// 경로 밖 링크로 넘어간 뒤 돌아오기(대표 2026-12-06).
// 수리 건에서 상담 CS-… 처럼 경로에 없는 화면으로 넘어가면 경로를
// '홈 › 수리 업무 › 입고·진단 › 수리 건 RO-… : 상담 CS-…' 처럼 출발 화면 경로 뒤에 ' : ' 로 이어 붙인다.
// 출발 화면 이름을 누르면 보던 탭·스크롤 그대로 돌아간다. 기록은 탭마다 따로(sessionStorage).
// 이 파일은 화면 없이 판단만 한다(시험: tests/unit/trail.test.ts).

/** reset: false 면 이어 붙인 경로 안의 링크(누르면 돌아감), 아니면 누를 때 이어 붙인 경로를 지운다 */
export type CrumbItem = { label: string; href: string; on?: boolean; reset?: boolean };
export type CrumbStep = {
  label: string;
  href?: string;
  menu?: { items: CrumbItem[]; tip: string; head?: string };
  /** ' : ' 로 앞 단계와 잇는다(경로 밖으로 넘어온 화면) */
  join?: boolean;
  /** 출발 화면(누르면 돌아감) */
  origin?: boolean;
  /** 누르면 이어 붙인 경로를 지우는 링크(메뉴 단계) */
  reset?: boolean;
};

export type Spot = { path: string; href: string; scroll?: number };
export type TrailLink = Spot & { label: string };
export type Trail = { origin: Spot & { steps: CrumbStep[] }; links: TrailLink[] };

/** 넘어가기 직전 화면 */
export type Snapshot = Spot & { steps: CrumbStep[]; menu?: string };
/** 넘어온 화면 */
export type Arrival = { path: string; href: string; menu?: string };
/** push=링크·저장 뒤 이동, pop=브라우저 뒤로·앞으로, load=새로고침·처음 열기, reset=메뉴·로고·알림 */
export type How = "push" | "pop" | "load" | "reset";

const under = (path: string, base: string) => path === base || path.startsWith(base + "/");

/** 화면을 옮길 때 이어 붙인 경로를 어떻게 바꿀지. null 이면 이어 붙이지 않음(보통 경로) */
export function nextTrail(trail: Trail | null, prev: Snapshot | null, next: Arrival, how: How): Trail | null {
  if (how === "reset") return null;
  if (trail) {
    // 출발 화면으로 돌아오면 끝
    if (next.path === trail.origin.path) return null;
    // 지나온 화면으로 돌아오면 그 뒤는 잘라 낸다
    const i = trail.links.findIndex((l) => l.path === next.path);
    if (i >= 0) {
      const links = trail.links.slice(0, i + 1);
      links[i] = { ...links[i], href: next.href };
      return { ...trail, links };
    }
    const last = trail.links[trail.links.length - 1];
    // 넘어온 화면 안쪽(고치기 화면 등)은 그대로 이어 간다
    if (last && under(next.path, last.path)) return trail;
    if (how !== "push") return null;
    if (prev && under(next.path, prev.path)) return trail;
    return { ...trail, links: [...trail.links, { path: next.path, href: next.href, label: "" }] };
  }
  if (how !== "push" || !prev) return null;
  // 홈 화면에서 연 것, 같은 화면 안쪽, 같은 메뉴(목록 → 문서)는 원래 경로가 맞다.
  // 주소만 안쪽이고 메뉴가 다르면(청구·수납 /money → 매출처 원장 /money/accounts/…) 경로 밖으로 넘어간 것(대표 2026-12-20 "누르면 경로가 바뀐다")
  if (prev.path === "/home") return null;
  if (under(next.path, prev.path) && (!next.menu || !prev.menu || next.menu === prev.menu)) return null;
  if (next.menu && next.menu === prev.menu) return null;
  return { origin: { path: prev.path, href: prev.href, scroll: prev.scroll, steps: prev.steps }, links: [{ path: next.path, href: next.href, label: "" }] };
}

/** 같은 화면에서 탭·기간(?…)을 바꾸면 돌아갈 주소도 그것으로. 넘어온 화면 이름도 채운다 */
export function touchTrail(trail: Trail, path: string, href: string, title?: string): Trail {
  const links = trail.links.map((l) => (l.path === path ? { ...l, href, label: title || l.label } : l));
  return { ...trail, links };
}

/** 떠나는 화면의 스크롤 위치를 기억(돌아오면 그 자리로) */
export function keepScroll(trail: Trail, path: string, scroll: number): Trail {
  if (trail.origin.path === path) return { ...trail, origin: { ...trail.origin, scroll } };
  return { ...trail, links: trail.links.map((l) => (l.path === path ? { ...l, scroll } : l)) };
}

/** 돌아온 화면의 기억해 둔 스크롤 위치 */
export function scrollOf(trail: Trail | null, path: string): number | undefined {
  if (!trail) return undefined;
  if (trail.origin.path === path) return trail.origin.scroll;
  return trail.links.find((l) => l.path === path)?.scroll;
}

/** 이 경로가 지금 화면에 맞는가(새로고침·다른 탭에서 남은 기록 버리기) */
export function trailFits(trail: Trail | null, path: string): boolean {
  if (!trail || !trail.links.length) return false;
  const last = trail.links[trail.links.length - 1];
  return under(path, last.path);
}

/**
 * 이어 붙인 경로 단계.
 * natural = 이 화면의 원래 메뉴 경로(마지막 칸 ▾ 에 넣는다), title = 지금 화면 이름.
 * 넘어온 화면이 3개 이상이면 가운데를 '…' 로 접는다.
 */
export function trailSteps(trail: Trail, natural: CrumbStep[], path: string, title: string | undefined, fallback = "앞 화면"): CrumbStep[] {
  const out: CrumbStep[] = trail.origin.steps.slice(0, -1).map((s) => ({ ...s, reset: true, menu: s.menu && { ...s.menu, items: s.menu.items.map((m) => ({ ...m, reset: true })) } }));
  const o = trail.origin.steps[trail.origin.steps.length - 1];
  out.push({ label: o?.label ?? fallback, href: trail.origin.href, origin: true });
  const links = trail.links;
  const last = links[links.length - 1];
  const mid = links.slice(0, -1);
  const name = (l: TrailLink) => l.label || fallback;
  if (mid.length >= 2) {
    out.push({ label: "…", join: true, menu: { items: mid.map((l) => ({ label: name(l), href: l.href, reset: false })), tip: "지나온 화면입니다. 누르면 그 화면으로 돌아갑니다" } });
  } else for (const l of mid) out.push({ label: name(l), href: l.href, join: true });
  // 이 화면의 원래 메뉴 경로: 마지막 칸 ▾ 에서 본다(누르면 이어 붙인 경로는 지워짐)
  const items: CrumbItem[] = [];
  const parts: string[] = [];
  for (const s of natural.slice(0, -1)) {
    parts.push(s.label);
    if (s.href && parts.length > 1) items.push({ label: parts.join(" › "), href: s.href, reset: true });
  }
  items.push({ label: `돌아가기: ${o?.label ?? fallback}`, href: trail.origin.href, reset: false });
  const menu = { head: "이 화면의 메뉴 경로", items, tip: "메뉴 경로로 가면 이어 붙인 경로는 지워집니다" };
  if (last.path === path) out.push({ label: title || name(last), join: true, menu });
  else {
    out.push({ label: name(last), href: last.href, join: true });
    out.push({ label: title || fallback, menu });
  }
  return out;
}

/** 휴대폰 한 줄: 출발 화면부터만(메뉴 단계는 뺌) */
export function shortSteps(steps: CrumbStep[]): CrumbStep[] {
  const i = steps.findIndex((s) => s.origin);
  return i > 0 ? steps.slice(i) : steps;
}

// ── 탭별 저장 ──
const KEY = "crumb:trail";
export function loadTrail(store: Storage | null): Trail | null {
  try {
    const v = store?.getItem(KEY);
    if (!v) return null;
    const t = JSON.parse(v) as Trail;
    return t && t.origin && Array.isArray(t.links) ? t : null;
  } catch {
    return null;
  }
}
export function saveTrail(store: Storage | null, t: Trail | null) {
  try {
    if (t) store?.setItem(KEY, JSON.stringify(t));
    else store?.removeItem(KEY);
  } catch {
    /* 저장 못 하면 이어 붙이지 않을 뿐 */
  }
}
