"use client";
// 작업 보드 찾기 칸(대표 2026-12-07): 치는 대로 바로 거른다. 작업자·차량번호·부위(파츠)·작업 이름 어디든.
// 줄 숨기기·칸 강조·격줄 색 다시 칠하기만 하므로 서버를 다시 부르지 않는다. 30초 저절로 새로 봄 뒤에도 다시 적용하고, 칸을 누른 뒤에도 이 탭에서는 찾는 말을 기억한다.
import { useCallback, useEffect, useRef, useState } from "react";
import { findInCar, findWords } from "@/modules/repair/board-find";

const KEY = "work-board:find";

export function BoardFind({ target, suggest }: { target: string; suggest: string[] }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const qRef = useRef("");
  const apply = useCallback(() => {
    const root = document.getElementById(target);
    if (!root) return;
    const words = findWords(qRef.current);
    let n = 0;
    root.querySelectorAll<HTMLElement>("tr[data-car]").forEach((tr) => {
      const chips = [...tr.querySelectorAll<HTMLElement>("[data-chip]")];
      const r = findInCar(words, tr.dataset.car ?? "", chips.map((c) => c.dataset.chip ?? ""));
      if (tr.hidden !== !r.show) tr.hidden = !r.show;
      if (r.show) {
        // 격줄 색(대표 12-07 "차량별 격줄 색상도 유지"): 보이는 차만 세어 번갈아 칠한다
        const odd = n % 2 ? "1" : "0";
        if (tr.dataset.odd !== odd) tr.dataset.odd = odd;
        n++;
      }
      chips.forEach((c, i) => {
        const v = r.hits ? (r.hits[i] ? "1" : "0") : null;
        if (v === null) {
          if (c.hasAttribute("data-hit")) c.removeAttribute("data-hit");
        } else if (c.getAttribute("data-hit") !== v) c.setAttribute("data-hit", v);
      });
    });
    const none = root.querySelector<HTMLElement>("[data-find-none]");
    if (none) none.hidden = !(words.length && n === 0);
    setShown(words.length ? n : null);
  }, [target]);
  useEffect(() => {
    const saved = sessionStorage.getItem(KEY) ?? "";
    qRef.current = saved;
    setQ(saved);
    apply();
    const root = document.getElementById(target);
    if (!root) return;
    // 저절로 새로 봄·칸 누름으로 표가 다시 그려지면 다시 거른다(우리가 바꾼 hidden·data-hit 는 보지 않음)
    const mo = new MutationObserver((ms) => {
      if (ms.some((m) => m.type === "childList" || (m.attributeName !== "hidden" && m.attributeName !== "data-hit"))) apply();
    });
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-car", "data-chip", "data-odd"] });
    return () => mo.disconnect();
  }, [apply, target]);
  const change = (v: string) => {
    setQ(v);
    qRef.current = v;
    if (v.trim()) sessionStorage.setItem(KEY, v);
    else sessionStorage.removeItem(KEY);
    apply();
  };
  return (
    <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)]">
      <input
        type="search"
        list={`${target}-find`}
        value={q}
        onChange={(e) => change(e.target.value)}
        placeholder="작업자·차량번호·부위"
        aria-label="작업 보드 찾기: 작업자·차량번호·부위"
        title="치는 대로 바로 거릅니다. 작업자 이름·차량번호·부위(파츠)·작업 이름 어디든 찾고, 맞는 칸은 노란 테두리로 강조합니다. 띄어 쓰면 낱말마다 모두 맞는 차만(예: 7452 김은주)"
        className="h-9 w-52 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]"
      />
      <datalist id={`${target}-find`}>
        {suggest.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {shown !== null && <span>{shown}대</span>}
    </span>
  );
}
