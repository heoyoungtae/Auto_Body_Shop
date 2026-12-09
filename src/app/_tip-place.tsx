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
  const box = el.closest("dialog")?.getBoundingClientRect();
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

function hideCut() {
  cutTip?.remove();
  cutTip = null;
  cutOn = null;
}

function showCut(el: HTMLElement) {
  const text = fullText(el);
  if (!isCut(el) || !text) return hideCut();
  if (cutOn === el && cutTip) return;
  hideCut();
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const tip = document.createElement("div");
  tip.className = "cut-tip";
  tip.setAttribute("role", "tooltip");
  tip.textContent = text;
  // 칸 글과 같은 크기·굵기·글꼴(앱 설정 글자 크기를 그대로 따름)
  tip.style.fontSize = s.fontSize;
  tip.style.fontWeight = s.fontWeight;
  tip.style.fontFamily = s.fontFamily;
  tip.style.lineHeight = s.lineHeight;
  tip.style.letterSpacing = s.letterSpacing;
  // 창(dialog)은 맨 위 층이라 그 안에 붙여야 보인다
  (el.closest("dialog[open]") ?? document.body).appendChild(tip);
  const padL = parseFloat(s.paddingLeft) || 0;
  const tipPad = parseFloat(getComputedStyle(tip).paddingLeft) || 0;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  // 칸 글이 시작하는 자리에 리본 글이 겹치게(글이 옆으로 이어져 보이도록), 창 끝이면 안으로 당긴다
  let x = r.left + padL - tipPad;
  x = Math.min(x, window.innerWidth - EDGE - w);
  x = Math.max(x, EDGE);
  let y = r.top + (Math.min(r.height, el.clientHeight || r.height) - h) / 2;
  if (s.getPropertyValue("-webkit-line-clamp") && s.getPropertyValue("-webkit-line-clamp") !== "none") y = r.top - (parseFloat(getComputedStyle(tip).paddingTop) || 0);
  y = Math.min(y, window.innerHeight - EDGE - h);
  y = Math.max(y, EDGE);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
  cutTip = tip;
  cutOn = el;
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
      const el = cutHost(e.target as Element | null);
      if (el) showCut(el);
      else if (cutOn && !cutOn.contains(e.target as Node)) hideCut();
    };
    const out = (e: PointerEvent) => {
      if (cutOn && !(e.relatedTarget instanceof Node && cutOn.contains(e.relatedTarget))) hideCut();
    };
    document.addEventListener("pointerover", on, true);
    document.addEventListener("focusin", on, true);
    document.addEventListener("pointerover", over, true);
    document.addEventListener("pointerout", out, true);
    document.addEventListener("pointerdown", hideCut, true);
    window.addEventListener("scroll", hideCut, true);
    window.addEventListener("blur", hideCut);
    return () => {
      document.removeEventListener("pointerover", on, true);
      document.removeEventListener("focusin", on, true);
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("pointerout", out, true);
      document.removeEventListener("pointerdown", hideCut, true);
      window.removeEventListener("scroll", hideCut, true);
      window.removeEventListener("blur", hideCut);
      hideCut();
    };
  }, []);
  return null;
}
