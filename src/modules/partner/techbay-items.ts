// 테크베이 작업 내용(요청 항목) 풀이. 화면과 서버가 같이 쓴다(DB 없음). 대표 결정 2026-11-22:
// "테크베이 작업 내용을 입고로 넘길 때 자동으로 풀어 손상 부위를 그림에 찍고 항목으로 나누고, 빠진 것이 없는지 확인받는다."
// - 작업 항목 한 줄 = 한 요청. 줄 안의 부위는 상담 '글 → 그림' 풀이(repair/damage-text)를 그대로 쓴다.
// - 한 줄에 부위가 여럿이면 나눈다("좌측 앞도어, 뒷도어 판금" → 운전석 앞도어·운전석 뒷도어). 앞 조각의 좌우는 쉼표 뒤로 이어진다.
// - 요청 방법(판금·도장, 교환)과 손상 종류를 읽는다. 덴트·광택은 우리가 하지 않는 작업이라 직원이 고르게 한다.
// - 줄마다 ok(다 알아봄)·check(확인 필요)·none(부위를 못 찾음). 알아보지 못한 것은 지어내지 않는다.
// - 직원이 고쳐 읽은 말은 '낱말 사전'(app_config techbay.words)으로 남겨 다음 주문부터 바로 알아듣는다.
import { type BodyType, kindFit, partLabel, sideCell, viewsOf, type View } from "@/modules/repair/body-map";
import { circled, kindIn, partsIn, ruleRe, sideOf, ZONE_KIND_LABEL, type Zone, type ZoneKind } from "@/modules/repair/damage-text";
import { compileRules, type CompiledRules, DEFAULT_RULES, type ReqMethod, type RuleOverrides, SUB_HOME } from "./techbay-rule-set";
import { josa } from "@/modules/platform/josa";
export { METHOD_WORDS, SUB_WORDS, type ReqMethod, type RuleOverrides } from "./techbay-rule-set";
export { SUB_HOME };

/** 업체가 요청한 방법. pdr·polish 는 우리가 하지 않는 작업(공업사: 판금·도장만, 2026-11-22) */
export const REQ_METHOD_LABEL: Record<ReqMethod, string> = { partial: "판금·도장", paint: "도장만", replace: "교환", detach: "탈부착", pdr: "덴트", polish: "광택", sheet: "판금만(도장 없이)" };
export const NOT_OURS: ReqMethod[] = ["pdr", "polish"];
/** 상담 '예비 판단'(customer/rules METHODS) 이름 */
export const REQ_METHOD_CONSULT: Record<OurMethod, string> = { partial: "판금·도장", paint: "도장", replace: "교환", detach: "탈부착", sheet: "판금·도장" };
/** 우리가 하는 방법. sheet(판금만, 도장 없이)는 진단 줄에서 수리 방법 판금·도장 + 작업 칸 판금(도장 없음)으로 넣는다(sheetDamage) */
export type OurMethod = "partial" | "paint" | "replace" | "detach" | "sheet";
/** 요청 방법 → 진단 줄 수리 방법·작업 칸 덧붙임. 판금만은 판금·도장 방법에 작업 칸을 판금(+탈부착)만 둬 도장 줄이 생기지 않게 */
export const sheetDamage = (m: OurMethod | null) => (m === "sheet" ? { method: "partial" as const, noPaint: true } : { method: m, noPaint: false });
/** 기호 → 상담 '손상 유형'(customer/rules DAMAGE_TYPES) */
export const KIND_CONSULT: Record<ZoneKind, string> = { D: "찌그러짐", S: "긁힘", C: "기타", R: "부식", W: "긁힘" };

export type Word = { word: string; means: string };
/**
 * 요청 한 부위. sub=세부 부품(가니시·트림·클래딩·스포일러·스키드플레이트 등: 큰 판이 아니라 그 부품만 작업),
 * scope=도장 범위(part=부분도색, 판 단가의 절반), inner=안쪽(내판)도 작업, detach=탈부착도 함께(대표 2026-12-01)
 */
/** side: 좌우가 없는 부위(범퍼 등)에 붙은 '조수석·운전석'(그림에서 그쪽 칸에 찍는다) */
export type LineItem = { part: string; kind: ZoneKind; sub?: string; scope?: "full" | "part"; inner?: boolean; detach?: boolean; side?: "l" | "r" };
export type LineStatus = "ok" | "check" | "none";
export type ParsedLine = {
  /** 작업 항목 순서(1부터) */
  no: number;
  /** 테크베이 묶음 이름(외판·휠 등) */
  type: string;
  /** 원문 */
  text: string;
  /** 읽은 글(직원이 고쳐 적었으면 그 글) */
  read: string;
  items: LineItem[];
  method: ReqMethod | null;
  issues: string[];
  status: LineStatus;
  /** 운전석·조수석 / 앞·뒤를 몰라서 확인이 필요한가(화면 단추) */
  ask: { side: boolean; fr: boolean };
  /** 낱말 사전으로 바꿔 읽은 말 */
  learned: string[];
};

