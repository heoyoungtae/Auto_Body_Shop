"use client";
// 경로(대표 지시 2026-12-03): 홈 › 묶음 ▾ › 메뉴 ▾ › (문서·이름) › 지금 화면.
// PC 는 머리줄 로고 오른쪽, 태블릿·휴대폰은 화면 제목 바로 위 작은 한 줄(PageTitle).
// 단계 이름을 누르면 그 화면으로, ▾ 를 누르면 같은 단계의 다른 화면을 골라 간다(권한 없는·꺼 둔 메뉴는 빠짐).
// 메뉴 단계는 그 목록에서 마지막으로 보던 기간·탭(?p=week 등)을 기억해 그대로 연다.
// 화면에 흩어져 있던 '← 목록' 돌아가기 단추는 이 경로가 대신한다.
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MENU, TOP, type MenuGroup, type MenuItem } from "./_menu";
import { pickActive } from "./_menu-active";
import { menuAllowed, useNav } from "./_sidebar";

const ALL = [...TOP, ...MENU.flatMap((g) => g.items)];
const HREFS = ALL.map((i) => i.href).filter((h): h is string => !!h);

const ss = () => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};
const Q_KEY = (href: string) => `crumb:q:${href}`;
const T_KEY = (path: string) => `crumb:t:${path}`;

type Step = { label: string; href?: string; menu?: { items: { label: string; href: string; on?: boolean }[]; tip: string } };

function useSteps(): Step[] | null {
  const path = usePathname();
  const search = useSearchParams().toString();
  const { roles, hidden, page: page0 } = useNav();
  const [, bump] = useState(0);
  // 서버가 그린 것과 처음 화면이 같아야 한다(hydration). 기억해 둔 조건·제목·화면이 알려 준 단계는 붙은 뒤에 쓴다
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const page = mounted ? page0 : null;
  const store = () => (mounted ? ss() : null);
  const current = pickActive(HREFS, path, search);
  const menuPath = current?.split("?")[0];

  // 목록 화면이면 지금 조건(기간·탭)을 기억해 둔다
  useEffect(() => {
    if (current && path === menuPath) ss()?.setItem(Q_KEY(current), search);
  }, [current, path, menuPath, search]);
  // 화면 제목을 기억해 둔다(아래 화면의 경로에 중간 단계로 쓴다)
  useEffect(() => {
    if (page?.path === path && page.title) {
      ss()?.setItem(T_KEY(path), page.title);
      bump((n) => n + 1);
    }
  }, [page, path]);

  if (!roles.length) return null;
  const allowed = menuAllowed(roles, hidden);
  const linkOf = (i: MenuItem) => {
    const saved = store()?.getItem(Q_KEY(i.href!));
    return saved != null && saved !== "" ? `${i.href!.split("?")[0]}?${saved}` : i.href!;
  };
  const steps: Step[] = [];
  const home: Step = { label: "홈", href: "/home" };
  if (path === "/home") return [{ label: "홈" }];
  steps.push(home);

  const top0 = TOP.find((i) => i.href === current);
  const item0 = top0 ?? ALL.find((i) => i.href === current && !i.also) ?? ALL.find((i) => i.href === current);
  // 권한 없는 메뉴 아래 화면(예: 직원이 보는 자기 임금명세서)이면 묶음·메뉴 단계는 빼고 화면이 알려 준 단계만
  const ok = !!item0 && allowed(item0);
  const top = ok ? top0 : undefined;
  const item = ok ? item0 : undefined;
  const group: MenuGroup | undefined = top || !item ? undefined : MENU.find((g) => g.items.some((i) => i.href === current && !i.also)) ?? MENU.find((g) => g.items.some((i) => i.href === current));
  if (group) {
    const groups = MENU.map((g) => ({ g, first: g.items.find((i) => i.href && allowed(i)) })).filter((x) => x.first);
    steps.push({
      label: group.label,
      menu: { items: groups.map(({ g, first }) => ({ label: g.label, href: linkOf(first!), on: g.id === group.id })), tip: "묶음을 고르면 그 묶음의 첫 화면으로 갑니다" },
    });
  }
  if (item?.href) {
    const sibs = (group ? group.items : TOP).filter((i) => i.href && allowed(i));
    steps.push({
      label: item.label,
      href: linkOf(item),
      menu: { items: sibs.map((i) => ({ label: i.label, href: linkOf(i), on: i.href === item.href })), tip: "같은 묶음의 다른 화면으로 바로 갑니다" },
    });
  }
  // 메뉴와 지금 화면 사이: 화면이 알려 준 단계, 없으면 이번에 지나온 위 화면(제목을 기억한 것만)
  const mine = page?.path === path ? page : null;
  if (mine?.crumbs) steps.push(...mine.crumbs);
  else if (menuPath && path.startsWith(menuPath + "/")) {
    const segs = path.slice(menuPath.length + 1).split("/");
    for (let k = 1; k < segs.length; k++) {
      const p = `${menuPath}/${segs.slice(0, k).join("/")}`;
      const t = store()?.getItem(T_KEY(p));
      if (t) steps.push({ label: t, href: p });
    }
  }
  const isMenuPage = !!item && path === menuPath;
  if (!isMenuPage && mine?.title) steps.push({ label: mine.title });
  // 마지막 단계는 지금 화면: 링크 대신 굵게
  const last = steps[steps.length - 1];
  if (isMenuPage && last.label === item!.label) last.href = undefined;
  return steps;
}

