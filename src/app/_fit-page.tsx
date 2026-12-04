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

/**
 * 인쇄 때와 똑같이(폭 186mm/f, zoom f, 안쪽 여백 없음) 잠깐 놓고 실제 높이를 재어, 한 쪽에 들어가는 가장 큰 f 를 찾는다.
 * 차 그림처럼 폭에 따라 커지는 것은 줄여도 같은 크기라 단순 비율로는 모자란다(대표 2026-12-04 꼬리 줄만 2쪽으로 넘어감).
 */
function heightAt(x: HTMLElement, f: number) {
  x.style.zoom = String(f);
  x.style.width = `calc(186mm / ${f})`;
  // 크게 보기(화면 zoom) 안에 있으면 그만큼 나눠 인쇄 크기로 되돌린다
  const outer = (x.parentElement as (HTMLElement & { currentCSSZoom?: number }) | null)?.currentCSSZoom ?? 1;
  return x.getBoundingClientRect().height / outer;
}
function bestFit(x: HTMLElement) {
  x.classList.add("fit-measure");
  try {
    if (heightAt(x, 1) <= AVAIL) return 1;
    if (heightAt(x, MIN) > AVAIL) return MIN;
    let lo = MIN;
    let hi = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if (heightAt(x, mid) <= AVAIL) lo = mid;
      else hi = mid;
    }
    return Math.floor(lo * 100) / 100;
  } finally {
    x.style.zoom = "";
    x.style.width = "";
    x.classList.remove("fit-measure");
  }
}

export function FitPage({ children, className = "", group }: { children: React.ReactNode; className?: string; /** 같은 서식의 여러 쪽: 모든 쪽을 가장 많이 줄인 쪽 비율로 맞춰 글씨 크기를 같게(대표 2026-12-04) */ group?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const all = group ? [...document.querySelectorAll<HTMLElement>(`.fit-page[data-fit-group="${CSS.escape(group)}"]`)] : [el];
      const f = Math.min(...all.map(bestFit));
      for (const x of all) x.style.setProperty("--fit", String(f));
    };
    fit();
    // 글꼴이 늦게 들어오면 높이가 바뀌므로 다시 잰다
    void document.fonts?.ready.then(fit);
    let last = el.offsetWidth;
    // 화면 폭이 바뀔 때만 다시 잰다(재는 동안 바꾸는 크기로 다시 불리지 않게)
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth !== last) {
        last = el.offsetWidth;
        fit();
      }
    });
    ro.observe(el);
    window.addEventListener("beforeprint", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("beforeprint", fit);
    };
  }, [group]);
  return (
    <div ref={ref} className={`fit-page ${className}`} data-fit-group={group}>
      {children}
    </div>
  );
}

