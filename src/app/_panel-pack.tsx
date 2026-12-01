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
  for (const c of Array.from(g.children) as HTMLElement[]) {
    c.style.removeProperty("grid-row-end");
    c.style.removeProperty("align-self");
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
  if (kids.length !== 2 || cols(g) !== 2 || g.closest("[data-no-pack], .report-sheet") || !matchMedia("(min-width: 1024px)").matches) return clear();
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

function pack(g: HTMLElement) {
  if (g.closest("[data-no-pack], .report-sheet, [data-print]")) return unpack(g);
  const kids = (Array.from(g.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
  // Panels 틀(data-pack)은 늘, 그 밖의 grid 는 패널만 3개 이상 든 것만
  const own = g.dataset.pack !== undefined;
  if (kids.length < (own ? 2 : 3) || (!own && !kids.every(isPanel)) || cols(g) < 2) return unpack(g);
  // 오른쪽 붙박이 칸(sticky)이 있는 2단 배치는 그대로(내려도 따라오므로 빈 곳이 아님)
  if (kids.some((c) => getComputedStyle(c).position === "sticky")) return unpack(g);
  const gap = g.dataset.packed ? Number(g.dataset.gap) : parseFloat(getComputedStyle(g).rowGap) || 0;
  if (!g.dataset.packed) {
    g.dataset.gap = String(gap);
    g.dataset.packed = "1";
    g.style.gridAutoRows = `${UNIT}px`;
    g.style.rowGap = "0px";
  }
  for (const c of kids) c.style.alignSelf = "start";
  for (const c of kids) {
    const h = c.getBoundingClientRect().height;
    c.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h + gap) / UNIT))}`;
  }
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
