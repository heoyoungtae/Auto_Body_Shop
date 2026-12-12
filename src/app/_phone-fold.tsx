"use client";
// 휴대폰에서만 긴 설명을 접어 두는 상자(대표 2026-12-12 "휴대폰 화면 촘촘히"). PC·태블릿은 지금처럼 늘 펼쳐 보인다.
// 휴대폰 = 폭 640px 아래(globals.css '휴대폰 촘촘하게'와 같은 기준). 앱 설정 › 화면 모양 '넉넉'이면 접지 않는다.
import { useSyncExternalStore, type ReactNode } from "react";

const Q = "(max-width: 639px)";
function subscribe(cb: () => void) {
  const m = window.matchMedia(Q);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
const phoneNow = () => window.matchMedia(Q).matches && document.documentElement.dataset.density !== "roomy";

export function PhoneFold({ summary = "자세히", children }: { summary?: ReactNode; children: ReactNode }) {
  const phone = useSyncExternalStore(subscribe, phoneNow, () => false);
  if (!phone) return <>{children}</>;
  return (
    <details className="group/pf">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-[var(--accent)] [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block transition-transform group-open/pf:rotate-90">▸</span>
        {summary}
      </summary>
      <div className="mt-1">{children}</div>
    </details>
  );
}
