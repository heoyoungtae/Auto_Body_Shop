"use client";
// 자리 비우기 잠금(앱 설정 2묶음, 대표 2026-12-04 "자리 비우기 잠금화면", "로그아웃 나오는 곳에 잠금이 같이").
// - 손을 안 대면(설정 › 앱 설정 회사 전체: PC 10분·휴대폰 30분·공용 기기 5분) 잠근다. 계정 메뉴 🔒·Ctrl+Shift+L 로 바로 잠근다.
// - 잠금은 화면 위에 덮개를 씌우는 것이라 쓰던 입력·열린 화면이 그대로 남는다. 서버도 이 세션을 잠가 화면·파일·저장을 막는다.
// - 여러 탭: 손댄 시각을 탭끼리 나눠(localStorage) 한 탭만 쓰고 있어도 잠기지 않고, 잠그면 모든 탭이 같이 잠긴다.
// - 공용 기기로 표시한 기기는 잠그는 대신 로그아웃. TV 현황판 화면·인쇄 미리보기([data-lock-wait])는 잠그지 않는다.
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LockWeather } from "@/modules/platform/lock-weather";
import { dayNow, LockScene, weatherIcon } from "./_lock-scene";
import { lockMinutesFor, PHONE_SHORT_PX } from "@/modules/platform/app-look-rules";
import { lockLogoutAction, lockNowAction, lockWeatherAction, unlockAction } from "./lock/actions";
import { dirtyFields } from "./_leave-guard";
import { appLocked, backAfterLock, setAppLocked } from "./_lock-state";

const LAST = "lock:last";
const CH = "app-lock";
export const LOCK_EVENT = "app:lock";

type PanelProps = { name: string; role: string; hasPin: boolean; method: "pin" | "password"; /** 화면 보호기 문구(설정 › 앱 설정) */ text: string; since?: string; onUnlocked: () => void };

/** 이만큼 아무것도 안 적으면 암호 칸을 닫고 다시 화면 보호기로 */
const ASK_IDLE_MS = 30_000;

/** 잠금 화면(대표 2026-12-04·05): 화면 보호기처럼 화면 전체에 문구만 크게 띄우고,
 *  클릭·터치·키를 누르면 암호 칸 하나만 나온다(단추 없음, Enter 로 확인).
 *  - 비밀번호·PIN 어느 쪽을 적어도 된다(서버가 둘 다 맞춰 봄). 처음 누른 글자는 칸에 그대로 들어간다.
 *  - 틀리면 칸을 흔들고 비운다. 5번 틀리면 로그아웃.
 *  - 다른 사람으로 로그인: Esc 를 빠르게 두 번(화면에 안 보이는 길, 도움말에만 적음). */
