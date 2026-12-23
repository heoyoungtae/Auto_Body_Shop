"use client";
// 새 버전 알림·자동 새로고침(대표 2026-12-02 '새 버전 뒤 옛 화면 오류').
// 새 버전을 올리면 이미 열려 있던 화면은 옛 판이라, 저장(서버 액션)을 누르면 'Server Action … was not found' 오류가 난다.
// - 미리 알기: 2분마다·화면으로 돌아올 때 /api/version 을 물어 자기 판(myDeployId)과 다르면 띠를 띄운다.
//   입력 중이 아니면 10초 뒤 저절로 새로 고친다(화면을 안 보고 있으면 바로). 입력 중이면 저절로 고치지 않고 단추로 묻는다.
// - 입력 내용 지키기: 손댄 칸의 값을 늘 적어 두었다가, 새로 고치기 직전 sessionStorage 에 넣고, 새 화면에서 같은 칸에 되살린다.
// - 그래도 옛 화면에서 저장을 눌러 오류가 나면(error.tsx·잡히지 않은 오류) 오류 기록에 남기지 않고 같은 방법으로 새로 고친다.
//   새로 고친 지 30초 안에 또 나면 진짜 고장일 수 있으니 저절로 고치지 않는다(무한 새로고침 막기).
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isStaleVersionError } from "@/modules/platform/stale-version";
import { appLocked, whenUnlocked } from "./_lock-state";

const STASH = "abs:version-stash";
const LAST = "abs:version-reload-at";
const POLL_MS = 2 * 60_000;
const AUTO_SEC = 10;
const LOOP_MS = 30_000;

type Field = { name: string; i: number; v: string | boolean };
/** 손댄 칸: 이름#순번 → 값. 모듈에 두어 오류 화면으로 바뀌어도(입력 칸이 사라져도) 남는다 */
const touched = new Map<string, Field>();
let touchedPath = "";

const ss = {
  get(k: string) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      sessionStorage.setItem(k, v);
    } catch {
      // 조용히
    }
  },
  del(k: string) {
    try {
      sessionStorage.removeItem(k);
    } catch {
      // 조용히
    }
  },
};

type FieldEl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const SKIP_TYPES = new Set(["password", "file", "hidden", "submit", "button", "reset", "image"]);
function fieldOf(t: EventTarget | null): FieldEl | null {
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement)) return null;
  if (!t.name || t.closest("[data-no-restore]")) return null;
  if (t instanceof HTMLInputElement && SKIP_TYPES.has(t.type)) return null;
  if (t instanceof HTMLSelectElement && t.multiple) return null;
  return t;
}
const sameName = (name: string) => Array.from(document.getElementsByName(name)).filter((e) => fieldOf(e) !== null) as FieldEl[];
const isCheck = (el: FieldEl) => el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");

function remember(el: FieldEl) {
  const path = location.pathname;
  if (touchedPath !== path) {
    touched.clear();
    touchedPath = path;
  }
  const i = sameName(el.name).indexOf(el);
  if (i < 0) return;
  touched.set(`${el.name}#${i}`, { name: el.name, i, v: isCheck(el) ? (el as HTMLInputElement).checked : el.value });
}

/** 입력 중인가(손댄 칸이 있고 아직 저장 단추를 누르지 않음) */
export const isEditing = () => touched.size > 0 && touchedPath === location.pathname;

/** 손댄 칸을 적어 두고 화면을 새로 고친다. 새로 고친 지 얼마 안 됐으면 false(무한 새로고침 막기) */
// 이미 새로 고치는 중인가. 저장 오류 하나를 '잡히지 않은 오류'와 오류 화면(error.tsx)이 둘 다 받아,
// 앞의 것이 새로 고치기 시작했는데 화면이 늦게 내려가면 뒤의 것이 '30초 안에 또'로 보고 오류 기록에 남기던 것 막기(2026-12-09)
let reloading = false;
if (typeof window !== "undefined")
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) reloading = false;
  });