const compact = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/**
 * 요청 방법(낱말만 보고). 교환이 먼저(부품 교환 뒤 도장). 판금이 적혀 있어야 판금+도장이고,
 * 도색·도장만 있으면 도장만(판금 공임이 붙지 않게, 대표 2026-12-01). 재조립·유격·탈부착은 탈부착
 */
export function methodIn(s: string, r: CompiledRules = DEFAULT_RULES): ReqMethod | null {
  const t = compact(s);
  return r.method.find(([, w]) => ruleRe(w).test(t))?.[0] ?? null;
}

/**
 * 테크베이 문장 구조로 읽기(대표 2026-12-01): "[위치] 부위 [세부 부품] (부품 상태) 손상 - 요청 방법".
 * '-' 뒤가 요청 방법이다. 괄호 속 '(도색)'은 그 부품도 도장한다는 뜻이고, '부분'이라는 말이 없으면 한판(판 전체) 도색이다.
 * 예: '뒤 범퍼 상단(도색) 유격 - 재조립' → 탈부착 + 한판 도장
 */
export function requestOf(s: string, r: CompiledRules = DEFAULT_RULES): { method: ReqMethod | null; scope: "full" | "part"; inner: boolean; detach: boolean; tail: string } {
  const cut = s.search(/\s[-–—]\s*[^-–—]*$/);
  const head = cut >= 0 ? s.slice(0, cut) : s;
  const tail = cut >= 0 ? s.slice(cut).replace(/^\s*[-–—]\s*/, "") : "";
  let method = (tail && methodIn(tail, r)) || methodIn(head.replace(/\([^)]*\)/g, " "), r) || methodIn(s, r);
  let detach = false;
  const parenPaint = /\(\s*(도색|도장)\s*\)/.test(head);
  if (method === "detach" && parenPaint) {
    method = "paint";
    detach = true;
  } else if (method === "paint" && /재조립|탈부착|유격/.test(compact(s))) detach = true;
  const scope = ruleRe(r.scopePart).test(compact(tail || s)) ? "part" : "full";
  const inner = ruleRe(r.inner).test(compact(head));
  return { method, scope, inner, detach, tail: tail.trim() };
}

/** 요청 방법을 못 읽은 줄의 안내(대표 2026-12-04 "도장이 없는데 도장이라고 나옴": '- 정비'를 판금·도장으로 지어내지 않는다) */
export const NO_METHOD = "요청 방법을 알아보지 못했습니다";
export const noMethodWhy = (tail: string) =>
  `${NO_METHOD}${tail ? `('${tail.slice(0, 20)}')` : ""}. 아래에서 판금·도장, 판금만(도장 없이), 도장만, 탈부착, 교환 가운데 고르세요. 자주 쓰는 말이면 설정 › 테크베이 '요청 방법'에 낱말을 더해 두면 다음부터 바로 알아듣습니다`;

/** 큰 판에 붙은 작은 부품(테크베이에서 자주 나오는 말). 견적은 그 부품 공임으로 잡는다 */
export function subIn(s: string, r: CompiledRules = DEFAULT_RULES): string | undefined {
  const t = compact(s);
  return r.sub.find(([w]) => ruleRe(w).test(t))?.[1];
}
/** 손상 낱말이 없을 때의 기호: 판금은 찌그러짐, 도색만이면 긁힘, 교환은 찌그러짐(유리·램프는 깨짐) */
function defaultKind(part: string, line: string): ZoneKind {
  const t = compact(line);
  const k: ZoneKind = /판금|덴트|찌그|찍힘/.test(t) ? "D" : /도색|도장|페인트|광택|기스|긁/.test(t) ? "S" : "D";
  return (kindFit(part, k) ?? kindFit(part, "C") ?? "D") as ZoneKind;
}

/** 낱말 사전으로 바꿔 읽기: 띄어쓰기를 빼고 맞춘다 */
export function applyWords(text: string, words: Word[]): { text: string; used: string[] } {
  let t = compact(text);
  const used: string[] = [];
  for (const w of [...words].sort((a, b) => compact(b.word).length - compact(a.word).length)) {
    const k = compact(w.word);
    if (k && t.includes(k)) {
      t = t.split(k).join(` ${w.means} `);
      used.push(w.word);
    }
  }
  return { text: used.length ? t : text, used };
}

