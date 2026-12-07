// 고친 기록으로 자동 분류 배우기(대표 결정 2026-12-07 "일일이 기준을 만들어야 하나? 학습하고 적용하는 기능").
// 외부 AI 없이 앱 안에서 센다: 같은 꼴(열쇠)에 직원이 매번 같은 답을 골랐으면, 그 답을 다음부터 '추천'으로 먼저 보여 준다.
// ① req   테크베이 요청 문장 → 입고 전 확인에서 직원이 고른 부위·방법(기타 요구로 둠 포함)
// ② est   테크베이 요청 문장 → 그 요청 번호에 붙어 승인된 견적 줄(작업 줄 후보)
// ③ cat   견적 줄(코드·이름 + 규칙이 본 구분) → 직원이 고친 항목 구분
// ④ place 작업 칸(작업·파츠) → 직원이 '자리 바꾸기'로 옮긴 작업장
// 원칙: 배운 것은 설정 › 배운 것 표에서 보이고 끄기·고정·고치기가 된다(대표 원칙 2026-12-04 "모든 규칙은 설정에서").
// 배운 답은 추천일 뿐 진행을 막지 않는다(대표 2026-12-04). 앞서는 차례: 설정에서 고정한 것 > 배운 것 > 기본 규칙.
// 이 파일은 화면과 서버가 같이 쓴다(DB 없음).

export type LearnKind = "req" | "est" | "cat" | "place";
export const LEARN_KINDS: LearnKind[] = ["req", "est", "cat", "place"];
export const LEARN_LABEL: Record<LearnKind, string> = {
  req: "① 테크베이 요청 문장 읽기",
  est: "② 요청별 견적 줄 후보",
  cat: "③ 견적 항목 구분",
  place: "④ 작업 자리(작업장)",
};
/** 표에서 '꼴'·'답' 칸 이름 */
export const LEARN_COLS: Record<LearnKind, { key: string; ans: string }> = {
  req: { key: "요청 문장", ans: "직원이 고른 것" },
  est: { key: "요청 문장", ans: "함께 넣은 견적 줄" },
  cat: { key: "견적 줄 (규칙이 본 구분)", ans: "직원이 고친 구분" },
  place: { key: "작업 칸", ans: "옮긴 작업장" },
};

/** 한 번 본 것(표본). rule = 기본 규칙만 썼을 때의 답(없으면 비교 안 함) */
export type Sample = { key: string; keyLabel: string; ans: string; label: string; at: string; rule?: string; payload?: unknown };
/** ② 요청 하나에 붙은 견적 줄들 */
export type EstSample = { key: string; keyLabel: string; at: string; tpls: { k: string; label: string; payload?: unknown }[] };

/** 배운 것 한 줄: n번 가운데 hit번 이 답 */
export type Entry = { key: string; keyLabel: string; ans: string; label: string; n: number; hit: number; at: string; payload?: unknown };
/** 설정에서 고친 것: 끔, 또는 이 답으로 고정(배운 답을 고정하거나 다른 답으로 고침) */
export type Override = { off?: boolean; fix?: string; label?: string; keyLabel?: string; payload?: unknown };
/** 지난 기록을 차례로 다시 보며 '그때 배운 것만으로' 맞혔을지 잰 결과 */
export type Replay = {
  /** 본 표본 수(② 는 요청 수) */
  total: number;
  /** 기본 규칙만으로 맞힌 수(규칙이 없는 ②·④ 는 0) */
  rule: number;
  /** 배운 답을 더했으면 맞힌 수 */
  withLearn: number;
  /** 배운 답이 규칙과 다르게 추천한 수(② 는 추천한 줄 수) */
  suggested: number;
  /** 그 추천 가운데 맞은 수 */
  right: number;
};

export type LearnCfg = {
  on: Record<LearnKind, boolean>;
  /** 몇 번 이상 본 꼴부터 믿을지 */
  min: number;
  /** 같은 답 비율이 몇 % 이상이어야 할지 */
  pct: number;
  /** 열쇠 `${kind}:${entry.key}` → 고친 것 */
  ov: Record<string, Override>;
  learned: Record<LearnKind, Entry[]>;
  at: string | null;
  replay: Partial<Record<LearnKind, Replay>>;
};