/** 경로. inline 이면 화면 제목 위 작은 한 줄(태블릿·휴대폰) */
export function Crumbs({ inline = false, className = "" }: { inline?: boolean; className?: string }) {
  const steps = useSteps();
  const path = usePathname();
  const [drop, setDrop] = useState<number | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => setDrop(null), [path]);
  useEffect(() => {
    if (drop == null) return;
    const out = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setDrop(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrop(null);
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out);
      window.removeEventListener("keydown", esc);
    };
  }, [drop]);
  if (!steps || steps.length < 1) return null;
  const text = inline ? "text-[13px]" : "text-sm";
  const pad = inline ? "px-1 min-h-7" : "px-2 min-h-9";
  return (
    <nav ref={box} aria-label="지금 위치" className={`${className} min-w-0 items-center ${text}`} data-crumbs={inline ? "inline" : "head"}>
      <ol className={`flex min-w-0 items-center ${inline ? "flex-wrap gap-y-0.5" : ""}`}>
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          return (
            <li key={i} className={`relative flex min-w-0 items-center ${last ? "shrink" : "shrink-[2]"}`}>
              {i > 0 && <span aria-hidden className="px-0.5 text-xs text-[var(--muted)]">›</span>}
              {s.href && !last ? (
                <Link href={s.href} className={`flex ${pad} min-w-0 items-center rounded-md text-[var(--fg)]/80 hover:bg-[var(--surface-2)] hover:text-[var(--fg)]`}>
                  <span className="truncate">{s.label}</span>
                </Link>
              ) : s.menu && !s.href ? (
                <button
                  type="button"
                  onClick={() => setDrop(drop === i ? null : i)}
                  aria-expanded={drop === i}
                  className={`flex ${pad} min-w-0 items-center gap-1 rounded-md text-[var(--fg)]/80 hover:bg-[var(--surface-2)] hover:text-[var(--fg)] ${drop === i ? "bg-[var(--surface-2)]" : ""} ${last ? "font-bold text-[var(--fg)]" : ""}`}
                >
                  <span className="truncate">{s.label}</span>
                  <span aria-hidden className="text-[10px] text-[var(--muted)]">▾</span>
                </button>
              ) : (
                <span aria-current={last ? "page" : undefined} className={`flex ${pad} min-w-0 items-center ${last ? "font-bold" : "text-[var(--fg)]/80"}`}>
                  <span className="truncate">{s.label}</span>
                </span>
              )}
              {s.menu && s.href && (
                <button
                  type="button"
                  onClick={() => setDrop(drop === i ? null : i)}
                  aria-expanded={drop === i}
                  aria-label={`${s.label}과 같은 묶음의 다른 화면 고르기`}
                  title="같은 묶음의 다른 화면"
                  className={`-ml-1 inline-flex ${inline ? "min-h-7 w-5" : "min-h-9 w-6"} shrink-0 items-center justify-center rounded-md text-[10px] text-[var(--muted)] hover:bg-[var(--surface-2)] ${drop === i ? "bg-[var(--surface-2)]" : ""}`}
                >
                  ▾
                </button>
              )}
              {drop === i && s.menu && (
                <div className="absolute top-full left-0 z-50 mt-1 max-h-[70vh] w-max max-w-[18rem] min-w-52 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1 text-sm shadow-[var(--shadow-lg)]">
                  {s.menu.items.map((m) => (
                    <Link
                      key={m.href + m.label}
                      href={m.href}
                      aria-current={m.on ? "page" : undefined}
                      onClick={() => setDrop(null)}
                      className="flex min-h-9 items-center justify-between gap-3 rounded-md px-2.5 hover:bg-[var(--surface-2)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--accent)] pointer-fine:min-h-8"
                    >
                      {m.label}
                      {m.on && <span aria-hidden>✓</span>}
                    </Link>
                  ))}
                  <p className="mt-1 border-t border-[var(--line)] px-2.5 pt-1.5 pb-1 text-xs text-[var(--muted)]">{s.menu.tip}</p>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** 화면 제목(PageTitle) 안에 넣어 경로에 '지금 화면' 이름과 중간 단계를 알려 준다. 제목 글자는 그려진 h1 에서 읽는다 */
export function CrumbSet({ crumbs, label }: { crumbs?: { label: string; href: string }[]; label?: string }) {
  const path = usePathname();
  const { setPage } = useNav();
  const ref = useRef<HTMLSpanElement>(null);
  const key = JSON.stringify(crumbs ?? null);
  useEffect(() => {
    const title = label ?? (ref.current?.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim();
    setPage({ path, title, crumbs: crumbs?.length ? crumbs : undefined });
    return () => setPage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- crumbs 는 key 로 비교
  }, [path, key, label, setPage]);
  return <span ref={ref} hidden />;
}
