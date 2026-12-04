"use client";
// 리본(data-tip 풍선 도움말)이 화면·창 밖으로 나가 잘리지 않게 자리를 고른다(대표 2026-12-04 '창밖으로 나가서 잘린다').
// 기본은 오른쪽(globals.css). 마우스를 올리거나 키보드로 닿을 때 남은 폭을 재서
// 오른쪽이 모자라면 왼쪽, 양쪽 다 모자라면 아래(오른쪽 끝에 가까우면 오른쪽 끝 맞춤)로 data-tip-side 를 단다.
// 창(dialog) 안이면 창 가장자리를, 아니면 화면 가장자리를 기준으로 한다.
import { useEffect } from "react";

const GAP = 6;
const EDGE = 8;

let ctx: CanvasRenderingContext2D | null = null;
function textWidth(text: string) {
  try {
    ctx ??= document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error();
    ctx.font = `500 12px ${getComputedStyle(document.body).fontFamily}`;
    return ctx.measureText(text).width + 16; // 좌우 안쪽 여백 8px씩
  } catch {
    return text.length * 12 + 16;
  }
}

export function place(el: HTMLElement) {
  const tip = el.dataset.tip;
  if (!tip) return;
  const w = textWidth(tip);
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

export function TipPlace() {
  useEffect(() => {
    const on = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-tip]");
      if (el) place(el);
    };
    document.addEventListener("pointerover", on, true);
    document.addEventListener("focusin", on, true);
    return () => {
      document.removeEventListener("pointerover", on, true);
      document.removeEventListener("focusin", on, true);
    };
  }, []);
  return null;
}
