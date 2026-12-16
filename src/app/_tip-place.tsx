"use client";
// 리본(data-tip 풍선 도움말)이 화면·창 밖으로 나가 잘리지 않게 자리를 고른다(대표 2026-12-04 '창밖으로 나가서 잘린다').
// 기본은 오른쪽(globals.css). 마우스를 올리거나 키보드로 닿을 때 남은 폭을 재서
// 오른쪽이 모자라면 왼쪽, 양쪽 다 모자라면 아래(오른쪽 끝에 가까우면 오른쪽 끝 맞춤)로 data-tip-side 를 단다.
// 창(dialog) 안이면 창 가장자리를, 아니면 화면 가장자리를 기준으로 한다.
//
// 잘린 글 리본(대표 2026-12-09 "…으로 나타낼 때만 리본, 글자 크기는 목록과 같게, 앱 설정 글자 크기로"):
// 한 줄로 잘리는 칸(truncate·text-overflow: ellipsis)이나 몇 줄로 자르는 칸(line-clamp)에 마우스를 올리면
// 글이 실제로 잘렸을 때만 그 칸 자리에 겹쳐 전체 글을 보인다. 글자 크기·굵기·글꼴은 그 칸 그대로라
// 앱 설정 › 글자 크기를 따른다. 브라우저 기본 말풍선(title)은 크기를 못 바꾸고 안 잘려도 뜨므로 이런 칸에서는 뺀다.
import { useEffect } from "react";

const GAP = 6;
const EDGE = 8;

let ctx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, el: HTMLElement) {
  // 리본 글자 크기 = 0.875rem(앱 설정 글자 크기를 따름), 좌우 안쪽 여백 0.5rem씩
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const size = rem * 0.875;
  try {
    ctx ??= document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error();
    ctx.font = `500 ${size}px ${getComputedStyle(el).fontFamily}`;
    return ctx.measureText(text).width + rem;
  } catch {
    return text.length * size + rem;
  }
}

export function place(el: HTMLElement) {
  const tip = el.dataset.tip;
  if (!tip) return;
  const w = textWidth(tip, el);
  const r = el.getBoundingClientRect();
  // 대화 창이나 가로 스크롤 칸(표) 안이면 그 칸 밖은 잘려 보이지 않으므로 그 칸을 끝으로 본다(대표 2026-12-16 "리본도 화면을 벗어난다")
  const box = (el.closest("dialog") ?? clipParent(el))?.getBoundingClientRect();
  const left = (box?.left ?? 0) + EDGE;
  const right = (box?.right ?? window.innerWidth) - EDGE;
  let side = "";
  if (r.right + GAP + w > right) {
    if (r.left - GAP - w >= left) side = "left";
    else side = r.right - w >= left ? "below-end" : "below";
  }
  if (side) el.dataset.tipSide = side;
  else delete el.dataset.tipSide;
}

/** 넘치는 것을 잘라 내는 가장 가까운 윗칸(overflow 가 visible 이 아님) */
function clipParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") return p;
  }
  return null;
}

/** 글을 자르는 칸인가(한 줄 … 또는 몇 줄 자르기) */
function cuts(el: Element) {
  const s = getComputedStyle(el);
  if (s.textOverflow === "ellipsis" && s.overflowX !== "visible") return true;
  const clamp = s.getPropertyValue("-webkit-line-clamp");
  return !!clamp && clamp !== "none";
}

/** 마우스 아래에서 가장 가까운, 글을 자르는 칸(몇 단계 위까지만 본다) */
export function cutHost(from: Element | null): HTMLElement | null {
  let el: Element | null = from;
  for (let i = 0; el && el !== document.body && i < 5; i++, el = el.parentElement) {
    if (el instanceof HTMLElement && !el.closest("[data-tip]") && cuts(el)) return el;
  }
  return null;
}

