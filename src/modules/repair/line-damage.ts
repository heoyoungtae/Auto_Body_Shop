// 견적 줄 ↔ 진단 번호 어긋남 찾기(대표 2026-12-03).
// 견적 줄은 진단 줄(번호)에 묶여 작업자용 견적표·작업 진행에 쓰인다. 줄 이름만 고치면 묶인 번호는 그대로라,
// 이름에 적힌 부위와 묶인 번호의 부위가 다르면 알려 주고 맞는 번호를 권한다.
import { partsIn, type TextRules } from "./damage-text";
import { partName, type Issue } from "./rules";
import { catRankOf } from "./estimate-basis";

type D = { id: string; seq: number; part: string };
type L = { id: string; damageId: string | null; name: string; category?: string; laborCode?: string | null };

/** 번호 없이 둘 수 있는 구분: 기타(탁송·세차·외주 진단 등)뿐. 작업·부품 줄은 반드시 번호(대표 2026-12-03 "번호로 묶이지 않는 작업은 없어야") */
export const needsDamage = (category: string | undefined) => category !== "etc";

/** 부위 이름이 없는 부속 → 그 부위(탑실링·샤크 안테나는 지붕) */
const EXTRA: [RegExp, string][] = [[/탑실링|샤크안테나|루프랙|선루프|썬루프/, "roof"]];

/** 줄 이름에 적힌 부위들. 부위를 알 수 없으면 빈 배열(판단하지 않음) */
/** w: 부위 낱말표(설정 › 테크베이 › 부위 이름에서 고친 것). 없으면 기본표 */
export function partsInLine(name: string, w?: TextRules): string[] {
  const parts = [...partsIn(name, w).parts];
  const s = name.replace(/\s+/g, "");
  for (const [re, p] of EXTRA) if (re.test(s) && !parts.includes(p)) parts.push(p);
  return parts;
}

export type LineMismatch = {
  lineId: string;
  name: string;
  /** 지금 묶인 진단 줄(없으면 '그 밖의 작업') */
  now: D | null;
  /** 이름으로 보아 맞는 진단 줄. 없으면 null('그 밖의 작업'으로 빼기를 권함, 번호가 꼭 있어야 하는 줄이면 골라야 함) */
  suggest: D | null;
  /** 번호가 꼭 있어야 하는데 없음(이름으로도 못 찾음) */
  missing?: boolean;
  /** 이름에 적힌 부위가 진단에 없음(새 번호로 더해야 함). 그 부위 id들 */
  absent?: string[];
  /** 업체 요청 글로 찾은 어긋남(테크베이 차): 줄 글과 같은 요청 번호(요N). 대표 2026-12-06 08어8149 ①-3 그릴 */
  req?: { no: number; text: string };
  /** 맞는 요청이 다른 번호 여럿에 있을 때 suggest 말고 더 맞을 수 있는 번호들(요청 글 짝). 대표 2026-12-25 51루1411 클래딩 줄이 요1·요6 둘과 맞아 경고가 안 뜸 */
  alt?: { d: D; req: { no: number; text: string } }[];
  /** 검토 요청을 막는가: 기타가 아닌 줄에 번호가 없을 때만. 이름으로 추정한 어긋남·진단에 없는 부위는 알림만(대표 2026-12-04 "입력 도움은 어디까지나 도움") */
  block?: boolean;
};

/** 다른 번호의 일을 돕는 작업으로 볼 수 있는 구분: 탈부착(예: 뒤펜더 도장하려고 뒤범퍼 탈부착)과 기타.
 * 도장·판금·부품 줄은 이름의 부위 그 자체를 고치는 일이라 진단에 그 부위가 없으면 알린다(대표 2026-12-03 "A필러 경고가 사라진 이유는?") */
export const helpsOther = (category: string | undefined) => category === "detach" || category === "etc";

