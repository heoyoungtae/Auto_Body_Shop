"use client";
// 테크베이 탭 건수(대표 요청 2026-12-03): 화면에 머무는 동안 1분마다 새로 읽는다. 읽기만 한다
import { useEffect, useState } from "react";
import { waitingCountAction } from "./actions";

type W = { total: number; fresh: number; notStarted: number; missed: number } | null;

export function WaitingCount({ initial }: { initial: W }) {
  const [w, setW] = useState<W>(initial);
  const [at, setAt] = useState<string>("");
  useEffect(() => {
    const t = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await waitingCountAction();
        if (r) {
          setW(r);
          setAt(new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }));
        }
      } catch {}
    }, 60_000);
    return () => clearInterval(t);
  }, []);
  if (!w) return null;
  const tone = (warn: boolean) => `inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${warn ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`;
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      {/* 대표 2026-12-03: '읽어 올 수 있는 2건 · 테크베이 상품화접수 1건 · 입고완료 1건'. 입고완료(놓친 건)는 있을 때만 */}
      <span className={tone(w.fresh + w.missed > 0)}>{w.fresh + w.missed ? `읽어 올 수 있는 ${w.fresh + w.missed}건` : "새로 읽어 올 것 없음"}</span>
      {w.notStarted > 0 && <span className={tone(true)}>불러왔지만 입고 전 {w.notStarted}건</span>}
      <span className="text-xs text-[var(--muted)]">
        테크베이 상품화접수 {w.fresh}건{w.missed ? ` · 입고완료 ${w.missed}건(상품화 앱에서 먼저)` : ""} · 1분마다 새로 봄{at ? `(${at})` : ""}
      </span>
    </span>
  );
}
