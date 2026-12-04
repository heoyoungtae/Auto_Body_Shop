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
  return (t === "DIV" || t === "FORM") && el.firstElementChild?.tagName === "SECTION";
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
    c.style.removeProperty("grid-row-start");
    c.style.removeProperty("height");
    c.style.removeProperty("align-self");
    c.style.removeProperty("margin-bottom");
    hideMore(c);
  }
}

/**
 * 본문·옆 칸 2단(달력 + 그날 일정, 목록 + 새로 쓰기 같은)은 두 칸의 높이를 맞춘다(대표 지시 2026-12-02 "자동 맞춤").
 * 짧은 칸을 긴 칸 바닥까지 늘리고(items-start 로 막아 둔 화면도), 칸이 패널 여러 개를 쌓은 열 상자면 마지막 패널을 늘린다.
 * 늘린 패널에 숨겨 둔 목록 줄(data-more)이 있으면 들어가는 만큼 더 보인다.
 */
function matchSide(g: HTMLElement) {
  unfloat(g);
  const kids = (Array.from(g.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
  const clear = () => {
    for (const c of Array.from(g.children) as HTMLElement[]) {
      if (!c.dataset.autoMatch) continue;
      delete c.dataset.autoMatch;
      c.style.removeProperty("align-self");
      if (c.tagName !== "SECTION") (c.lastElementChild as HTMLElement | null)?.style.removeProperty("min-height");
      hideMore(c);
    }
  };
  if (kids.length !== 2 || cols(g) < 2 || g.closest("[data-no-pack], .report-sheet, [data-print]") || !kids.every(isPanel)) return clear();
  if (kids.some((c) => getComputedStyle(c).position === "sticky")) return clear();
  const [a, b] = kids.map((k) => k.getBoundingClientRect());
  if (Math.abs(a.top - b.top) > 4 || a.left === b.left) return clear();
  for (const k of kids) {
    k.dataset.autoMatch = "1";
    k.style.alignSelf = "stretch";
  }
  // 한쪽이 패널 여러 개를 쌓은 열 상자이고 다른 쪽이 짧으면, 짧은 칸은 옆 패널 높이까지만 늘리고
  // 그 아래 긴 쪽 패널들은 전체 폭으로 넓혀 빈 곳을 채운다(대표 지시 2026-12-03)
  if (float(g, kids)) return;
  // 패널을 쌓은 열 상자: 마지막 패널을 상자 바닥까지 늘린다(flex 로 바꾸면 쌓인 패널 사이 여백이 겹쳐 간격이 두 배가 된다)
  // 열 상자의 맨 아래가 패널이 아니면(저장 단추 등) 늘리지 않는다
  const lasts = kids.map((k) => (k.tagName !== "SECTION" && k.lastElementChild?.tagName === "SECTION" ? (k.lastElementChild as HTMLElement) : null));
  lasts.forEach((l) => l?.style.removeProperty("min-height"));
  const need = kids.map((k, i) => {
    const l = lasts[i];
    if (!l) return 0;
    const pad = parseFloat(getComputedStyle(k).paddingBottom) || 0;
    return k.getBoundingClientRect().bottom - pad - l.getBoundingClientRect().top;
  });
  lasts.forEach((l, i) => {
    if (l && need[i] > l.getBoundingClientRect().height + 1) l.style.minHeight = `${need[i]}px`;
  });
  // 늘어난 패널에 숨긴 목록 줄을 들어가는 만큼 보인다
  for (const k of kids) {
    const panel = (k.tagName === "SECTION" ? k : k.lastElementChild?.tagName === "SECTION" ? k.lastElementChild : null) as HTMLElement | null;
    if (!panel) continue;
    hideMore(panel);
    const room = panel.getBoundingClientRect().height;
    for (const e of Array.from(panel.querySelectorAll<HTMLElement>("[data-more][hidden]"))) {
      e.hidden = false;
      if (natural(panel) + shownMore(panel).reduce((n, x) => n + x.getBoundingClientRect().height, 0) > room) {
        e.hidden = true;
        break;
      }
    }
    // 채울 내용이 없으면 늘리지 않고 제 높이로 둔다(속이 텅 빈 큰 패널보다 낫다)
    if (sparse(panel, room)) {
      hideMore(panel);
      if (panel === k) k.style.alignSelf = "start";
      else panel.style.removeProperty("min-height");
    }
  }
}

const FLOAT_STYLES = ["display", "grid-column", "grid-row", "margin-top", "margin-bottom", "align-self"];

/** float 로 바꿔 둔 배치를 원래대로 */
function unfloat(g: HTMLElement) {
  if (!g.dataset.float) return;
  delete g.dataset.float;
  for (const e of Array.from(g.querySelectorAll<HTMLElement>("[data-float-item]"))) {
    delete e.dataset.floatItem;
    for (const p of FLOAT_STYLES) e.style.removeProperty(p);
  }
}

/**
 * 2단(긴 열 상자 + 짧은 옆 칸)에서 짧은 옆 칸 옆에 놓일 패널 k개만 2단으로 두고, 나머지는 전체 폭으로.
 * 긴 열 상자를 display: contents 로 풀어 그 패널들을 바깥 grid 에 직접 놓는다(DOM 은 그대로).
 * 바꿨으면 true.
 */
function float(g: HTMLElement, kids: HTMLElement[]) {
  // 늘리기 전 제 높이로 잰다
  for (const k of kids) {
    k.style.alignSelf = "start";
    if (k.tagName !== "SECTION") (k.lastElementChild as HTMLElement | null)?.style.removeProperty("min-height");
    hideMore(k);
  }
  const h = kids.map((k) => k.getBoundingClientRect().height);
  const li = h[0] >= h[1] ? 0 : 1;
  const long = kids[li], side = kids[1 - li];
  const cs = getComputedStyle(long);
  const plain = long.tagName === "DIV" && !parseFloat(cs.paddingTop) && !parseFloat(cs.paddingBottom) && !parseFloat(cs.borderTopWidth) && cs.backgroundColor === "rgba(0, 0, 0, 0)";
  const items = (Array.from(long.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
  const back = () => {
    for (const k of kids) k.style.alignSelf = "stretch";
    return false;
  };
  if (!plain || items.length < 2 || g.children.length !== 2) return back();
  // 짧은 칸 높이를 덮는 데 필요한 긴 쪽 패널 수
  const need = h[1 - li];
  const top0 = items[0].getBoundingClientRect().top;
  let n = 0;
  while (n < items.length && items[n].getBoundingClientRect().bottom - top0 < need - 1) n++;
  n = Math.min(n + 1, items.length);
  if (n >= items.length) return back();
  // 바깥 grid 의 열 줄 번호(1부터): 화면 위치로 찾는다
  const tracks = getComputedStyle(g).gridTemplateColumns.split(" ").map(parseFloat);
  const gap = parseFloat(getComputedStyle(g).columnGap) || 0;
  const left0 = g.getBoundingClientRect().left + (parseFloat(getComputedStyle(g).paddingLeft) || 0) + (parseFloat(getComputedStyle(g).borderLeftWidth) || 0);
  const lines: number[] = [];
  let x = left0;
  for (const t of tracks) {
    lines.push(x);
    x += t + gap;
  }
  lines.push(x);
  const span = (r: DOMRect) => {
    const a = lines.findIndex((l) => Math.abs(l - r.left) < 3);
    const b = lines.findIndex((l) => Math.abs(l - gap - r.right) < 3 || Math.abs(l - r.right) < 3);
    return a < 0 || b <= a ? null : `${a + 1} / ${b + 1}`;
  };
  const lc = span(long.getBoundingClientRect()), sc = span(side.getBoundingClientRect());
  if (!lc || !sc) return back();
  const mark = (e: HTMLElement) => (e.dataset.floatItem = "1");
  g.dataset.float = "1";
  mark(long);
  long.style.display = "contents";
  mark(side);
  side.style.gridColumn = sc;
  side.style.gridRow = `1 / span ${n}`;
  side.style.alignSelf = "stretch";
  items.forEach((e, i) => {
    mark(e);
    // 열 상자의 쌓기 간격(space-y)은 빼고 바깥 grid 의 간격만 쓴다
    e.style.setProperty("margin-top", "0px", "important");
    e.style.setProperty("margin-bottom", "0px", "important");
    // 옆 칸 옆 패널은 줄 높이만큼(옆 칸이 조금 더 길면 그만큼 늘어 바닥이 맞는다)
    e.style.alignSelf = i < n ? "stretch" : "start";
    if (i < n) {
      e.style.gridColumn = lc;
      e.style.gridRow = `${i + 1}`;
    } else e.style.gridColumn = "1 / -1";
  });
  // 옆 칸이 열 상자면 마지막 패널을 늘리고, 숨긴 목록 줄을 들어가는 만큼 보인다
  const last = side.tagName !== "SECTION" && side.lastElementChild?.tagName === "SECTION" ? (side.lastElementChild as HTMLElement) : null;
  if (last) {
    last.style.removeProperty("min-height");
    const pad = parseFloat(getComputedStyle(side).paddingBottom) || 0;
    const want = side.getBoundingClientRect().bottom - pad - last.getBoundingClientRect().top;
    if (want > last.getBoundingClientRect().height + 1) last.style.minHeight = `${want}px`;
  }
  const panel = (side.tagName === "SECTION" ? side : last) as HTMLElement | null;
  if (panel) {
    hideMore(panel);
    const room = panel.getBoundingClientRect().height;
    for (const e of Array.from(panel.querySelectorAll<HTMLElement>("[data-more][hidden]"))) {
      e.hidden = false;
      if (natural(panel) + shownMore(panel).reduce((m, y) => m + y.getBoundingClientRect().height, 0) > room) {
        e.hidden = true;
        break;
      }
    }
  }
  return true;
}

/** 펼쳐 보인 '더 보기' 줄(data-more) — 패널을 늘린 만큼 목록을 더 보여 빈 곳을 채운 것 */
const shownMore = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>("[data-more]:not([hidden])"));

/** 패널의 제 높이(늘어난 높이가 아니라 내용 높이). 늘려서 더 보여 준 줄은 빼고 잰다 */
function natural(c: HTMLElement) {
  let top = Infinity, bottom = -Infinity;
  for (const k of Array.from(c.children)) {
    const r = k.getBoundingClientRect();
    if (!r.height) continue;
    // 안쪽 요소의 위·아래 여백(mb-3 같은)도 패널 높이에 든다. 빼면 패널이 칸을 넘어 아래 간격이 줄어든다
    const ks = getComputedStyle(k);
    top = Math.min(top, r.top - Math.max(0, parseFloat(ks.marginTop) || 0));
    bottom = Math.max(bottom, r.bottom + Math.max(0, parseFloat(ks.marginBottom) || 0));
  }
  if (bottom < top) return c.getBoundingClientRect().height;
  const cs = getComputedStyle(c);
  const extra = shownMore(c).reduce((n, e) => n + e.getBoundingClientRect().height, 0);
  return bottom - top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) - extra;
}

/**
 * 늘려도 채울 내용이 없는 패널인가(대표 지시 2026-12-03 "내용이 많으면 모를까, 그렇지 않으면 늘리지 말 것").
 * 숨긴 목록 줄을 다 보여도 늘어난 자리의 절반을 못 채우고 빈 곳이 120px 넘게 남으면 늘리지 않는다.
 */
function sparse(c: HTMLElement, room: number) {
  const used = natural(c) + shownMore(c).reduce((n, x) => n + x.getBoundingClientRect().height, 0);
  return used < room / 2 && room - used > 120;
}

function hideMore(c: HTMLElement) {
  for (const e of shownMore(c)) e.hidden = true;
}

/**
 * 같은 띠(넓은 패널 사이) 안에서 열마다 마지막 패널을 가장 긴 열의 바닥까지 늘려, 패널 바닥이 한 줄로 맞게 한다(대표 지시 2026-12-01 "패널의 높이가 자동으로 맞춰지게").
 * 늘린 패널에 숨겨 둔 목록 줄(data-more)이 있으면 들어가는 만큼 더 보여 안쪽이 비지 않게 한다.
 */
function equalize(kids: HTMLElement[]) {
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
      k.style.gridRowEnd = `span ${span + Math.ceil(lack / UNIT)}`;
      // 칸은 4px 단위라 늘인 칸에 맞추면 바닥이 1~3px 어긋난다. 높이를 직접 정해 가장 긴 열 바닥과 정확히 맞춘다
      k.style.height = `${rects[i].height + lack}px`;
      // 늘어난 자리만큼 숨긴 목록 줄을 하나씩 보인다(넘치면 되돌림)
      const room = rects[i].height + lack;
      for (const e of Array.from(k.querySelectorAll<HTMLElement>("[data-more][hidden]"))) {
        e.hidden = false;
        if (natural(k) + shownMore(k).reduce((n, x) => n + x.getBoundingClientRect().height, 0) > room) {
          e.hidden = true;
          break;
        }
      }
      // 채울 내용이 없으면 늘리지 않는다(바닥은 안 맞아도 속이 텅 빈 큰 패널보다 낫다)
      if (sparse(k, room)) {
        hideMore(k);
        k.style.gridRowEnd = `span ${span}`;
        k.style.removeProperty("height");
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
  if (kids.some((c) => getComputedStyle(c).position === "sticky")) return unpack(g);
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
    // 화면에 row-span-2 처럼 시작 쪽 span 이 걸려 있으면 끝 쪽 span 이 무시되어(CSS 규칙) 패널이 4px 두 줄만 차지하고
    // 아래 패널이 그 위로 겹쳐 그려진다(설정 › 홈페이지, 2026-12-03). 높이는 여기서 정하므로 시작 쪽 span 은 풀어 둔다
    c.style.removeProperty("grid-row-start");
    if (getComputedStyle(c).gridRowStart.startsWith("span")) c.style.gridRowStart = "auto";
    c.style.alignSelf = "start";
    c.style.removeProperty("margin-bottom");
    c.style.removeProperty("height");
    c.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h[i] + gap) / UNIT))}`;
  });
  kids.forEach(hideMore);
  equalize(kids);
}

export function PanelPack() {
  const path = usePathname();
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main || path.endsWith("/print")) return;
    let frame = 0;
    const ro = new ResizeObserver(() => schedule());
    const watched = new Set<Element>();
    // 패널 속 내용이 바뀌면(줄 보이기·접기 펼치기·글자 바뀜) 다시 잰다. 높이를 정해 둔 패널은 내용이 늘어도 상자 크기가 그대로라
    // ResizeObserver 로는 모른다(대표 지적 2026-12-04: 업데이트 이력 줄·더보기 단추가 패널 밖으로 삐져나옴)
    const mo = new MutationObserver(() => schedule());
    const run = () => {
      frame = 0;
      // 위아래 쌓기(space-y)였다가 넓은 화면에서 grid·flex 가 되는 상자는 쌓기 간격 규칙(globals.css)에서 뺀다
      main.querySelectorAll<HTMLElement>('[class*="space-y-"]').forEach((el) => {
        const d = getComputedStyle(el).display;
        const flow = d === "grid" || d === "flex" ? "" : undefined;
        if (flow === undefined) delete el.dataset.flow;
        else el.dataset.flow = flow;
      });
      main.querySelectorAll<HTMLElement>('[class*="grid"]').forEach((g) => {
        if (getComputedStyle(g).display !== "grid") return unpack(g);
        pack(g);
        if (!g.dataset.packed) matchSide(g);
        if (g.dataset.packed)
          // 패널 상자와 그 안쪽 칸(목록 등)을 함께 본다. 높이를 정해 둔 패널은 글꼴이 늦게 들어오거나 내용이 늘어도
          // 상자 크기가 그대로라, 안쪽 칸 크기가 바뀌는 것으로 알아챈다
          for (const c of Array.from(g.children))
            for (const e of [c, ...Array.from(c.children)])
              if (!watched.has(e)) {
                watched.add(e);
                ro.observe(e);
              }
      });
      // 여기서 바꾼 것(숨긴 줄 보이기 등)으로 다시 돌지 않게 버린다
      mo.takeRecords();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    mo.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"] });
    // 화면 폭이 바뀌면 열 수가 바뀔 수 있으므로 다시 잰다(풀었다가 다시)
    const onResize = () => {
      main.querySelectorAll<HTMLElement>("[data-packed]").forEach(unpack);
      schedule();
    };
    window.addEventListener("resize", onResize);
    // 글꼴이 늦게 들어오면 줄 높이가 바뀐다
    document.fonts?.ready.then(schedule);
    return () => {
      mo.disconnect();
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [path]);
  return null;
}