/** 떼었다 붙이는 줄인가: 이름이 탈부착·탈거·재조립이거나 탈부착 공임 코드(RI-·RR-). 부품 줄은 아님.
 * 범퍼 오버홀 등 다른 구분으로 묶여도 탈부착 줄은 돕는 작업으로 본다(대표 2026-12-09 "규칙에 있는데 경고가 뜨는 이유는?") */
export const isDetachLine = (l: { category?: string; name: string; laborCode?: string | null }) =>
  l.category !== "part" && (/^(RI|RR)-/.test(l.laborCode ?? "") || /탈부착|탈착|탈거|재조립/.test(l.name.replace(/\s+/g, "")));

/** 이름으로 찾은 진단 줄 하나(여럿이거나 없으면 null). 새 줄·AOS 줄에 번호를 저절로 붙일 때 */
export function damageForName<T extends D>(name: string, damages: T[], w?: TextRules): T | null {
  const said = partsInLine(name, w);
  const c = damages.filter((d) => said.includes(d.part)).sort((a, b) => a.seq - b.seq);
  return c[0] ?? null;
}

/**
 * 어긋난 줄: 이름에 부위가 적혀 있는데 묶인 번호의 부위가 그중에 없을 때.
 * 번호 없는 줄은 이름의 부위가 진단에 있을 때만(진단에 없는 부위의 기타 작업은 그대로 둔다).
 */
export function lineMismatches<T extends D>(lines: L[], damages: T[], w?: TextRules): (LineMismatch & { now: T | null; suggest: T | null })[] {
  const out: (LineMismatch & { now: T | null; suggest: T | null })[] = [];
  for (const l of lines) {
    const said = partsInLine(l.name, w);
    const now = (l.damageId && damages.find((d) => d.id === l.damageId)) || null;
    const cands = damages.filter((d) => said.includes(d.part)).sort((a, b) => a.seq - b.seq);
    if (!now && damages.length && needsDamage(l.category)) {
      // 작업·부품 줄인데 번호가 없다
      out.push({ lineId: l.id, name: l.name, now, suggest: cands[0] ?? null, missing: !cands.length, block: true });
      continue;
    }
    if (!said.length) continue;
    if (now && said.includes(now.part)) continue;
    // 이름의 부위가 진단에 없으면: 탈부착·기타는 그 번호 일을 돕는 작업으로 본다(예: 뒤펜더 도장하려고 뒤범퍼 탈부착, 대표 2026-12-03).
    // 도장·판금·부품 줄은 그 부위를 고치는 일이라 새 번호를 더하라고 알린다
    if (now && !cands.length) {
      if (!helpsOther(l.category) && !isDetachLine(l)) out.push({ lineId: l.id, name: l.name, now, suggest: null, absent: said });
      continue;
    }
    if (!now && !cands.length) continue;
    out.push({ lineId: l.id, name: l.name, now, suggest: cands[0] ?? null });
  }
  return out;
}

// ── 업체 요청 글로 보는 어긋남(대표 2026-12-06 "①-3은 요1과 연결되어야") ──
// 부위 낱말만으로는 못 가르는 경우(예: 하단 라디에이터 그릴은 앞범퍼 낱말, 그런데 진단은 요1을 '그릴' 번호로 따로 둠)를
// 줄 글이 어느 요청 글과 같은지로 본다. 글 비교는 두 글자씩 겹침(공백·' - 방법' 뺌).
const core = (t: string) => t.split(" - ")[0].replace(/[\s,·.()\-]+/g, "");
function bigrams(t: string) {
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}
/** 두 글의 닮음 0~1(두 글자씩 겹친 비율) */
export function textLike(a: string, b: string): number {
  const x = bigrams(core(a));
  const y = bigrams(core(b));
  if (!x.length || !y.length) return 0;
  const pool = [...y];
  let hit = 0;
  for (const g of x) {
    const i = pool.indexOf(g);
    if (i >= 0) {
      hit++;
      pool.splice(i, 1);
    }
  }
  return (2 * hit) / (x.length + y.length);
}
/** 요청 글과 같다고 볼 닮음, 지금 번호의 요청보다 이만큼 더 닮아야 알린다(처음 값. 정책값 estimate.req_like_pct·req_margin_pct, 대표 2026-12-09) */
export const REQ_LIKE = 0.6;
export const REQ_MARGIN = 0.2;