const SPLIT = /[,，/;]|및|그리고|&|\+/;
/** 손상 종류 무게(앞이 무거움): 깨짐 > 부식 > 휠 긁힘 > 찌그러짐 > 긁힘 */
const KIND_RANK: readonly ZoneKind[] = ["C", "R", "W", "D", "S"];

/** 한 줄 → 부위·기호·방법. read 는 직원이 고쳐 적은 글(없으면 원문) */
export function parseLine(no: number, type: string, text: string, opts: { read?: string; words?: Word[]; body?: BodyType; rules?: RuleOverrides | null } = {}): ParsedLine {
  const rs = compileRules(opts.rules);
  const src = (opts.read ?? text).trim();
  const { text: raw, used } = applyWords(src, opts.words ?? []);
  // "조 앞,뒤 도어"·"앞/뒤 휀다"는 앞뒤 둘 다(쉼표로 나뉘어 앞쪽이 버려지지 않게)
  const line = raw.replace(/(앞|전)\s*[,，/·]\s*(뒤|뒷|후)/g, "앞뒤");
  const req = requestOf(line, rs);
  const method = req.method;
  const items: LineItem[] = [];
  const issues: string[] = [];
  const ask = { side: false, fr: false };
  let side = "";
  // 부위 없이 좌우만 적은 조각("운, 조 사이드스커트")의 쪽: 다음 조각의 쪽과 합친다(대표 2026-12-25 69나5372, 운전석이 버려지던 것)
  let lone: "l" | "r" | "both" | null = null;
  const word = (x: "l" | "r" | "both") => (x === "both" ? "양쪽 " : x === "l" ? "운전석 " : "조수석 ");
  for (const seg of line.split(SPLIT)) {
    if (!seg.trim()) continue;
    const own = sideOf(compact(seg), rs.text);
    const sd: "l" | "r" | "both" | null = lone && own && own !== lone ? "both" : (own ?? lone);
    // 앞 조각의 좌우는 이어진다("좌측 앞도어, 뒷도어")
    const s = own && sd === own ? seg : sd ? `${word(sd)}${seg}` : `${side}${seg}`;
    if (sd) side = word(sd);
    // 괄호(예: '뒤펜더(쿼터)')는 걷어 낸다. 부위 없이 작은 부품만 있으면('뒤 스키드플레이트') 그 부품이 붙는 큰 부위로 읽는다
    const sub = subIn(seg, rs);
    let r = partsIn(s.replace(/[()[\]]/g, " "), rs.text);
    if (!r.parts.length && sub && rs.home[sub]) r = partsIn(`${s.replace(/[()[\]]/g, " ")} ${rs.home[sub]}`, rs.text);
    for (const i of r.issues) {
      if (/운전석·조수석|어느 바퀴/.test(i)) ask.side = true;
      if (/앞·뒤|어느 바퀴/.test(i)) ask.fr = true;
    }
    // 부위가 없는 조각이 좌우만 적었으면 다음 조각으로 넘긴다(그 조각의 '알 수 없음'은 세지 않음)
    if (!r.parts.length && !r.issues.length && !sub && sd) {
      lone = sd;
      continue;
    }
    lone = null;
    issues.push(...r.issues);
    for (const p of r.parts) {
      if (opts.body && !viewsOf(p, opts.body).length) {
        issues.push(`${partLabel(p)}: 이 차형 그림에는 없는 부위입니다`);
        continue;
      }
      const k = kindIn(s, p.endsWith("_wheel"), rs.text);
      const kind = ((k && kindFit(p, k)) || defaultKind(p, line)) as ZoneKind;
      // 앞 조각에서 이어진 쪽도 쓴다(s 에 붙여 둔 것)
      const sdAt = sideOf(compact(s), rs.text);
      const oneSide = !/^[lr]_/.test(p) && (sdAt === "l" || sdAt === "r") ? sdAt : null;
      // 램프 줄의 '철판·받침'은 램프를 받치는 철판(브래킷): 세부 부위 브래킷, 램프를 떼고 고친다(대표 2026-12-24 포터II 리어램프)
      const lampBr = /_(head|tail)lamp$/.test(p) && !sub && ruleRe(rs.lampBracket).test(compact(seg));
      const extra = { ...(sub ? { sub } : lampBr ? { sub: "브래킷" } : {}), ...(lampBr ? { detach: true } : {}), ...(oneSide ? { side: oneSide } : {}), ...(req.scope === "part" ? { scope: "part" as const } : {}), ...(req.inner ? { inner: true } : {}), ...(req.detach ? { detach: true } : {}) };
      // 한 요청 줄 안의 같은 부위(같은 작은 부품)는 진단 한 줄로: 손상 종류만 다르면 더 무거운 것을 남긴다
      // (대표 2026-12-25 69나5372 '구멍 + 부식' → 조수석 사이드실이 두 번호로 갈라져 빈 번호에 '견적 작업항목 없음')
      const twin = items.find((x) => x.part === p && x.sub === extra.sub);
      if (!twin) items.push({ part: p, kind, ...extra });
      else if (KIND_RANK.indexOf(kind) < KIND_RANK.indexOf(twin.kind)) twin.kind = kind;
    }
  }
  // 방법을 못 읽으면 진단 기준표 제안(손상 종류 → 판금·도장 등)으로 채우지 않고 직원이 고르게 한다
  if (!method && items.length) issues.push(noMethodWhy(req.tail));
  if (method && NOT_OURS.includes(method)) issues.push(`${REQ_METHOD_LABEL[method]}${josa(REQ_METHOD_LABEL[method], "은")} 우리가 하지 않는 작업입니다. 판금·도장으로 받을지, 하지 않고 기타 요구로 둘지 골라 주세요`);
  const uniq = [...new Set(issues)];
  const status: LineStatus = !items.length && !ask.side && !ask.fr ? "none" : uniq.length ? "check" : "ok";
  if (status === "none" && !uniq.length) uniq.push("부위 이름을 찾지 못했습니다");
  return { no, type, text, read: src, items, method, issues: uniq, status, ask, learned: used };
}

