"use client";
// 자리 비우기 잠금(앱 설정 2묶음, 대표 2026-12-04 "자리 비우기 잠금화면", "로그아웃 나오는 곳에 잠금이 같이").
// - 손을 안 대면(설정 › 앱 설정 회사 전체: PC 10분·휴대폰 30분·공용 기기 5분) 잠근다. 계정 메뉴 🔒·Ctrl+Shift+L 로 바로 잠근다.
// - 잠금은 화면 위에 덮개를 씌우는 것이라 쓰던 입력·열린 화면이 그대로 남는다. 서버도 이 세션을 잠가 화면·파일·저장을 막는다.
// - 여러 탭: 손댄 시각을 탭끼리 나눠(localStorage) 한 탭만 쓰고 있어도 잠기지 않고, 잠그면 모든 탭이 같이 잠긴다.
// - 공용 기기로 표시한 기기는 잠그는 대신 로그아웃. TV 현황판 화면·인쇄 미리보기([data-lock-wait])는 잠그지 않는다.
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { lockLogoutAction, lockNowAction, unlockAction } from "./lock/actions";

const LAST = "lock:last";
const CH = "app-lock";
export const LOCK_EVENT = "app:lock";

type PanelProps = { name: string; role: string; hasPin: boolean; method: "pin" | "password"; since?: string; onUnlocked: () => void };

/** 잠금 화면 가운데 상자: PIN 숫자판(키보드 숫자도 됨) 또는 비밀번호 */
export function LockPanel({ name, role, hasPin, method, since, onUnlocked }: PanelProps) {
  const usePin = method === "pin" && hasPin;
  const [mode, setMode] = useState<"pin" | "password">(usePin ? "pin" : "password");
  const [pin, setPin] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const pwRef = useRef<HTMLInputElement>(null);

  const submit = useCallback(
    async (secret: string) => {
      if (!secret || busy) return;
      setBusy(true);
      const r = await unlockAction(secret).catch(() => ({ ok: false, loggedOut: false, left: undefined }) as { ok: boolean; loggedOut?: boolean; left?: number });
      setBusy(false);
      if (r.ok) {
        setPin("");
        setPw("");
        setMsg("");
        onUnlocked();
        return;
      }
      if (r.loggedOut) {
        window.location.href = "/login?error=" + encodeURIComponent("잠금을 여러 번 못 풀어 로그아웃했습니다. 비밀번호로 다시 로그인해 주세요");
        return;
      }
      setPin("");
      setMsg(r.left != null ? `맞지 않습니다. ${r.left}번 더 틀리면 로그아웃합니다` : "풀지 못했습니다. 다시 해 주세요");
    },
    [busy, onUnlocked],
  );

  // PIN: 4자리 넘게 누르면 바로 확인(6자리 PIN 은 '풀기' 단추 또는 Enter)
  const press = (d: string) => {
    const next = (pin + d).slice(0, 6);
    setPin(next);
    setMsg("");
  };
  useEffect(() => {
    if (mode !== "pin") {
      pwRef.current?.focus();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter") submit(pin);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const key = "inline-flex h-12 items-center justify-center rounded-md border border-[var(--line-strong)] text-lg font-medium hover:bg-[var(--surface-2)] active:bg-[var(--accent-soft)]";
  return (
    <div role="dialog" aria-modal="true" aria-label="앱 잠금" className="w-full max-w-xs rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 text-center shadow-[var(--shadow-lg)]">
      <span aria-hidden className="mx-auto inline-flex size-14 items-center justify-center rounded-full bg-[var(--accent-soft)] text-2xl font-semibold text-[var(--accent)]">
        {name.slice(0, 1)}
      </span>
      <p className="mt-2 font-semibold">
        {name} · {role}
      </p>
      <p className="text-xs text-[var(--muted)]">🔒 {since ? `${since}부터 잠김 · ` : ""}쓰던 입력은 그대로 있습니다</p>
      {mode === "pin" ? (
        <>
          <div className="my-4 flex justify-center gap-3" aria-label={`PIN ${pin.length}자리 누름`}>
            {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
              <span key={i} className={`size-3.5 rounded-full border-2 border-[var(--fg)] ${i < pin.length ? "bg-[var(--fg)]" : ""}`} />
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button key={d} type="button" className={key} onClick={() => press(d)}>
                {d}
              </button>
            ))}
            <button type="button" className={key} aria-label="지우기" onClick={() => setPin((p) => p.slice(0, -1))}>
              ⌫
            </button>
            <button type="button" className={key} onClick={() => press("0")}>
              0
            </button>
            <button type="button" disabled={pin.length < 4 || busy} className={`${key} border-[var(--accent)] bg-[var(--accent)] text-base text-[var(--accent-fg)] hover:brightness-110 disabled:opacity-50`} onClick={() => submit(pin)}>
              풀기
            </button>
          </div>
        </>
      ) : (
        <form
          className="my-4 space-y-2 text-left"
          onSubmit={(e) => {
            e.preventDefault();
            submit(pw);
          }}
        >
          <label className="block text-sm">
            {method === "pin" ? "비밀번호(또는 PIN)" : "비밀번호"}
            <input ref={pwRef} type="password" data-assist="preview" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} className="mt-1 block h-11 w-full rounded-md border border-[var(--line-strong)] bg-[var(--surface)] px-3" />
          </label>
          <button type="submit" disabled={!pw || busy} className="inline-flex h-11 w-full items-center justify-center rounded-md bg-[var(--accent)] font-medium text-[var(--accent-fg)] disabled:opacity-50">
            풀기
          </button>
        </form>
      )}
      <p role="status" className="min-h-5 text-sm text-[var(--danger)]">
        {msg}
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-x-3 text-xs text-[var(--muted)]">
        {usePin && (
          <button type="button" className="hover:underline" onClick={() => setMode(mode === "pin" ? "password" : "pin")}>
            {mode === "pin" ? "비밀번호로 풀기" : "PIN 으로 풀기"}
          </button>
        )}
        <form action={lockLogoutAction}>
          <button className="underline">다른 사람으로 로그인</button>
        </form>
      </div>
      {!hasPin && method === "pin" && <p className="mt-2 text-xs text-[var(--muted)]">앱 설정 › 내 설정에서 숫자 PIN 을 정하면 숫자만 눌러 풉니다.</p>}
    </div>
  );
}