/**
 * 줄 글이 다른 번호에 묶인 요청 글과 같으면 알린다(알림만, 막지 않음).
 * 그 요청(요N)이 묶인 진단 번호가 하나이고 지금 번호가 아니며, 지금 번호의 요청 글보다 뚜렷이 닮았을 때만
 */
export function reqMismatches<T extends D & { reqNos: number[] }>(lines: L[], damages: T[], reqs: { no: number; text: string }[], cut: { like: number; margin: number } = { like: REQ_LIKE, margin: REQ_MARGIN }): (LineMismatch & { now: T | null; suggest: T | null })[] {
  const out: (LineMismatch & { now: T | null; suggest: T | null })[] = [];
  if (!reqs.length) return out;
  for (const l of lines) {
    const now = (l.damageId && damages.find((d) => d.id === l.damageId)) || null;
    const scored = reqs.map((r) => ({ r, s: textLike(l.name, r.text) })).sort((a, b) => b.s - a.s);
    const best = scored[0];
    if (!best || best.s < cut.like) continue;
    const mine = Math.max(0, ...scored.filter((x) => now?.reqNos.includes(x.r.no)).map((x) => x.s));
    if (now?.reqNos.includes(best.r.no) || best.s - mine < cut.margin) continue;
    const to = damages.filter((d) => d.reqNos.includes(best.r.no));
    if (to.length !== 1 || to[0].id === now?.id) continue;
    out.push({ lineId: l.id, name: l.name, now, suggest: to[0], req: best.r });
  }
  return out;
}

/** 견적에서 새 부위를 더할 때 줄 구분 → 수리 방법(도장 범위) */
export function methodForLine(category: string): { method: "partial" | "paint" | "replace" | "detach"; paintScope: "full" | "part" } {
  if (category === "detach") return { method: "detach", paintScope: "full" };
  if (category === "paint") return { method: "paint", paintScope: "full" };
  if (category === "spot") return { method: "paint", paintScope: "part" };
  if (category === "part") return { method: "replace", paintScope: "full" };
  return { method: "partial", paintScope: "full" };
}

/** 번호·부위 이름(예: "1번 지붕") */
export const damageLabel = (d: { seq: number; part: string; subPart?: string | null }) => `${d.seq}번 ${partName(d.part, d.subPart ?? null)}`;

/** 검토 요청·인쇄 전 검사 문구 */
export function mismatchMsg(m: { name: string; req?: { no: number; text: string }; alt?: { d: { seq: number; part: string; subPart?: string | null }; req: { no: number; text: string } }[]; missing?: boolean; absent?: string[]; now: { seq: number; part: string; subPart?: string | null } | null; suggest: { seq: number; part: string; subPart?: string | null } | null }) {
  if (m.absent?.length) return `'${m.name}' 줄의 부위(${m.absent.map((p) => partName(p, null)).join(", ")})가 진단 번호에 없는데 ${m.now ? damageLabel(m.now) : "다른 번호"}에 묶여 있습니다. 견적 표에서 그 줄의 '새 번호로 더하기'로 번호를 만드세요`;
  if (m.req && m.suggest && m.alt?.length) return `'${m.name}' 줄은 ${[m.req, ...m.alt.map((a) => a.req)].map((r) => `요${r.no}(${r.text})`).join(" 또는 ")} 요청의 일인데 ${m.now ? damageLabel(m.now) : "번호 없음"}에 묶여 있습니다(맞는 곳: ${[m.suggest, ...m.alt.map((a) => a.d)].map(damageLabel).join(" 또는 ")}). 견적 표에서 그 줄의 '이 번호로 바꾸기'를 누르세요`;
  if (m.req && m.suggest) return `'${m.name}' 줄은 요${m.req.no}(${m.req.text}) 요청의 일인데 ${m.now ? damageLabel(m.now) : "번호 없음"}에 묶여 있습니다(맞는 곳: ${damageLabel(m.suggest)}). 견적 표에서 그 줄의 '이 번호로 바꾸기'를 누르세요`;
  if (m.missing) return `'${m.name}' 줄에 부위 번호가 없습니다. 어느 번호의 일인지 고르세요(번호 없이 둘 수 있는 것은 구분 '기타'뿐)`;
  const where = m.now ? damageLabel(m.now) : "번호 없음(그 밖의 작업)";
  const to = m.suggest ? damageLabel(m.suggest) : "그 밖의 작업";
  return `'${m.name}' 줄이 ${where}에 묶여 있습니다(맞는 곳: ${to}). 견적 표에서 그 줄의 '옮기기'를 누르세요`;
}

