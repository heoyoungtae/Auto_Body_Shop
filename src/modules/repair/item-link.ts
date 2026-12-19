// 요청 항목 번호 사슬(대표 2026-12-06 "진행하라"): 업체 요청 → 진단 부위 → 견적 작업항목 → 공정 칸 → 관제 → 결과보고서를 번호로 잇는다.
// - 부위 번호(①②③)는 우리 앱 순서(부위 차례) 그대로, 요청에서 온 부위는 꼬리표 '요3', 우리가 더한 부위는 '추1'(대표 결정 B안).
// - 작업항목은 부위 번호 안 번호 '②-1'(번호 없는 줄은 '기-1'). 고객에게 보내기 전에는 줄 차례대로, 보낸 뒤에는 그대로(새 줄만 뒤 번호).
// - 빠짐 점검은 알림만 한다(막지 않음, 대표 원칙 2026-12-04).
import { partName } from "./body-map";
import { circled } from "./damage-text";
import { PROCESSES, type Process } from "./work-rules";
import { josa } from "@/modules/platform/josa";

/** 요청 번호 꼬리표: [3] → 요3, [3,5] → 요3·5 */
export const reqTag = (nos: readonly number[] | null | undefined) => (nos?.length ? `요${[...nos].sort((a, b) => a - b).join("·")}` : "");

/** 부위마다 꼬리표: 요청에서 온 부위는 요N, 테크베이 차에서 우리가 더한 부위는 부위 번호 차례로 추1·추2… */
export function damageTags(ds: readonly { id: string; seq: number; reqNos?: number[] | null }[], techbay: boolean): Map<string, string> {
  const out = new Map<string, string>();
  let k = 0;
  for (const d of [...ds].sort((a, b) => a.seq - b.seq)) {
    if (d.reqNos?.length) out.set(d.id, reqTag(d.reqNos));
    else if (techbay) out.set(d.id, `추${++k}`);
  }
  return out;
}

/** 작업항목 번호: ②-1, 부위 번호 없는 줄은 기-1 */
export const lineNo = (seq: number | null | undefined, sub: number | null | undefined) => `${seq ? circled(seq) : "기"}${sub ? `-${sub}` : ""}`;
/** 번호와 꼬리표를 함께: ②-1·요3 */
export const withTag = (no: string, tag?: string | null) => (tag ? `${no}·${tag}` : no);

/** 견적 줄 → 표시 번호(②-1). damages 는 수리 건 진단 줄 */
export function lineLabeler(damages: readonly { id: string; seq: number }[]) {
  const seqOf = new Map(damages.map((d) => [d.id, d.seq]));
  return (l: { damageId: string | null; subNo?: number | null }) => lineNo(l.damageId ? (seqOf.get(l.damageId) ?? null) : null, l.subNo ?? null);
}

/**
 * 작업항목 번호 매기기. lines 는 이 견적의 줄(보이는 차례).
 * open(고객에게 보내기 전): 같은 부위 번호 안 차례대로 1부터.
 * 아니면: 이미 붙은 번호는 그대로(같은 견적 안에서 겹치지 않을 때), 없거나 겹치면 그 부위의 지금까지 가장 큰 번호 다음(maxUsed: 수리 건 모든 차수).
 * 바꿀 줄만 돌려준다
 */
export function planSubNos(lines: readonly { id: string; damageId: string | null; subNo: number | null }[], open: boolean, maxUsed: ReadonlyMap<string, number> = new Map()): Map<string, number> {
  const out = new Map<string, number>();
  const key = (d: string | null) => d ?? "";
  if (open) {
    const pos = new Map<string, number>();
    for (const l of lines) {
      const n = (pos.get(key(l.damageId)) ?? 0) + 1;
      pos.set(key(l.damageId), n);
      if (l.subNo !== n) out.set(l.id, n);
    }
    return out;
  }
  const max = new Map(maxUsed);
  for (const l of lines) if (l.subNo) max.set(key(l.damageId), Math.max(max.get(key(l.damageId)) ?? 0, l.subNo));
  const seen = new Map<string, Set<number>>();
  for (const l of lines) {
    const k = key(l.damageId);
    const s = seen.get(k) ?? new Set<number>();
    seen.set(k, s);
    if (l.subNo && !s.has(l.subNo)) {
      s.add(l.subNo);
      continue;
    }
    const n = (max.get(k) ?? 0) + 1;
    max.set(k, n);
    s.add(n);
    out.set(l.id, n);
  }
  return out;
}

