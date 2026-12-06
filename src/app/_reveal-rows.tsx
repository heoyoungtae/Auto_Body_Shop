"use client";
// 더하기 칸은 늘 빈 칸 하나만(대표 2026-12-06 "더하기 칸은 항상 한 칸만 더 나오게").
// 채운 줄 + 빈 줄 하나를 보여 주고, 마지막 빈 줄에 무엇이든 적거나 고르면 다음 빈 줄 하나가 생긴다(최대 children 수).
// 숨긴 줄은 그리지 않으므로 서버에는 빈 값으로 가지 않는다(서버는 빈 줄을 원래 버린다).
import { Children, useRef, useState, type ReactNode } from "react";

export function RevealRows({ filled, children, className }: { filled: number; children: ReactNode; className?: string }) {
  const rows = Children.toArray(children);
  const [shown, setShown] = useState(Math.min(rows.length, Math.max(0, filled) + 1));
  const box = useRef<HTMLDivElement>(null);
  const grow = () => {
    if (shown >= rows.length) return;
    const last = box.current?.querySelector(`[data-reveal-row="${shown - 1}"]`);
    const els = last ? Array.from(last.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input:not([type=hidden]), select, textarea")) : [];
    if (els.some((e) => (e instanceof HTMLInputElement && (e.type === "checkbox" || e.type === "radio") ? e.checked : e.value.trim() !== ""))) setShown(shown + 1);
  };
  return (
    <div ref={box} className={className} onInput={grow} onChange={grow}>
      {rows.slice(0, shown).map((r, i) => (
        <div key={i} data-reveal-row={i}>
          {r}
        </div>
      ))}
    </div>
  );
}
