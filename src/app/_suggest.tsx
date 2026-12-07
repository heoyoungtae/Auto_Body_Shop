"use client";
// 고를 목록이 붙은 글자 칸(대표 2026-12-07 "드롭다운이 입력칸과 안 맞네, 품명 품번 단가 한줄에").
// 브라우저 기본 목록(<datalist>)은 칸과 폭·자리가 따로 놀고 모양을 바꿀 수 없어서, 목록을 칸 바로 아래에 같은 폭으로 직접 그린다.
// 글씨 크기는 칸과 같게 맞춘다. 한 항목은 한 줄: 값 · 덧붙임(품번 등) … 오른쪽 끝 값(단가 등). 이름·초성으로 거르고, ↑↓·Enter·Esc 로 고른다.
// 폭은 칸과 같게 시작하되, 좁은 칸(표 안)에서 품명·품번이 잘리면 칸 왼쪽에 맞춘 채 오른쪽으로만 넓힌다(화면 밖으로는 안 나감).
// 표 안(가로 스크롤 상자)에서도 잘리지 않게 화면 고정 위치로 띄우고, 칸이 움직이면 따라간다.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { findIn, normalize } from "./_menu-search";

export type SuggestOpt = { value: string; /** 값 옆에 흐리게(품번·규격 등) */ meta?: (string | null | undefined)[]; /** 오른쪽 끝(단가 등) */ right?: string | null };

const MAX = 50;

/** 칸 값을 바꾸고 React onChange·onInput 이 그대로 불리게 한다(제어·비제어 칸 모두) */
const setNative = (el: HTMLInputElement, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

export function SuggestInput({ options, ...rest }: Omit<ComponentProps<"input">, "list"> & { options: SuggestOpt[] }) {
  const lid = useId();
  const el = useRef<HTMLInputElement | null>(null);
  const pop = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(String(rest.value ?? rest.defaultValue ?? ""));
  const [at, setAt] = useState(-1);
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean; max: number; font: string } | null>(null);

  // 제어 칸이면 바깥 값을 따른다(붙여 넣기·다른 칸이 채운 경우)
  useEffect(() => {
    if (rest.value !== undefined) setQ(String(rest.value));
  }, [rest.value]);

  const hits = useMemo(() => {
    const n = normalize(q);
    if (!n) return options.slice(0, MAX);
    // 이미 목록 값 그대로면 다시 펼치지 않는다
    if (options.some((o) => o.value === q)) return [];
    const out: SuggestOpt[] = [];
    for (const o of options) {
      if (findIn(normalize([o.value, ...(o.meta ?? [])].filter(Boolean).join(" ")), n) >= 0) out.push(o);
      if (out.length >= MAX) break;
    }
    return out;
  }, [q, options]);
  const show = open && hits.length > 0;

  const place = useCallback(() => {
    const r = el.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 180 && above > below;
    const font = el.current ? getComputedStyle(el.current).fontSize : "";
    setBox({ font, left: r.left, top: up ? r.top - 2 : r.bottom + 2, width: r.width, up, max: Math.min(288, Math.max(120, up ? above : below)) });
  }, []);

  useLayoutEffect(() => {
    if (!show) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [show, place]);

  useEffect(() => {
    if (!show) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!el.current?.contains(t) && !pop.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [show]);

  useEffect(() => {
    if (at >= 0) pop.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const pick = (o: SuggestOpt) => {
    if (el.current) setNative(el.current, o.value);
    setQ(o.value);
    setOpen(false);
    setAt(-1);
  };

  const { ref: outerRef, onFocus, onBlur, onKeyDown, onInput, ...input } = rest as typeof rest & { ref?: React.Ref<HTMLInputElement> };
  return (
    <>
      <input
        {...input}
        ref={(n) => {
          el.current = n;
          if (typeof outerRef === "function") outerRef(n);
          else if (outerRef) (outerRef as React.MutableRefObject<HTMLInputElement | null>).current = n;
        }}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={show}
        aria-controls={show ? lid : undefined}
        aria-activedescendant={show && at >= 0 ? `${lid}-${at}` : undefined}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          setAt(-1);
          onBlur?.(e);
        }}
        onInput={(e) => {
          setQ(e.currentTarget.value);
          setOpen(true);
          setAt(-1);
          onInput?.(e);
        }}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              if (!open) setOpen(true);
              if (hits.length) {
                e.preventDefault();
                const d = e.key === "ArrowDown" ? 1 : -1;
                setAt((i) => (i < 0 ? (d > 0 ? 0 : hits.length - 1) : (i + d + hits.length) % hits.length));
              }
            } else if (e.key === "Enter" && show && at >= 0 && hits[at]) {
              e.preventDefault();
              pick(hits[at]);
              return;
            } else if (e.key === "Escape" && show) {
              e.preventDefault();
              setOpen(false);
              setAt(-1);
              return;
            }
          }
          onKeyDown?.(e);
        }}
      />
      {show &&
        box &&
        createPortal(
          <ul
            ref={pop}
            id={lid}
            role="listbox"
            // 글씨 크기는 칸과 같게(대표 12-07 "글씨 크기도 적합하게"), 덧붙임·단가는 조금 작게
            style={{ fontSize: box.font || undefined, position: "fixed", left: box.left, minWidth: box.width, width: "max-content", maxWidth: Math.max(box.width, Math.min(640, window.innerWidth - box.left - 8)), maxHeight: box.max, ...(box.up ? { bottom: window.innerHeight - box.top } : { top: box.top }) }}
            className="z-[60] overflow-auto rounded-md border border-[var(--line-strong)] bg-[var(--surface)] py-0.5 text-[var(--text)] shadow-lg"
          >
            {hits.map((o, i) => {
              const meta = (o.meta ?? []).filter(Boolean).join(" · ");
              return (
                <li
                  key={`${o.value}-${i}`}
                  id={`${lid}-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === at}
                  // 칸에서 커서를 빼앗지 않는다(누르는 순간 목록이 닫히지 않게)
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o)}
                  onMouseEnter={() => setAt(i)}
                  title={[o.value, meta, o.right].filter(Boolean).join(" · ")}
                  className={`flex cursor-pointer items-baseline gap-2 whitespace-nowrap px-2 py-1.5 ${i === at ? "bg-[var(--accent-soft)]" : ""}`}
                >
                  <span className="min-w-0 truncate">{o.value}</span>
                  {meta && <span className="min-w-0 shrink-[2] truncate text-[0.85em] text-[var(--muted)]">{meta}</span>}
                  {o.right && <span className="ml-auto shrink-0 pl-2 text-[0.9em] tabular-nums">{o.right}</span>}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
}
