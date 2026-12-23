"use client";
// 서버 연결 끊김 안내(대표 2026-12-22). 열린 화면이 스스로 서버가 답하는지 본다(평소 15초, 한 번 놓치면 5초마다).
// 두 번 잇달아 안 되면 "서버 연결이 끊겼습니다. 복구 중이니 잠시만 기다리십시오." 와 기다린 시간을 띄우고,
// 다시 답하면 화면을 새로 불러온다(대기 서버로 전환됐어도 같은 주소라 그대로 이어 씀). 직원·고객에게는 대기 서버 이야기를 하지 않는다.
// 대표에게만 '대기 서버로 전환' 단추(대기 서버 화면 standby 주소를 엶).
import { useEffect, useRef, useState } from "react";
import { whenUnlocked } from "./_lock-state";

export function ServerDown({ standby }: { standby: string }) {
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const sinceRef = useRef<number | null>(null);
  useEffect(() => {
    let fails = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop = false;
    const probe = async () => {
      if (stop) return;
      if (document.visibilityState === "visible" || sinceRef.current) {
        let ok = false;
        try {
          const ctl = new AbortController();
          const t = setTimeout(() => ctl.abort(), 8000);
          const r = await fetch("/api/health", { cache: "no-store", signal: ctl.signal });
          clearTimeout(t);
          ok = r.ok;
        } catch {
          ok = false;
        }
        if (ok) {
          fails = 0;
          if (sinceRef.current) {
            // 잠긴 동안이면 풀린 뒤에 새로 고친다(잠금 화면으로 넘어가 보던 화면을 잃지 않게)
            whenUnlocked(() => location.reload());
            return;
          }
        } else if (++fails >= 2 && !sinceRef.current) {
          sinceRef.current = Date.now();
          setSince(sinceRef.current);
        }
      }
      timer = setTimeout(probe, fails > 0 || sinceRef.current ? 5000 : 15000);
    };
    timer = setTimeout(probe, 15000);
    const vis = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        void probe();
      }
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return null;
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return (
    <div role="alertdialog" aria-live="assertive" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 text-center shadow-xl">
        <p className="text-lg font-semibold">서버 연결이 끊겼습니다.</p>
        <p className="mt-1">복구 중이니 잠시만 기다리십시오.</p>
        <p className="mt-3 text-[var(--muted)]">
          기다린 시간 <b className="tabular-nums text-[var(--text)]">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</b>
        </p>
        {standby && (
          <a href={standby} target="_blank" rel="noreferrer" className="mt-4 inline-block w-full rounded-md bg-[var(--danger)] px-4 py-2 font-semibold text-white">
            대기 서버로 전환
          </a>
        )}
      </div>
    </div>
  );
}
