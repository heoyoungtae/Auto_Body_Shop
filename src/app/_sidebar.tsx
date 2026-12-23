"use client";
// 왼쪽 메뉴. 넓은 화면에서는 늘 보이고, 태블릿·휴대폰에서는 ☰ 단추로 열고 닫는다.
// 맨 위에 메뉴 찾기 칸(_menu-search-box.tsx)이 있고, 메뉴를 내려도 그 자리에 고정된다. 묶음은 기본으로 접혀 있다. 지금 화면이 든 묶음만 저절로 펼친다. 펼친 묶음과 '개발 예정 보기'는 이 기기에 기억한다.
import { useMenuCounts } from "./_menu-count";
import { useBackClose } from "./_back-close";
import Link from "@/app/_link";
import { usePathname, useSearchParams } from "next/navigation";
import { recordMenuOpen, setMenuFav } from "./_menu-fav-action";
import { EMPTY_FAV, MENU_FAV_MAX, sortMenuFav, type MenuFav, type MenuRules, type MenuUse } from "@/modules/platform/menu-fav-rules";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Role } from "@/modules/auth/roles";
import { can } from "@/modules/auth/permissions";
import { linkHidden } from "@/modules/platform/features-link";
import { COLLAPSE_COOKIE, MENU, TOP, type MenuItem } from "./_menu";
import { MenuSearch, rememberRecent } from "./_menu-search-box";
import { pickActive } from "./_menu-active";

/** 경로(_crumbs.tsx)에 화면이 알려 주는 것: 화면 제목과, 메뉴와 이 화면 사이 단계(예: 설비 이름) */
export type PageCrumbs = { path: string; title: string; crumbs?: { label: string; href: string }[] };

type Nav = {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** PC 사이드 메뉴 접음(로고 왼쪽 단추, 대표 지시 2026-12-03). 이 기기 쿠키에 기억 */
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  /** 직원 화면인지(손님 '내 차 수첩'에는 경로를 두지 않는다) */
  roles: Role[];
  hidden: string[];
  page: PageCrumbs | null;
  setPage: (p: PageCrumbs | null) => void;
};
const NavCtx = createContext<Nav>({
  open: false,
  setOpen: () => {},
  collapsed: false,
  setCollapsed: () => {},
  roles: [],
  hidden: [],
  page: null,
  setPage: () => {},
});
export const useNav = () => useContext(NavCtx);

export function NavProvider({ children, collapsed: start = false, roles = [], hidden = [] }: { children: ReactNode; collapsed?: boolean; roles?: Role[]; hidden?: string[] }) {
  const [open, setOpen] = useState(false);
  const [collapsed, setC] = useState(start);
  const [page, setPage] = useState<PageCrumbs | null>(null);
  const setCollapsed = useCallback((v: boolean) => {
    setC(v);
    document.cookie = `${COLLAPSE_COOKIE}=${v ? 1 : 0}; path=/; max-age=31536000; samesite=lax`;
  }, []);
  return (
    <NavCtx.Provider value={{ open, setOpen, collapsed, setCollapsed, roles, hidden, page, setPage }}>{children}</NavCtx.Provider>
  );
}

/** 로고 왼쪽 메뉴 접기·보이기 단추(PC). 태블릿·휴대폰은 ☰ 단추(MenuButton) */
export function SidebarToggle() {
  const { collapsed, setCollapsed } = useContext(NavCtx);
  return (
    <button
      type="button"
      onClick={() => setCollapsed(!collapsed)}
      aria-expanded={!collapsed}
      aria-controls="side-menu"
      aria-label={collapsed ? "메뉴 보이기" : "메뉴 접기"}
      title={collapsed ? "메뉴 보이기" : "메뉴 접기(본문을 넓게)"}
      className="hidden size-11 items-center justify-center rounded-md hover:bg-[var(--surface-2)] lg:inline-flex"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d={collapsed ? "M9 4v16M13 10l2 2-2 2" : "M9 4v16M15 10l-2 2 2 2"} />
      </svg>
    </button>
  );
}

/** 이 사람에게 보이는 메뉴인가(권한·역할·꺼 둔 기능). 사이드 메뉴·경로가 같이 쓴다 */
export function menuAllowed(roles: Role[], hidden: string[]) {
  return (i: MenuItem) =>
    !(!!i.href && linkHidden(i.href, hidden)) &&
    (!i.roles || i.roles.some((r) => roles.includes(r))) &&
    (!i.perm || i.perm.some((k) => can({ roles }, k)));
}