export const DEFAULT_LEARN: LearnCfg = {
  on: { req: true, est: true, cat: true, place: true },
  min: 3,
  pct: 80,
  ov: {},
  learned: { req: [], est: [], cat: [], place: [] },
  at: null,
  replay: {},
};
/** 종류마다 남길 줄 수 */
export const ENTRY_MAX = 400;
/** ② 열쇠: 요청 문장 열쇠 + 이 글자 + 견적 줄 열쇠 */
export const SEP = "␟";

/** 문장 꼴: 띄어쓰기·문장부호·대소문자를 무시한다 */
export const textKey = (s: string) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[\s.,，·:;!?"'`~()[\]{}<>]/g, "")
    .slice(0, 120);

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);

function cleanEntries(raw: unknown): Entry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is Entry => !!e && typeof e === "object" && typeof (e as Entry).key === "string" && typeof (e as Entry).ans === "string")
    .map((e) => ({ key: e.key, keyLabel: String(e.keyLabel ?? e.key), ans: e.ans, label: String(e.label ?? e.ans), n: num(e.n, 0, 0, 1e6), hit: num(e.hit, 0, 0, 1e6), at: String(e.at ?? ""), ...(e.payload !== undefined ? { payload: e.payload } : {}) }))
    .slice(0, ENTRY_MAX);
}

export function normLearn(raw: unknown): LearnCfg {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const on = (d.on && typeof d.on === "object" ? d.on : {}) as Record<string, unknown>;
  const ovRaw = (d.ov && typeof d.ov === "object" ? d.ov : {}) as Record<string, unknown>;
  const ov: Record<string, Override> = {};
  for (const [k, v] of Object.entries(ovRaw)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Override;
    const x: Override = {};
    if (o.off) x.off = true;
    if (typeof o.fix === "string" && o.fix) x.fix = o.fix.slice(0, 200);
    if (typeof o.label === "string") x.label = o.label.slice(0, 200);
    if (typeof o.keyLabel === "string") x.keyLabel = o.keyLabel.slice(0, 200);
    if (o.payload !== undefined) x.payload = o.payload;
    if (x.off || x.fix) ov[k.slice(0, 300)] = x;
  }
  const l = (d.learned && typeof d.learned === "object" ? d.learned : {}) as Record<string, unknown>;
  const rp = (d.replay && typeof d.replay === "object" ? d.replay : {}) as Record<string, unknown>;
  const replay: LearnCfg["replay"] = {};
  for (const k of LEARN_KINDS) {
    const r = rp[k] as Replay | undefined;
    if (r && typeof r === "object") replay[k] = { total: num(r.total, 0, 0, 1e7), rule: num(r.rule, 0, 0, 1e7), withLearn: num(r.withLearn, 0, 0, 1e7), suggested: num(r.suggested, 0, 0, 1e7), right: num(r.right, 0, 0, 1e7) };
  }
  return {
    on: { req: on.req !== false, est: on.est !== false, cat: on.cat !== false, place: on.place !== false },
    min: num(d.min, DEFAULT_LEARN.min, 1, 50),
    pct: num(d.pct, DEFAULT_LEARN.pct, 50, 100),
    ov,
    learned: { req: cleanEntries(l.req), est: cleanEntries(l.est), cat: cleanEntries(l.cat), place: cleanEntries(l.place) },
    at: typeof d.at === "string" ? d.at : null,
    replay,
  };
}

const ovKey = (kind: LearnKind, key: string) => `${kind}:${key}`;
/** 기준을 넘었나(몇 번 이상, 같은 답 몇 % 이상) */
export const passes = (n: number, hit: number, min: number, pct: number) => n >= min && n > 0 && (hit * 100) / n >= pct;

export type Pick = { ans: string; label: string; payload?: unknown; n: number; hit: number; fixed: boolean };

