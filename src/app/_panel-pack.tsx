"use client";
// 패널 빈 공간 없애기(대표 지시 2026-12-01 "패널 배치로 인해 빈 공간이 생기지 않도록").
// 화면마다 고치지 않고, 본문 안에서 패널(section·fieldset·details·패널 묶음)을 여러 열로 나란히 놓은 grid 를 찾아
// '벽돌 쌓기'로 바꾼다. 같은 줄의 긴 패널에 맞춰 짧은 패널이 늘어나 속이 비거나, 짧은 패널 아래가 비는 대신,
// 다음 패널이 그 열의 바로 아래로 올라붙는다. 순서는 그대로(왼쪽→오른쪽, 위→아래 빈 곳 순).
// 열 수·폭은 화면이 정한 그대로 두고, 한 열(휴대폰)이면 손대지 않는다. 숫자 상자처럼 높이가 같은 줄은 그대로 둔다.
// 붙이면 안 되는 grid 는 data-no-pack 을 붙인다.
import { usePathname } from "next/navigation";
import { useEffect } from "react";

const UNIT = 4; // 줄 높이(px). 작을수록 정확하다

const isPanel = (el: Element) => {
  const t = el.tagName;
  if (t === "SECTION" || t === "FIELDSET" || t === "DETAILS" || t === "ARTICLE") return true;
  // 패널을 위아래로 쌓은 열 상자(div > section, section …)
  return t === "DIV" && el.firstElementChild?.tagName === "SECTION";
};

function cols(g: HTMLElement) {
  return getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length;
}

function unpack(g: HTMLElement) {
  if (!g.dataset.packed) return;
  delete g.dataset.packed;
  g.style.removeProperty("grid-auto-rows");
  g.style.removeProperty("row-gap");
  g.style.removeProperty("margin-bottom");
  for (const c of Array.from(g.children) as HTMLElement[]) {
    c.style.removeProperty("grid-row-end");
    c.style.removeProperty("align-self");
    c.style.removeProperty("margin-bottom");
    hideMore(c);
  }
}

/**
 * 본문·옆 칸 2단(목록 + 새로 쓰기 같은)에서 옆 칸이 훨씬 짧으면, 짧은 칸을 화면 위에 붙여(sticky) 내려도 따라오게 한다.
 * 긴 칸을 읽는 동안 옆이 비어 보이지 않는다. 짧은 칸이 화면보다 길면 붙이지 않는다.
 */
function stickSide(g: HTMLElement) {
  const kids = (Array.from(g.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
  const clear = () => {
    for (const c of Array.from(g.children) as HTMLElement[]) {
      if (c.dataset.autoStick) {
        delete c.dataset.autoStick;
        c.style.removeProperty("position");
        c.style.removeProperty("top");
        c.style.removeProperty("align-self");
      }
    }
  };
  if (kids.length !== 2 || cols(g) < 2 || g.closest("[data-no-pack], .report-sheet") || !matchMedia("(min-width: 1024px)").matches) return clear();
  const [a, b] = kids.map((k) => k.getBoundingClientRect());
  if (Math.abs(a.top - b.top) > 4) return clear();
  // 이미 붙여 놓았으면 그 칸은 제 높이, 아니면 내용 높이로 잰다
  const inner = (k: HTMLElement) => {
    let top = Infinity, bottom = -Infinity;
    for (const c of Array.from(k.children)) {
      const r = c.getBoundingClientRect();
      if (r.height) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
    }
    if (bottom < top) return k.scrollHeight;
    const cs = getComputedStyle(k);
    // 늘어난(stretch) 높이가 아니라 내용 높이: 안쪽 요소들의 위·아래 + 안 여백
    return bottom - top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  };
  const h = kids.map(inner);
  const short = h[0] < h[1] ? 0 : 1;
  const k = kids[short];
  if (getComputedStyle(k).position === "sticky" && !k.dataset.autoStick) return;
  if (h[1 - short] - h[short] > 300 && h[short] < innerHeight - 120) {
    k.dataset.autoStick = "1";
    k.style.position = "sticky";
    k.style.top = "4.5rem";
    k.style.alignSelf = "start";
  } else clear();
}

/** 펼쳐 보인 '더 보기' 줄(data-more) — 패널을 늘린 만큼 목록을 더 보여 빈 곳을 채운 것 */
const shownMore = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>("[data-more]:not([hidden])"));

/** 패널의 제 높이(늘어난 높이가 아니라 내용 높이). 늘려서 더 보여 준 줄은 빼고 잰다 */
function natural(c: HTMLElement) {
  let top = Infinity, bottom = -Infinity;
  for (const k of Array.from(c.children)) {
    const r = k.getBoundingClientRect();
    if (r.height) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
  }
  if (bottom < top) return c.getBoundingClientRect().height;
  const cs = getComputedStyle(c);
  const extra = shownMore(c).reduce((n, e) => n + e.getBoundingClientRect().height, 0);
  return bottom - top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) - extra;
}

function hideMore(c: HTMLElement) {
  for (const e of shownMore(c)) e.hidden = true;
}