/** 검토 요청 전 검사(estimateIssues와 같은 모양): 기타가 아닌 줄에 번호가 없을 때만 막는다 */
export function lineDamageIssues(lines: L[], damages: (D & { subPart?: string | null })[], w?: TextRules): Issue[] {
  return lineMismatches(lines, damages, w)
    .filter((m) => m.block)
    .map((m) => ({ field: "lines", msg: mismatchMsg(m) }));
}

/** 알림만: 이름의 부위와 번호가 다름·진단에 없는 부위(이름으로 추정한 것이라 틀릴 수 있어 진행은 막지 않음, 대표 2026-12-04) */
export function lineDamageNotices(lines: L[], damages: (D & { subPart?: string | null })[], w?: TextRules): string[] {
  return lineMismatches(lines, damages, w)
    .filter((m) => !m.block)
    .map((m) => mismatchMsg(m));
}

// ── 줄 순서(대표 2026-12-03 "순서를 바꿀 수 있도록 하고 그 순서대로 견적서가 나오게")
/** 같은 번호 안의 처음 차례는 설정 › 견적 기준에서 정한다(처음 값: 탈부착 → 판금(복원·범퍼 오버홀) → 도장 → 부분 도장 → 부품 → 기타) */
const CAT_RANK = catRankOf();
const LAST = 1e9;

/**
 * 견적 줄 순서: 진단 번호순(1번 → 2번 → … → 그 밖의 작업)으로 묶는다.
 * 같은 번호 안은 지금 순서(▲▼로 바꾼 것)를 지키고, byCategory면 같은 번호 안 차례(catRank, 설정 › 견적 기준)로 다시 놓는다.
 */
export function orderedLines<T extends { id: string; seq: number; damageId: string | null; category: string }>(lines: T[], damages: { id: string; seq: number }[], byCategory = false, catRank: Record<string, number> = CAT_RANK): T[] {
  const ds = new Map(damages.map((d) => [d.id, d.seq]));
  const g = (l: T) => (l.damageId && ds.has(l.damageId) ? ds.get(l.damageId)! : LAST);
  const r = (l: T) => (byCategory ? (catRank[l.category] ?? 9) : 0);
  return [...lines].sort((a, b) => g(a) - g(b) || r(a) - r(b) || a.seq - b.seq);
}

/** ▲▼: 같은 번호 안에서 바로 위·아래 줄. 없으면 null(번호 묶음 끝) */
export function neighborInGroup<T extends { id: string; damageId: string | null }>(ordered: T[], lineId: string, dir: "up" | "down"): T | null {
  const i = ordered.findIndex((l) => l.id === lineId);
  if (i < 0) return null;
  const n = ordered[dir === "up" ? i - 1 : i + 1];
  return n && (n.damageId ?? null) === (ordered[i].damageId ?? null) ? n : null;
}

