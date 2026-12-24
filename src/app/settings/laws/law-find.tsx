"use client";
// 법령 근거 찾기 칸(대표 2026-12-24 "찾기칸이 있으면 좋겠다"): 치는 대로 두 목록(앱 근거 법령·본문에서 이어진 법령)의 줄을 거른다.
// 띄어쓰기·가운뎃점은 무시하고, 띄어 쓰면 낱말마다 모두 맞는 줄만. 서버를 다시 부르지 않는다.
import { useEffect, useState } from "react";

const norm = (s: string) => s.toLowerCase().replace(/[\s·ㆍ]/g, "");

export function LawFind() {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    const words = q.split(/\s+/).map(norm).filter(Boolean);
    let n = 0;
    document.querySelectorAll<HTMLElement>("[data-law]").forEach((el) => {
      const hay = norm(el.dataset.law ?? "");
      const ok = words.every((w) => hay.includes(w));
      el.hidden = !ok;
      if (ok) n++;
    });
    document.querySelectorAll<HTMLElement>("[data-law-none]").forEach((el) => (el.hidden = !(words.length && n === 0)));
    setShown(words.length ? n : null);
  }, [q]);
  return (
    <span className="inline-flex items-center gap-2 text-xs text-[var(--muted)]">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="법령 이름·줄임말 찾기"
        aria-label="법령 찾기"
        title="치는 대로 바로 거릅니다. 정식 이름·줄임말(예: 기간제법) 어디든, 띄어 쓰면 낱말마다 모두 맞는 법령만"
        className="h-9 w-64 max-w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]"
      />
      {shown !== null && <span>{shown}개</span>}
    </span>
  );
}
