"use client";
// 화면 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간", "깜빡이면 안 되고 스크롤 위치도 바뀌면 안 됨").
// 한 화면에 서버 통로(/api/live) 하나. 서버가 '바뀐 수리 건'을 알려 주면 그 화면만 조용히 다시 받아(router.refresh)
// 바뀐 칸 글자·색만 바뀐다(페이지를 새로 열지 않으므로 깜빡임·스크롤 이동 없음). 끊기면 브라우저가 저절로 다시 잇고 놓친 것만 받는다.
// 끊긴 동안이나 실시간을 끈 회사는 예비 확인 간격(설정 › 앱 설정)마다 새로 읽는다.
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";

type Msg = { ro: string[] } | { reset: true };
type Conn = "on" | "off";

let es: EventSource | null = null;
const fns = new Set<(m: Msg) => void>();
const conns = new Set<(c: Conn) => void>();
let conn: Conn = "off";
const setConn = (c: Conn) => {
  conn = c;
  conns.forEach((f) => f(c));
};

function open() {
  if (es || typeof EventSource === "undefined") return;
  es = new EventSource("/api/live");
  es.onopen = () => setConn("on");
  es.onerror = () => setConn("off"); // 브라우저가 retry(2초) 뒤 저절로 다시 잇는다
  const fire = (m: Msg) => fns.forEach((f) => f(m));
  es.addEventListener("work", (ev) => {
    try {
      fire(JSON.parse((ev as MessageEvent).data) as Msg);
    } catch {}
  });
  es.addEventListener("reset", () => fire({ reset: true }));
}
function close() {
  if (fns.size || !es) return;
  es.close();
  es = null;
  setConn("off");
}

/** 서버 알림 받기. on=false 면 잇지 않는다 */
export function useLive(fn: (m: Msg) => void, on = true): Conn {
  const ref = useRef(fn);
  ref.current = fn;
  const [c, setC] = useState<Conn>(conn);
  useEffect(() => {
    if (!on) return;
    const f = (m: Msg) => ref.current(m);
    fns.add(f);
    conns.add(setC);
    open();
    setC(conn);
    return () => {
      fns.delete(f);
      conns.delete(setC);
      close();
    };
  }, [on]);
  return on ? c : "off";
}

/**
 * 알림이 오면 이 화면을 조용히 다시 받는다. paused(창이 열려 있음 등) 동안 온 알림은 풀릴 때 한 번에.
 * 화면이 가려져 있으면 보일 때 한 번에. 끊겼거나 실시간을 껐으면 backupSec 마다.
 */
export function useLiveRefresh({ on, backupSec, paused = false }: { on: boolean; backupSec: number; paused?: boolean }): Conn {
  const router = useRouter();
  const due = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const run = () => {
    if (pausedRef.current || document.visibilityState !== "visible") {
      due.current = true;
      return;
    }
    due.current = false;
    if (timer.current) return;
    // 몰려 온 알림은 한 번만(30ms)
    timer.current = setTimeout(() => {
      timer.current = null;
      startTransition(() => router.refresh());
    }, 30);
  };
  const c = useLive(() => run(), on);
  // 풀리거나 다시 보이면 밀린 것 한 번
  useEffect(() => {
    if (!paused && due.current) run();
    const vis = () => document.visibilityState === "visible" && due.current && run();
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);
  // 예비: 끊겼거나 꺼져 있으면 간격마다
  useEffect(() => {
    if (c === "on") return;
    const i = setInterval(() => run(), Math.max(10, backupSec) * 1000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, backupSec]);
  return c;
}

/** 작업 공정 화면 제목 아래 표시: ● 실시간 / ○ 끊김(예비 간격) */
export function LiveRefresh({ on, backupSec }: { on: boolean; backupSec: number }) {
  const c = useLiveRefresh({ on, backupSec });
  const label = backupSec < 60 ? `${backupSec}초` : `${backupSec / 60}분`;
  return c === "on" ? (
    <span className="text-xs text-[var(--ok)]" title="다른 기기에서 바꾼 것이 바로 보입니다">· ● 실시간</span>
  ) : (
    <span className="text-xs text-[var(--muted)]" title={on ? "서버와 연결이 끊겨 다시 잇는 중입니다" : "설정 › 앱 설정에서 실시간 반영을 껐습니다"}>
      · ○ {on ? "끊김" : "실시간 끔"} · {label}마다 새로 봄
    </span>
  );
}
