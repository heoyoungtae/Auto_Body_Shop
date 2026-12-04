"use client";
// 종이 양식(거래명세서·청구서 등) 미리 보기를 화면 폭에 맞춰 저절로 키우고 줄인다(대표 2026-12-05 "화면에 꽉 채우게 자동 조정").
// 종이 크기(mm)는 그대로 두고 CSS zoom 으로만 보이는 크기를 바꾼다. 인쇄할 때는 늘 원래 크기(globals.css [data-fit-paper]).
import { useLayoutEffect, useRef, type ReactNode } from "react";

export function FitPaper({ children, max = 2.5 }: { children: ReactNode; /** 가장 크게 키우는 배수 */ max?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const paper = el?.firstElementChild as HTMLElement | null;
    if (!el || !paper) return;
    const fit = () => {
      paper.style.zoom = "1";
      const natural = paper.offsetWidth;
      const room = el.clientWidth;
      if (!natural || !room) return;
      const z = Math.min(max, Math.max(0.3, room / natural));
      paper.style.zoom = String(Math.round(z * 1000) / 1000);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [max]);
  return (
    <div ref={box} data-fit-paper className="w-full">
      {children}
    </div>
  );
}
