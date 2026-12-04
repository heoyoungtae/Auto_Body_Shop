"use client";
// 화면 모양 고르기(앱 설정 › 내 설정, 계정 메뉴 빠른 단추). 누르면 화면이 바로 바뀌고, 뒤에서 저장한다.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DENSITIES, FONT_STEPS, FONTS, THEMES, type Density, type FontSize, type Theme, type UiPrefs } from "@/modules/platform/app-look-rules";
import { resetMyUi, setDeviceOnly, setMyUi } from "./account/app-settings/actions";

/** 저장을 기다리지 않고 <html> 속성부터 바꾼다 */
function paint(u: UiPrefs) {
  const h = document.documentElement;
  const set = (k: string, v: string | undefined) => (v ? h.setAttribute(k, v) : h.removeAttribute(k));
  set("data-theme", u.theme === "system" ? undefined : u.theme);
  set("data-font", u.font === "md" ? undefined : u.font);
  set("data-density", u.density === "auto" ? undefined : u.density);
}

function useLook(initial: UiPrefs) {
  const router = useRouter();
  const [ui, setUi] = useState(initial);
  const [pending, start] = useTransition();
  const change = (patch: Partial<UiPrefs>) => {
    const next = { ...ui, ...patch };
    setUi(next);
    paint(next);
    start(async () => {
      await setMyUi(patch);
      router.refresh();
    });
  };
  return { ui, change, pending, router, start };
}

const THEME_ICON: Record<Theme, string> = { light: "☀", dark: "☾", system: "◐" };

/** 계정 메뉴 맨 위 한 줄: ☀ ☾ ◐ 가− 가+ */
export function QuickLook({ ui: initial }: { ui: UiPrefs }) {
  const { ui, change } = useLook(initial);
  const i = FONT_STEPS.indexOf(ui.font);
  const box = "inline-flex h-9 flex-1 items-center justify-center rounded-md border text-base";
  const on = "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]";
  const off = "border-[var(--line-strong)] hover:bg-[var(--surface-2)] disabled:opacity-40";
  return (
    <div className="flex gap-1 border-b border-[var(--line)] px-1 pt-1 pb-2" role="group" aria-label="화면 모양 빠르게 바꾸기">
      {(["light", "dark", "system"] as Theme[]).map((t) => (
        <button key={t} type="button" className={`${box} ${ui.theme === t ? on : off}`} aria-pressed={ui.theme === t} title={THEMES[t]} aria-label={THEMES[t]} onClick={() => change({ theme: t })}>
          {THEME_ICON[t]}
        </button>
      ))}
      <button type="button" className={`${box} ${off} text-xs`} disabled={i <= 0} title={`글자 작게(지금 ${FONTS[ui.font].label})`} aria-label="글자 작게" onClick={() => change({ font: FONT_STEPS[i - 1] })}>
        가−
      </button>
      <button type="button" className={`${box} ${off} text-lg`} disabled={i >= FONT_STEPS.length - 1} title={`글자 크게(지금 ${FONTS[ui.font].label})`} aria-label="글자 크게" onClick={() => change({ font: FONT_STEPS[i + 1] })}>
        가+
      </button>
    </div>
  );
}

function Seg<K extends string>({ label, value, opts, onPick, size }: { label: string; value: K; opts: [K, string][]; onPick: (k: K) => void; size?: (k: K) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--line)] py-2 first:border-t-0">
      <span className="w-20 shrink-0 text-sm text-[var(--muted)]">{label}</span>
      <span className="inline-flex overflow-hidden rounded-md border border-[var(--line-strong)]" role="radiogroup" aria-label={label}>
        {opts.map(([k, t], n) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value === k}
            onClick={() => onPick(k)}
            className={`min-h-9 px-3 text-sm whitespace-nowrap ${n ? "border-l border-[var(--line-strong)]" : ""} ${value === k ? "bg-[var(--accent)] font-medium text-[var(--accent-fg)]" : "hover:bg-[var(--surface-2)]"} ${size?.(k) ?? ""}`}
          >
            {t}
          </button>
        ))}
      </span>
    </div>
  );
}

const FONT_CLS: Record<FontSize, string> = { sm: "text-xs", md: "text-sm", lg: "text-base", xl: "text-lg" };

/** 앱 설정 › 내 설정 › 화면 모양 칸 */
export function LookPicker({ ui: initial, deviceOnly, hasMine }: { ui: UiPrefs; deviceOnly: boolean; hasMine: boolean }) {
  const { ui, change, pending, router, start } = useLook(initial);
  return (
    <div className="text-sm">
      <Seg label="밝기" value={ui.theme} opts={(["light", "dark", "system"] as Theme[]).map((t) => [t, `${THEME_ICON[t]} ${THEMES[t]}`])} onPick={(theme) => change({ theme })} />
      <Seg label="글자 크기" value={ui.font} opts={FONT_STEPS.map((f) => [f, `가 ${FONTS[f].label}`])} onPick={(font) => change({ font })} size={(f) => FONT_CLS[f]} />
      <Seg label="촘촘함" value={ui.density} opts={(Object.keys(DENSITIES) as Density[]).map((d) => [d, DENSITIES[d]])} onPick={(density) => change({ density })} />
      <p className="pb-2 pl-[5.75rem] text-xs text-[var(--muted)]">자동 = PC(마우스)는 촘촘, 휴대폰·태블릿은 손가락으로 누르기 좋게 넉넉.</p>
      <label className="flex min-h-10 cursor-pointer items-center gap-2 border-t border-[var(--line)] py-2">
        <input
          type="checkbox"
          data-assist="preview"
          className="size-4"
          checked={deviceOnly}
          onChange={(e) =>
            start(async () => {
              await setDeviceOnly(e.target.checked);
              router.refresh();
            })
          }
        />
        <span>이 기기만 다르게</span>
        <span className="text-xs text-[var(--muted)]">켜면 이 기기에서 고친 것은 이 기기에만(예: 공장 태블릿은 크게). 끄면 내 계정 설정으로.</span>
      </label>
      <div className="flex items-center gap-2 border-t border-[var(--line)] pt-2 text-xs text-[var(--muted)]">
        <span>{deviceOnly ? "이 기기에 저장" : hasMine ? "내 계정에 저장 · 어느 기기로 들어와도 같은 모양" : "아직 고친 적 없음 · 회사 처음 값을 따름"}</span>
        {pending && <span>저장 중…</span>}
        {(hasMine || deviceOnly) && (
          <button
            type="button"
            className="ml-auto text-[var(--accent)] hover:underline"
            onClick={() =>
              start(async () => {
                await resetMyUi();
                router.refresh();
              })
            }
          >
            회사 처음 값으로
          </button>
        )}
      </div>
    </div>
  );
}