/** 이 줄의 지금 상태(표·추천이 같이 쓴다) */
export function entryState(cfg: LearnCfg, kind: LearnKind, e: Entry): { state: "off" | "fixed" | "on" | "low"; pick: Pick | null } {
  const o = cfg.ov[ovKey(kind, e.key)];
  if (o?.off) return { state: "off", pick: null };
  if (o?.fix) return { state: "fixed", pick: { ans: o.fix, label: o.label ?? e.label, payload: o.payload ?? (o.fix === e.ans ? e.payload : undefined), n: e.n, hit: e.hit, fixed: true } };
  if (!cfg.on[kind]) return { state: "low", pick: null };
  return passes(e.n, e.hit, cfg.min, cfg.pct) ? { state: "on", pick: { ans: e.ans, label: e.label, payload: e.payload, n: e.n, hit: e.hit, fixed: false } } : { state: "low", pick: null };
}

/** 한 꼴의 추천(①③④). 고정한 것은 배운 줄이 사라져도 쓴다. 종류를 꺼도 고정한 것은 쓴다 */
export function pickOne(cfg: LearnCfg, kind: LearnKind, key: string): Pick | null {
  const e = cfg.learned[kind].find((x) => x.key === key);
  if (e) return entryState(cfg, kind, e).pick;
  const o = cfg.ov[ovKey(kind, key)];
  return o?.fix && !o.off ? { ans: o.fix, label: o.label ?? o.fix, payload: o.payload, n: 0, hit: 0, fixed: true } : null;
}

/** ② 한 요청 문장의 견적 줄 후보들 */
export function pickEst(cfg: LearnCfg, reqKey: string): Pick[] {
  const pre = `${reqKey}${SEP}`;
  const out: Pick[] = [];
  const seen = new Set<string>();
  for (const e of cfg.learned.est) {
    if (!e.key.startsWith(pre)) continue;
    seen.add(e.key);
    const p = entryState(cfg, "est", e).pick;
    if (p) out.push(p);
  }
  for (const [k, o] of Object.entries(cfg.ov)) {
    const key = k.slice(4);
    if (!k.startsWith("est:") || !key.startsWith(pre) || seen.has(key) || o.off || !o.fix) continue;
    out.push({ ans: o.fix, label: o.label ?? o.fix, payload: o.payload, n: 0, hit: 0, fixed: true });
  }
  return out;
}

// ── 세기 ───────────────────────────────────────────
type Tally = { n: number; count: Map<string, number>; last: Map<string, Sample>; keyLabel: string; at: string; rule?: string };

function tallyAdd(m: Map<string, Tally>, s: Sample) {
  const t: Tally = m.get(s.key) ?? { n: 0, count: new Map(), last: new Map(), keyLabel: s.keyLabel, at: s.at };
  t.n++;
  t.count.set(s.ans, (t.count.get(s.ans) ?? 0) + 1);
  t.last.set(s.ans, s);
  t.keyLabel = s.keyLabel;
  if (s.at >= t.at) t.at = s.at;
  if (s.rule !== undefined) t.rule = s.rule;
  m.set(s.key, t);
}
/** 가장 많이 고른 답(같으면 최근 것) */
function topOf(t: Tally): { ans: string; hit: number; s: Sample } {
  let best: { ans: string; hit: number; s: Sample } | null = null;
  for (const [ans, c] of t.count) {
    const s = t.last.get(ans)!;
    if (!best || c > best.hit || (c === best.hit && s.at > best.s.at)) best = { ans, hit: c, s };
  }
  return best!;
}

/**
 * ①③④ 배우기. 규칙과 같은 답만 나온 꼴은 남기지 않는다(배울 것이 없음).
 * 차례: 자주 본 꼴 먼저.
 */
export function learnOne(samples: Sample[]): Entry[] {
  const m = new Map<string, Tally>();
  for (const s of [...samples].sort((a, b) => a.at.localeCompare(b.at))) tallyAdd(m, s);
  const out: Entry[] = [];
  for (const [key, t] of m) {
    const top = topOf(t);
    if (t.rule !== undefined && top.ans === t.rule) continue;
    out.push({ key, keyLabel: t.keyLabel, ans: top.ans, label: top.s.label, n: t.n, hit: top.hit, at: t.at, ...(top.s.payload !== undefined ? { payload: top.s.payload } : {}) });
  }
  return out.sort((a, b) => b.n - a.n || b.hit - a.hit || a.keyLabel.localeCompare(b.keyLabel, "ko")).slice(0, ENTRY_MAX);
}

