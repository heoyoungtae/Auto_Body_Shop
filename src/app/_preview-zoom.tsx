"use client";
// 인쇄 모양 크게 보기(대표 2026-12-04 "인쇄 창 화면 넓게, 미리보기 캡처하는데 글씨가 작다"):
// 크롬 인쇄 창 크기는 앱이 바꿀 수 없어서, 인쇄 화면에서 서식을 인쇄 모양(한 장 맞춤 비율 포함) 그대로 크게 보여 준다.
// 기본은 한 쪽 전체가 화면에 다 보이게(대표 2026-12-04), 화면 폭에 맞춤·−·+·실제 크기.
// 화면에서만 키우고(zoom) 인쇄에는 영향이 없다. 고른 배율은 이 기기에 기억한다.
import { useEffect, useRef, useState } from "react";

const KEY = "preview-zoom2";
const MM = 96 / 25.4;
const SHEET_W = 186 * MM; // 인쇄 폭(A4 − 여백 12mm×2)
const SHEET_H = (273 + 14) * MM; // 인쇄 높이: 기본은 이 한 쪽이 화면에 다 보이게(대표 2026-12-04)
const STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function PreviewZoom({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"page" | "fit" | number>("page");
  const [fitZ, setFitZ] = useState(1);
  const [pageZ, setPageZ] = useState(1);
  useEffect(() => {
    try {
      const v = localStorage.getItem(KEY);
      if (v === "fit") setMode("fit");
      else if (v && v !== "page" && Number(v) > 0) setMode(Number(v));
    } catch {}
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const calc = () => {
      const w = Math.max(0.3, Math.min(3, (el.clientWidth - 8) / SHEET_W));
      const top = el.getBoundingClientRect().top + window.scrollY;
      const h = Math.max(0.3, (window.innerHeight - Math.min(top, window.innerHeight * 0.4) - 16) / SHEET_H);
      setFitZ(w);
      setPageZ(Math.min(w, h));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    window.addEventListener("resize", calc);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", calc);
    };
  }, []);
  const z = mode === "page" ? pageZ : mode === "fit" ? fitZ : mode;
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
  const [pages, setPages] = useState(1);
  const [cur, setCur] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const kids = [...el.children] as HTMLElement[];
    setPages(kids.length);
    kids.forEach((k, i) => {
      if (kids.length > 1 && i !== cur) k.setAttribute("data-pv-off", "");
      else k.removeAttribute("data-pv-off");
    });
  }, [cur]);
  const btn = "h-8 shrink-0 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-sm hover:bg-[var(--surface-2)]";
  const on = "border-[var(--accent)] font-semibold text-[var(--accent)]";
  return (
    <>
      <div className="no-print relative mb-2 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap text-sm">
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
              <button key={i} type="button" className={`${btn} min-w-8 ${i === cur ? on : ""}`} onClick={() => setCur(i)} aria-current={i === cur ? "page" : undefined}>
                {i + 1}
              </button>
            ))}
          </>
        )}
        <button type="button" className={`${btn} ml-1 w-8 rounded-full px-0`} onClick={() => setHelp((h) => !h)} aria-expanded={help} aria-label="미리보기 도움말">
          ?
        </button>
      </div>
      {help && (
        <p className="no-print mb-2 rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--muted)]">
          인쇄 미리보기입니다. 화면에서만 커지고 인쇄 크기는 그대로입니다. 기본은 한 쪽 전체가 보이고, 글씨를 크게 보려면 &lsquo;화면 폭&rsquo;이나 +를 누릅니다. 여러 쪽이면 쪽 단추로 넘겨 봅니다(인쇄는 모든 쪽). 확인·캡처한 뒤 오른쪽 위 &lsquo;인쇄&rsquo;를 누르세요.
        </p>
      )}
      <div ref={box} className="overflow-x-auto">
        <div ref={inner} className="preview-zoom mx-auto" style={{ "--pv": z } as React.CSSProperties}>
          {children}
        </div>
      </div>
    </>
  );
}