// ── 짜임 비교(대표 2026-12-19 잇기 2번): 글 닮음(textLike)은 '조수석 사이드실 복원'과 '조수석 사이드스커트 - 판금'처럼
// 같은 일인데 글이 다르면 못 잡는다(실제 0.34~0.53). 줄 이름과 요청 글을 작은 부품·판·앞뒤·운전석/조수석으로 읽어 맞춰 본다.
/** 짜임 낱말표: 이름 → 낱말들. 설정 › 테크베이 › 번호 잇기에서 고친다 */
export type ShapeWords = { small: [string, string[]][]; panel: [string, string[]][] };
export const SHAPE_WORDS: ShapeWords = {
  small: [
    ["가니시", ["가니시", "가니쉬"]],
    ["캐치", ["캐치", "손잡이", "핸들"]],
    ["미러", ["미러"]],
    ["몰딩", ["몰딩"]],
    ["스키드", ["스키드"]],
    ["클래딩", ["클래딩"]],
    ["립", ["립"]],
    ["그릴", ["그릴"]],
    ["램프", ["램프", "라이트"]],
    ["엠블럼", ["엠블럼", "엠블렘", "마크"]],
    ["스포일러", ["스포일러"]],
    ["휠", ["휠"]],
  ],
  panel: [
    ["범퍼", ["범퍼"]],
    ["도어", ["도어"]],
    ["펜더", ["펜더", "휀더", "휀다", "훼다", "쿼터"]],
    ["사이드실", ["사이드실", "사이드스커트", "스커트", "사이드스텝", "사이드스테프"]],
    ["후드", ["후드", "본넷", "보닛"]],
    ["트렁크", ["트렁크", "테일게이트"]],
    ["루프", ["루프", "지붕"]],
  ],
};
/** 설정 글(한 줄에 '이름=낱말,낱말') ↔ 낱말표 */
export const shapeText = (xs: [string, string[]][]) => xs.map(([k, ws]) => `${k}=${ws.join(",")}`).join("\n");
export function parseShape(t: string): [string, string[]][] {
  const out: [string, string[]][] = [];
  for (const raw of t.split(/\n/)) {
    const [k, v] = raw.split("=");
    const name = (k ?? "").trim();
    const ws = (v ?? k ?? "").split(/[,，]/).map((w) => w.replace(/\s+/g, "")).filter(Boolean);
    if (name && ws.length) out.push([name, ws]);
  }
  return out;
}
// 앞뒤·좌우 낱말은 차 말 자체라 고정(운전석=왼쪽, 조수석=오른쪽: 대표 2026-12-07 표기)
const POS: [string, RegExp][] = [["f", /앞|프런트|프론트|전면/], ["r", /뒤|뒷|리어|후면/]];
const SIDE: [string, RegExp][] = [["L", /운전석|운|좌|왼/], ["R", /조수석|조|우|오른/]];
export type Shape = { small: Set<string>; panel: Set<string>; pos: Set<string>; side: Set<string> };
export function shapeOf(text: string, w: ShapeWords = SHAPE_WORDS): Shape {
  const s = text.split(" - ")[0].replace(/\s+/g, "");
  const pick = (xs: [string, string[]][]) => new Set(xs.filter(([, ws]) => ws.some((x) => s.includes(x))).map(([k]) => k));
  const re = (xs: [string, RegExp][]) => new Set(xs.filter(([, r]) => r.test(s)).map(([k]) => k));
  return { small: pick(w.small), panel: pick(w.panel), pos: re(POS), side: re(SIDE) };
}
const meets = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));
/** 줄과 요청이 같은 일일 수 있나: 작은 부품은 어느 한쪽에 있으면 겹쳐야, 판·앞뒤는 둘 다 있으면 겹쳐야, 좌우는 둘 다 한쪽일 때만 같아야 */
export function shapeFits(a: Shape, b: Shape) {
  if ((a.small.size || b.small.size) && !meets(a.small, b.small)) return false;
  if (a.panel.size && b.panel.size && !meets(a.panel, b.panel)) return false;
  if (a.pos.size === 1 && b.pos.size === 1 && !meets(a.pos, b.pos)) return false;
  if (a.side.size === 1 && b.side.size === 1 && !meets(a.side, b.side)) return false;
  return true;
}
/** 짜임으로 보는 줄: 작업이 있는 줄(교환·도장·부분 도장·판금·복원·범퍼). 탈부착 줄은 같은 판의 여러 요청에 걸쳐 있어 보지 않음 */
const SHAPE_CATS = new Set(["part", "paint", "spot", "sheet", "restore", "bumper"]);
const DETACH_NAME = /탈부착|탈착|탈거|장착/;
/** 짜임으로 볼 줄인가 */
export const shapeLine = (l: { name: string; category?: string }) => !!l.category && SHAPE_CATS.has(l.category) && !DETACH_NAME.test(l.name.replace(/\s+/g, ""));

