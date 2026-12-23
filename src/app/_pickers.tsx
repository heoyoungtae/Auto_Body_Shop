"use client";
// 브라우저가 그리던 고르기 칸 목록·날짜 달력·시각 목록을 앱 모양으로(대표 2026-12-10 "추천대로 다 바꿔라").
// 화면마다 고치지 않고 여기 한 곳에서 앱 전체 고르기 칸(select)·날짜·달·날짜시각·시각 칸에 붙는다.
// - 글자 크기는 그 칸 글자 크기(앱 설정 › 글자 크기를 따름), 밝은/어두운 화면 색을 따른다.
// - 마우스로 쓰는 화면에서만. 휴대폰·태블릿(손가락)은 휴대폰이 띄우는 큰 고르기 그대로 둔다.
// - 값을 고르면 칸 값을 바꾸고 input·change 를 보내 화면 코드는 예전처럼 그대로 동작한다.
// - 날짜·시각은 칸에 직접 쳐도 된다(목록은 돕기만).
import { useEffect } from "react";

type Field = HTMLSelectElement | HTMLInputElement;

const DATE_TYPES = new Set(["date", "month", "datetime-local", "time"]);
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

let pop: HTMLDivElement | null = null;
let owner: Field | null = null;
let cleanup: (() => void) | null = null;

function finePointer() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function closePick() {
  cleanup?.();
  cleanup = null;
  pop?.remove();
  pop = null;
  owner = null;
}

