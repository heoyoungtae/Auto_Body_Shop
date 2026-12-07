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
 * 패널을 접고 펼 때(대표 2026-12-06 '모든 패널에 접기'): 벽돌 쌓기(pack)는 높이가 바뀌면 패널이 다른 열로 옮겨 갈 수 있어
 * 잠시 패널마다 지금 열을 고정하고 높이만 다시 잰다. 창 크기가 바뀌면 풀고 다시 고른다.
 * 2단 배치(float)는 정한 자리를 기억하는데, 그대로 두면 접어서 짧아진 자리에 빈 곳이 남는다(대표 지적 2026-12-06
 * "펼치기해도 빈공간이 생기던데?"). 그래서 누른 패널까지는 자리를 지키고, 그 아래 패널만 다시 놓는다.
 */
let holdUntil = 0;
let foldFrom: Element | null = null;
export function holdPack(ms = 1500, from?: Element | null) {
  holdUntil = performance.now() + ms;
  foldFrom = from ?? null;
}
const held = () => performance.now() < holdUntil;

/** 화면에 자리를 차지하는 것(숨김·높이 0 인 빈 상자 아님) */
const shown = (c: Element) => c.getClientRects().length > 0 && c.getBoundingClientRect().height > 0;

const isPanel = (el: Element): boolean => {
  const t = el.tagName;
  if (t === "SECTION" || t === "FIELDSET" || t === "DETAILS" || t === "ARTICLE") return true;
  // 패널을 위아래로 쌓은 열 상자(div > section, section …). 맨 위가 패널을 감싼 상자(div#portal, 넓은 화면에서만 보이는 묶음 등)여도
  // 패널 열 상자다(수리 건 화면이 여기 걸려 오른쪽 아래가 비었다, 2026-12-06)
  if (t !== "DIV" && t !== "FORM") return false;
  // 속이 빈 상자(넓은 화면에서만 보이는 견적·부품 묶음이 이 단계엔 비었을 때 등)는 건너뛴다. 빈 상자를 맨 위로 보면
  // 패널 열로 못 알아봐 옆 칸 아래가 끝까지 빈다(대표 지적 2026-12-07 수리 건)
  const first = (Array.from(el.children) as HTMLElement[]).find(shown);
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
    if (c.dataset.autoFull || c.dataset.autoPlace) {
      delete c.dataset.autoFull;
      delete c.dataset.autoPlace;
      c.style.removeProperty("grid-column");
    }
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
  const kids = (Array.from(g.children) as HTMLElement[]).filter(shown);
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

/** 2단 채우기에서 정한 자리(grid 마다). 폭·패널이 그대로면 다시 쓴다 */
const MEMO = new WeakMap<HTMLElement, { key: string; items: HTMLElement[]; cols: ("L" | "S" | "F")[] }>();
/** 화면이 처음 그려지고 사진·글꼴이 들어오는 동안(2초)은 자리를 새로 정한다. 그 뒤로는 정한 자리를 지킨다 */
let settleUntil = 0;
const settled = () => performance.now() > settleUntil;

const visible = (e: HTMLElement) => (Array.from(e.children) as HTMLElement[]).filter(shown);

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
  const narrowCache = new Map<HTMLElement, number | null>();
  const narrow = (e: HTMLElement) => {
    if (!narrowCache.has(e)) narrowCache.set(e, fitsNarrow(e, sideW));
    return narrowCache.get(e)!;
  };
  // 차례 지키기(대표 지적 2026-12-06 "패널이 순서 없이 이리저리 옮겨 다닌다"): 패널은 화면 차례대로 위에서부터 놓는다.
  // 뒤 패널이 앞 패널보다 위에 오지 않게, 늘 '더 위에서 시작할 수 있는 칸'에 놓는다(긴 쪽 칸이 같거나 낮으면 긴 쪽 칸).
  // - 긴 쪽 칸이 옆 칸보다 덜 내려왔으면 → 긴 쪽 칸(제자리)
  // - 옆 칸 아래가 120px 넘게 비어 있고, 다음 패널이 좁은 칸에 들어가며, 앞 패널보다 위로 가지 않으면 → 옆 칸 아래
  // - 두 칸 바닥이 거의 같아지면 → 옆 칸 마지막 패널을 바닥까지 늘리고, 이 패널부터 전체 폭
  // 한 번 정한 자리는 화면 폭이 바뀌거나 패널이 생기고 없어질 때만 다시 정한다(내용이 조금 늘었다고 패널이 뛰지 않게).
  const T = Math.ceil(120 / UNIT);
  // 폭은 40px 단위로 본다(세로 스크롤 막대가 생기고 없어지는 정도로는 다시 정하지 않음)
  const key = `${Math.round(g.getBoundingClientRect().width / 40)}|${items.length}`;
  const memo = settled() ? MEMO.get(g) : undefined;
  const reuse = memo && memo.key === key && memo.items.length === items.length && memo.items.every((e, i) => e === items[i]) ? memo.cols : null;
  // 접고 편 패널이 이 틀 안에 있으면 그 패널까지만 정한 자리를 쓰고, 아래는 새로 놓는다(옆 칸 패널이면 모두 새로)
  const from = foldFrom && held() && g.contains(foldFrom) ? (side.contains(foldFrom) ? -1 : items.findIndex((e) => e.contains(foldFrom))) : null;
  const cols: ("L" | "S" | "F")[] = [];
  let L = 0, S = 0, lastTop = 0;
  // 지금 띠(전체 폭 패널 아래)의 시작 줄
  let floor = 0;
  let lastL: Placed | null = null;
  let lastS: Placed | null = put(side, sc, 0, sideH);
  S = lastS.n;
  const level = () => {
    // 두 칸 바닥을 맞춘다(짧은 칸 마지막 패널을 늘림). 마지막 패널이 접혀 있으면 그 위의 펼친 패널을 늘리고 접힌 패널은 아래로 민다
    const end = Math.max(L, S);
    const short = (L < S ? lastL : S < L ? lastS : null) as Placed | null;
    if (short) {
      const lack = end - (short.at + short.n);
      const col = placed.filter((q) => q.col === short.col && q.at <= short.at && q.at >= floor);
      let k = col.length - 1;
      while (k > 0 && folded(col[k].e)) k--;
      col[k].n += lack;
      for (let j = k + 1; j < col.length; j++) col[j].at += lack;
    }
    L = S = end;
    lastL = lastS = null;
  };
  items.forEach((e, i) => {
    let c: "L" | "S" | "F";
    if (reuse && (from === null || i <= from)) c = reuse[i];
    else if (cols.includes("F")) c = "F";
    else if (L <= S) c = "L";
    else if (L - S <= T) c = "F";
    // 옆 칸에 못 드는 넓은 패널(표 등)은 긴 쪽 칸에 이어 쌓지 않고 바로 전체 폭으로 넓힌다(대표 지적 2026-12-06 업체 주문 앱:
    // 넓은 표가 긴 쪽 칸에 붙어 짧은 옆 칸 아래가 끝까지 비었다). 빈 곳은 지금 두 칸 차이만큼으로 줄고 표는 넓게 보인다
    else if (narrow(e) === null) c = "F";
    else c = S >= lastTop ? "S" : "L";
    // 다시 쓴 자리라도 옆 칸에 못 들어가게 되었으면 긴 쪽 칸
    if (c === "S" && reuse && narrow(e) === null) c = "L";
    cols.push(c);
    if (c === "F") {
      if (cols.indexOf("F") === i) level();
      const p = put(e, "1 / -1", L, fullH(e));
      lastTop = L;
      L = S = L + p.n;
    } else if (c === "S") {
      lastS = put(e, sc, S, narrow(e) ?? wideH[i]);
      lastTop = S;
      S += lastS.n;
    } else {
      lastL = put(e, lc, L, wideH[i]);
      lastTop = L;
      L += lastL.n;
    }
  });
  MEMO.set(g, { key, items, cols });
  // 끝에서 짧은 칸의 마지막 패널을 긴 칸 바닥까지
  if (!cols.includes("F")) level();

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
      // 옆 칸 자체가 짧게 남으면 화면을 따라오게(긴 목록 옆이 비어 보이지 않게)
      if (p.e === side) stick(side);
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
 * 다만 바닥 맞춤(대표 지적 2026-12-07 "패널이 아직도 바닥 맞춤까진 안 되어 있군", 수리 건에서 진단을 펼치니 옆 칸 아래가 빔):
 * 늘어난 빈 곳이 화면 높이의 절반 안이면 늘려서 두 칸 바닥을 맞춘다. 그보다 크면(긴 표 옆 짧은 칸 등) 늘리지 않고
 * 옆 칸이면 화면을 따라오게 한다.
 */
function sparse(c: HTMLElement, room: number) {
  const used = natural(c) + shownMore(c).reduce((n, x) => n + x.getBoundingClientRect().height, 0);
  return used < room / 2 && room - used > 120 && room - used > innerHeight / 2;
}

/** 제목 줄 ▾ 로 접어 둔 패널(늘려도 제목만 있는 빈 상자가 되므로 늘리지 않는다) */
const folded = (e: HTMLElement) => {
  const p = lastPanel(e);
  return !!p?.querySelector(':scope > .fold-head [data-fold-state="closed"]');
};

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
      if (lack < 1 || folded(k)) continue;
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
  // 패널 안 줄을 펼치거나 접는 중이면(holdPack) 패널마다 지금 열을 지킨다(누른 패널이 다른 열로 뛰지 않게). 넓힌 패널은 -1
  const keep = held() && g.dataset.packed ? colsNow(g, kids, gap) : null;
  if (!g.dataset.packed) {
    g.dataset.packed = "1";
    g.style.gridAutoRows = `${UNIT}px`;
    g.style.rowGap = "0px";
  }
  g.style.removeProperty("grid-auto-flow");
  // 칸마다 아래 간격을 품고 있어 틀 맨 아래에 간격 하나가 더 남는다. 그만큼 당겨 다음 블록과의 간격도 같은 값으로
  g.style.setProperty("margin-bottom", `-${gap}px`, "important");
  // 지난번에 정한 자리(열·줄·넓힘)는 풀어 두고 화면이 정한 모양으로 다시 잰다. 줄만 남겨 두면 브라우저가 열을 더 만들어
  // 패널 폭이 좁아진 채로 재게 된다
  for (const c of kids)
    if (c.dataset.autoFull || c.dataset.autoPlace) {
      delete c.dataset.autoFull;
      delete c.dataset.autoPlace;
      c.style.removeProperty("grid-column");
      c.style.removeProperty("grid-row-start");
    }
  const h = kids.map(natural);
  kids.forEach((c, i) => {
    // 화면에 row-span-2 처럼 시작 쪽 span 이 걸려 있으면 끝 쪽 span 이 무시되어(CSS 규칙) 패널이 4px 두 줄만 차지하고
    // 아래 패널이 그 위로 겹쳐 그려진다(설정 › 홈페이지, 2026-12-03). 높이는 여기서 정하므로 시작 쪽 span 은 풀어 둔다
    c.style.removeProperty("grid-row-start");
    c.style.removeProperty("grid-column-start");
    if (getComputedStyle(c).gridRowStart.startsWith("span")) c.style.gridRowStart = "auto";
    c.style.alignSelf = "start";
    c.style.removeProperty("margin-bottom");
    c.style.removeProperty("height");
    c.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h[i] + gap) / UNIT))}`;
  });
  kids.forEach(hideMore);
  // 자리를 직접 정한다. 화면이 열을 따로 정해 둔 grid(가운데 열만 넓게 등)는 브라우저 자동 배치에 맡긴다
  if (!place(g, kids, h, gap, keep)) fullLast(g, kids, gap);
  equalize(kids);
}

/** 패널마다 지금 놓인 열(0부터). 모든 열을 차지한 패널은 -1 */
function colsNow(g: HTMLElement, kids: HTMLElement[], gap: number) {
  const cs = getComputedStyle(g);
  const gl = g.getBoundingClientRect().left + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
  const tracks = cs.gridTemplateColumns.split(" ").map(parseFloat).filter((t) => t > 0);
  const fullW = tracks.reduce((a, b) => a + b, 0) + gap * (tracks.length - 1);
  return kids.map((c) => {
    const r = c.getBoundingClientRect();
    if (r.width >= fullW - 2 && tracks.length > 1) return -1;
    let x = gl, col = 0;
    for (let t = 0; t < tracks.length && r.left > x + tracks[t] / 2; t++) {
      x += tracks[t] + gap;
      col = t + 1;
    }
    return Math.min(col, tracks.length - 1);
  });
}

/** 자리 고르기 기억(grid 마다): 같은 패널·같은 열 수면, 새로 고른 자리가 확실히 나을 때만 바꾼다(조금 달라졌다고 패널이 뛰지 않게) */
const PLACE_MEMO = new WeakMap<HTMLElement, { items: HTMLElement[]; n: number; cols: number[]; full: boolean }>();
/** 이만큼(px) 넘게 들쭉날쭉해야 끝자리를 바꿔 본다 */
const RAGGED = 120;
/** 끝에서 몇 개까지 열을 바꿔 볼지 */
const LOOK = 3;

/**
 * 패널 자리를 직접 정한다(대표 지적 2026-12-07 설정 › 서버: '접속 방식' 옆 '업데이트 이력'이 길어 왼쪽 아래가 크게 비거나,
 * 빈 곳을 메우려고 '접속 방식'을 늘려 속이 텅 빔).
 * - 차례대로, 가장 덜 내려온 열(같으면 왼쪽)에 놓는다(벽돌 쌓기). 위 패널의 차례는 그대로다.
 * - 넓은 패널(모든 열 차지) 바로 위나 맨 끝에서 열 바닥이 120px 넘게 들쭉날쭉하면, 그 앞 마지막 3개 패널의 열을 바꿔 보아
 *   바닥이 가장 고르게 되는 것을 고른다. 이웃한 두 패널이 자리를 바꾸는 정도까지만(두 칸 앞 패널보다 위로는 안 감).
 * - 맨 끝 패널이 한 열로 길게 남으면 모든 열 아래 전체 폭으로 넓힌다(남는 빈 곳이 120px 넘게 줄 때만).
 * 열 차지를 화면이 따로 정한 grid 면 false(브라우저 자동 배치 + fullLast 로).
 */
function place(g: HTMLElement, kids: HTMLElement[], h: number[], gap: number, keep: number[] | null) {
  const n = getComputedStyle(g).gridTemplateColumns.split(" ").map(parseFloat).filter((t) => t > 0).length;
  if (n < 2) return false;
  const spanOf = (v: string) => (v.startsWith("span ") ? Number(v.slice(5)) || 1 : 0);
  const wide: boolean[] = [];
  for (const c of kids) {
    const cs = getComputedStyle(c);
    const s = cs.gridColumnStart, e = cs.gridColumnEnd;
    const all = c.dataset.wide !== undefined || e === "-1" || spanOf(e) >= n || spanOf(s) >= n;
    if (!all && (s !== "auto" || (e !== "auto" && e !== "span 1"))) return false;
    wide.push(all);
  }
  const u = h.map((x) => Math.max(1, Math.ceil((x + gap) / UNIT)));
  const last = kids.length - 1;
  // 차례대로 놓아 본다. cols[i] 가 있으면 그 열, 없으면(-2) 가장 덜 내려온 열. 넓은 패널은 모든 열 아래
  type Lay = { col: number[]; top: number[]; ragged: number; ok: boolean };
  const lay = (want: number[], fullLastOn: boolean): Lay => {
    const bottom = new Array(n).fill(0);
    const col: number[] = [], top: number[] = [];
    let ragged = 0, ok = true, bandStart = 0;
    const spread = () => Math.max(...bottom) - Math.min(...bottom);
    kids.forEach((_, i) => {
      if (wide[i] || (fullLastOn && i === last)) {
        // 넓은 패널 위 빈 곳(띠 안에 패널이 2개 이상일 때만 센다)
        if (i - bandStart >= 2) ragged += spread();
        const t = Math.max(...bottom);
        col.push(-1);
        top.push(t);
        bottom.fill(t + u[i]);
        bandStart = i + 1;
        return;
      }
      let c = want[i] ?? -2;
      if (c < 0 || c >= n) c = bottom.indexOf(Math.min(...bottom));
      const t = bottom[c];
      // 차례: 두 칸 앞 패널보다 위로 가지 않는다
      if (i >= 2 && col[i - 2] !== undefined && t < top[i - 2] && !wide[i - 2]) ok = false;
      col.push(c);
      top.push(t);
      bottom[c] = t + u[i];
    });
    if (kids.length - bandStart >= 2) ragged += spread();
    return { col, top, ragged: ragged * UNIT, ok };
  };
  // 끝 패널 넓히기: 이미 넓은 패널이 아니고, 패널이 2개 이상일 때만 따져 본다
  const canFull = kids.length >= 2 && !wide[last];
  const tries: { lay: Lay; full: boolean }[] = [];
  const memo = PLACE_MEMO.get(g);
  const same = memo && memo.n === n && memo.items.length === kids.length && memo.items.every((e, i) => e === kids[i]);
  for (const full of canFull ? [false, true] : [false]) {
    if (keep) {
      tries.push({ lay: lay(keep, full), full });
      continue;
    }
    const greedy = lay([], full);
    let best = greedy;
    // 넓은 패널 바로 위·맨 끝 띠마다 끝 패널 몇 개의 열을 바꿔 본다
    if (greedy.ragged > RAGGED && n <= 4) {
      const ends: number[] = [];
      kids.forEach((_, i) => {
        const endHere = i === last || wide[i + 1] || (full && i + 1 === last);
        if (!wide[i] && !(full && i === last) && endHere) ends.push(i);
      });
      let want = greedy.col.map((c, i) => (wide[i] ? -1 : c));
      for (const end of ends) {
        const idx: number[] = [];
        for (let i = end; i >= 0 && idx.length < LOOK && !wide[i]; i--) idx.unshift(i);
        const combos = n ** idx.length;
        for (let m = 0; m < combos; m++) {
          const w = want.slice();
          let k = m;
          for (const i of idx) {
            w[i] = k % n;
            k = Math.floor(k / n);
          }
          const l = lay(w, full);
          if (l.ok && l.ragged < best.ragged) best = l;
        }
        want = best.col.slice();
      }
      // 조금 나아지는 것으로는 바꾸지 않는다
      if (greedy.ragged - best.ragged < 80) best = greedy;
    }
    tries.push({ lay: best, full });
    // 지난번 자리가 아직 쓸 만하면 그대로(80px 넘게 나아질 때만 바꿈)
    if (same && memo.full === full) {
      const prev = lay(memo.cols, full);
      if (prev.ok && prev.ragged <= best.ragged + 80) tries[tries.length - 1] = { lay: prev, full };
    }
  }
  // 끝 패널을 넓히면 빈 곳이 120px 넘게 줄 때만 넓힌다(fullLast 와 같은 기준)
  let pick = tries[0];
  if (tries[1] && pick.lay.ragged > RAGGED && pick.lay.ragged - tries[1].lay.ragged > RAGGED) pick = tries[1];
  // 지난번에 넓혔고 아직 넓히는 쪽이 못하지 않으면 그대로
  else if (tries[1] && same && memo.full && tries[1].lay.ragged <= pick.lay.ragged) pick = tries[1];
  PLACE_MEMO.set(g, { items: kids.slice(), n, cols: pick.lay.col, full: pick.full });
  kids.forEach((c, i) => {
    const col = pick.lay.col[i];
    c.dataset.autoPlace = "1";
    if (col < 0) {
      if (!wide[i]) c.dataset.autoFull = "1";
      c.style.gridColumn = "1 / -1";
    } else c.style.gridColumn = `${col + 1} / span 1`;
    c.style.gridRowStart = String(pick.lay.top[i] + 1);
  });
  return true;
}


/**
 * 맨 끝에서 한 열만 길게 남으면(대표 지적 2026-12-06 설정 › 서버: 오른쪽 맨 아래 '24시간 흐름'이 아주 길어
 * '업데이트 이력'을 접으니 왼쪽 아래가 크게 빔) 그 마지막 패널을 모든 열 아래 전체 폭으로 놓는다.
 * 120px 넘게 비고, 넓혀서 빈 곳이 120px 넘게 줄 때만. 위 패널들의 차례는 그대로다.
 */
function fullLast(g: HTMLElement, kids: HTMLElement[], gap: number) {
  const last = kids[kids.length - 1];
  if (kids.length < 2 || last.dataset.wide !== undefined) return;
  const rects = kids.map((k) => k.getBoundingClientRect());
  const lr = rects[rects.length - 1];
  // 이미 전체 폭(화면이 넓게 둔 패널)이면 할 것 없음
  if (lr.width >= g.getBoundingClientRect().width - 2) return;
  // 마지막 패널이 든 열 말고 다른 열들의 바닥(가장 낮은 곳)
  let other = -Infinity;
  rects.forEach((r, i) => {
    if (i === rects.length - 1) return;
    if (r.right <= lr.left + 1 || r.left >= lr.right - 1) other = Math.max(other, r.bottom);
  });
  if (other === -Infinity) other = g.getBoundingClientRect().top;
  const before = lr.bottom - other;
  const after = Math.abs(lr.top - gap - other);
  if (before <= 120 || before - after <= 120) return;
  last.dataset.autoFull = "1";
  last.style.gridColumn = "1 / -1";
  // 넓어지면 높이가 바뀐다(글 줄 수 등). 넓힌 폭으로 다시 잰다
  last.style.gridRowEnd = `span ${Math.max(1, Math.ceil((natural(last) + gap) / UNIT))}`;
}

/**
 * 패널 밖으로 넘치는 것 막기(대표 지적 2026-12-06 "Ctrl+ 로 확대하니 벗어난다"). 패널 안 칸이 패널 폭보다 넓으면
 * 그 칸만 옆으로 밀어 보게(overflow-x: auto) 하고, 다시 들어가면 되돌린다. 넘치지 않는 칸은 건드리지 않는다.
 */
function guard(main: HTMLElement) {
  for (const s of Array.from(main.querySelectorAll<HTMLElement>("section"))) {
    if (!s.getClientRects().length || s.closest(".report-sheet, [data-print], [data-no-pack]")) continue;
    const body = (s.querySelector(":scope > [data-fold-body]") as HTMLElement | null) ?? s;
    const cs = getComputedStyle(s);
    const right = s.getBoundingClientRect().right - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0);
    for (const c of Array.from(body.children) as HTMLElement[]) {
      if (c.dataset.autoScroll) {
        c.style.overflowX = "visible";
        const still = c.scrollWidth > c.clientWidth + 1;
        c.style.overflowX = "auto";
        if (!still) {
          delete c.dataset.autoScroll;
          c.style.removeProperty("overflow-x");
          c.style.removeProperty("max-width");
        }
        continue;
      }
      if (!c.getClientRects().length || c.tagName === "DIALOG" || c.classList.contains("fold-head")) continue;
      const ox = getComputedStyle(c).overflowX;
      if (ox !== "visible") continue;
      // 떠서 뜨는 창(펼친 목록·풍선 도움말)은 넘쳐도 괜찮으므로, 칸 자체나 그 안 표·그림이 넘칠 때만 본다
      const over = (e: Element) => e.getBoundingClientRect().right > right + 1;
      if (over(c) || Array.from(c.querySelectorAll("table, pre, img, canvas")).some((e) => e.getClientRects().length && over(e))) {
        c.dataset.autoScroll = "1";
        c.style.overflowX = "auto";
        c.style.maxWidth = "100%";
      }
    }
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
      guard(main);
      // 여기서 바꾼 것(숨긴 줄 보이기 등)으로 다시 돌지 않게 버린다
      mo.takeRecords();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    settleUntil = performance.now() + 2000;
    run();
    mo.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"] });
    // 화면 폭이 바뀌면 열 수가 바뀔 수 있으므로 다시 잰다(풀었다가 다시)
    // ('더보기'처럼 폭은 그대로인데 다시 재 달라는 resize 는 풀지 않는다. 풀면 패널이 처음 자리로 돌아가 펼친 패널이 다른 열로 뛴다)
    let lastW = innerWidth;
    const onResize = () => {
      if (innerWidth !== lastW) {
        lastW = innerWidth;
        main.querySelectorAll<HTMLElement>("[data-packed]").forEach(unpack);
      }
      schedule();
    };
    window.addEventListener("resize", onResize);
    // 패널 안 줄(details)을 펴고 접으면 그 패널이 다른 열로 뛰지 않게 잠시 열을 지킨다(대표 지적 2026-12-07 업데이트 이력 한 줄 펼치기)
    const onToggle = (e: Event) => holdPack(1500, e.target as Element);
    main.addEventListener("toggle", onToggle, true);
    // 글꼴이 늦게 들어오면 줄 높이가 바뀐다
    document.fonts?.ready.then(schedule);
    return () => {
      mo.disconnect();
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      main.removeEventListener("toggle", onToggle, true);
    };
  }, [path]);
  return null;
}
