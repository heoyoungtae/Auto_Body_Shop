"use client";
// 인쇄 미리보기(대표 2026-12-04 "인쇄 창 화면 넓게, 미리보기 캡처하는데 글씨가 작다", "한 화면에 한 페이지를 가득 채우라",
// "아래쪽 단추들도 위로 한 줄로"): 크롬 인쇄 창 크기는 앱이 바꿀 수 없어서, 인쇄 단추를 누르면 먼저 이 미리보기가
// 메뉴·머리줄 없이 화면 전체로 뜬다. 맨 위 한 줄(← 제목 · 배율 · 쪽 · ? · 인쇄), 그 아래 A4 한 쪽이 화면을 꽉 채운다.
// 화면에서만 키우고(zoom) 인쇄에는 영향이 없다. 고른 배율은 이 기기에 기억한다.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const KEY = "preview-zoom2";
const MM = 96 / 25.4;
const SHEET_W = 210 * MM; // A4 종이 폭
const SHEET_H = 297 * MM; // A4 종이 높이. 기본은 이 한 장이 화면 높이를 꽉 채운다
const GAP = 6 * MM; // 두 쪽 나란히 볼 때 사이
const STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function PreviewZoom({ children, title, back, notice }: { children: React.ReactNode; title: string; back: string; notice?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"page" | "fit" | number>("page");
  const [fitZ, setFitZ] = useState(1);
  const [pageZ, setPageZ] = useState(1);
  const [twoZ, setTwoZ] = useState(0); // 두 쪽이 화면 높이를 거의 다 채우며 나란히 들어가면 그 배율, 아니면 0
  useEffect(() => {
    try {
      const v = localStorage.getItem(KEY);
      if (v === "fit") setMode("fit");
      else if (v && v !== "page" && Number(v) > 0) setMode(Number(v));
    } catch {}
  }, []);
  // 미리보기가 떠 있는 동안 뒤 화면은 스크롤하지 않는다
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const calc = () => {
      const w = Math.max(0.3, Math.min(3, (el.clientWidth - 8) / SHEET_W));
      const h = Math.max(0.3, (el.clientHeight - 8) / SHEET_H);
      setFitZ(w);
      setPageZ(Math.min(w, h));
      // 폭이 넉넉하면(사이드 메뉴를 접은 넓은 화면 등) 두 쪽을 나란히(대표 2026-12-04). 한 쪽 볼 때보다 85% 넘게 클 때만
      const w2 = (el.clientWidth - 8) / (2 * SHEET_W + GAP);
      setTwoZ(Math.min(w2, h) >= Math.min(w, h) * 0.85 ? Math.min(w2, h) : 0);
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [pages, setPages] = useState(1);
  const two = mode === "page" && pages > 1 && twoZ > 0;
  const z = mode === "page" ? (two ? twoZ : pageZ) : mode === "fit" ? fitZ : mode;
  const pick = (m: "page" | "fit" | number) => {
    setMode(m);
    try {
      localStorage.setItem(KEY, String(m));
    } catch {}
  };
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? STEPS.find((s) => s > z + 0.01) : [...STEPS].reverse().find((s) => s < z - 0.01);
    if (next) pick(next);
  };
  // 여러 쪽이면 화면에는 한 쪽씩, 쪽 단추로 넘긴다(대표 2026-12-04). 인쇄는 모든 쪽
  const inner = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  // 두 쪽 볼 때는 고른 쪽과 그다음 쪽(마지막 쪽이면 앞 쪽과 함께)
  const first = two ? Math.min(cur, pages - 2) : cur;
  const shown = (i: number) => i === first || (two && i === first + 1);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const kids = [...el.children] as HTMLElement[];
    setPages(kids.length);
    kids.forEach((k, i) => {
      if (kids.length > 1 && !shown(i)) k.setAttribute("data-pv-off", "");
      else k.removeAttribute("data-pv-off");
    });
    box.current?.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, two, pages]);
  const btn = "h-8 shrink-0 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-sm hover:bg-[var(--surface-2)]";
  const on = "border-[var(--accent)] font-semibold text-[var(--accent)]";
  return (
    // data-lock-wait: 미리보기를 띄워 둔 동안은 자리 비우기 잠금을 미룬다(_lock.tsx)
    <div className="pv-overlay" data-lock-wait="">
      <div className="no-print flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-sm whitespace-nowrap">
        <Link href={back} className={`${btn} inline-flex w-8 items-center justify-center px-0`} aria-label="돌아가기" title="돌아가기">
          ←
        </Link>
        <h1 className="mr-2 max-w-[40vw] shrink truncate text-base font-bold" title={title}>
          {title}
        </h1>
        <button type="button" className={`${btn} ${mode === "page" ? on : ""}`} onClick={() => pick("page")}>
          한 쪽 전체
        </button>
        <button type="button" className={`${btn} ${mode === "fit" ? on : ""}`} onClick={() => pick("fit")}>
          화면 폭
        </button>
        <button type="button" className={btn} onClick={() => step(-1)} aria-label="작게">
          −
        </button>
        <span className="w-11 shrink-0 text-center tabular-nums">{Math.round(z * 100)}%</span>
        <button type="button" className={btn} onClick={() => step(1)} aria-label="크게">
          +
        </button>
        <button type="button" className={`${btn} ${mode === 1 ? on : ""}`} onClick={() => pick(1)}>
          실제 크기
        </button>
        {pages > 1 && (
          <>
            <span className="ml-2 shrink-0 text-[var(--muted)]">쪽</span>
            {Array.from({ length: pages }, (_, i) => (
              <button key={i} type="button" className={`${btn} min-w-8 ${shown(i) ? on : ""}`} onClick={() => setCur(i)} aria-current={shown(i) ? "page" : undefined}>
                {i + 1}
              </button>
            ))}
          </>
        )}
        <button type="button" className={`${btn} ml-1 w-8 rounded-full px-0`} onClick={() => setHelp((h) => !h)} aria-expanded={help} aria-label="미리보기 도움말">
          ?
        </button>
        <button type="button" className="ml-auto h-8 shrink-0 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:opacity-90" onClick={() => window.print()}>
          인쇄
        </button>
      </div>
      {(help || notice) && (
        <div className="no-print shrink-0 space-y-1 px-2 pt-1.5 text-xs">
          {help && (
            <p className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-[var(--muted)]">
              인쇄 미리보기입니다. 화면에서만 커지고 인쇄 크기는 그대로입니다. 기본은 한 쪽이 화면을 꽉 채우고, 글씨를 더 크게 보려면 &lsquo;화면 폭&rsquo;이나 +를 누릅니다. 여러 쪽이면 쪽 단추로 넘겨 보고, 화면 폭이 넉넉하면 두 쪽이 나란히 보입니다(인쇄는 모든 쪽). 확인·캡처한 뒤 오른쪽 위 &lsquo;인쇄&rsquo;를 누르세요. ←는 앞 화면으로 돌아갑니다.
            </p>
          )}
          {notice}
        </div>
      )}
      <div ref={box} className="pv-scroll">
        <div ref={inner} className={`preview-zoom mx-auto ${two ? "pv-two" : ""}`} style={{ "--pv": z } as React.CSSProperties}>
          {children}
        </div>
      </div>
    </div>
  );
}