/**
 * 줄이 묶인 번호의 요청 어느 것과도 짜임이 안 맞고, 맞는 요청이 다른 번호에 있으면 알린다(알림만). 맞는 요청이 여럿이면 그 번호들을 모두 보인다(alt).
 * 실제 기록(TB 189건)에서 7줄을 잡았고 모두 맞음(202로4368·157다6745·30너3763 등)
 */
export function reqShapeMismatches<T extends D & { reqNos: number[] }>(lines: L[], damages: T[], reqs: { no: number; text: string }[], w: ShapeWords = SHAPE_WORDS): (LineMismatch & { now: T | null; suggest: T | null })[] {
  const out: (LineMismatch & { now: T | null; suggest: T | null })[] = [];
  if (!reqs.length) return out;
  const rs = reqs.map((r) => ({ r, sh: shapeOf(r.text, w) }));
  for (const l of lines) {
    if (!shapeLine(l)) continue;
    const now = (l.damageId && damages.find((d) => d.id === l.damageId)) || null;
    if (!now || !now.reqNos.length) continue;
    const sh = shapeOf(l.name, w);
    const fit = rs.filter((x) => shapeFits(sh, x.sh));
    if (fit.some((x) => now.reqNos.includes(x.r.no))) continue;
    // 맞는 요청마다 그 요청이 묶인 번호가 하나여야 어디로 옮길지 안다. 맞는 요청이 여럿이어도(요1·요6) 모두 다른 번호면 알리고 그 번호들을 함께 보인다(대표 2026-12-25)
    const tos = fit.map((x) => ({ req: x.r, to: damages.filter((d) => d.reqNos.includes(x.r.no)) }));
    if (!tos.length || tos.some((x) => x.to.length !== 1 || x.to[0].id === now.id)) continue;
    const seen = new Set<string>();
    const opts = tos.filter((x) => !seen.has(x.to[0].id) && seen.add(x.to[0].id)).map((x) => ({ d: x.to[0], req: x.req }));
    out.push({ lineId: l.id, name: l.name, now, suggest: opts[0].d, req: opts[0].req, ...(opts.length > 1 ? { alt: opts.slice(1) } : {}) });
  }
  return out;
}

/** 요청 어긋남 모두: 글 닮음으로 먼저, 못 잡은 줄은 짜임으로(줄마다 하나) */
export function reqMismatchesAll<T extends D & { reqNos: number[] }>(lines: L[], damages: T[], reqs: { no: number; text: string }[], cut: { like: number; margin: number } = { like: REQ_LIKE, margin: REQ_MARGIN }, w: ShapeWords = SHAPE_WORDS) {
  const a = reqMismatches(lines, damages, reqs, cut);
  const got = new Set(a.map((m) => m.lineId));
  return [...a, ...reqShapeMismatches(lines, damages, reqs, w).filter((m) => !got.has(m.lineId))];
}
