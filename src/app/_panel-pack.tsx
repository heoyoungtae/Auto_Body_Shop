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

/**
 * 패널을 접고 펼 때(대표 2026-12-06 '모든 패널에 접기'): 높이가 바뀌어도 패널이 다른 칸으로 뛰지 않게 잠시 지금 칸을 붙잡는다.
 * 그동안 2단 배치(float)는 지난번에 고른 칸을 그대로 쓰고, 벽돌 쌓기(pack)는 패널마다 지금 열을 고정한 채 높이만 다시 잰다.
 * 화면을 다시 열거나 창 크기가 바뀌면 처음부터 다시 고른다.
 */
let holdUntil = 0;
export function holdPack(ms = 1500) {
  holdUntil = performance.now() + ms;
}
const held = () => performance.now() < holdUntil;
/** float 가 지난번에 고른 칸(L 긴 쪽·S 옆 칸·F 전체 폭) */
const lastPlace = new WeakMap<HTMLElement, "L" | "S" | "F">();

const isPanel = (el: Element): boolean => {
  const t = el.tagName;
  if (t === "SECTION" || t === "FIELDSET" || t === "DETAILS" || t === "ARTICLE") return true;
  // 패널을 위아래로 쌓은 열 상자(div > section, section …). 맨 위가 패널을 감싼 상자(div#portal, 넓은 화면에서만 보이는 묶음 등)여도
  // 패널 열 상자다(수리 건 화면이 여기 걸려 오른쪽 아래가 비었다, 2026-12-06)
  if (t !== "DIV" && t !== "FORM") return false;
  const first = (Array.from(el.children) as HTMLElement[]).find((c) => c.getClientRects().length);
  return !!first && isPanel(first);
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
  g.style.removeProperty("grid-auto-flow");
  for (const c of Array.from(g.children) as HTMLElement[]) {
    c.style.removeProperty("grid-column-start");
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
/**
 * 옆 칸이 짧고 채울 내용도 없어 늘리지 못하면, 내려도 화면에 따라오게(sticky) 한다(대표 지시 2026-12-06 "빈 공간 없이").
 * 긴 표·글 옆의 짧은 패널(보험사 목록 옆 AOS 사용, 카카오 설정 옆 안내 등)은 화면을 내리면 빈 곳 대신 늘 옆에 보인다.
 * 화면 높이보다 긴 칸은 따라오게 하면 아래가 안 보이므로 그대로 둔다.
 */
function stick(k: HTMLElement) {
  const header = document.getElementById("site-header")?.getBoundingClientRect().height ?? 0;
  const top = header + 16;
  const was = k.style.alignSelf;
  k.style.alignSelf = "start";
  if (k.getBoundingClientRect().height > innerHeight - top - 16) {
    k.style.alignSelf = was;
    return;
  }
  k.dataset.autoSticky = "1";
  k.style.position = "sticky";
  k.style.top = `${top}px`;
}

function unstick(g: HTMLElement) {
  for (const c of Array.from(g.children) as HTMLElement[]) {
    if (!c.dataset.autoSticky) continue;
    delete c.dataset.autoSticky;
    c.style.removeProperty("position");
    c.style.removeProperty("top");
  }
}

function matchSide(g: HTMLElement) {
  unfloat(g);
  unstick(g);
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
      stick(k);
    }
  }
}

const FLOAT_STYLES = ["display", "grid-column", "grid-row", "margin-top", "margin-bottom", "align-self", "height", "min-height", "width"];
const PANEL_TAGS = ["SECTION", "FIELDSET", "DETAILS", "ARTICLE"];

/** float 로 바꿔 둔 배치를 원래대로 */
function unfloat(g: HTMLElement) {
  if (!g.dataset.float) return;
  delete g.dataset.float;
  g.style.removeProperty("grid-auto-rows");
  g.style.removeProperty("row-gap");
  g.style.removeProperty("margin-bottom");
  for (const e of Array.from(g.querySelectorAll<HTMLElement>("[data-float-item]"))) {
    delete e.dataset.floatItem;
    for (const p of FLOAT_STYLES) e.style.removeProperty(p);
    if (e.dataset.movedId) {
      e.parentElement!.id = e.dataset.movedId;
      e.removeAttribute("id");
      delete e.dataset.movedId;
    }
    hideMore(e);
  }
}