const norm = (t: string) => t.replace(/\s+/g, "");

/**
 * 같은 주문 안에서 글이 같은 항목끼리 짝짓기(상품화 항목 ↔ 관제 항목, 대표 2026-12-06 확인: 24개 모두 글로 하나씩 짝).
 * 이미 짝지은 것(pairs: 우리 쪽 키 → 상대 번호)은 그대로 두고, 남은 것만 글로 짝짓는다. 한 글에 후보가 둘 이상이면 짝짓지 않는다(알림 대상)
 */
export function pairByText<A extends { key: string; content: string }, B extends { id: string; content: string }>(ours: readonly A[], theirs: readonly B[], pairs: Readonly<Record<string, string>> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const a of ours) {
    const p = pairs[a.key];
    if (p && theirs.some((b) => b.id === p)) {
      out[a.key] = p;
      taken.add(p);
    }
  }
  for (const a of ours) {
    if (out[a.key]) continue;
    const cand = theirs.filter((b) => !taken.has(b.id) && norm(b.content) === norm(a.content));
    const twins = ours.filter((x) => !out[x.key] && norm(x.content) === norm(a.content));
    if (cand.length === 1 && twins.length === 1) {
      out[a.key] = cand[0].id;
      taken.add(cand[0].id);
    } else if (cand.length && cand.length === twins.length) {
      // 같은 글이 양쪽에 같은 수만큼: 차례대로 짝(상품화 화면 순서 = 관제 번호 차례)
      const i = twins.findIndex((x) => x.key === a.key);
      const b = [...cand].sort((x, y) => Number(x.id) - Number(y.id))[i];
      if (b) {
        out[a.key] = b.id;
        taken.add(b.id);
      }
    }
  }
  // 재작업 주문(대표 2026-12-19 잇기 4번): 상품화 글 끝에 '(상품화 불량건)'처럼 꼬리가 붙고 관제는 처음 수리 때 글 그대로라
  // 글이 같은 짝이 없으면 끝 괄호를 떼고 한 번 더 본다(양쪽 하나씩일 때만)
  const bare = (t: string) => norm(t).replace(/\([^()]*\)$/, "");
  for (const a of ours) {
    if (out[a.key] || bare(a.content) === norm(a.content)) continue;
    const cand = theirs.filter((b) => !taken.has(b.id) && bare(b.content) === bare(a.content));
    const twins = ours.filter((x) => !out[x.key] && bare(x.content) === bare(a.content));
    if (cand.length === 1 && twins.length === 1) {
      out[a.key] = cand[0].id;
      taken.add(cand[0].id);
    }
  }
  return out;
}

// ── 요청 항목 진행표·빠짐 점검 ─────────────────────────────────────

export type ReqLine = { no: number; text: string; skip: boolean; kept?: boolean; ext?: string; rsc?: string; workRequest?: boolean };
export type LinkDamage = { id: string; seq: number; part: string; subPart: string | null; reqNos: number[] };
export type LinkLine = { id: string; root: string; damageId: string | null; subNo: number | null; name: string; approved: boolean | null };
export type LinkStep = { id: string; seq?: number; part: string | null; process: string; lineRoots: string[]; startedAt: Date | null; endedAt: Date | null; rscTaskId: number | null; /** 진행만·공통·관제만(대표 2026-12-07) */ stat?: string | null; panels?: number | null };
export type LinkResult = { hashId?: string; content: string; result: string };
export type LinkIssue = { at: "diag" | "estimate" | "work" | "release"; key: string; msg: string };
export type LinkCell = { label: string; done: boolean; started: boolean; rsc: boolean; /** 진행만·공통 N판·관제만 */ tag?: string; rscOnly?: boolean };
export type LinkRow = {
  key: string;
  no: number | null;
  text: string;
  ext: string;
  rsc: string;
  parts: string[];
  lines: { no: string; name: string; approved: boolean | null }[];
  cells: LinkCell[];
  /** 이 줄에도 걸리지만 앞 줄에 이미 보인 칸(차체 탈거·장착 등): 보인 줄 번호. 칸은 한 번만 보인다(대표 2026-12-06) */
  sameAs?: string[];
  result: string;
  state: string;
};