/**
 * 같은 띠(넓은 패널 사이) 안에서 열마다 마지막 패널을 가장 긴 열의 바닥까지 늘려, 패널 바닥이 한 줄로 맞게 한다(대표 지시 2026-12-01 "패널의 높이가 자동으로 맞춰지게").
 * 늘린 패널에 숨겨 둔 목록 줄(data-more)이 있으면 들어가는 만큼 더 보여 안쪽이 비지 않게 한다.
 */
function equalize(kids: HTMLElement[], gap: number) {
  const segs: HTMLElement[][] = [[]];
  const full = Math.max(...kids.map((k) => k.getBoundingClientRect().width));
  for (const k of kids) {
    const wide = k.dataset.wide !== undefined || (kids.length > 1 && k.getBoundingClientRect().width >= full - 1 && kids.some((o) => o.getBoundingClientRect().width < full - 1));
    if (wide) segs.push([], []);
    else segs[segs.length - 1].push(k);
  }
  for (const seg of segs) {
    if (seg.length < 2) continue;
    const rects = seg.map((k) => k.getBoundingClientRect());
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const last = new Map<number, number>();
    seg.forEach((_, i) => {
      const col = Math.round(rects[i].left);
      const j = last.get(col);
      if (j === undefined || rects[i].bottom > rects[j].bottom) last.set(col, i);
    });
    if (last.size < 2) continue;
    for (const i of last.values()) {
      const k = seg[i];
      const lack = bottom - rects[i].bottom;
      if (lack < 1) continue;
      const span = Number(k.style.gridRowEnd.replace("span ", "")) || 1;
      k.style.gridRowEnd = `span ${span + Math.round(lack / UNIT)}`;
      k.style.alignSelf = "stretch";
      // 칸 자리에는 아래 간격(gap)까지 들어 있으므로, 늘린 패널은 그만큼 아래를 비워 다른 열 바닥과 정확히 맞춘다
      k.style.marginBottom = `${gap}px`;
      // 늘어난 자리만큼 숨긴 목록 줄을 하나씩 보인다(넘치면 되돌림)
      const room = rects[i].height + lack;
      for (const e of Array.from(k.querySelectorAll<HTMLElement>("[data-more][hidden]"))) {
        e.hidden = false;
        if (natural(k) + shownMore(k).reduce((n, x) => n + x.getBoundingClientRect().height, 0) > room) {
          e.hidden = true;
          break;
        }
      }
    }
  }
}

function pack(g: HTMLElement) {
  if (g.closest("[data-no-pack], .report-sheet, [data-print]")) return unpack(g);
  const kids = (Array.from(g.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
  // Panels 틀(data-pack)은 늘, 그 밖의 grid 는 패널만 3개 이상 든 것만
  const own = g.dataset.pack !== undefined;
  if (kids.length < (own ? 2 : 3) || (!own && !kids.every(isPanel)) || cols(g) < 2) return unpack(g);
  // 오른쪽 붙박이 칸(sticky)이 있는 2단 배치는 그대로(내려도 따라오므로 빈 곳이 아님)
  if (kids.some((c) => getComputedStyle(c).position === "sticky" && !c.dataset.autoStick)) return unpack(g);
  // 세로 간격은 가로 간격(공통 값 --gap)과 같게
  const gap = parseFloat(getComputedStyle(g).columnGap) || 0;
  if (!g.dataset.packed) {
    g.dataset.packed = "1";
    g.style.gridAutoRows = `${UNIT}px`;
    g.style.rowGap = "0px";
  }
  // 칸마다 아래 간격을 품고 있어 틀 맨 아래에 간격 하나가 더 남는다. 그만큼 당겨 다음 블록과의 간격도 같은 값으로
  g.style.setProperty("margin-bottom", `-${gap}px`, "important");
  const h = kids.map(natural);
  kids.forEach((c, i) => {
    c.style.alignSelf = "start";
    c.style.removeProperty("margin-bottom");
    c.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h[i] + gap) / UNIT))}`;
  });
  kids.forEach(hideMore);
  equalize(kids, gap);
}

export function PanelPack() {
  const path = usePathname();
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main || path.endsWith("/print")) return;
    let frame = 0;
    const ro = new ResizeObserver(() => schedule());
    const watched = new Set<Element>();
    const run = () => {
      frame = 0;
      main.querySelectorAll<HTMLElement>(".grid").forEach((g) => {
        if (getComputedStyle(g).display !== "grid") return unpack(g);
        pack(g);
        if (!g.dataset.packed) stickSide(g);
        if (g.dataset.packed)
          for (const c of Array.from(g.children)) {
            if (!watched.has(c)) {
              watched.add(c);
              ro.observe(c);
            }
          }
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    const mo = new MutationObserver(schedule);
    mo.observe(main, { childList: true, subtree: true });
    // 화면 폭이 바뀌면 열 수가 바뀔 수 있으므로 다시 잰다(풀었다가 다시)
    const onResize = () => {
      main.querySelectorAll<HTMLElement>("[data-packed]").forEach(unpack);
      schedule();
    };
    window.addEventListener("resize", onResize);
    return () => {
      mo.disconnect();
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [path]);
  return null;
}