const visible = (e: HTMLElement) => (Array.from(e.children) as HTMLElement[]).filter((c) => c.getClientRects().length);

/** 테두리·여백·바탕 없이 패널을 묶기만 한 상자(display: contents 로 풀어도 보이는 것이 같다) */
function plainBox(e: HTMLElement) {
  if (e.tagName !== "DIV") return false;
  const cs = getComputedStyle(e);
  return !parseFloat(cs.paddingTop) && !parseFloat(cs.paddingBottom) && !parseFloat(cs.paddingLeft) && !parseFloat(cs.borderTopWidth) && cs.backgroundColor === "rgba(0, 0, 0, 0)";
}

/** 좁은 칸(옆 칸 폭)에 넣어도 가로로 넘치지 않는 패널인가. 넓게 써야 할 패널(Card wide)·가로 넘침이 생기는 표는 아니다 */
function fitsNarrow(e: HTMLElement, w: number) {
  if (e.dataset.wide !== undefined || e.querySelector("[data-wide]")) return null;
  e.style.width = `${w}px`;
  const r = e.getBoundingClientRect();
  let ok = e.scrollWidth <= e.clientWidth + 1;
  if (ok)
    for (const d of Array.from(e.querySelectorAll<HTMLElement>("*"))) {
      if (!d.getClientRects().length) continue;
      const dr = d.getBoundingClientRect();
      const ox = getComputedStyle(d).overflowX;
      if (dr.right > r.right + 1 || ((ox === "auto" || ox === "scroll") && d.scrollWidth > d.clientWidth + 1)) {
        ok = false;
        break;
      }
    }
  const h = r.height;
  e.style.removeProperty("width");
  return ok ? h : null;
}

/** 늘릴 패널: 패널이면 그 자신, 패널을 감싼 상자면 맨 아래 패널 */
function lastPanel(e: HTMLElement) {
  let p: HTMLElement | null = e;
  while (p && !PANEL_TAGS.includes(p.tagName)) {
    const kids: HTMLElement[] = (Array.from(p.children) as HTMLElement[]).filter((c) => c.getClientRects().length);
    p = kids[kids.length - 1] ?? null;
  }
  return p;
}

