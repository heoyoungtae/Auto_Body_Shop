"use client";
// 화면 실시간 반영(대표 2026-12-12 "30초면 너무 긴 시간", "깜빡이면 안 되고 스크롤 위치도 바뀌면 안 됨").
// 한 화면에 서버 통로(/api/live) 하나. 서버가 '바뀐 수리 건'을 알려 주면 그 화면만 조용히 다시 받아(router.refresh)
// 바뀐 칸 글자·색만 바뀐다(페이지를 새로 열지 않으므로 깜빡임·스크롤 이동 없음). 끊기면 브라우저가 저절로 다시 잇고 놓친 것만 받는다.
// 끊긴 동안이나 실시간을 끈 회사는 예비 확인 간격(설정 › 앱 설정)마다 새로 읽는다.
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { dirtyFields } from "./_leave-guard";
import { appLocked } from "./_lock-state";

export type Msg = { topic: "work"; ro: string[] } | { topic: "data"; t: string[]; ids?: string[] } | { reset: true };
type Conn = "on" | "off";

let es: EventSource | null = null;
/** 스스로 다시 읽는 화면(작업 공정·태블릿·휴대폰)이 떠 있는 수 */
let own = 0;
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
  for (const topic of ["work", "data"] as const)
    es.addEventListener(topic, (ev) => {
      try {
        fire({ topic, ...JSON.parse((ev as MessageEvent).data) } as Msg);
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
    // 잠긴 동안은 다시 받지 않는다(잠금 화면으로 넘어가 보던 화면을 잃음). 풀 때 잠금이 한 번 다시 받는다
    if (pausedRef.current || document.visibilityState !== "visible" || appLocked()) {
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
  // 이 화면은 스스로 다시 읽으므로 앱 전체 반영(LiveAll)은 쉰다. 작업 칸·수리 건 알림에만 반응
  useEffect(() => {
    own++;
    return () => {
      own--;
    };
  }, []);
  const c = useLive((m) => ("reset" in m || m.topic === "work") && run(), on);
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

/** 저장 안 한 양식이 고치는 전표 번호들(양식 숨은 칸 _fresh 의 전표 열쇠 'estimate:<번호>' 등) */
function editingDocIds(): string[] {
  const out: string[] = [];
  document.querySelectorAll<HTMLInputElement>('input[name="_fresh"]').forEach((i) => {
    const doc = i.value.split("|")[4] ?? "";
    out.push(...(doc.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []));
  });
  return out;
}

/**
 * 앱 전체 실시간 반영(대표 2026-12-12 "모든 화면이 이렇게 되어야 하지 않나. 목록이나 입력이나"): 업무 표가 바뀌면 지금 화면을 조용히 다시 받는다.
 * 목록은 바뀐 줄만, 보기 화면은 바뀐 칸만 달라진다(깜빡임·스크롤 이동 없음). 1초에 한 번까지.
 * 고치던 칸이 있으면 다시 읽지 않는다(내가 쓰는 칸을 덮지 않음). 고치는 전표를 남이 바꿨으면 알림 띠만 띄우고, 저장할 때 동시 수정 확인이 겹친 칸을 보여 준다.
 * 같은 화면을 다시 읽을 때마다 무엇이 또 바뀌는 화면이면(1분에 20번 넘게) 잠시 쉬고 예비 간격으로.
 */
export function LiveAll({ on, backupSec }: { on: boolean; backupSec: number }) {
  const router = useRouter();
  const [note, setNote] = useState(false);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const due = useRef(false);
  const hits = useRef<number[]>([]);
  const restUntil = useRef(0);
  const refresh = () => {
    if (own > 0) return;
    // 잠긴 동안은 다시 받지 않는다. 풀 때 잠금이 한 번 다시 받고, 쓰던 칸이 있으면 저장 뒤 받도록 밀어 둔다
    if (appLocked()) {
      if (dirtyFields().length) due.current = true;
      return;
    }
    if (document.visibilityState !== "visible") {
      due.current = true;
      return;
    }
    if (dirtyFields().length) {
      due.current = true;
      return;
    }
    const now = Date.now();
    if (now < restUntil.current) return;
    if (timer.current) return;
    const wait = Math.max(0, last.current + 1000 - now);
    timer.current = setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      due.current = false;
      hits.current = [...hits.current.filter((t) => last.current - t < 60_000), last.current];
      if (hits.current.length > 20) {
        restUntil.current = last.current + 60_000;
        hits.current = [];
      }
      startTransition(() => router.refresh());
    }, wait);
  };
  const c = useLive((m) => {
    if (own > 0) return;
    if (!("reset" in m) && dirtyFields().length) {
      const ids = m.topic === "work" ? m.ro : m.ids;
      const docs = editingDocIds();
      if (docs.length && (!ids || ids.some((x) => docs.includes(x)))) setNote(true);
    }
    refresh();
  }, on);
  // 다시 보이거나(다른 창에서 돌아옴) 저장·되돌림으로 고친 칸이 없어지면 밀린 것 한 번
  useEffect(() => {
    const vis = () => document.visibilityState === "visible" && due.current && refresh();
    document.addEventListener("visibilitychange", vis);
    const i = setInterval(() => due.current && !dirtyFields().length && refresh(), 2000);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      clearInterval(i);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 예비: 끊겼거나 꺼져 있으면 간격마다
  useEffect(() => {
    if (c === "on") return;
    const i = setInterval(() => refresh(), Math.max(10, backupSec) * 1000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, backupSec]);
  if (!note) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-3 z-[90] mx-auto flex w-fit max-w-[95vw] flex-wrap items-center gap-2 rounded-lg border border-[var(--warn)] bg-[var(--surface)] px-3 py-2 text-sm shadow-[var(--shadow-lg)]">
      <span>
        <b>고치는 전표를 다른 기기에서 바꿨습니다.</b> 고치던 칸은 그대로 두었습니다. 저장하면 겹친 칸을 알려 드립니다.
      </span>
      <button type="button" className="min-h-9 rounded-md border border-[var(--line-strong)] px-3" onClick={() => setNote(false)}>
        알겠습니다
      </button>
    </div>
  );
}