export function MenuButton() {
  const { open, setOpen } = useContext(NavCtx);
  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-controls="side-menu"
      aria-label="메뉴 열기"
      className="inline-flex size-11 items-center justify-center rounded-md text-xl hover:bg-[var(--surface-2)] lg:hidden"
    >
      ☰
    </button>
  );
}

const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
};
const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* 저장 못 해도 동작에는 지장 없음 */
  }
};

/** 지금 화면에 맞는 메뉴: 경로가 가장 길게 겹치고, ?f= 같은 조건까지 맞는 것 하나(_menu-active.ts) */
const HREFS = [...TOP, ...MENU.flatMap((g) => g.items)]
  .map((i) => i.href)
  .filter((h): h is string => !!h);
const HAS_FUTURE = MENU.some((g) => g.items.some((i) => !i.href));
const activeHref = (path: string, search: string) => pickActive(HREFS, path, search);
// 바로가기(also)가 아닌 원래 자리 묶음을 펼친다
const groupOf = (h: string | undefined) =>
  h ? MENU.find((g) => g.items.some((i) => i.href === h && !i.also))?.id : undefined;
/** 메뉴에 없는 묶음 첫 화면(설정 첫 화면 /settings 등): 그 주소 아래 메뉴가 가장 많은 묶음을 펼친다(대표 2026-12-13 "사이드 메뉴로") */
const groupUnder = (path: string) => {
  let best: string | undefined;
  let top = 0;
  for (const g of MENU) {
    const n = g.items.filter((i) => !i.also && i.href?.startsWith(path + "/")).length;
    if (n > top) {
      top = n;
      best = g.id;
    }
  }
  return best;
};
/** 예전에 이 기기에만 두던 ☆ 메뉴(계정으로 옮기면 지운다) */
const FAV_OLD_KEY = "menu:fav";