/** 지금 실제로 잘려 있는가 */
export function isCut(el: HTMLElement) {
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

/** 보일 글: 화면이 따로 준 전체 글(title)이 있으면 그것, 없으면 칸 글 */
function fullText(el: HTMLElement) {
  if (el.hasAttribute("title")) {
    el.dataset.cutTitle = el.getAttribute("title") ?? "";
    el.removeAttribute("title"); // 브라우저 기본 말풍선은 띄우지 않는다
  }
  const t = el.dataset.cutTitle || el.innerText || el.textContent || "";
  return t.replace(/\s+/g, " ").trim();
}

let cutTip: HTMLDivElement | null = null;
let cutOn: HTMLElement | null = null;
let wait: ReturnType<typeof setTimeout> | null = null;

export function hideCut() {
  if (wait) clearTimeout(wait);
  wait = null;
  cutTip?.remove();
  cutTip = null;
  cutOn = null;
}

/** 떠 있는 리본 하나를 만든다(창 안이면 창에 붙여야 맨 위 층에 보인다) */
function floatTip(el: Element, cls: string, text: string) {
  const tip = document.createElement("div");
  tip.className = cls;
  tip.setAttribute("role", "tooltip");
  tip.textContent = text;
  (el.closest("dialog[open]") ?? document.body).appendChild(tip);
  return tip;
}

/** 자리 잡기: 화면 안으로 당긴다 */
function clampPut(tip: HTMLElement, x: number, y: number) {
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  x = Math.max(EDGE, Math.min(x, window.innerWidth - EDGE - w));
  y = Math.max(EDGE, Math.min(y, window.innerHeight - EDGE - h));
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function showCut(el: HTMLElement) {
  const text = fullText(el);
  if (!isCut(el) || !text) return hideCut();
  if (cutOn === el && cutTip) return;
  hideCut();
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const tip = floatTip(el, "cut-tip", text);
  // 칸 글과 같은 크기·굵기·글꼴(앱 설정 글자 크기를 그대로 따름)
  tip.style.fontSize = s.fontSize;
  tip.style.fontWeight = s.fontWeight;
  tip.style.fontFamily = s.fontFamily;
  tip.style.lineHeight = s.lineHeight;
  tip.style.letterSpacing = s.letterSpacing;
  const padL = parseFloat(s.paddingLeft) || 0;
  const tipPad = parseFloat(getComputedStyle(tip).paddingLeft) || 0;
  const h = tip.offsetHeight;
  // 칸 글이 시작하는 자리에 리본 글이 겹치게(글이 옆으로 이어져 보이도록)
  const clamp = s.getPropertyValue("-webkit-line-clamp");
  const y = clamp && clamp !== "none" ? r.top - (parseFloat(getComputedStyle(tip).paddingTop) || 0) : r.top + (Math.min(r.height, el.clientHeight || r.height) - h) / 2;
  clampPut(tip, r.left + padL - tipPad, y);
  cutTip = tip;
  cutOn = el;
}

// ── 설명 리본(대표 2026-12-10 "추천대로 다 바꿔라"): 단추·링크의 title(브라우저 기본 말풍선, 작고 크기를 못 바꿈)을
//    앱 리본으로 바꿔 보인다. 글자 크기는 앱 설정 › 글자 크기를 따른다(0.875rem). 잠깐 머물러야 뜬다.
function titleHost(from: Element | null): HTMLElement | SVGElement | null {
  const el = from?.closest?.<HTMLElement | SVGElement>("[title], [data-title-tip]") ?? null;
  if (!el || el.closest("[data-tip]")) return null;
  return el;
}

function titleText(el: HTMLElement | SVGElement) {
  const t = el.getAttribute("title");
  if (t !== null) {
    // 브라우저 말풍선은 띄우지 않는다. 글만 있던 단추(아이콘)는 화면 읽기 이름으로 남긴다
    el.removeAttribute("title");
    el.setAttribute("data-title-tip", t);
    if (!el.getAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", t);
  }
  return (el.getAttribute("data-title-tip") ?? "").trim();
}

function showTitle(el: HTMLElement | SVGElement, now = false) {
  const text = titleText(el);
  if (!text) return hideCut();
  if (cutOn === el && (cutTip || wait)) return;
  hideCut();
  cutOn = el as HTMLElement;
  const put = () => {
    wait = null;
    if (cutOn !== el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    const tip = floatTip(el, "title-tip", text);
    const h = tip.offsetHeight;
    // 기본은 아래, 아래 자리가 없으면 위
    const y = r.bottom + GAP + h > window.innerHeight - EDGE ? r.top - GAP - h : r.bottom + GAP;
    clampPut(tip, r.left, y);
    cutTip = tip;
  };
  if (now) put();
  else wait = setTimeout(put, 350);
}

// ── 필수 칸 알림(대표 2026-12-10): 비운 필수 칸으로 저장하면 브라우저가 띄우던 "이 입력란을 작성하세요" 풍선 대신
//    앱 모양 알림을 그 칸 바로 아래에 보인다. 글자 크기는 그 칸 글자 크기.
let badTip: HTMLDivElement | null = null;
let badAt = 0;
let badOff: (() => void) | null = null;
export function hideBad() {
  badOff?.();
  badOff = null;
  badTip?.remove();
  badTip = null;
}
function onInvalid(e: Event) {
  const el = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  e.preventDefault();
  const now = Date.now();
  if (now - badAt < 200) return; // 한 번 저장에 첫 칸만
  badAt = now;
  const msg = el.validationMessage || "이 칸을 채워 주세요";
  // 접힌 패널이 펼쳐질 틈을 준 뒤 보인다(_fold.tsx 가 invalid 때 펼친다)
  setTimeout(() => {
    hideBad();
    const vis = (el as HTMLElement).getClientRects().length > 0;
    const target = (vis ? el : el.closest("label, [data-field], section") ?? el) as HTMLElement;
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    try {
      (el as HTMLElement).focus({ preventScroll: true });
    } catch {}
    const tip = floatTip(el, "bad-tip", `⚠ ${msg}`);
    tip.style.fontSize = getComputedStyle(el).fontSize;
    const place = () => {
      const r = target.getBoundingClientRect();
      clampPut(tip, r.left, r.bottom + GAP);
    };
    place();
    setTimeout(place, 400); // 부드럽게 굴러간 뒤 다시 맞춤
    badTip = tip;
    const off = () => hideBad();
    const timer = setTimeout(off, 5000);
    el.addEventListener("input", off, { once: true });
    el.addEventListener("change", off, { once: true });
    badOff = () => {
      clearTimeout(timer);
      el.removeEventListener("input", off);
      el.removeEventListener("change", off);
    };
  }, 60);
}

function onScroll() {
  hideCut();
  if (badTip && Date.now() - badAt > 800) hideBad();
}

export function TipPlace() {
  useEffect(() => {
    const on = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-tip]");
      if (el) place(el);
    };
    const hover = window.matchMedia("(hover: hover)");
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !hover.matches) return;
      const t = e.target as Element | null;
      const el = cutHost(t);
      if (el) return showCut(el);
      const ti = titleHost(t);
      if (ti) return showTitle(ti);
      if (cutOn && !cutOn.contains(e.target as Node)) hideCut();
    };
    const out = (e: PointerEvent) => {
      if (cutOn && !(e.relatedTarget instanceof Node && cutOn.contains(e.relatedTarget))) hideCut();
    };
    document.addEventListener("pointerover", on, true);
    document.addEventListener("focusin", on, true);
    document.addEventListener("pointerover", over, true);
    document.addEventListener("pointerout", out, true);
    document.addEventListener("pointerdown", hideCut, true);
    document.addEventListener("invalid", onInvalid, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", hideCut);
    return () => {
      document.removeEventListener("pointerover", on, true);
      document.removeEventListener("focusin", on, true);
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("pointerout", out, true);
      document.removeEventListener("pointerdown", hideCut, true);
      document.removeEventListener("invalid", onInvalid, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", hideCut);
      hideCut();
      hideBad();
    };
  }, []);
  return null;
}
