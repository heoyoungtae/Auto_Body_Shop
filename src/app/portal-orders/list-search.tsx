"use client";
// 불러온 주문 찾기(대표 2026-12-04 "검색 기능 추가"): 번호판·업체·주문·RO·단계 글 어디든, 띄어쓰기 무시. 줄을 숨기기만 한다
import { useState } from "react";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function ListSearch({ target, total }: { target: string; total: number }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(total);
  const apply = (v: string) => {
    setQ(v);
    const k = norm(v);
    let n = 0;
    document.querySelectorAll<HTMLElement>(`#${target} [data-q]`).forEach((el) => {
      const hit = !k || norm(el.dataset.q ?? "").includes(k);
      el.hidden = !hit;
      if (hit) n++;
    });
    setShown(n);
  };
  return (
    <span className="inline-flex items-center gap-1 text-xs font-normal text-[var(--muted)]">
      <input
        type="search"
        value={q}
        onChange={(e) => apply(e.target.value)}
        placeholder="번호판·주문·RO 찾기"
        aria-label="불러온 주문 찾기"
        className="h-7 w-44 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]"
      />
      {q && <span>{shown}건</span>}
    </span>
  );
}