export function Sidebar({
  roles,
  unread,
  hidden = [],
  counts = {},
  savedFav = null,
  menuUse = {},
  menuRules,
}: {
  roles: Role[];
  unread: number;
  hidden?: string[];
  counts?: Record<string, number | "!">;
  /** 내 계정에 저장한 ☆ 메뉴. 저장한 적 없으면 null */
  savedFav?: MenuFav | null;
  /** 메뉴 열어 본 횟수(☆ 빈도순 차례) */
  menuUse?: MenuUse;
  /** 회사 처음 차례·요즘 점수 줄이기(설정 › 앱 설정) */
  menuRules: MenuRules;
}) {
  // 목록 화면이 떠 있으면 그 화면이 보인 건수를 메뉴 숫자로(대표 2026-12-16)
  const shown = useMenuCounts(counts);
  const path = usePathname();
  // ?f=warranty 같은 조건도 봐야 '보증 수리'와 '만족도·불만'을 가른다
  const search = useSearchParams().toString();
  const current = activeHref(path, search);
  const { open, setOpen, collapsed } = useContext(NavCtx);
  const [opened, setOpened] = useState<string[]>([]);
  const [future, setFuture] = useState(true);
  // ★ 자주 쓰는 메뉴(대표 결정 2026-11-23): 메뉴 옆 ☆ 를 눌러 고른다.
  // 내 계정(서버)에 기억해 어느 PC·휴대폰에서도 같다(대표 2026-12-05). 예전 이 기기 값(localStorage)은 처음 한 번 옮긴다
  const [favP, setFavP] = useState<MenuFav>(savedFav ?? EMPTY_FAV);
  const fav = favP.hrefs;
  const savedKey = savedFav ? JSON.stringify(savedFav) : null;
  useEffect(() => {
    if (savedKey) setFavP(JSON.parse(savedKey) as MenuFav);
  }, [savedKey]);
  // 메뉴 열어 본 횟수(대표 2026-12-05 '빈도순'). 열 때마다 서버가 더한 값을 돌려준다
  const [uses, setUses] = useState<MenuUse>(menuUse);
  const usesKey = JSON.stringify(menuUse);
  useEffect(() => setUses(JSON.parse(usesKey) as MenuUse), [usesKey]);
  useEffect(() => {
    setOpened(load("menu:open", []));
    setFuture(load("menu:future", true));
    const local = load<string[]>(FAV_OLD_KEY, []);
    if (savedFav === null && Array.isArray(local) && local.length) {
      setFavP({ ...EMPTY_FAV, hrefs: local });
      setMenuFav(local)
        .then((v) => {
          setFavP(v);
          localStorage.removeItem(FAV_OLD_KEY);
        })
        .catch(() => {
          /* 못 옮기면 다음에 다시 */
        });
    } else if (savedFav !== null && local.length) {
      // 이미 계정에 있으면 이 기기 예전 값은 치운다
      try {
        localStorage.removeItem(FAV_OLD_KEY);
      } catch {
        /* 그대로 */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 한 번만 옮긴다
  }, []);
  const toggleFav = (href: string) => {
    const before = favP;
    const next = fav.includes(href) ? fav.filter((h) => h !== href) : [...fav, href].slice(-MENU_FAV_MAX);
    setFavP({ ...favP, hrefs: next, pins: favP.pins.filter((h) => next.includes(h)) });
    setMenuFav(next)
      .then(setFavP)
      .catch(() => setFavP(before));
  };
  // ☆ 메뉴 보일 차례: 📌 고정 먼저, 그다음 빈도순(요즘 점수) 또는 내가 정한 차례
  const favShown = useMemo(() => sortMenuFav(favP, uses, menuRules, new Date()), [favP, uses, menuRules]);
  // 메뉴를 열면 내 계정 횟수 +1. 같은 메뉴를 1분 안에 다시 열면(새로 고침 등) 세지 않는다
  useEffect(() => {
    if (!current) return;
    try {
      const last = JSON.parse(sessionStorage.getItem("menu:use-last") ?? "null") as { h: string; t: number } | null;
      if (last && last.h === current && Date.now() - last.t < 60_000) return;
      sessionStorage.setItem("menu:use-last", JSON.stringify({ h: current, t: Date.now() }));
    } catch {
      /* 못 적어도 센다 */
    }
    recordMenuOpen(current)
      .then((u) => u && setUses(u))
      .catch(() => {
        /* 못 세도 메뉴는 그대로 */
      });
  }, [current]);
  useEffect(() => setOpen(false), [path, setOpen]);
  useBackClose(open, () => setOpen(false)); // 휴대폰 뒤로 단추 = 메뉴 서랍 닫기
  // 메뉴 찾기 칸의 '최근에 연 메뉴'
  useEffect(() => rememberRecent(current), [current]);
  const wake = useCallback(() => setOpen(true), [setOpen]);
  // 지금 화면이 든 묶음은 펼친다(저장하지 않음 — 다른 화면으로 가면 원래대로)
  const [here, setHere] = useState<string | undefined>(() => groupOf(current) ?? (current ? undefined : groupUnder(path)));
  // 메뉴를 골라 화면이 바뀌면 지금 화면의 묶음만 펼치고 나머지는 접는다(대표 지시 2026-11-12).
  // 손으로 펼친 묶음은 다음에 화면이 바뀔 때까지만 펼쳐 둔다.
  const first = useRef(true);
  useEffect(() => {
    setHere(groupOf(current) ?? (current ? undefined : groupUnder(path)));
    if (first.current) {
      first.current = false;
      return;
    }
    setOpened([]);
    save("menu:open", []);
  }, [current]);
  // 지금 화면의 메뉴가 메뉴 아래로 밀려 안 보이면 보이는 곳까지 메뉴를 내린다(대표 결정 2026-11-23)
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      // 설정 첫 화면처럼 메뉴에 딱 맞는 줄이 없으면 펼친 묶음 제목을 보이게 한다(대표 2026-12-12 "사이드 메뉴로")
      const el = navRef.current?.querySelector<HTMLElement>("[data-menu] [aria-current=page]")
        ?? (here ? navRef.current?.querySelector<HTMLElement>(`[data-group="${here}"]`) : null);
      if (!el) return;
      // 위에 붙은 찾기 칸·★자주 쓰는 메뉴에 가리지 않게 가운데로. scrollIntoView 는 화면 본문까지 같이 내려
      // 탭을 누를 때마다 본문이 몇십 px 씩 내려간 채로 열렸다(2026-12-02 대표 질문) → 메뉴 상자만 움직인다
      let box: HTMLElement | null = el.parentElement;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      if (!box || box === document.scrollingElement || box === document.body) return;
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top >= b.top + 48 && r.bottom <= b.bottom - 8) return; // 이미 보이면 그대로
      // 묶음은 제목이 위에 붙은 머리줄·찾기 칸 바로 아래에 오게, 메뉴 줄은 가운데로
      if (el.dataset.group) {
        let cover = 0;
        for (const c of Array.from(box.querySelectorAll<HTMLElement>(".sticky")))
          if (!c.closest("[data-menu]")) cover = Math.max(cover, c.getBoundingClientRect().bottom - b.top);
        box.scrollTop += r.top - b.top - cover - 4;
      } else box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    }, 50);
    return () => clearTimeout(t);
  }, [current, here]);
  // 설정 › 간소화 '안 쓰는 기능 끄기'로 숨긴 메뉴는 메뉴·메뉴 찾기에서 뺀다. 그 아래 화면(새로 쓰기 등)도 함께
  const switchedOff = (i: MenuItem) => !!i.href && linkHidden(i.href, hidden);
  const allowed = menuAllowed(roles, hidden);
  const visible = (i: MenuItem) => allowed(i) && (future || i.href);
  const isOpen = (id: string) => opened.includes(id) || here === id;
  const toggle = (id: string) => {
    if (isOpen(id)) {
      if (here === id) setHere(undefined);
      const next = opened.filter((x) => x !== id);
      setOpened(next);
      save("menu:open", next);
    } else {
      const next = [...opened, id];
      setOpened(next);
      save("menu:open", next);
    }
  };
  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}
      <nav
        ref={navRef}
        id="side-menu"
        aria-label="메뉴"
        className={`fixed inset-y-0 left-0 z-30 w-64 shrink-0 overflow-y-auto overflow-x-hidden border-r border-[var(--line)] bg-[var(--surface)] pb-6 transition-transform lg:sticky lg:top-14 lg:z-0 lg:h-[calc(100vh-3.5rem)] lg:translate-x-0 ${collapsed ? "lg:hidden" : ""} ${open ? "translate-x-0 shadow-[var(--shadow-lg)]" : "-translate-x-full"}`}
      >
        <div className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[var(--line)] bg-[var(--surface)] px-3 lg:hidden">
          <span className="font-semibold">메뉴</span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="메뉴 닫기"
            className="inline-flex size-10 items-center justify-center rounded-md text-lg hover:bg-[var(--surface-2)]"
          >
            ×
          </button>
        </div>
        {/* ★ 자주 쓰는 메뉴는 사이드 메뉴에 따로 두지 않고, 찾기 칸을 누르면 최근에 연 메뉴 위에 나온다(대표 지시 2026-11-23) */}
        <MenuSearch allowed={allowed} switchedOff={switchedOff} future={future} onWake={wake} fav={favShown} pinned={favP.pins}>
        <ul className="space-y-0.5 px-2 pt-2 pb-1" data-menu>
          {TOP.filter(allowed).map((i) => (
            <li key={i.label}>
              {/* 사이드 메뉴는 미리 불러오지 않는다(대표 2026-12-03 '사업장 PC 요청 폭주'): 화면을 열거나 새로 받을 때마다 보이는 메뉴 수십 개를 서버에 미리 물어 요청이 몇 배로 늘었다 */}
              <Link
                href={i.href!}
                prefetch={false}
                aria-current={current === i.href ? "page" : undefined}
                className="flex min-h-10 items-center rounded-md px-3 text-sm font-semibold hover:bg-[var(--surface-2)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:text-[var(--accent)] pointer-fine:lg:min-h-8"
              >
                {i.label}
              </Link>
            </li>
          ))}
        </ul>
        {MENU.map((g) => {
          const items = g.items.filter(visible);
          if (!items.length) return null;
          const shut = !isOpen(g.id);
          return (
            <div key={g.id} className="border-t border-[var(--line)] px-2 py-1.5 first-of-type:border-t-0 pointer-fine:lg:py-0.5" data-menu data-group={g.id}>
              {/* 묶음 이름: 굵은 글씨·펼침 표시로 메뉴와 구분한다. 아래 메뉴는 들여 쓰고 왼쪽 선으로 묶는다 */}
              <button
                type="button"
                onClick={() => toggle(g.id)}
                aria-expanded={!shut}
                className={`flex min-h-10 w-full items-center justify-between rounded-md px-2 text-sm font-bold hover:bg-[var(--surface-2)] pointer-fine:lg:min-h-8 ${!shut ? "text-[var(--fg)]" : "text-[var(--fg)]/80"}`}
              >
                {g.label}
                <span aria-hidden className={`text-xs text-[var(--muted)] transition-transform ${shut ? "" : "rotate-90"}`}>▶</span>
              </button>
              {!shut && (
                <ul className="mt-0.5 mb-1 ml-3 space-y-0.5 border-l-2 border-[var(--line)] pl-2">
                  {items.map((i) => (
                    <li key={i.label} className="group">
                      {/* 소제목: 진한 굵은 글씨+옅은 회색 띠+위 여백으로 메뉴와 구분한다(대표 결정 2026-11-25, 1안) */}
                      {i.section && (
                        <p className="mt-3 mb-1 -ml-2.5 rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-[12.5px] font-extrabold tracking-wide text-[var(--fg)] group-first:mt-1">{i.section}</p>
                      )}
                      {i.href ? (
                        <div className="flex items-center">
                        <Link
                          href={i.href}
                          prefetch={false}
                          aria-current={
                            current === i.href ? "page" : undefined
                          }
                          className="flex min-h-9 flex-1 items-center justify-between rounded-md px-2.5 text-sm text-[var(--fg)]/85 hover:bg-[var(--surface-2)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--accent)] pointer-fine:lg:min-h-8"
                          title={i.also ? "업무 흐름에 맞춰 여기에도 둔 바로가기입니다" : undefined}
                        >
                          {i.label}
                          {i.href === "/notifications" && unread > 0 && (
                            <span className="rounded-full bg-[var(--danger)] px-1.5 text-xs text-white">
                              {unread}
                            </span>
                          )}
                          {/* 메뉴 옆 숫자(테크베이 상품화 접수 감시 등). 0이면 숨김, '!'는 로그인 끊김 */}
                          {shown[i.href] != null && (
                            <span
                              className="rounded-full bg-[var(--danger)] px-1.5 text-xs text-white"
                              title={shown[i.href] === "!" ? "로그인이 끊겨 감시하지 못합니다" : "입고를 기다리는 건수(놓친 건 포함)"}
                            >
                              {shown[i.href]}
                            </span>
                          )}
                        </Link>
                        {!i.also && <FavStar on={fav.includes(i.href)} onClick={() => toggleFav(i.href!)} label={i.label} />}
                        </div>
                      ) : (
                        <span
                          title={`${i.std ?? ""} · ${i.phase} 개발 예정`}
                          className="flex min-h-10 items-center justify-between rounded-md px-3 text-sm text-[var(--muted)] opacity-70"
                        >
                          {i.label}
                          <span className="rounded bg-[var(--surface-2)] px-1.5 text-[10px]">
                            {i.phase}
                          </span>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        </MenuSearch>
        {/* 개발 예정 메뉴가 하나라도 있을 때만 보인다(지금은 모든 메뉴가 열려 있어 숨김) */}
        {HAS_FUTURE && (
        <label className="mx-4 mt-4 flex min-h-10 cursor-pointer items-center gap-2 text-xs text-[var(--muted)]">
          <input
            type="checkbox"
            data-assist="preview"
            checked={future}
            onChange={(e) => {
              setFuture(e.target.checked);
              save("menu:future", e.target.checked);
            }}
            className="size-4"
          />
          개발 예정 메뉴도 보기
        </label>
        )}
      </nav>
    </>
  );
}

/** 메뉴 옆 ☆/★: 마우스를 올리거나 고른 것만 보인다 */
function FavStar({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={on ? `${label} 자주 쓰는 메뉴에서 빼기` : `${label} 자주 쓰는 메뉴에 넣기`}
      title={on ? "자주 쓰는 메뉴에서 빼기" : "자주 쓰는 메뉴에 넣기"}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md text-sm hover:bg-[var(--surface-2)] ${on ? "text-[var(--warn)]" : "text-[var(--muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-60"}`}
    >
      {on ? "★" : "☆"}
    </button>
  );
}