export function LockPanel({ hasPin, method, text, onUnlocked }: PanelProps) {
  const [ask, setAsk] = useState(false);
  const [pw, setPw] = useState("");
  const [bad, setBad] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const esc = useRef(0);

  const submit = useCallback(
    async (secret: string) => {
      if (!secret || busy) return;
      setBusy(true);
      const r = await unlockAction(secret).catch(() => ({ ok: false, loggedOut: false }) as { ok: boolean; loggedOut?: boolean });
      setBusy(false);
      setPw("");
      if (r.ok) {
        setBad(0);
        setAsk(false);
        onUnlocked();
        return;
      }
      if (r.loggedOut) {
        window.location.href = "/login?error=" + encodeURIComponent("잠금을 여러 번 못 풀어 로그아웃했습니다. 비밀번호로 다시 로그인해 주세요");
        return;
      }
      setBad((n) => n + 1);
      ref.current?.focus();
    },
    [busy, onUnlocked],
  );

  // 화면 보호기 시계
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);

  // 날씨: 처음과 20분마다(서버가 가져와 기억함). 못 가져오면 시각만
  const [wx, setWx] = useState<LockWeather | null>(null);
  useEffect(() => {
    let live = true;
    const get = () => lockWeatherAction().then((w) => live && setWx(w)).catch(() => {});
    get();
    const t = setInterval(get, 20 * 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  // 아무 키: 암호 칸 열기(처음 누른 글자는 칸에 넣음). Esc 두 번: 다른 사람으로 로그인
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        const t = Date.now();
        if (t - esc.current < 1500) lockLogoutAction();
        esc.current = t;
        return;
      }
      if (ask) return;
      e.preventDefault();
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) setPw(e.key);
      setAsk(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ask]);

  // 암호 칸을 열고 한동안 안 적으면 다시 화면 보호기
  useEffect(() => {
    if (!ask) return;
    ref.current?.focus();
    const t = setTimeout(() => {
      setPw("");
      setAsk(false);
    }, ASK_IDLE_MS);
    return () => clearTimeout(t);
  }, [ask, pw, bad]);

  // 잠금 화면은 브라우저 '맨 위 층'(showModal)에 띄운다(대표 2026-12-17 "잠금화면에 팝업창이 보이네?").
  // 앱 창(예상 견적·결과보고서·사진 고르기·확인 창 …)이 모두 <dialog>.showModal() 이라 맨 위 층에 뜨는데,
  // 예전 잠금 화면은 보통 덮개(z-index)라 그 창들 아래에 깔려 내용이 보이고 암호 칸에도 손이 안 갔다.
  // - 잠글 때 맨 위 층에 올리고, 잠긴 동안 다른 창이 새로 열리면 잠금을 다시 맨 위로 올린다.
  // - Esc·안드로이드 뒤로 단추로 닫히면 곧바로 다시 띄운다. 열려 있던 창은 닫지 않아 풀면 하던 그대로다.
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = box.current;
    if (!d) return;
    let live = true;
    const up = () => {
      if (!live || !d.isConnected) return;
      try {
        if (d.open) d.close();
        d.showModal();
      } catch {}
    };
    const keep = () => {
      if (live && d.isConnected && !d.open) up();
    };
    const noCancel = (e: Event) => e.preventDefault();
    up();
    d.addEventListener("close", keep);
    d.addEventListener("cancel", noCancel);
    // 잠긴 뒤 다른 창이 열리면(open 이 붙으면) 잠금을 다시 맨 위로
    const mo = new MutationObserver((list) => {
      if (list.some((m) => m.target !== d && m.target instanceof HTMLDialogElement && m.target.open)) up();
    });
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => {
      live = false;
      mo.disconnect();
      d.removeEventListener("close", keep);
      d.removeEventListener("cancel", noCancel);
      if (d.open) d.close();
    };
  }, []);

  const time = now ? hhmm(now) : "";
  return (
    <dialog
      ref={box}
      data-app-lock
      aria-label="앱 잠금"
      onPointerDown={() => setAsk(true)}
      className="fixed inset-0 z-[200] m-0 h-full max-h-none w-full max-w-none cursor-default select-none overflow-hidden border-0 bg-[#0b1020] p-0 text-white backdrop:bg-[#0b1020] print:hidden"
    >
      <LockScene wx={wx} day={now ? dayNow(now) : true} />
      <div className="relative flex h-full flex-col items-center justify-center gap-3 p-4 [text-shadow:0_2px_12px_rgba(0,0,0,0.45)]">
        <div className={`flex flex-col items-center gap-1 ${ask ? "" : "lock-float"}`}>
          <p className="text-7xl font-extralight tabular-nums tracking-tight sm:text-9xl">
            {time.slice(0, 2)}
            <span className="lock-colon">:</span>
            {time.slice(3)}
          </p>
          <p className="text-lg font-medium opacity-90 sm:text-2xl">{now ? dateLine(now) : ""}</p>
          {wx && (
            <p className="mt-1 text-lg opacity-90 sm:text-2xl">
              <span aria-hidden>{weatherIcon(wx.kind, wx.day)}</span> {wx.temp}° {wx.label}
              {wx.place ? ` · ${wx.place}` : ""}
            </p>
          )}
          <p className="mt-6 max-w-[90vw] break-keep text-center text-2xl font-semibold opacity-95 sm:text-4xl">{text}</p>
        </div>
        <div className="h-12 w-full max-w-[16rem]">
          {ask && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit(pw);
              }}
            >
              <input
                key={bad}
                ref={ref}
                type="password"
                aria-label="암호"
                data-assist="preview"
                aria-invalid={bad > 0}
                autoFocus
                inputMode={method === "pin" && hasPin ? "numeric" : undefined}
                autoComplete="current-password"
                value={pw}
                readOnly={busy}
                onChange={(e) => setPw(e.target.value)}
                className={`block h-11 w-full rounded-full border bg-black/35 px-4 text-center text-lg tracking-widest text-white outline-none backdrop-blur-md focus:border-white/80 ${bad ? "lock-shake border-red-400" : "border-white/40"}`}
              />
            </form>
          )}
        </div>
      </div>
    </dialog>
  );
}

const dateLine = (d: Date) => d.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long" });
const hhmm = (d: Date) => d.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