/** React 가 값 바뀜을 알아채도록 원래 setter 로 넣고 input·change 를 보낸다 */
function setValue(el: Field, v: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function openPop(el: Field, cls: string) {
  closePick();
  const p = document.createElement("div");
  p.className = `pick-pop ${cls}`;
  p.style.fontSize = getComputedStyle(el).fontSize;
  // 칸에서 커서를 빼앗지 않는다
  p.addEventListener("mousedown", (e) => e.preventDefault());
  (el.closest("dialog[open]") ?? document.body).appendChild(p);
  pop = p;
  owner = el;
  return p;
}

/** 칸 바로 아래(자리가 없으면 위)에 놓는다 */
function placePop(el: Field, p: HTMLElement, minWidth = true) {
  const r = el.getBoundingClientRect();
  if (minWidth) p.style.minWidth = `${r.width}px`;
  const below = window.innerHeight - r.bottom - 8;
  const above = r.top - 8;
  const h = p.scrollHeight;
  const up = h > below && above > below;
  p.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
  const ph = Math.min(h, up ? above : below);
  p.style.top = `${up ? r.top - ph - 2 : r.bottom + 2}px`;
  const w = p.offsetWidth;
  p.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 8 - w))}px`;
}

/** 목록 안에서만 굴린다(화면 전체가 굴러 목록이 닫히지 않게) */
function showIn(box: HTMLElement, it: HTMLElement) {
  if (it.offsetTop < box.scrollTop) box.scrollTop = it.offsetTop;
  else if (it.offsetTop + it.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = it.offsetTop + it.offsetHeight - box.clientHeight;
}

// ── 고르기 칸(select) 목록 ──────────────────────────────────────
function openSelect(sel: HTMLSelectElement) {
  const p = openPop(sel, "pick-list");
  p.setAttribute("role", "listbox");
  const items: { o: HTMLOptionElement; li: HTMLElement }[] = [];
  let groupEl: HTMLOptGroupElement | null = null;
  for (const o of Array.from(sel.options)) {
    if (o.hidden) continue;
    const g = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
    if (g && g !== groupEl) {
      const h = document.createElement("div");
      h.className = "grp";
      h.textContent = g.label;
      p.appendChild(h);
    }
    groupEl = g;
    const li = document.createElement("div");
    li.setAttribute("role", "option");
    li.textContent = o.label || o.text || " ";
    if (o.selected) li.setAttribute("aria-selected", "true");
    if (o.disabled || g?.disabled) li.setAttribute("aria-disabled", "true");
    p.appendChild(li);
    items.push({ o, li });
  }
  let at = Math.max(0, items.findIndex((x) => x.o.selected));
  const mark = (i: number, scroll = true) => {
    items[at]?.li.classList.remove("on");
    at = i;
    items[at]?.li.classList.add("on");
    if (scroll && items[at]) showIn(p, items[at].li);
  };
  const pick = (i: number) => {
    const it = items[i];
    if (!it || it.li.getAttribute("aria-disabled")) return;
    closePick();
    if (sel.value !== it.o.value) setValue(sel, it.o.value);
    sel.focus();
  };
  items.forEach((it, i) => {
    it.li.addEventListener("mouseenter", () => mark(i, false));
    it.li.addEventListener("click", () => pick(i));
  });
  placePop(sel, p);
  mark(at);
  const step = (d: number) => {
    let i = at;
    for (let n = 0; n < items.length; n++) {
      i = Math.max(0, Math.min(items.length - 1, i + d));
      if (!items[i].li.getAttribute("aria-disabled")) break;
    }
    mark(i);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") step(1);
    else if (e.key === "ArrowUp") step(-1);
    else if (e.key === "Home") mark(0);
    else if (e.key === "End") mark(items.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(at);
    else if (e.key === "Escape") closePick();
    else if (e.key === "Tab") return closePick();
    else if (e.key.length === 1) {
      // 첫 글자로 찾기
      const k = e.key.toLowerCase();
      const i = items.findIndex((x, j) => j > at && x.li.textContent?.trim().toLowerCase().startsWith(k));
      const j = i >= 0 ? i : items.findIndex((x) => x.li.textContent?.trim().toLowerCase().startsWith(k));
      if (j >= 0) mark(j);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  sel.addEventListener("keydown", key, true);
  cleanup = () => sel.removeEventListener("keydown", key, true);
}

// ── 날짜·달·날짜시각 달력, 시각 목록 ───────────────────────────────
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function parseDay(v: string): Date | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1)) : null;
}

function openCalendar(inp: HTMLInputElement) {
  const type = kindOf(inp);
  const p = openPop(inp, "pick-cal");
  p.setAttribute("role", "dialog");
  p.setAttribute("aria-label", type === "month" ? "달 고르기" : "날짜 고르기");
  const today = new Date();
  const min = parseDay(inp.min);
  const max = parseDay(inp.max);
  const cur = () => parseDay(inp.value);
  let view = cur() ?? today;
  const timeOf = () => (/[T ](\d{2}:\d{2})/.exec(inp.value)?.[1] ?? "09:00");
  const choose = (d: Date) => {
    const v = type === "month" ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : type === "datetime-local" ? `${ymd(d)}${inp.dataset.pick ? " " : "T"}${timeOf()}` : ymd(d);
    closePick();
    setValue(inp, v);
    inp.focus();
  };
  const btn = (text: string, cls: string, on: () => void, label?: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    if (cls) b.className = cls;
    if (label) b.setAttribute("aria-label", label);
    b.addEventListener("click", on);
    return b;
  };
  const draw = () => {
    p.textContent = "";
    const hd = document.createElement("div");
    hd.className = "hd";
    const isMonth = type === "month";
    const title = document.createElement("span");
    title.textContent = isMonth ? `${view.getFullYear()}년` : `${view.getFullYear()}년 ${view.getMonth() + 1}월`;
    const move = (d: number) => () => {
      view = isMonth ? new Date(view.getFullYear() + d, 0, 1) : new Date(view.getFullYear(), view.getMonth() + d, 1);
      draw();
    };
    hd.append(btn("‹", "", move(-1), isMonth ? "앞 해" : "앞 달"), title, btn("›", "", move(1), isMonth ? "다음 해" : "다음 달"));
    p.appendChild(hd);
    const grid = document.createElement("div");
    grid.className = isMonth ? "grid m" : "grid";
    const sel = cur();
    if (isMonth) {
      for (let m = 0; m < 12; m++) {
        const d = new Date(view.getFullYear(), m, 1);
        const last = new Date(view.getFullYear(), m + 1, 0);
        const b = btn(`${m + 1}월`, "", () => choose(d));
        if (sel && sel.getFullYear() === d.getFullYear() && sel.getMonth() === m) b.classList.add("sel");
        if (today.getFullYear() === d.getFullYear() && today.getMonth() === m) b.classList.add("today");
        if ((min && last < min) || (max && d > max)) b.disabled = true;
        grid.appendChild(b);
      }
    } else {
      WEEK.forEach((w, i) => {
        const s = document.createElement("span");
        s.textContent = w;
        if (i === 0) s.className = "sun";
        if (i === 6) s.className = "sat";
        grid.appendChild(s);
      });
      const first = new Date(view.getFullYear(), view.getMonth(), 1);
      const start = new Date(first);
      start.setDate(1 - first.getDay());
      for (let i = 0; i < 42; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        if (i >= 35 && d.getMonth() !== view.getMonth()) break; // 다섯 주로 끝나는 달
        const cls = [d.getDay() === 0 ? "sun" : d.getDay() === 6 ? "sat" : "", d.getMonth() !== view.getMonth() ? "out" : "", ymd(d) === ymd(today) ? "today" : "", sel && ymd(d) === ymd(sel) ? "sel" : ""].filter(Boolean).join(" ");
        const b = btn(String(d.getDate()), cls, () => choose(d), `${d.getMonth() + 1}월 ${d.getDate()}일`);
        if ((min && d < min) || (max && d > max)) b.disabled = true;
        grid.appendChild(b);
      }
    }
    p.appendChild(grid);
    const ft = document.createElement("div");
    ft.className = "ft";
    ft.appendChild(btn(isMonth ? "이번 달" : "오늘", "", () => choose(today)));
    if (!inp.required && inp.value)
      ft.appendChild(
        btn("지우기", "", () => {
          closePick();
          setValue(inp, "");
          inp.focus();
        }),
      );
    p.appendChild(ft);
    placePop(inp, p, false);
  };
  draw();
  // 칸에 직접 치면 달력도 그 달로
  const typed = () => {
    const d = cur();
    if (d && (d.getFullYear() !== view.getFullYear() || d.getMonth() !== view.getMonth())) {
      view = d;
      draw();
    } else if (d) draw();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closePick();
    } else if (e.key === "Tab") closePick();
  };
  inp.addEventListener("input", typed);
  inp.addEventListener("keydown", key, true);
  cleanup = () => {
    inp.removeEventListener("input", typed);
    inp.removeEventListener("keydown", key, true);
  };
}

function openTime(inp: HTMLInputElement) {
  const p = openPop(inp, "pick-list");
  p.setAttribute("role", "listbox");
  // 칸에 정한 간격(step, 초)이 1분보다 크면 그 간격, 아니면 30분마다
  const stepMin = Math.max(5, Number(inp.step) >= 60 ? Math.round(Number(inp.step) / 60) : 30);
  const toMin = (v: string) => {
    const m = /^(\d{2}):(\d{2})/.exec(v);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const lo = toMin(inp.min) ?? 0;
  const hi = toMin(inp.max) ?? 24 * 60 - 1;
  const cur = toMin(inp.value);
  let near: HTMLElement | null = null;
  let best = Infinity;
  for (let m = lo; m <= hi; m += stepMin) {
    const v = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
    const li = document.createElement("div");
    li.setAttribute("role", "option");
    li.textContent = `${m < 720 ? "오전" : "오후"} ${pad(((Math.floor(m / 60) + 11) % 12) + 1)}:${pad(m % 60)}`;
    if (cur === m) li.setAttribute("aria-selected", "true");
    li.addEventListener("mouseenter", () => {
      p.querySelector(".on")?.classList.remove("on");
      li.classList.add("on");
    });
    li.addEventListener("click", () => {
      closePick();
      setValue(inp, v);
      inp.focus();
    });
    const gap = Math.abs((cur ?? 9 * 60) - m);
    if (gap < best) {
      best = gap;
      near = li;
    }
    p.appendChild(li);
  }
  placePop(inp, p);
  if (near) p.scrollTop = near.offsetTop - (p.clientHeight - near.offsetHeight) / 2;
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closePick();
    } else if (e.key === "Tab") closePick();
  };
  inp.addEventListener("keydown", key, true);
  inp.addEventListener("input", closePick, { once: true });
  cleanup = () => {
    inp.removeEventListener("keydown", key, true);
    inp.removeEventListener("input", closePick);
  };
}

/** 앱 자체 칸에 숫자로 친 값을 모양에 맞춤: 20261223·2026.12.23 → 2026-12-23, 202612 → 2026-12, 930·0930 → 09:30 */
export function shapePick(kind: string, raw: string): string {
  const v = raw.trim();
  if (!v) return "";
  const d = v.replace(/\D/g, "");
  const p2 = (x: string) => x.padStart(2, "0");
  if (kind === "date") {
    const m = /^(\d{4})\D*(\d{1,2})\D*(\d{1,2})$/.exec(v) ?? (d.length === 8 ? [v, d.slice(0, 4), d.slice(4, 6), d.slice(6)] : null);
    return m ? `${m[1]}-${p2(m[2])}-${p2(m[3])}` : v;
  }
  if (kind === "month") {
    const m = /^(\d{4})\D*(\d{1,2})$/.exec(v) ?? (d.length === 6 ? [v, d.slice(0, 4), d.slice(4)] : null);
    return m ? `${m[1]}-${p2(m[2])}` : v;
  }
  if (kind === "time") {
    const m = /^(\d{1,2})\D+(\d{2})$/.exec(v) ?? (d.length === 3 || d.length === 4 ? [v, d.slice(0, d.length - 2), d.slice(-2)] : null);
    return m ? `${p2(m[1])}:${m[2]}` : v;
  }
  if (kind === "datetime-local") {
    const m = /^(\d{4})\D*(\d{1,2})\D*(\d{1,2})\D+(\d{1,2})\D*(\d{2})$/.exec(v) ?? (d.length === 12 ? [v, d.slice(0, 4), d.slice(4, 6), d.slice(6, 8), d.slice(8, 10), d.slice(10)] : null);
    return m ? `${m[1]}-${p2(m[2])}-${p2(m[3])} ${p2(m[4])}:${m[5]}` : v;
  }
  return v;
}

/** 칸 종류: 앱 자체 칸(type=text + data-pick="month" 등, 대표 2026-12-23 "내장 브라우저 기능은 안쓴다")은 data-pick 을 따른다 */
const kindOf = (el: HTMLInputElement) => el.dataset.pick ?? el.type;
/** 앱 자체 칸은 손가락 화면에서도 앱 달력(브라우저 달력이 없으므로) */
const appOnly = (el: Field) => el instanceof HTMLInputElement && !!el.dataset.pick;

function pickable(t: EventTarget | null): Field | null {
  if (t instanceof HTMLSelectElement) {
    if (t.multiple || t.size > 1 || t.disabled) return null;
    return t;
  }
  if (t instanceof HTMLInputElement && DATE_TYPES.has(kindOf(t)) && !t.disabled && !t.readOnly) return t;
  return null;
}

function open(el: Field) {
  if (el instanceof HTMLSelectElement) openSelect(el);
  else if (kindOf(el) === "time") openTime(el);
  else openCalendar(el);
}

export function Pickers() {
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (pop && e.target instanceof Node && pop.contains(e.target)) return;
      const el = pickable(e.target);
      if (!el || e.button !== 0 || (!finePointer() && !appOnly(el))) {
        if (pop && e.target !== owner) closePick();
        return;
      }
      if (el instanceof HTMLSelectElement) {
        // 브라우저 목록 대신 앱 목록
        e.preventDefault();
        el.focus();
        if (owner === el) closePick();
        else open(el);
      } else if (owner !== el) {
        // 날짜·시각 칸은 누른 자리에 커서가 가도록 막지 않는다
        setTimeout(() => open(el), 0);
      }
    };
    const key = (e: KeyboardEvent) => {
      const el = pickable(e.target);
      if (!el || (!finePointer() && !appOnly(el)) || owner === el) return;
      // 브라우저 목록·달력을 여는 키(Alt+↓, F4, 고르기 칸의 스페이스·Enter)는 앱 것을 연다
      const opener = (e.altKey && e.key === "ArrowDown") || e.key === "F4" || (el instanceof HTMLSelectElement && (e.key === " " || e.key === "Enter"));
      if (!opener) return;
      e.preventDefault();
      open(el);
    };
    const away = (e: Event) => {
      if (pop && !(e.target instanceof Node && pop.contains(e.target))) closePick();
    };
    // 앱 자체 칸에서 벗어나면 친 값을 모양에 맞춘다
    const out = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement) || !t.dataset.pick) return;
      const v = shapePick(t.dataset.pick, t.value);
      if (v !== t.value) setValue(t, v);
    };
    document.addEventListener("focusout", out, true);
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", closePick);
    window.addEventListener("blur", closePick);
    return () => {
      document.removeEventListener("focusout", out, true);
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", closePick);
      window.removeEventListener("blur", closePick);
      closePick();
    };
  }, []);
  return null;
}