export function reloadForNewVersion(opts: { fromError?: boolean } = {}): boolean {
  if (reloading) return true;
  // 잠긴 동안 새로 고치면 잠금 화면으로 넘어가 보던 화면을 잃는다. 풀린 뒤에 한다
  if (appLocked()) {
    whenUnlocked(() => reloadForNewVersion(opts));
    return true;
  }
  const last = Number(ss.get(LAST) ?? 0);
  if (opts.fromError && Date.now() - last < LOOP_MS) return false;
  if (isEditing()) ss.set(STASH, JSON.stringify({ path: location.pathname, at: Date.now(), fields: [...touched.values()] }));
  ss.set(LAST, String(Date.now()));
  reloading = true;
  location.reload();
  return true;
}

/** 새 화면에서 적어 둔 칸을 되살린다. 되살린 칸 수 */
function restore(): number {
  const raw = ss.get(STASH);
  if (!raw) return 0;
  ss.del(STASH);
  try {
    const s = JSON.parse(raw) as { path: string; at: number; fields: Field[] };
    if (s.path !== location.pathname || Date.now() - s.at > 10 * 60_000) return 0;
    let n = 0;
    for (const f of s.fields) {
      const el = sameName(f.name)[f.i];
      if (!el) continue;
      if (isCheck(el)) {
        const box = el as HTMLInputElement;
        if (box.checked === f.v) continue;
        // 누름으로 바꿔야 React 가 바뀐 줄 안다
        box.click();
      } else {
        if (el.value === f.v) continue;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, String(f.v));
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      remember(el);
      n++;
    }
    return n;
  } catch {
    return 0;
  }
}

/** 이 화면의 판 번호. Next 가 처음 불러올 때 <html data-dpl-id> 를 읽어 globalThis 에 두고 그 칸은 지운다.
 *  못 찾으면 스크립트 주소의 ?dpl= 에서 읽는다. 없으면(개발) "" */
export function myDeployId(): string {
  const g = (globalThis as { NEXT_DEPLOYMENT_ID?: unknown }).NEXT_DEPLOYMENT_ID;
  if (typeof g === "string" && g) return g;
  for (const el of Array.from(document.querySelectorAll<HTMLScriptElement>("script[src*='dpl=']"))) {
    const id = new URL(el.src, location.href).searchParams.get("dpl");
    if (id) return id;
  }
  return "";
}

type Banner = null | { kind: "new"; editing: boolean } | { kind: "restored"; n: number };