/** 모든 직원 화면에 붙는 자리 비우기 감시 */
export function IdleLock({ minutes, shared, name, role, hasPin, method, text }: { minutes: { pc: number; mobile: number; phone: number; shared: number }; /** 이 기기는 공용 기기 */ shared: boolean; name: string; role: string; hasPin: boolean; method: "pin" | "password"; text: string }) {
  const path = usePathname();
  const router = useRouter();
  const [since, setSince] = useState<string | null>(null);
  const [pinNow, setPinNow] = useState(hasPin);
  const locking = useRef(false);
  const chan = useRef<BroadcastChannel | null>(null);

  const lock = useCallback(
    async (why: "idle" | "manual", fromOther = false) => {
      if (locking.current) return;
      locking.current = true;
      // 서버가 잠그기 전에 먼저 다시 받기를 멈춘다(잠긴 세션으로 다시 받으면 잠금 화면으로 넘어가 보던 화면을 잃음)
      setAppLocked(true);
      if (!fromOther) {
        const r: { loggedOut: boolean; hasPin?: boolean } = await lockNowAction(why).catch(() => ({ loggedOut: false }));
        if (r.hasPin !== undefined) setPinNow(r.hasPin);
        chan.current?.postMessage("locked");
        if (r.loggedOut) {
          setAppLocked(false);
          window.location.href = "/login";
          return;
        }
      }
      setSince(hhmm(new Date()));
    },
    [],
  );

  const unlocked = useCallback(
    (fromOther = false) => {
      locking.current = false;
      setSince(null);
      try {
        localStorage.setItem(LAST, String(Date.now()));
      } catch {}
      if (!fromOther) chan.current?.postMessage("unlocked");
      // 덮개만 걷는다. 주소는 그대로. 잠긴 동안 밀린 것은 쓰던 칸이 없을 때만 다시 받는다(쓰던 칸이 있으면 저장 뒤 실시간 반영이 받음)
      setAppLocked(false);
      if (!dirtyFields().length) router.refresh();
    },
    [router],
  );

  // 이 화면은 잠기지 않은 채 그려졌다. 예전에 남은 잠금 표시(lock:on)는 지운다
  useEffect(() => {
    setAppLocked(false);
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(CH);
    chan.current = c;
    c.onmessage = (e) => {
      // TV 현황판 탭은 다른 탭이 잠가도 그대로 둔다
      if (e.data === "locked" && !window.location.pathname.startsWith("/tv")) lock("manual", true);
      if (e.data === "unlocked") unlocked(true);
    };
    return () => c.close();
  }, [lock, unlocked]);

  // 바로 잠그기: 계정 메뉴 🔒(LOCK_EVENT)·Ctrl+Shift+L(⌘⇧L)
  useEffect(() => {
    const onEv = () => lock("manual");
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "L" || e.key === "l")) {
        e.preventDefault();
        lock("manual");
      }
    };
    window.addEventListener(LOCK_EVENT, onEv);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(LOCK_EVENT, onEv);
      window.removeEventListener("keydown", onKey);
    };
  }, [lock]);

  // 손을 안 대면 잠그기
  useEffect(() => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const phone = touch && Math.min(screen.width, screen.height) < PHONE_SHORT_PX;
    const min = lockMinutesFor({ pcMin: minutes.pc, mobileMin: minutes.mobile, phoneMin: minutes.phone, sharedMin: minutes.shared }, { shared, touch, phone });
    if (!min) return;
    let last = Date.now();
    const mark = () => {
      const now = Date.now();
      if (now - last < 5000) return; // 5초에 한 번만 적는다
      last = now;
      try {
        localStorage.setItem(LAST, String(now));
      } catch {}
    };
    mark();
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll", "mousemove"] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const check = () => {
      if (locking.current) return;
      if (path?.startsWith("/tv") || document.querySelector("[data-lock-wait]")) return;
      // 다른 탭이 잠갔는데 탭 사이 알림을 못 받았으면(가려져 있던 탭) 이 탭도 덮개를 씌운다
      if (appLocked()) {
        lock("manual", true);
        return;
      }
      let lastAny = last;
      try {
        lastAny = Math.max(last, Number(localStorage.getItem(LAST) ?? 0));
      } catch {}
      if (Date.now() - lastAny >= min * 60_000) lock("idle");
    };
    const t = setInterval(check, 15_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark));
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, [minutes.pc, minutes.mobile, minutes.phone, minutes.shared, shared, path, lock]);

  if (!since) return null;
  return <LockPanel name={name} role={role} hasPin={pinNow} method={method} text={text} since={since} onUnlocked={() => unlocked()} />;
}

/** 잠긴 채로 새로 고치거나 다른 주소를 열었을 때의 잠금 화면(/lock). 풀면 보던 주소(next)로, 없으면 홈으로 */
export function LockScreen({ next, ...props }: Omit<PanelProps, "onUnlocked"> & { next?: string }) {
  useEffect(() => {
    setAppLocked(true);
  }, []);
  return (
    <LockPanel
      {...props}
      onUnlocked={() => {
        // 곧 보던 주소를 새로 여니 미뤄 둔 새로 고침은 버린다
        setAppLocked(false, true);
        try {
          new BroadcastChannel(CH).postMessage("unlocked");
        } catch {}
        window.location.replace(backAfterLock(next));
      }}
    />
  );
}

/** 계정 메뉴의 '🔒 잠그기'(로그아웃 바로 위) */
export function LockButton() {
  return (
    <button
      type="button"
      className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left hover:bg-[var(--surface-2)]"
      onClick={(e) => {
        (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
        window.dispatchEvent(new Event(LOCK_EVENT));
      }}
    >
      <span>🔒 잠그기</span>
      <span className="text-xs text-[var(--muted)]">Ctrl+Shift+L</span>
    </button>
  );
}