/** ② 배우기: 요청 문장마다, 그 문장을 본 요청 가운데 몇 번 이 견적 줄이 함께 들어갔나 */
export function learnEst(samples: EstSample[]): Entry[] {
  const by = new Map<string, { n: number; keyLabel: string; at: string; count: Map<string, { c: number; label: string; payload?: unknown; at: string }> }>();
  for (const s of [...samples].sort((a, b) => a.at.localeCompare(b.at))) {
    const g = by.get(s.key) ?? { n: 0, keyLabel: s.keyLabel, at: s.at, count: new Map() };
    g.n++;
    g.at = s.at > g.at ? s.at : g.at;
    for (const t of uniqTpls(s.tpls)) {
      const c = g.count.get(t.k);
      g.count.set(t.k, { c: (c?.c ?? 0) + 1, label: t.label, payload: t.payload, at: s.at });
    }
    by.set(s.key, g);
  }
  const out: Entry[] = [];
  for (const [key, g] of by)
    for (const [k, c] of g.count) out.push({ key: `${key}${SEP}${k}`, keyLabel: g.keyLabel, ans: k, label: c.label, n: g.n, hit: c.c, at: c.at, ...(c.payload !== undefined ? { payload: c.payload } : {}) });
  return out.sort((a, b) => b.n - a.n || b.hit - a.hit || a.keyLabel.localeCompare(b.keyLabel, "ko")).slice(0, ENTRY_MAX);
}
const uniqTpls = <T extends { k: string }>(xs: T[]) => [...new Map(xs.map((x) => [x.k, x])).values()];

// ── 지난 기록으로 재 보기 ──────────────────────────
/**
 * 표본을 시간 차례로 보며, 그 앞의 표본만으로 배운 답(기준 min·pct)이 있으면 그것을, 없으면 규칙 답을 쓴다고 보고 센다.
 * 고정·끔은 넣지 않는다(지난 기록에 대한 순수한 시험).
 */
export function replayOne(samples: Sample[], min: number, pct: number): Replay {
  const m = new Map<string, Tally>();
  const r: Replay = { total: 0, rule: 0, withLearn: 0, suggested: 0, right: 0 };
  for (const s of [...samples].sort((a, b) => a.at.localeCompare(b.at))) {
    const t = m.get(s.key);
    const top = t ? topOf(t) : null;
    const learned = t && top && passes(t.n, top.hit, min, pct) ? top.ans : null;
    const rule = s.rule ?? null;
    const guess = learned ?? rule;
    r.total++;
    if (rule !== null && rule === s.ans) r.rule++;
    if (guess !== null && guess === s.ans) r.withLearn++;
    if (learned !== null && learned !== rule) {
      r.suggested++;
      if (learned === s.ans) r.right++;
    }
    tallyAdd(m, s);
  }
  return r;
}

/** ② 재 보기: 요청마다 그때까지 배운 후보 줄을 띄웠다면 몇 줄이 실제로 들어갔나 */
export function replayEst(samples: EstSample[], min: number, pct: number): Replay {
  const by = new Map<string, { n: number; count: Map<string, number> }>();
  const r: Replay = { total: 0, rule: 0, withLearn: 0, suggested: 0, right: 0 };
  for (const s of [...samples].sort((a, b) => a.at.localeCompare(b.at))) {
    const g = by.get(s.key) ?? { n: 0, count: new Map<string, number>() };
    const have = new Set(s.tpls.map((t) => t.k));
    const sug = [...g.count].filter(([, c]) => passes(g.n, c, min, pct)).map(([k]) => k);
    r.total++;
    r.suggested += sug.length;
    r.right += sug.filter((k) => have.has(k)).length;
    if (sug.length && sug.every((k) => have.has(k))) r.withLearn++;
    g.n++;
    for (const t of uniqTpls(s.tpls)) g.count.set(t.k, (g.count.get(t.k) ?? 0) + 1);
    by.set(s.key, g);
  }
  return r;
}

/** 표 한 줄 상태 이름 */
export const STATE_LABEL = { on: "쓰는 중", low: "기준 미달", off: "끔", fixed: "고정" } as const;

/** "지난 7번 중 6번" */
export const countText = (p: { n: number; hit: number; fixed?: boolean }) => (p.n ? `지난 ${p.n}번 중 ${p.hit}번` : p.fixed ? "설정에서 고정" : "");
