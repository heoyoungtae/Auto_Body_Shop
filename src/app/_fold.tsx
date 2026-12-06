"use client";
// 패널 접기 ▾(대표 2026-12-06 "모든 패널에 접기 토글", '진행하라'). 규칙은 modules/platform/panel-fold-rules.ts.
// 공통 패널(Card) 제목 앞에 붙는다(대표 2026-12-06). 접힌 모양은 이 단추의 data-fold-state 를 보고 CSS(:has)가 정하므로
// 서버가 처음부터 접힌 채로 그려 깜빡이지 않는다(globals.css 'fold').
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_PANELS, EMPTY_FOLDS, foldBase, foldPrefKey, FOLD_DEVICE_COOKIE, isFolded, setFold, type FoldDevice, type PanelRules, type UserFolds } from "@/modules/platform/panel-fold-rules";
import { setPanelFold } from "./_fold-action";
import { holdPack } from "./_panel-pack";

type Ctx = { company: PanelRules; folds: UserFolds; device: FoldDevice; save: (pref: string, v: 0 | 1 | null) => void };
const FoldCtx = createContext<Ctx>({ company: DEFAULT_PANELS, folds: EMPTY_FOLDS, device: "pc", save: () => {} });

const deviceNow = (): FoldDevice => (window.matchMedia("(pointer: fine)").matches && window.innerWidth >= 768 ? "pc" : "mobile");

export function FoldProvider({ company, folds: initial, device: initialDevice, signedIn, children }: { company: PanelRules; folds: UserFolds; device: FoldDevice; signedIn: boolean; children: ReactNode }) {
  const [folds, setFolds] = useState(initial);
  const [device, setDevice] = useState(initialDevice);
  // 서버는 쿠키로 기기를 짐작한다. 처음 들어온 기기면 여기서 바로잡고 적어 둔다
  useEffect(() => {
    const d = deviceNow();
    if (d !== initialDevice) setDevice(d);
    document.cookie = `${FOLD_DEVICE_COOKIE}=${d}; path=/; max-age=${365 * 24 * 3600}; samesite=lax`;
  }, [initialDevice]);
  const save = useCallback(
    (pref: string, v: 0 | 1 | null) => {
      setFolds((f) => setFold(f, device, pref, v));
      // 손님 화면(로그인 없음)은 이 화면에서만 접는다
      if (signedIn) setPanelFold(device, pref, v).catch(() => {});
    },
    [device, signedIn],
  );
  return <FoldCtx.Provider value={{ company, folds, device, save }}>{children}</FoldCtx.Provider>;
}

/** fkey: 기억할 이름(도움말 id#제목), ckey: 회사 처음 값에서 찾을 이름(도움말 id) */
/**
 * 누른 단추가 화면에서 같은 자리에 머물게 한다(대표 2026-12-06 "패널을 펼치면 화면 스크롤 위치가 변경된다").
 * 펼치고 접으면 패널 높이가 바뀌고 빈 곳 채우기가 패널 자리를 다시 잡으므로, 잠시 동안 매 화면마다 단추가 움직인 만큼 스크롤을 되돌린다.
 */
function keepInPlace(el: HTMLElement | null) {
  if (!el) return;
  const top0 = el.getBoundingClientRect().top;
  const until = performance.now() + 800;
  const step = () => {
    const d = el.getBoundingClientRect().top - top0;
    if (Math.abs(d) >= 1) window.scrollBy({ top: d, behavior: "instant" as ScrollBehavior });
    if (performance.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function FoldButton({ fkey, ckey, code, title }: { fkey: string; ckey: string; code?: "open" | "closed"; title?: string }) {
  const { company, folds, device, save } = useContext(FoldCtx);
  const path = usePathname();
  const pref = foldPrefKey(path, fkey);
  const closed0 = isFolded({ saved: folds[device][pref], code, company, key: ckey });
  // 이 화면에서만 잠시 펼침(경고·할 일이 있거나 접힌 칸에 고칠 값이 있을 때). 기억하지 않는다
  const [force, setForce] = useState(false);
  const [dirty, setDirty] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const closed = closed0 && !force;
  useEffect(() => {
    const sec = ref.current?.closest("section");
    const body = sec?.querySelector<HTMLElement>(":scope > [data-fold-body]");
    if (!body) return;
    setForce(!!body.querySelector('[role="alert"], [data-attention]'));
    setDirty(false);
    const onInput = () => setDirty(true);
    // 접힌 칸의 필수 값이 비어 저장이 막히면 펼쳐서 보여 준다
    const onInvalid = () => setForce(true);
    const onSubmit = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(body)) setDirty(false);
    };
    body.addEventListener("input", onInput);
    body.addEventListener("invalid", onInvalid, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      body.removeEventListener("input", onInput);
      body.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [path]);
  const toggle = () => {
    // 접고 펼 때 옆 패널이 다른 칸으로 뛰지 않게 지금 칸을 잠시 붙잡는다
    holdPack(1500, ref.current);
    keepInPlace(ref.current);
    const next = !closed;
    setForce(false);
    save(pref, next === foldBase({ code, company, key: ckey }) ? null : next ? 1 : 0);
  };
  const name = title ? `${title} ` : "";
  return (
    <button
      ref={ref}
      type="button"
      onClick={toggle}
      aria-expanded={!closed}
      aria-label={closed ? `${name}펴기` : `${name}접기`}
      title={closed ? (dirty ? "펴기 · 저장 안 한 입력이 있습니다" : "펴기") : "접기"}
      data-fold-state={closed ? "closed" : "open"}
      className="fold-btn relative -my-1 -ml-2 grid size-8 shrink-0 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)] pointer-coarse:size-10 print:hidden"
    >
      <svg aria-hidden viewBox="0 0 20 20" className={`size-5 transition-transform ${closed ? "-rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 7.5l5 5 5-5" />
      </svg>
      {dirty && closed && <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[var(--warn)]" />}
    </button>
  );
}