export function parseOrderItems(items: { type: string; content: string }[], words: Word[] = [], body?: BodyType, rules?: RuleOverrides | null): ParsedLine[] {
  return items.map((it, i) => parseLine(i + 1, it.type, it.content, { words, body, rules }));
}

// ── 확인(직원이 줄마다 고른 것) ─────────────────────
/** 줄마다: 고쳐 적은 글, 기타 요구로 둠(손상 아님·하지 않음), 덴트·광택을 판금·도장으로 받음, 못 읽은 요청 방법을 직원이 고름 */
export type LineDecision = { read?: string; skip?: boolean; asPartial?: boolean; method?: OurMethod };
export const OUR_METHODS: OurMethod[] = ["partial", "sheet", "paint", "detach", "replace"];
export const isOurMethod = (s: unknown): s is OurMethod => typeof s === "string" && (OUR_METHODS as string[]).includes(s);
export type CheckedLine = {
  no: number;
  type: string;
  text: string;
  read: string;
  skip: boolean;
  method: OurMethod | null;
  items: LineItem[];
  /** 기타 요구로 둔 판금·도장 요청 줄을 진단에서 다시 보고 '기타 요구 맞음(또는 직접 넣음)'으로 닫았다 */
  kept?: boolean;
  /** 입고 뒤 진단에서 진단 줄로 넣었다(언제) */
  addedAt?: string;
  /** 상품화 앱 항목 번호(hash_id)와 짝지은 관제 요청 항목 번호(대표 2026-12-06 번호 사슬) */
  ext?: string;
  rsc?: string;
  /** 재접수 메모 '불량N' 번호(대표 2026-12-10). fromMemo = 작업 항목에 없고 메모에만 있던 줄 */
  bad?: number;
  fromMemo?: boolean;
};

/** 직원이 아직 고르지 않은 줄의 처음 값: [기능 정비] 줄(시트·실내 등)은 차체 작업이 아니므로 기타 요구로 둔다 */
export const defaultDecision = (type: string): LineDecision => (/기능\s*정비/.test(type) ? { skip: true } : {});

/** 판금·도장·교환을 요청한 줄인가(기타 요구로 두면 빠뜨린 것일 수 있다) */
export const isWorkRequest = (text: string, rules?: RuleOverrides | null) => {
  const m = methodIn(text, compileRules(rules));
  return m === "partial" || m === "sheet" || m === "paint" || m === "replace" || m === "detach";
};
export type CheckResult = { lines: CheckedLine[]; open: { no: number; why: string }[] };