export function VersionWatch() {
  const pathname = usePathname();
  const [banner, setBanner] = useState<Banner>(null);
  const [left, setLeft] = useState(AUTO_SEC);
  // '나중에'를 누르면 띠를 다시 띄우지 않는다(다른 화면으로 가거나 앱을 내려 두면 그때 새로 고침)
  const later = useRef(false);
  const fresh = useRef(false);

  // 화면(주소)이 바뀌면 손댄 칸은 새로 센다
  useEffect(() => {
    if (touchedPath && touchedPath !== pathname) touched.clear();
    touchedPath = pathname;
  }, [pathname]);

  // 손댄 칸 적기. 저장(제출)하면 지운다
  useEffect(() => {
    const onInput = (e: Event) => {
      const el = fieldOf(e.target);
      if (el) remember(el);
    };
    const onSubmit = () => setTimeout(() => touched.clear(), 1500);
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  // 새로 고친 뒤 되살리기(화면이 다 그려진 다음)
  useEffect(() => {
    const t = setTimeout(() => {
      const n = restore();
      if (n > 0) setBanner({ kind: "restored", n });
    }, 300);
    return () => clearTimeout(t);
  }, []);

  // 새 버전 확인
  useEffect(() => {
    const mine = myDeployId();
    const found = (editing: boolean) => {
      fresh.current = true;
      if (!editing && document.hidden) {
        reloadForNewVersion();
        return;
      }
      if (later.current) return;
      setLeft(AUTO_SEC);
      setBanner({ kind: "new", editing });
    };
    let lastAsk = 0;
    const ask = async () => {
      if (!mine || fresh.current || Date.now() - lastAsk < 20_000) return;
      lastAsk = Date.now();
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        if (!r.ok) return;
        const { id } = (await r.json()) as { id?: string };
        if (id && id !== mine) found(isEditing());
      } catch {
        // 서버가 다시 켜지는 중일 수 있다. 다음에 또 묻는다
      }
    };
    const onVisible = () => {
      if (document.hidden) {
        // 새 버전을 알았는데 입력 중이 아니고 화면을 떠났으면 그때 새로 고친다
        if (fresh.current && !isEditing()) reloadForNewVersion();
        return;
      }
      void ask();
    };
    // 옛 화면에서 저장을 눌러 난 오류가 오류 화면까지 가지 않은 경우(직접 부른 서버 액션)
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!isStaleVersionError(e.reason)) return;
      e.preventDefault();
      if (!reloadForNewVersion({ fromError: true })) found(isEditing());
    };
    const onError = (e: ErrorEvent) => {
      if (!isStaleVersionError(e.error ?? e.message)) return;
      e.preventDefault();
      if (!reloadForNewVersion({ fromError: true })) found(isEditing());
    };
    const first = setTimeout(ask, 15_000);
    const timer = setInterval(() => {
      if (!document.hidden) void ask();
    }, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", ask);
    window.addEventListener("online", ask);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", ask);
      window.removeEventListener("online", ask);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);

  // 입력 중이 아니면 10초 세고 새로 고친다
  const counting = banner?.kind === "new" && !banner.editing;
  useEffect(() => {
    if (!counting) return;
    const t = setInterval(() => {
      if (isEditing()) {
        setBanner({ kind: "new", editing: true });
        return;
      }
      setLeft((s) => {
        if (s <= 1) reloadForNewVersion();
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [counting]);

  // 되살림 안내는 12초 뒤 저절로 닫는다
  useEffect(() => {
    if (banner?.kind !== "restored") return;
    const t = setTimeout(() => setBanner(null), 12_000);
    return () => clearTimeout(t);
  }, [banner]);

  if (!banner) return null;
  const box: React.CSSProperties = {
    position: "fixed",
    left: "50%",
    // 위쪽(머리줄 바로 아래): 아래쪽 저장 단추 줄을 가리지 않게
    top: "calc(env(safe-area-inset-top, 0px) + 64px)",
    transform: "translateX(-50%)",
    zIndex: 60,
    width: "min(36rem, calc(100vw - 24px))",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "8px 12px",
    padding: "12px 14px",
    borderRadius: 10,
    border: "1px solid var(--line-strong, #c9ced5)",
    background: "var(--surface, #fff)",
    color: "var(--fg, #1b1f24)",
    boxShadow: "var(--shadow-lg, 0 12px 32px rgb(16 24 40 / 0.18))",
    fontSize: 14,
    lineHeight: 1.5,
  };
  const btn = (primary: boolean): React.CSSProperties => ({
    minHeight: 40,
    padding: "0 14px",
    borderRadius: 6,
    fontSize: 14,
    fontWeight: 500,
    cursor: "pointer",
    border: primary ? "none" : "1px solid var(--line-strong, #c9ced5)",
    background: primary ? "var(--accent, #1f6feb)" : "transparent",
    color: primary ? "var(--accent-fg, #fff)" : "inherit",
  });

  if (banner.kind === "restored")
    return (
      <div role="status" style={box}>
        <span style={{ flex: "1 1 16rem" }}>
          새로 고치기 전에 입력하던 내용 <b>{banner.n}칸</b>을 다시 채웠습니다. 확인한 뒤 저장해 주세요.
        </span>
        <button type="button" style={btn(false)} onClick={() => setBanner(null)}>
          닫기
        </button>
      </div>
    );

  return (
    <div role="alert" style={box}>
      <span style={{ flex: "1 1 16rem" }}>
        <b>새 버전이 나왔습니다.</b>{" "}
        {banner.editing
          ? "지금 화면은 옛 버전이라 저장이 안 될 수 있습니다. [새로 고침]을 누르면 입력하던 내용을 옮겨 드립니다."
          : `${Math.max(left, 0)}초 뒤 화면을 새로 고칩니다.`}
      </span>
      <span style={{ display: "flex", gap: 8 }}>
        <button type="button" style={btn(true)} onClick={() => reloadForNewVersion()}>
          {banner.editing ? "새로 고침" : "지금 새로 고침"}
        </button>
        <button
          type="button"
          style={btn(false)}
          onClick={() => {
            later.current = true;
            setBanner(null);
          }}
        >
          나중에
        </button>
      </span>
    </div>
  );
}
