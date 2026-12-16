"use client";
// 불러온 주문의 상품화 앱 상태 갱신(대표 2026-12-04): 화면에 들어오면 한 번 읽고, ↻ 를 누르면 다시 읽는다. 읽기만 한다
// 'HH:MM 갱신' = 상품화 앱을 마지막으로 읽은 시각(접수 목록 listAt·불러온 주문 상태 중 늦은 것). 화면이 다시 그려질 때마다 맞춘다(대표 2026-12-16)
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshStatesAction } from "./actions";

const hm = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

export function RefreshStates({ last, listAt = null }: { last: string | null; listAt?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(later(last, listAt));
  // 실시간 반영으로 다시 그려지면 새로 읽은 시각을 받는다
  useEffect(() => {
    setAt((a) => later(a, later(last, listAt)));
  }, [last, listAt]);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const run = useCallback(async (force = false) => {
    setBusy(true);
    try {
      const r = await refreshStatesAction(force);
      setFailed(!r);
      if (r) {
        setAt((a) => later(a, r.at));
        // 바뀐 것이 있거나 ↻ 를 눌렀을 때만 화면을 다시 그린다(다시 그릴 때마다 상품화 앱을 읽지 않게)
        if (r.changed || force) router.refresh();
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [router]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);
  return (
    <span className="inline-flex items-center gap-1 text-xs font-normal text-[var(--muted)]">
      <span title="상품화 앱을 마지막으로 읽은 시각(접수 목록·불러온 주문 상태)">{busy ? "상품화 앱 읽는 중…" : failed ? "상품화 앱 못 읽음" : at ? `${hm(at)} 갱신` : ""}</span>
      <button
        type="button"
        onClick={() => void run(true)}
        disabled={busy}
        aria-label="상품화 앱에서 다시 읽기"
        title="상품화 앱에서 다시 읽기"
        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--line)] text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={busy ? "animate-spin" : ""} aria-hidden>
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
      </button>
    </span>
  );
}