/** 직원이 고른 것을 받아 줄마다 끝났는지 본다. open 이 비어야 입고할 수 있다 */
export function resolveCheck(items: { type: string; content: string }[], decisions: Record<number, LineDecision>, words: Word[] = [], body?: BodyType, rules?: RuleOverrides | null): CheckResult {
  const lines: CheckedLine[] = [];
  const open: { no: number; why: string }[] = [];
  items.forEach((it, i) => {
    const no = i + 1;
    // [기능 정비] 줄(시트·실내 등)은 차체 작업이 아니므로 처음부터 기타 요구로 둔다(직원이 바꿀 수 있다)
    const d = decisions[no] ?? defaultDecision(it.type);
    const p = parseLine(no, it.type, it.content, { read: d.read?.trim() || undefined, words, body, rules });
    if (d.skip) {
      lines.push({ no, type: p.type, text: p.text, read: p.read, skip: true, method: null, items: [] });
      return;
    }
    const notOurs = !!p.method && NOT_OURS.includes(p.method);
    // 직원이 고른 방법은 못 읽은 줄에만 쓴다(읽은 줄은 글을 고쳐 다시 읽는다)
    const picked = !p.method && isOurMethod(d.method) ? d.method : null;
    const rest = p.issues.filter((x) => !/우리가 하지 않는 작업/.test(x) && !(picked && x.startsWith(NO_METHOD)));
    if (!p.items.length) open.push({ no, why: rest[0] ?? "부위 이름을 찾지 못했습니다" });
    else if (rest.length) open.push({ no, why: rest[0] });
    else if (notOurs && !d.asPartial) open.push({ no, why: `${REQ_METHOD_LABEL[p.method!]}${josa(REQ_METHOD_LABEL[p.method!], "은")} 하지 않는 작업입니다. 판금·도장으로 받거나 기타 요구로 두세요` });
    const method = notOurs ? (d.asPartial ? "partial" : null) : picked ?? (p.method as OurMethod | null);
    lines.push({ no, type: p.type, text: p.text, read: p.read, skip: false, method, items: p.items });
  });
  return { lines, open };
}

/** 확인한 줄 → 그림 표시(부위마다 대표 면 가운데, '조수석 앞 범퍼'처럼 쪽이 있으면 그쪽 칸) */
export function zonesOfCheck(lines: CheckedLine[], body?: BodyType): Zone[] {
  const out: Zone[] = [];
  for (const l of lines)
    for (const it of l.items) {
      const view: View | undefined = viewsOf(it.part, body)[0];
      if (!view || out.some((z) => z.part === it.part && z.kind === it.kind)) continue;
      out.push({ part: it.part, view, cell: sideCell(view, it.side), kind: it.kind });
    }
  return out;
}

/** 읽은 부위 한 개: '앞펜더(우) 가니시 긁힘 · 부분 · 안쪽 포함 · 탈부착' */
export function itemLabel(it: LineItem) {
  const extra = [it.scope === "part" && "부분", it.inner && "안쪽 포함", it.detach && "탈부착"].filter(Boolean);
  return `${partLabel(it.part)}${it.sub ? ` ${it.sub}` : ""} ${ZONE_KIND_LABEL[it.kind]}${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
}

/** 확인한 줄 → 상담 '손상 부위' 글(①② 번호, 한 줄에 한 요청) */
export function checkText(lines: CheckedLine[]): string {
  let n = 0;
  return lines
    .filter((l) => !l.skip && l.items.length)
    .map((l) => `${circled(++n)} ${l.items.map(itemLabel).join(", ")}${l.method ? ` (${REQ_METHOD_LABEL[l.method]})` : ""}`)
    .join("\n");
}

/** "7줄 = 손상 부위 5 + 기타 요구 2" */
export function checkCount(lines: CheckedLine[]) {
  const dmg = lines.filter((l) => !l.skip && l.items.length).length;
  return { total: lines.length, damage: dmg, other: lines.length - dmg };
}

// ── 낱말 사전 ───────────────────────────────────────
/** 고쳐 적은 줄에서 기억할 말: 원문에서 방법·손상 낱말을 뺀 것 → 읽은 부위 이름 */
export function wordFrom(text: string, items: LineItem[]): Word | null {
  const word = text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/판금|도색|도장|페인트|교환|교체|수리|복원|덴트|광택|작업|요청|부탁|찌그러짐|찌그러진|찍힘|긁힘|기스|스크래치|부식|녹|깨짐|파손/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30);
  const means = [...new Set(items.map((i) => partLabel(i.part)))].join(", ");
  if (!word || !means || compact(word) === compact(means)) return null;
  return { word, means };
}

export function cleanWords(raw: unknown): Word[] {
  if (!Array.isArray(raw)) return [];
  const out: Word[] = [];
  for (const r of raw) {
    const w = r as Partial<Word>;
    if (typeof w?.word !== "string" || typeof w?.means !== "string") continue;
    const word = w.word.trim().slice(0, 30);
    const means = w.means.trim().slice(0, 60);
    if (word && means && !out.some((o) => compact(o.word) === compact(word))) out.push({ word, means });
  }
  return out;
}
