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
  const btn = "min-h-9 rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-sm hover:bg-[var(--surface-2)]";
  return (
    <>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-[var(--muted)]">화면 크기</span>
        <button type="button" className={`${btn} ${mode === "page" ? "border-[var(--accent)] font-semibold text-[var(--accent)]" : ""}`} onClick={() => pick("page")}>
          한 쪽 전체
        </button>
        <button type="button" className={`${btn} ${mode === "fit" ? "border-[var(--accent)] font-semibold text-[var(--accent)]" : ""}`} onClick={() => pick("fit")}>
          화면 폭에 맞춤
        </button>
        <button type="button" className={btn} onClick={() => step(-1)} aria-label="작게">
          −
        </button>
        <span className="w-12 text-center tabular-nums">{Math.round(z * 100)}%</span>
        <button type="button" className={btn} onClick={() => step(1)} aria-label="크게">
          +
        </button>
        <button type="button" className={btn} onClick={() => pick(1)}>
          실제 크기
        </button>
        <span className="text-xs text-[var(--muted)]">인쇄 미리보기입니다. 화면에서만 커지고 인쇄 크기는 그대로입니다. 확인·캡처한 뒤 위 '인쇄'를 누르세요.</span>
      </div>
      <div ref={box} className="overflow-x-auto">
        <div className="preview-zoom mx-auto" style={{ "--pv": z } as React.CSSProperties}>
          {children}
        </div>
      </div>
    </>
  );
}