export type LinkInput = {
  techbay: boolean;
  reqs: ReqLine[];
  damages: LinkDamage[];
  /** 지금 견적(보관 빼고 가장 최근 차수)의 줄. 견적이 없으면 null */
  lines: LinkLine[] | null;
  /** 고객에게 보낸 견적인가(승인 여부를 볼 때) */
  sent: boolean;
  steps: LinkStep[] | null;
  results: LinkResult[];
  /** 관제 요청 항목(짝짓기 때 남긴 것) */
  rscItems: { id: string; content: string }[];
};

/** 진행표 공정 칸 차례(대표 2026-12-15 "공정 순서대로"): 탈거 → 부품 → 판금 → 샌딩 → 조색/도장 → 장착 */
const FLOW: readonly string[] = ["detach", "parts", "outsource", "sheet", "putty", "color", "mask", "paint", "dry", "polish", "calibrate", "assemble", "rework"];
const flowOf = (p: string) => (FLOW.includes(p) ? FLOW.indexOf(p) : FLOW.length);
/** 같은 작업 안: 탈거는 차체 먼저, 그 밖(장착 등)은 차체 나중(뗀 차례의 역순으로 단다) */
const bodyFirst = (s: { part: string | null; process: string }) => (s.part === "차체" ? (s.process === "detach" ? 0 : 2) : 1);
export const byFlow = <T extends { part: string | null; process: string; seq?: number }>(a: T, b: T) =>
  flowOf(a.process) - flowOf(b.process) || bodyFirst(a) - bodyFirst(b) || (a.seq ?? 0) - (b.seq ?? 0);

const stepLabel = (s: { part: string | null; process: string }) => `${s.part ? `${s.part} ` : ""}${s.process in PROCESSES ? PROCESSES[s.process as Process].label : s.process}`;

