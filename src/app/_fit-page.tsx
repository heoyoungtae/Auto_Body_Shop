"use client";
// 한 장에 맞춰 인쇄(대표 2026-12-04 "견적서가 두 장으로 나오면 안 된다"): 내용 높이를 재어
// A4 한 쪽(여백 12mm, globals.css @page)보다 길면 인쇄할 때만 전체를 비율대로 줄인다(zoom).
// 화면 모양은 그대로. 너무 길어 MIN 보다 더 줄여야 하면 MIN 에서 멈추고 다음 쪽으로 넘어간다.
// 그럴 만큼 긴 서식은 미리 쪽으로 나눈다(splitPages): 쪽마다 같은 양식 머리와 '1/2쪽' 표시(대표 2026-12-04).
import { useEffect, useRef } from "react";

const MM = 96 / 25.4;
/** 인쇄 가능한 높이(A4 297 − 위아래 여백 12mm×2)에서 조금 남긴 값(px) */
const AVAIL = (297 - 24) * MM * 0.97;
const MIN = 0.55;

export function FitPage({ children, pad = 32, className = "", group }: { children: React.ReactNode; className?: string; /** 같은 서식의 여러 쪽: 모든 쪽을 가장 많이 줄인 쪽 비율로 맞춰 글씨 크기를 같게(대표 2026-12-04) */ group?: string; /** 화면에서만 있는 위아래 안쪽 여백(px, 인쇄 때는 없음) */ pad?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const own = (x: HTMLElement) => {
      const h = x.scrollHeight - pad;
      return h > AVAIL ? Math.max(MIN, Math.floor((AVAIL / h) * 100) / 100) : 1;
    };
    const fit = () => {
      const all = group ? [...document.querySelectorAll<HTMLElement>(`.fit-page[data-fit-group="${CSS.escape(group)}"]`)] : [el];
      const f = Math.min(...all.map(own));
      for (const x of all) x.style.setProperty("--fit", String(f));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("beforeprint", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("beforeprint", fit);
    };
  }, [pad, group]);
  return (
    <div ref={ref} className={`fit-page ${className}`} data-fit-group={group}>
      {children}
    </div>
  );
}