/**
 * 2단(긴 열 상자 + 옆 칸)을 빈 곳 없이 채운다(대표 지시 2026-12-03 "스마트하게 공간을 채우라", 2026-12-06 "모든 화면에서 빈 공간 없이").
 * 긴 열 상자를 display: contents 로 풀어 그 패널들을 바깥 grid 에 직접 놓고(DOM 은 그대로), 4px 줄 단위로 위에서부터 차례로 놓는다.
 * - 긴 쪽 칸이 옆 칸보다 덜 내려왔으면 다음 패널은 긴 쪽 칸에.
 * - 옆 칸 아래가 많이 비면(120px 넘게: 긴 쪽에 진단 그림처럼 아주 긴 패널이 있을 때) 다음 패널 중 좁은 칸에 들어가는 것(가로 넘침 없음)을 옆 칸 아래로 올린다.
 * - 두 칸 바닥이 거의 같아지면 옆 칸 마지막 패널을 바닥까지 늘리고, 그 뒤 패널은 전체 폭으로 넓힌다.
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
  // 긴 쪽 열 상자 속 패널들. 패널 여러 개를 다시 묶은 상자(조건부로 보이는 묶음 등)는 풀어서 패널 하나하나를 놓는다
  const boxes: HTMLElement[] = [];
  const flat = (box: HTMLElement): HTMLElement[] =>
    visible(box).flatMap((c) => {
      const ks = visible(c);
      // 이름표(id, 단계 칩이 내려가는 자리)가 있는 상자는 풀면 그 자리로 못 가므로, 첫 패널에 이름표를 잠시 옮긴다(되돌릴 때 돌려놓음)
      if (!plainBox(c) || ks.length < 2 || !ks.every(isPanel) || (c.id && ks[0].id)) return [c];
      boxes.push(c);
      return flat(c);
    });
  const plain = plainBox(long);
  const items = plain ? flat(long) : [];
  const back = () => {
    for (const k of kids) k.style.alignSelf = "stretch";
    return false;
  };
  if (!plain || items.length < 2) return back();
  // 바깥 grid 의 열 줄 번호(1부터): 화면 위치로 찾는다
  const gcs = getComputedStyle(g);
  const tracks = gcs.gridTemplateColumns.split(" ").map(parseFloat);
  const gap = parseFloat(gcs.columnGap) || 0;
  const left0 = g.getBoundingClientRect().left + (parseFloat(gcs.paddingLeft) || 0) + (parseFloat(gcs.borderLeftWidth) || 0);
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
  const sideW = side.getBoundingClientRect().width;
  const wideH = items.map((e) => e.getBoundingClientRect().height);
  const sideH = side.getBoundingClientRect().height;
  // 전체 폭으로 넓힐 때의 높이(그림·표가 폭에 따라 높이가 바뀐다). 처음 필요할 때 잰다
  const fullW = g.getBoundingClientRect().width - (parseFloat(gcs.paddingLeft) || 0) - (parseFloat(gcs.paddingRight) || 0) - (parseFloat(gcs.borderLeftWidth) || 0) - (parseFloat(gcs.borderRightWidth) || 0);
  const fullH = (e: HTMLElement) => {
    e.style.width = `${fullW}px`;
    const v = e.getBoundingClientRect().height;
    e.style.removeProperty("width");
    return v;
  };

  const units = (px: number) => Math.max(1, Math.ceil((px + gap) / UNIT));
  const mark = (e: HTMLElement) => (e.dataset.floatItem = "1");
  // 놓은 것: 요소·열·시작 줄(0부터)·줄 수
  type Placed = { e: HTMLElement; col: string; at: number; n: number; px: number };
  const placed: Placed[] = [];
  const put = (e: HTMLElement, col: string, at: number, px: number) => {
    const p = { e, col, at, n: units(px), px };
    placed.push(p);
    return p;
  };
  const sideN = units(sideH);
  const wideN = wideH.map(units);
  const narrowH = items.map((e) => fitsNarrow(e, sideW));
  const narrowN = narrowH.map((v) => (v === null ? null : units(v)));
  // 패널마다 긴 쪽 칸(L)·옆 칸(S) 중 어디에 둘지, 그리고 몇 번째부터 전체 폭(F)으로 넓힐지를 정한다.
  // 칸마다 패널은 차례대로 붙으므로 빈 곳은 '두 칸 바닥 차이' 하나뿐이다. 그 차이가 가장 작은 배치를 고른다
  // (패널을 옆 칸으로 옮길 때마다 조금 손해로 쳐서, 이득이 없으면 제자리에 둔다).
  const MOVE = 8; // 옆 칸으로 옮긴 패널 하나의 손해(줄 수 = 32px)
  type St = { pen: number; prev: number; c: "L" | "S" };
  // pen 에는 두 칸 패널 높이 합의 절반도 넣는다: 바닥 = (L + S + |L - S|) / 2
  const layers: Map<number, St>[] = [new Map([[-sideN, { pen: sideN / 2, prev: 0, c: "L" }]])];
  for (let i = 0; i < items.length; i++) {
    const next = new Map<number, St>();
    const add = (d: number, st: St) => {
      const o = next.get(d);
      if (!o || st.pen < o.pen) next.set(d, st);
    };
    for (const [d, st] of layers[i]) {
      add(d + wideN[i], { pen: st.pen + wideN[i] / 2, prev: d, c: "L" });
      const nn = narrowN[i];
      if (nn !== null) add(d - nn, { pen: st.pen + MOVE + nn / 2, prev: d, c: "S" });
    }
    // 너무 많아지면 차이가 작은 쪽만 남긴다
    if (next.size > 4000) {
      const keep = [...next].sort((a, b) => Math.abs(a[0]) + a[1].pen - (Math.abs(b[0]) + b[1].pen)).slice(0, 4000);
      layers.push(new Map(keep));
    } else layers.push(next);
  }
  // 고르기: i 번째까지 두 칸, 그 뒤는 전체 폭. 빈 곳과 함께 전체 높이도 본다(사진·그림 패널은 전체 폭으로 넓히면 크게 늘어난다).
  // 같으면 두 칸에 더 많이 둔 쪽
  const fullN = items.map((e) => units(fullH(e)));
  const tail = fullN.map((_, i) => fullN.slice(i).reduce((a, b) => a + b, 0)).concat(0);
  let best = { cost: Infinity, i: 0, d: 0 };
  layers.forEach((m, i) => {
    for (const [d, st] of m) {
      // 빈 곳 |d| + 바닥(pen 의 높이 합 절반 + |d|/2 + 전체 폭 패널들) + 옮김 손해
      const cost = Math.abs(d) * 1.5 + st.pen + tail[i];
      if (cost < best.cost || (cost === best.cost && i > best.i)) best = { cost, i, d };
    }
  });
  let choice: ("L" | "S")[] = [];
  for (let i = best.i, d = best.d; i > 0; i--) {
    const st = layers[i].get(d)!;
    choice[i - 1] = st.c;
    d = st.prev;
  }
  // 접고 펴는 중이면 지난번 칸 그대로(옆 칸에 못 들어가게 된 패널이 있으면 새로 고른 것을 쓴다)
  if (held()) {
    const prev = items.map((e) => lastPlace.get(e));
    const k = prev.includes("F") ? prev.indexOf("F") : items.length;
    if (prev.every(Boolean) && prev.slice(k).every((p) => p === "F") && prev.slice(0, k).every((p, i) => p !== "S" || narrowN[i] !== null)) {
      best = { ...best, i: k };
      choice = prev.slice(0, k) as ("L" | "S")[];
    }
  }
  items.forEach((e, i) => lastPlace.set(e, i < best.i ? choice[i] : "F"));
  let L = 0, S = 0;
  let lastL: Placed | null = null;
  let lastS: Placed | null = put(side, sc, 0, sideH);
  S = lastS.n;
  items.forEach((e, i) => {
    if (i < best.i) {
      if (choice[i] === "S") {
        lastS = put(e, sc, S, narrowH[i]!);
        S += lastS.n;
      } else {
        lastL = put(e, lc, L, wideH[i]);
        L += lastL.n;
      }
      return;
    }
    if (i === best.i) {
      // 두 칸 바닥을 맞춘 뒤 이 패널부터 전체 폭
      const end = Math.max(L, S);
      const short = (L < S ? lastL : S < L ? lastS : null) as Placed | null;
      if (short) short.n = end - short.at;
      L = S = end;
    }
    const p = put(e, "1 / -1", L, fullH(e));
    L = S = L + p.n;
  });
  // 끝에서 짧은 칸의 마지막 패널을 긴 칸 바닥까지
  if (best.i === items.length) {
    const end = Math.max(L, S);
    const short = (L < S ? lastL : S < L ? lastS : null) as Placed | null;
    if (short) short.n = end - short.at;
  }

  g.dataset.float = "1";
  g.style.gridAutoRows = `${UNIT}px`;
  g.style.rowGap = "0px";
  // 칸마다 아래 간격을 품고 있어 틀 맨 아래에 간격 하나가 더 남는다. 그만큼 당겨 다음 블록과의 간격도 같은 값으로
  g.style.setProperty("margin-bottom", `-${gap}px`, "important");
  for (const b of [long, ...boxes]) {
    mark(b);
    b.style.display = "contents";
    const first = visible(b)[0];
    if (b !== long && b.id && first) {
      first.dataset.movedId = b.id;
      b.removeAttribute("id");
      first.id = first.dataset.movedId;
      mark(first);
    }
  }
  for (const p of placed) {
    const e = p.e;
    mark(e);
    // 열 상자의 쌓기 간격(space-y)은 빼고 바깥 grid 의 간격만 쓴다
    if (e !== side) {
      e.style.setProperty("margin-top", "0px", "important");
      e.style.setProperty("margin-bottom", "0px", "important");
    }
    e.style.gridColumn = p.col;
    e.style.gridRow = `${p.at + 1} / span ${p.n}`;
    e.style.alignSelf = "start";
  }
  // 늘린 패널(칸 수가 제 높이보다 많은 것): 바닥까지 늘리고, 숨긴 목록 줄을 들어가는 만큼 보인다. 채울 내용이 없으면 늘리지 않는다
  for (const p of placed) {
    const want = p.n * UNIT - gap;
    if (want <= p.px + 1) continue;
    const panel = lastPanel(p.e);
    if (!panel) continue;
    mark(panel);
    if (panel === p.e) panel.style.height = `${want}px`;
    else {
      const pad = parseFloat(getComputedStyle(p.e).paddingBottom) || 0;
      const top = p.e.getBoundingClientRect().top;
      panel.style.minHeight = `${want - pad - (panel.getBoundingClientRect().top - top)}px`;
    }
    const room = panel.getBoundingClientRect().height;
    for (const e of Array.from(panel.querySelectorAll<HTMLElement>("[data-more][hidden]"))) {
      e.hidden = false;
      if (natural(panel) + shownMore(panel).reduce((m, y) => m + y.getBoundingClientRect().height, 0) > room) {
        e.hidden = true;
        break;
      }
    }
    if (sparse(panel, room)) {
      hideMore(panel);
      panel.style.removeProperty("height");
      panel.style.removeProperty("min-height");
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
  if (kids.some((c) => getComputedStyle(c).position === "sticky" && !c.dataset.autoSticky)) return unpack(g);
  // 세로 간격은 가로 간격(공통 값 --gap)과 같게
  const gap = parseFloat(getComputedStyle(g).columnGap) || 0;
  if (!g.dataset.packed) {
    g.dataset.packed = "1";
    g.style.gridAutoRows = `${UNIT}px`;
    g.style.rowGap = "0px";
  }
  // 칸마다 아래 간격을 품고 있어 틀 맨 아래에 간격 하나가 더 남는다. 그만큼 당겨 다음 블록과의 간격도 같은 값으로
  g.style.setProperty("margin-bottom", `-${gap}px`, "important");
  // 접고 펴는 중이면 패널마다 지금 열을 고정하고, 열마다 빈 곳 없이 위로 붙게(dense) 한다
  if (held() && g.dataset.packed) {
    const gl = g.getBoundingClientRect().left + (parseFloat(getComputedStyle(g).paddingLeft) || 0);
    const tracks = getComputedStyle(g).gridTemplateColumns.split(" ").map(parseFloat);
    for (const c of kids) {
      let x = gl, col = 1;
      const left = c.getBoundingClientRect().left;
      for (let t = 0; t < tracks.length && left > x + tracks[t] / 2; t++) {
        x += tracks[t] + gap;
        col = t + 2;
      }
      c.style.gridColumnStart = String(Math.min(col, tracks.length));
    }
    g.style.gridAutoFlow = "row dense";
  }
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
        if (g.dataset.packed || g.dataset.float)
          // 패널 상자와 그 안쪽 칸(목록 등)을 함께 본다. 높이를 정해 둔 패널은 글꼴이 늦게 들어오거나 내용이 늘어도
          // 상자 크기가 그대로라, 안쪽 칸 크기가 바뀌는 것으로 알아챈다
          for (const c of g.dataset.float ? Array.from(g.querySelectorAll("[data-float-item]")) : Array.from(g.children))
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
