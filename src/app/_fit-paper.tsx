"use client";
// 종이 양식(거래명세서·청구서 등) 미리 보기 크기 맞춤(대표 2026-12-05 "화면에 꽉 채우게 자동 조정", "화면 폭 맞춤과 1페이지 맞춤 버튼").
// 종이 크기(mm)는 그대로 두고 CSS zoom 으로만 보이는 크기를 바꾼다. 인쇄할 때는 늘 원래 크기(globals.css [data-fit-paper]).
// - 폭 맞춤: 종이 폭을 화면 폭에 맞춘다(넘치면 줄이고 남으면 키움).
// - 한 장 맞춤: 한 쪽이 화면 높이·폭 안에 다 들어가게.
// 고른 것은 이 기기에 기억하고, 한 화면의 여러 쪽이 같이 바뀐다.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Mode = "width" | "page";
const KEY = "fit-paper";
const EVT = "fit-paper-mode";
const readMode = (): Mode => {
  try {
    return localStorage.getItem(KEY) === "page" ? "page" : "width";
  } catch {
    return "width";
  }
};

function useMode() {
  const [mode, setMode] = useState<Mode>("width");
  useEffect(() => {
    setMode(readMode());
    const on = () => setMode(readMode());
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  return mode;
}

/** 종이 위 한 줄: 폭 맞춤 · 한 장 맞춤(첫 쪽 위에 한 번) */
/** left: 종이 위 한 줄 왼쪽에 함께 둘 글(대표 2026-12-05 "아이콘 한 줄 더 위로": 고침본·준 날 줄과 같은 줄) */
export function FitPaperBar({ left }: { left?: ReactNode } = {}) {
  const mode = useMode();
  const pick = (m: Mode) => {
    try {
      localStorage.setItem(KEY, m);
    } catch {}
    window.dispatchEvent(new Event(EVT));
  };
  // 아이콘 단추(대표 2026-12-05 "아이콘으로 가운데"): 폭 = 좌우 화살표, 한 장 = 종이 한 장
  const btn = (m: Mode, label: string, icon: ReactNode) => (
    <button
      type="button"
      onClick={() => pick(m)}
      aria-pressed={mode === m}
      aria-label={label}
      title={label}
      className={`inline-flex size-9 items-center justify-center rounded-md border ${mode === m ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--line-strong)] bg-[var(--surface)] text-[var(--fg)]"}`}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {icon}
      </svg>
    </button>
  );
  return (
    <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 print:hidden">
      <div className="min-w-0 text-sm">{left}</div>
      <div className="flex gap-1.5">
      {btn("width", "화면 폭 맞춤", <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />)}
      {btn("page", "한 장 맞춤", <><rect x="6" y="3" width="12" height="18" rx="1.5" /><path d="M9 8h6M9 12h6M9 16h4" /></>)}
      </div>
    </div>
  );
}

// 한 화면의 여러 쪽은 모두 같은 배율(대표 2026-12-07 거래명세서 2쪽: 1쪽은 작게, 2쪽은 화면 폭 가득 크게 보임).
// 쪽마다 높이가 달라(줄 글이 길면 높아짐) 한 장 맞춤 배율이 쪽마다 달랐다 → 쪽마다 원하는 배율을 재고 가장 작은 값을 모든 쪽에 쓴다.
type Sheet = { box: HTMLDivElement; max: number; mode: Mode };
const sheets = new Set<Sheet>();
/** 이 쪽 하나만 보면 맞는 배율. 먼저 모든 쪽을 zoom 1 로 되돌린 뒤 부른다(재기만 함) */
function want({ box, max, mode }: Sheet) {
  const paper = box.firstElementChild as HTMLElement | null;
  if (!paper) return null;
  const w = paper.offsetWidth;
  const h = paper.offsetHeight;
  const room = box.clientWidth;
  if (!w || !room) return null;
  let z = Math.min(max, room / w);
  // 한 장 맞춤: 화면에서 종이 위쪽이 놓이는 곳부터 화면 아래까지(머리줄 아래로 스크롤해도 한 장이 다 보이게, 위 여백 80px)
  if (mode === "page") z = Math.min(room / w, (window.innerHeight - 80) / h);
  return Math.max(0.3, z);
}
// 대표 2026-12-20 "임시 청구서 보기 누르면 잠시 먹통": 쪽이 많은 청구서(한 달 치)에서 쪽마다 붙을 때·글꼴이 들어올 때마다
// 모든 쪽을 하나씩 'zoom 1 → 크기 재기'로 다시 재서, 큰 표의 화면 배치를 (쪽 수)² 번 다시 했다.
// → 한꺼번에 붙는 쪽들은 모두 붙은 뒤 한 번만 재고(화면에 그리기 전이라 깜빡임 없음), 그 안에서도 모두 되돌리기 → 모두 재기 → 모두 바꾸기 순서로(배치 계산 한 번).
let queued = false;
function fitAll() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    fitNow();
  });
}
function fitNow() {
  const list = [...sheets].filter((s) => s.box.isConnected);
  const papers = list.map((s) => s.box.firstElementChild as HTMLElement | null);
  const before = papers.map((p) => p?.style.zoom ?? "");
  papers.forEach((p) => {
    if (p) p.style.zoom = "1";
  });
  const zs = list.map(want);
  const ok = zs.filter((z): z is number => z != null);
  const z = ok.length ? String(Math.round(Math.min(...ok) * 1000) / 1000) : null;
  papers.forEach((p, i) => {
    if (p) p.style.zoom = z != null && zs[i] != null ? z : before[i];
  });
}

export function FitPaper({ children, max = 2.5 }: { children: ReactNode; /** 폭 맞춤 때 가장 크게 키우는 배수 */ max?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const mode = useMode();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const me: Sheet = { box: el, max, mode };
    sheets.add(me);
    fitAll();
    let last = el.clientWidth;
    // 폭이 바뀔 때만 다시 잰다(배율을 바꿔 높이가 바뀌는 것으로 다시 불리지 않게)
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== last) {
        last = el.clientWidth;
        fitAll();
      }
    });
    ro.observe(el);
    window.addEventListener("resize", fitAll);
    // 글꼴이 늦게 들어오면 높이가 바뀐다
    void document.fonts?.ready.then(fitAll);
    return () => {
      sheets.delete(me);
      ro.disconnect();
      window.removeEventListener("resize", fitAll);
      fitAll();
    };
  }, [max, mode]);
  return (
    // 폭은 바깥 칸이 정한다(inline-size contain): 키운 종이가 바깥 칸을 넓혀 다시 커지는 되먹임(화면 밖으로 넘침)을 막는다
    <div ref={box} data-fit-paper className="w-full min-w-0 [contain:inline-size]">
      {children}
    </div>
  );
}

/**
 * A4 종이 한 쪽(여백 12mm 그림 포함, globals.css .sheet-paper)을 화면 폭·한 장에 맞춰 보인다.
 * 견적서·정비명세서·손상 부위도 인쇄 화면이 거래명세서 화면처럼(대표 2026-12-05) 메뉴가 보이는 보통 화면에서 쓴다.
 * 첫 쪽 위에는 FitPaperBar 를 한 번 놓는다. 인쇄 때는 틀 없이 흐름대로.
 */
export function PaperPage({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return (
    <div className={first ? "" : "mt-6 print:mt-0"}>
      <FitPaper max={1.6}>
        <div className="sheet-paper mx-auto">{children}</div>
      </FitPaper>
    </div>
  );
}
