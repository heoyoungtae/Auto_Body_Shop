"use client";
// 법령 한 개 화면 찾기 칸(대표 2026-12-24 "여기에도 찾기 칸"): 치는 대로 이 화면의 조문(제목·본문·그 조를 쓰는 앱 글)과 별표·서식 줄을 거른다.
// 띄어 쓰면 낱말마다 모두 맞는 것만. 서버에 다시 묻지 않는다.
import { useEffect, useState } from "react";

const norm = (s: string) => s.toLowerCase().replace(/[\s·ㆍ]/g, "");

export function ArtFind() {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    const words = q.split(/\s+/).map(norm).filter(Boolean);
    let n = 0;
    document.querySelectorAll<HTMLElement>("[data-art]").forEach((el) => {
      const t = norm(el.textContent ?? "");
      const ok = words.every((w) => t.includes(w));
      el.hidden = !ok;
      if (ok) n++;
    });
    document.querySelectorAll<HTMLElement>("[data-art-none]").forEach((el) => (el.hidden = !(words.length && n === 0)));
    setShown(words.length ? n : null);
  }, [q]);
  return (
    <span className="inline-flex items-center gap-2 text-xs text-[var(--muted)]">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="조문·앱 글·서식 찾기"
        aria-label="이 법령에서 찾기"
        title="치는 대로 이 화면의 조문 제목·본문, 그 조를 쓰는 앱 글, 별표·서식 제목을 거릅니다. 띄어 쓰면 낱말마다 모두 맞는 것만"
        className="h-8 w-64 max-w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]"
      />
      {shown !== null && <span>{shown}개</span>}
    </span>
  );
}