export function linkProgress(x: LinkInput): { rows: LinkRow[]; issues: LinkIssue[] } {
  const tags = damageTags(x.damages, x.techbay);
  const seqOf = new Map(x.damages.map((d) => [d.id, d.seq]));
  const label = (d: LinkDamage) => withTag(`${circled(d.seq)} ${partName(d.part, d.subPart)}`, tags.get(d.id));
  const issues: LinkIssue[] = [];
  const rows: LinkRow[] = [];
  // 칸은 진행표에 한 번만(대표 2026-12-06 "중복해서 표시하지 않는다"): 처음 걸린 줄에 보이고, 뒤 줄은 '요1과 같은 칸'
  const shownAt = new Map<string, string>();
  const tagOf = (c: LinkStep) => (c.stat === "follow" ? { tag: "진행만" } : c.stat === "common" ? { tag: `공통${c.panels ? ` ${c.panels}판` : ""}` } : c.stat === "rsc_only" ? { tag: "관제만", rscOnly: true } : {});
  const view = (key: string, cs: LinkStep[]) => {
    const mine = cs.filter((c) => !shownAt.has(c.id)).sort(byFlow);
    const same = [...new Set(cs.filter((c) => shownAt.has(c.id)).map((c) => shownAt.get(c.id)!))];
    for (const c of mine) shownAt.set(c.id, key);
    return { cells: mine.map((c) => ({ label: stepLabel(c), done: !!c.endedAt, started: !!c.startedAt, rsc: c.rscTaskId != null, ...tagOf(c) })), ...(same.length ? { sameAs: same } : {}) };
  };
  const resultOf = (r: ReqLine) => (r.ext ? x.results.find((y) => y.hashId === r.ext) : undefined) ?? x.results.find((y) => norm(y.content) === norm(r.text));
  const linesOf = (ds: LinkDamage[]) => (x.lines ?? []).filter((l) => l.damageId && ds.some((d) => d.id === l.damageId));
  const cellsOf = (ls: LinkLine[]) => (x.steps ?? []).filter((s) => s.lineRoots.some((r) => ls.some((l) => l.root === r)));
  const lineView = (l: LinkLine) => ({ no: lineNo(l.damageId ? (seqOf.get(l.damageId) ?? null) : null, l.subNo), name: l.name, approved: l.approved });
  const stateOf = (ds: LinkDamage[], ls: LinkLine[], cs: LinkStep[]) => {
    if (!ds.length) return "진단 전";
    if (x.lines === null) return "견적 전";
    if (!ls.length) return "견적 작업항목 없음";
    const ok = ls.filter((l) => l.approved !== false);
    if (!ok.length) return "승인 안 함";
    if (x.steps === null) return x.sent ? (ls.some((l) => l.approved === null) ? "승인 대기" : "승인") : "견적 중";
    if (!cs.length) return "공정 칸 없음";
    if (cs.every((c) => c.endedAt)) return "작업 끝";
    return cs.some((c) => c.startedAt || c.endedAt) ? "작업 중" : "작업 전";
  };
  for (const r of x.reqs) {
    const ds = x.damages.filter((d) => d.reqNos.includes(r.no));
    const ls = linesOf(ds);
    const cs = cellsOf(ls.filter((l) => l.approved !== false));
    const res = resultOf(r);
    const closed = r.skip || r.kept;
    const state = closed && !ds.length ? "기타 요구" : stateOf(ds, ls, cs);
    rows.push({
      key: `요${r.no}`,
      no: r.no,
      text: r.text,
      ext: r.ext ?? "",
      rsc: r.rsc ?? "",
      parts: ds.map(label),
      lines: ls.map(lineView),
      ...view(`요${r.no}`, cs),
      result: res?.result ?? "",
      state,
    });
    if (!closed && !ds.length && r.workRequest !== false) issues.push({ at: "diag", key: `요${r.no}`, msg: `요${r.no}(${r.text})이 진단에 없습니다` });
    if (ds.length && x.steps !== null && ls.some((l) => l.approved !== false) && !cs.length) issues.push({ at: "work", key: `요${r.no}`, msg: `요${r.no}의 작업항목이 공정 칸에 없습니다` });
    // '관제만' 칸(견적에 탈부착 없는 관제 탈거·장착)은 미완 알림에서 뺀다(대표 2026-12-07)
    const open = cs.filter((c) => !c.endedAt && c.stat !== "rsc_only");
    if (ds.length && x.steps !== null && open.length) issues.push({ at: "release", key: `요${r.no}`, msg: `요${r.no}(${r.text}) 작업이 끝나지 않았습니다: ${open.map(stepLabel).join(", ")}` });
  }
  // 우리가 더한 부위(추N)와 요청 없는 부위
  for (const d of x.damages.filter((y) => !y.reqNos.length).sort((a, b) => a.seq - b.seq)) {
    const ls = linesOf([d]);
    const cs = cellsOf(ls.filter((l) => l.approved !== false));
    rows.push({ key: tags.get(d.id) || circled(d.seq), no: null, text: partName(d.part, d.subPart), ext: "", rsc: "", parts: [label(d)], lines: ls.map(lineView), ...view(tags.get(d.id) || circled(d.seq), cs), result: "", state: stateOf([d], ls, cs) });
  }
  // 부위 번호마다 작업항목이 하나 이상(지금 견적)
  if (x.lines)
    for (const d of x.damages)
      if (!x.lines.some((l) => l.damageId === d.id)) issues.push({ at: "estimate", key: circled(d.seq), msg: `${label(d)}에 견적 작업항목이 없습니다` });
  // 승인한 작업항목은 공정 칸에
  // 관제가 한 파츠(예: 차체)로 묶어 공정 칸을 만들면 같은 부위의 다른 작업항목은 그 칸에 함께 든다(대표 2026-12-06 ③-2·③-3 잘못된 알림)
  if (x.lines && x.steps) {
    const rootsIn = new Set(x.steps.flatMap((s) => s.lineRoots));
    const dmgIn = new Set(x.lines.filter((l) => rootsIn.has(l.root)).map((l) => l.damageId));
    for (const l of x.lines.filter((y) => y.approved === true && y.damageId))
      if (!rootsIn.has(l.root) && !dmgIn.has(l.damageId)) issues.push({ at: "work", key: lineView(l).no, msg: `${lineView(l).no} ${l.name}${josa(l.name, "이")} 공정 칸에 없습니다` });
  }
  // 관제 요청 항목은 우리 요청과 짝(대표 2026-12-06)
  const paired = new Set(x.reqs.map((r) => r.rsc).filter(Boolean));
  for (const it of x.rscItems) if (!paired.has(it.id)) issues.push({ at: "work", key: `관제 ${it.id}`, msg: `관제 요청 항목 '${it.content}'${josa(it.content, "이")} 우리 요청과 짝이 없습니다` });
  return { rows, issues };
}