const hhmm = (d: Date) => d.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

/** 화면 덮개(잠긴 동안). 뒤 화면은 흐리게 가린다 */
function Cover(props: Omit<PanelProps, "onUnlocked"> & { onUnlocked: () => void }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--bg)]/85 p-4 backdrop-blur-xl print:hidden">
      <LockPanel {...props} />
    </div>
  );
}

/** 모든 직원 화면에 붙는 자리 비우기 감시 */
export function IdleLock({ minutes, shared, name, role, hasPin, method }: { minutes: { pc: number; mobile: number; shared: number }; /** 이 기기는 공용 기기 */ shared: boolean; name: string; role: string; hasPin: boolean; method: "pin" | "password" }) {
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
      if (!fromOther) {
        const r: { loggedOut: boolean; hasPin?: boolean } = await lockNowAction(why).catch(() => ({ loggedOut: false }));
        if (r.hasPin !== undefined) setPinNow(r.hasPin);
        chan.current?.postMessage("locked");
        if (r.loggedOut) {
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
      router.refresh();
    },
    [router],
  );

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(CH);
    chan.current = c;
    c.onmessage = (e) => {
      if (e.data === "locked") lock("manual", true);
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
    const min = shared ? minutes.shared : touch ? minutes.mobile : minutes.pc;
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
  }, [minutes.pc, minutes.mobile, minutes.shared, shared, path, lock]);

  if (!since) return null;
  return <Cover name={name} role={role} hasPin={pinNow} method={method} since={since} onUnlocked={() => unlocked()} />;
}

/** 잠긴 채로 새로 고치거나 다른 주소를 열었을 때의 잠금 화면(/lock). 풀면 홈으로 */
export function LockScreen(props: Omit<PanelProps, "onUnlocked">) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <LockPanel
        {...props}
        onUnlocked={() => {
          try {
            new BroadcastChannel(CH).postMessage("unlocked");
          } catch {}
          window.location.href = "/home";
        }}
      />
    </div>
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