/** 점검 때(진단 확인·견적 검토 요청·출고) 볼 것: 진단 확인은 diag, 견적 검토 요청은 diag+estimate, 출고는 모두 */
export function issuesAt(issues: readonly LinkIssue[], moment: "diag" | "estimate" | "release") {
  const want: LinkIssue["at"][] = moment === "diag" ? ["diag"] : moment === "estimate" ? ["diag", "estimate"] : ["diag", "estimate", "work", "release"];
  return issues.filter((i) => want.includes(i.at));
}

/**
 * 상품화 앱을 다시 읽었을 때: 우리 요청 항목에 상품화 항목 번호(hash_id)를 채우고(예전에 불러온 주문),
 * 입고 전 확인을 마친 뒤 상품화 앱에 새로 생긴 요청을 찾는다(대표 2026-12-06, 입고 뒤 새 요청을 못 읽던 구멍)
 */
export function syncReqIds<I extends { content: string; hashId?: string }, L extends { no: number; ext?: string }>(
  items: readonly I[],
  lines: readonly L[] | null,
  fresh: readonly { content: string; hashId?: string }[],
  known: readonly { content: string; hashId?: string }[] = [],
) {
  const taken = new Set(items.map((i) => i.hashId).filter(Boolean) as string[]);
  const nextItems: (I & { hashId?: string })[] = items.map((it) => {
    if (it.hashId) return it;
    const m = fresh.find((f) => f.hashId && !taken.has(f.hashId) && norm(f.content) === norm(it.content));
    if (!m?.hashId) return it;
    taken.add(m.hashId);
    return { ...it, hashId: m.hashId };
  });
  const nextLines: (L & { ext?: string })[] | null = lines?.map((l) => (l.ext || !nextItems[l.no - 1]?.hashId ? l : { ...l, ext: nextItems[l.no - 1].hashId })) ?? null;
  const has = (f: { content: string; hashId?: string }, xs: readonly { content: string; hashId?: string }[]) => xs.some((x) => (f.hashId && x.hashId ? x.hashId === f.hashId : norm(x.content) === norm(f.content)));
  const added = lines ? fresh.filter((f) => !has(f, nextItems) && !has(f, known)).map((f) => ({ content: f.content, ...(f.hashId ? { hashId: f.hashId } : {}) })) : [];
  const changed = JSON.stringify(nextItems) !== JSON.stringify(items) || JSON.stringify(nextLines) !== JSON.stringify(lines);
  return { items: nextItems, lines: nextLines, added, changed };
}
