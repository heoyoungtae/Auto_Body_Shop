// 고친 기록으로 자동 분류 배우기 — 저장·표본 모으기·적용(app_config 'learn.classify', 대표 결정 2026-12-07).
// 매일 새벽 3시 15분(서울, 미니 PC 1분 보고)과 설정 › 배운 것 '지금 배우기' 단추로 다시 센다.
// 표본(이미 남고 있는 기록만 읽음, 새로 적게 하지 않음):
//   ① 테크베이 주문 입고 전 확인 결과(portal_order.checked)
//   ② 승인 견적 줄 ↔ 진단 줄의 요청 번호(ro_damage.req_nos) ↔ 그 요청 문장
//   ③ 발급한 견적 줄의 항목 구분 ↔ 규칙(ruleCategory)이 본 구분
//   ④ 감사 기록 work.move(작업 칸 자리 바꾸기)
// 관제는 읽기만(이 모듈은 관제를 부르지 않는다). 회사 밖으로 보내는 것 없음.
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, auditLog, estimate, estimateLine, portalOrder, repairOrder, roDamage, workplace } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { loadRules, loadWords } from "@/modules/partner/techbay-check";
import { wayOfWorks } from "@/modules/repair/works";
import { type CheckedLine, defaultDecision, itemLabel, type LineDecision, NOT_OURS, methodIn, REQ_METHOD_LABEL, resolveCheck } from "@/modules/partner/techbay-items";
import { compileRules } from "@/modules/partner/techbay-rule-set";
import { loadBasis } from "@/modules/repair/estimate-basis-store";
import { LINE_CATEGORIES, normCategory, type LineCategory } from "@/modules/repair/estimate-rules";
import { ruleCategory } from "@/modules/repair/line-recategorize";
import { PROCESSES, processLabel } from "@/modules/repair/work-rules";
import { type EstSample, LEARN_KINDS, type LearnCfg, type LearnKind, learnEst, learnOne, normLearn, pickEst, pickOne, replayEst, replayOne, type Sample, SEP, textKey } from "./classify-learn";

const KEY = "learn.classify";
type Actor = { id: string; roles: readonly Role[] };

export async function loadLearn(db: Db): Promise<LearnCfg> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  return normLearn(c?.data);
}
async function put(db: Db, next: LearnCfg, actorId: string | null, now: Date) {
  await db.insert(appConfig).values({ key: KEY, data: next, updatedBy: actorId, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: next, updatedBy: actorId, updatedAt: now } });
}
const mustEdit = (a: Actor) => {
  if (!can(a, "settings.edit")) throw new UserError("배운 것은 대표가 고칩니다(권한표 '설정 바꾸기')");
};

// ── ① 요청 문장 읽기 ─────────────────────────────────
type Outcome = { skip: boolean; method: string | null; items: CheckedLine["items"] };
/** 확인 결과를 비교할 글(부위·기호·세부·범위·방법) */
export function outcomeKey(l: Outcome) {
  if (l.skip) return "skip";
  const items = l.items.map((i) => `${i.part}:${i.kind}:${i.sub ?? ""}:${i.scope ?? ""}:${i.inner ? 1 : 0}:${i.detach ? 1 : 0}`).sort();
  return `${l.method ?? "-"}|${items.join(",")}`;
}
export const outcomeLabel = (l: Outcome) => (l.skip ? "기타 요구로 둠" : `${l.items.map(itemLabel).join(", ") || "부위 없음"}${l.method ? ` · ${REQ_METHOD_LABEL[l.method as keyof typeof REQ_METHOD_LABEL] ?? l.method}` : ""}`);

/** 확인한 줄 → 다시 똑같이 고르게 하는 선택(고쳐 읽은 글·기타 요구·방법) */
export function decisionOf(l: CheckedLine, rules: ReturnType<typeof compileRules>): LineDecision {
  if (l.skip) return { skip: true };
  const read = l.read && l.read !== l.text ? l.read : undefined;
  const asPartial = l.method === "partial" && NOT_OURS.includes(methodIn(l.read || l.text, rules) as never);
  return { ...(read ? { read } : {}), ...(l.method ? { method: l.method } : {}), ...(asPartial ? { asPartial: true } : {}) };
}

export async function reqSamples(db: Db): Promise<Sample[]> {
  const rows = await db.select({ checked: portalOrder.checked }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), isNotNull(portalOrder.checked)));
  const [words, rules] = await Promise.all([loadWords(db), loadRules(db)]);
  const rs = compileRules(rules);
  const out: Sample[] = [];
  for (const r of rows) {
    const c = r.checked as { at?: string; lines?: CheckedLine[] } | null;
    if (!c || !Array.isArray(c.lines)) continue;
    for (const l of c.lines) {
      if (!l || typeof l.text !== "string" || !l.text.trim()) continue;
      const def = resolveCheck([{ type: l.type ?? "", content: l.text }], { 1: defaultDecision(l.type ?? "") }, words, undefined, rules).lines[0];
      const o: Outcome = { skip: !!l.skip, method: l.method ?? null, items: Array.isArray(l.items) ? l.items : [] };
      out.push({ key: textKey(l.text), keyLabel: l.text.slice(0, 120), ans: outcomeKey(o), label: outcomeLabel(o), at: c.at ?? "", rule: outcomeKey(def), payload: decisionOf(l, rs) });
    }
  }
  return out;
}

/** 확인 화면: 줄마다 배운 답(처음 값을 다르게 채울 줄만) */
export type ReqSuggest = { d: LineDecision; label: string; n: number; hit: number; fixed: boolean };
export function reqSuggestions(cfg: LearnCfg, items: { type: string; content: string }[], words: Parameters<typeof resolveCheck>[2], body: Parameters<typeof resolveCheck>[3], rules: Parameters<typeof resolveCheck>[4], pick: (key: string) => { ans: string; label: string; payload?: unknown; n: number; hit: number; fixed: boolean } | null): Record<number, ReqSuggest> {
  const out: Record<number, ReqSuggest> = {};
  items.forEach((it, i) => {
    const p = pick(textKey(it.content));
    if (!p || !p.payload || typeof p.payload !== "object") return;
    const d = p.payload as LineDecision;
    const one = [{ type: it.type, content: it.content }];
    const def = resolveCheck(one, { 1: defaultDecision(it.type) }, words, body, rules).lines[0];
    const got = resolveCheck(one, { 1: d }, words, body, rules);
    // 배운 답으로 풀어도 남는 줄(이 차형에 없는 부위 등)이면 띄우지 않는다
    if (got.open.length) return;
    if (outcomeKey(got.lines[0]) === outcomeKey(def)) return;
    out[i + 1] = { d, label: outcomeLabel(got.lines[0]), n: p.n, hit: p.hit, fixed: p.fixed };
  });
  return out;
}

// ── ② 요청별 견적 줄 ─────────────────────────────────
/** 견적 줄 열쇠: 기준표 코드가 있으면 코드, 없으면 이름 */
export const tplKey = (l: { laborCode: string | null; name: string }) => (l.laborCode ? `c:${l.laborCode}` : `n:${textKey(l.name)}`);
/** 규칙으로 만들기의 '경우': 할 작업 체크가 있으면 작업에서(도장 없는 교환 = 탈부착만), 없으면 예전 수리 방법 */
const wayOf = (d: { method: string; works?: string[] | null } | undefined) => (d ? (wayOfWorks(d.works, true)?.method ?? d.method) : undefined);
export type EstTpl = { name: string; category: string; laborCode: string | null; minutes: number; /** 규칙으로 만들기(대표 2026-12-07)용: 그 번호의 부위·수리 방법·금액 */ part?: string; method?: string; won?: number };

export async function estSamples(db: Db): Promise<EstSample[]> {
  const orders = await db.select({ consultationId: portalOrder.consultationId, checked: portalOrder.checked }).from(portalOrder).where(and(eq(portalOrder.platform, "techbay"), isNotNull(portalOrder.checked), isNotNull(portalOrder.consultationId)));
  const out: EstSample[] = [];
  for (const o of orders) {
    const c = o.checked as { at?: string; lines?: CheckedLine[] } | null;
    const textOf = new Map((c?.lines ?? []).filter((l) => l && !l.skip && l.text).map((l) => [l.no, l.text]));
    if (!textOf.size) continue;
    const ros = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, o.consultationId!));
    for (const ro of ros) {
      const [e] = await db.select({ id: estimate.id }).from(estimate).where(and(eq(estimate.repairOrderId, ro.id), inArray(estimate.status, ["accepted", "partial"]))).orderBy(desc(estimate.rev)).limit(1);
      if (!e) continue;
      const lines = await db.select().from(estimateLine).where(and(eq(estimateLine.estimateId, e.id), eq(estimateLine.approved, true), isNotNull(estimateLine.damageId)));
      const dIds = [...new Set(lines.map((l) => l.damageId!))];
      if (!dIds.length) continue;
      const dmg = await db.select({ id: roDamage.id, reqNos: roDamage.reqNos, part: roDamage.part, method: roDamage.method, works: roDamage.works }).from(roDamage).where(inArray(roDamage.id, dIds));
      const dmgOf = new Map(dmg.map((d) => [d.id, d]));
      const reqOf = new Map(dmg.filter((d) => Array.isArray(d.reqNos) && d.reqNos.length === 1).map((d) => [d.id, d.reqNos[0]]));
      const byReq = new Map<number, typeof lines>();
      for (const l of lines) {
        const no = reqOf.get(l.damageId!);
        if (no == null || normCategory(l.category) === "part") continue;
        byReq.set(no, [...(byReq.get(no) ?? []), l]);
      }
      // 줄이 하나도 안 붙은 요청도 표본이다(그 요청에 아무것도 넣지 않았음)
      for (const [no, text] of textOf) {
        if (!dmg.some((d) => d.reqNos?.includes(no))) continue;
        const ls = byReq.get(no) ?? [];
        out.push({ key: textKey(text), keyLabel: text.slice(0, 120), at: c?.at ?? "", tpls: ls.map((l) => ({ k: tplKey(l), label: l.name, payload: { name: l.name, category: l.category, laborCode: l.laborCode, minutes: l.laborMinutes, part: dmgOf.get(l.damageId!)?.part, method: wayOf(dmgOf.get(l.damageId!)), won: l.laborWon } satisfies EstTpl })) });
      }
    }
  }
  return out;
}

// ── ③ 항목 구분 ─────────────────────────────────────
export const catKey = (l: { laborCode: string | null; name: string }, rule: string) => `${tplKey(l)}|${rule}`;

export async function catSamples(db: Db): Promise<Sample[]> {
  const ests = await db.select({ id: estimate.id, at: estimate.createdAt, rate: estimate.rateCustomerId }).from(estimate).where(inArray(estimate.status, ["sent", "accepted", "partial", "declined"]));
  if (!ests.length) return [];
  const atOf = new Map(ests.map((e) => [e.id, e.at.toISOString()]));
  const out: Sample[] = [];
  const basis = await loadBasis(db);
  const { calc, catWords } = basis;
  const rateOf = new Map(ests.map((e) => [e.id, e.rate]));
  for (let i = 0; i < ests.length; i += 200) {
    const ids = ests.slice(i, i + 200).map((e) => e.id);
    const lines = await db.select().from(estimateLine).where(inArray(estimateLine.estimateId, ids));
    const dIds = [...new Set(lines.map((l) => l.damageId).filter((x): x is string => !!x))];
    const dmg = dIds.length ? await db.select({ id: roDamage.id, part: roDamage.part, subPart: roDamage.subPart, method: roDamage.method, paintScope: roDamage.paintScope, works: roDamage.works }).from(roDamage).where(inArray(roDamage.id, dIds)) : [];
    const dById = new Map(dmg.map((d) => [d.id, d]));
    for (const l of lines) {
      const cat = normCategory(l.category);
      if (cat === "part") continue;
      const rule = ruleCategory({ ...l, category: "etc" }, l.damageId ? dById.get(l.damageId) : null, calc, catWords, basis, rateOf.get(l.estimateId));
      out.push({ key: catKey(l, rule), keyLabel: `${l.name} (규칙: ${LINE_CATEGORIES[rule]})`, ans: cat, label: LINE_CATEGORIES[cat], at: atOf.get(l.estimateId) ?? "", rule });
    }
  }
  return out;
}

/** 줄 하나의 규칙 구분과 배운 구분(규칙과 다를 때만) */
export function learnedCategory(cfg: LearnCfg, l: { laborCode: string | null; name: string; category: string }, rule: LineCategory, pick: (key: string) => { ans: string; n: number; hit: number; fixed: boolean } | null): { cat: LineCategory; n: number; hit: number; fixed: boolean } | null {
  if (normCategory(l.category) === "part") return null;
  const p = pick(catKey(l, rule));
  if (!p || p.ans === rule || !(p.ans in LINE_CATEGORIES) || p.ans === "part") return null;
  return { cat: p.ans as LineCategory, n: p.n, hit: p.hit, fixed: p.fixed };
}

// ── ④ 작업 자리 ─────────────────────────────────────
export const placeKey = (process: string, part: string | null | undefined) => `${process}|${part ?? ""}`;
/** 예전 감사 기록(칸 이름만 남음)에서 작업·파츠 읽기: '앞범퍼 조색/도장' → (paint, 앞범퍼) */
export function cellOfLabel(label: string): { process: string; part: string | null } | null {
  // 지난 기록의 옛 이름 '판금·용접'(2026-12-16 전)도 판금으로 읽는다
  label = label.replace(/판금·용접$/, "판금");
  const procs = Object.keys(PROCESSES).sort((a, b) => processLabel(b).length - processLabel(a).length);
  for (const p of procs) {
    const pl = processLabel(p);
    if (label === pl) return { process: p, part: null };
    if (label.endsWith(` ${pl}`)) return { process: p, part: label.slice(0, -pl.length - 1) || null };
  }
  return null;
}

export async function placeSamples(db: Db): Promise<Sample[]> {
  const rows = await db.select({ at: auditLog.at, before: auditLog.before, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, "work.move"));
  const wps = await db.select({ id: workplace.id, name: workplace.name }).from(workplace);
  const nameOf = new Map(wps.map((w) => [w.id, w.name]));
  const out: Sample[] = [];
  for (const r of rows) {
    const a = (r.after ?? {}) as { cell?: string; workplaceId?: string; process?: string; part?: string | null };
    const b = (r.before ?? {}) as { workplaceId?: string | null };
    if (!a.workplaceId) continue;
    const c = a.process ? { process: a.process, part: a.part ?? null } : a.cell ? cellOfLabel(a.cell) : null;
    if (!c) continue;
    out.push({ key: placeKey(c.process, c.part), keyLabel: `${c.part ? `${c.part} ` : ""}${processLabel(c.process)}`, ans: a.workplaceId, label: nameOf.get(a.workplaceId) ?? "지운 작업장", at: r.at.toISOString(), rule: b.workplaceId ?? "" });
  }
  return out;
}

/** 작업장 고르기에 쓸 배운 자리: (작업|파츠) → 작업장 id */
export function placePrefs(cfg: LearnCfg): Record<string, string> {
  const out: Record<string, string> = {};
  const keys = new Set([...cfg.learned.place.map((e) => e.key), ...Object.keys(cfg.ov).filter((k) => k.startsWith("place:")).map((k) => k.slice(6))]);
  for (const k of keys) {
    const p = pickFrom(cfg, "place", k);
    if (p) out[k] = p.ans;
  }
  return out;
}

// ── 배우기·설정 ─────────────────────────────────────
export const pickFrom = (cfg: LearnCfg, kind: LearnKind, key: string) => pickOne(cfg, kind, key);
export { pickEst };

/** 지금 배우기(설정 단추·매일 새벽). 종류마다 표본 수를 돌려준다 */
export async function learnAll(db: Db, actor: Actor | null, now = new Date()) {
  if (actor) mustEdit(actor);
  const cur = await loadLearn(db);
  const [req, est, cat, place] = await Promise.all([reqSamples(db), estSamples(db), catSamples(db), placeSamples(db)]);
  const next: LearnCfg = {
    ...cur,
    learned: { req: learnOne(req), est: learnEst(est), cat: learnOne(cat), place: learnOne(place) },
    replay: { req: replayOne(req, cur.min, cur.pct), est: replayEst(est, cur.min, cur.pct), cat: replayOne(cat, cur.min, cur.pct), place: replayOne(place, cur.min, cur.pct) },
    at: now.toISOString(),
  };
  await put(db, next, actor?.id ?? null, now);
  const counts = { req: req.length, est: est.length, cat: cat.length, place: place.length };
  await writeAudit(db, { actorId: actor?.id ?? null, action: "learn.classify", entityType: "app_config", entityId: KEY, after: { samples: counts, learned: Object.fromEntries(LEARN_KINDS.map((k) => [k, next.learned[k].length])) } });
  return counts;
}

/** 켜고 끄기·기준 저장 */
export async function saveLearnSettings(db: Db, actor: Actor, input: { on: LearnKind[]; min: number; pct: number }, now = new Date()) {
  mustEdit(actor);
  const cur = await loadLearn(db);
  const next = normLearn({ ...cur, on: Object.fromEntries(LEARN_KINDS.map((k) => [k, input.on.includes(k)])), min: input.min, pct: input.pct });
  await put(db, next, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: "learn.settings", entityType: "app_config", entityId: KEY, before: { on: cur.on, min: cur.min, pct: cur.pct }, after: { on: next.on, min: next.min, pct: next.pct } });
}

/**
 * 한 줄 고치기: off 끄기 · on 다시 켜기(고친 것 지움) · fix 고정(answer 없으면 배운 답, 있으면 그 답으로 고침).
 * ③ 구분·④ 작업장만 다른 답으로 고칠 수 있다.
 */
export async function setLearnOverride(db: Db, actor: Actor, kind: LearnKind, key: string, op: "off" | "on" | "fix", answer?: string, now = new Date()) {
  mustEdit(actor);
  if (!LEARN_KINDS.includes(kind) || !key) throw new UserError("고칠 줄을 찾지 못했습니다");
  const cur = await loadLearn(db);
  const k = `${kind}:${key}`;
  const before = cur.ov[k] ?? null;
  const e = cur.learned[kind].find((x) => x.key === key);
  const ov = { ...cur.ov };
  if (op === "on") delete ov[k];
  else if (op === "off") ov[k] = { off: true, keyLabel: e?.keyLabel ?? before?.keyLabel };
  else {
    const ans = answer || e?.ans || before?.fix;
    if (!ans) throw new UserError("고정할 답이 없습니다");
    let label = ans === e?.ans ? e.label : before?.fix === ans ? before.label : undefined;
    if (ans !== e?.ans && ans !== before?.fix) {
      if (kind === "cat") {
        if (!(ans in LINE_CATEGORIES) || ans === "part") throw new UserError("항목 구분을 골라 주세요");
        label = LINE_CATEGORIES[ans as LineCategory];
      } else if (kind === "place") {
        const [w] = await db.select({ name: workplace.name }).from(workplace).where(eq(workplace.id, ans));
        if (!w) throw new UserError("작업장을 골라 주세요");
        label = w.name;
      } else throw new UserError("이 종류는 배운 답을 고정하거나 끄기만 합니다. 다른 답은 그 화면에서 직원이 고르면 다시 배웁니다");
    }
    ov[k] = { fix: ans, label: label ?? ans, keyLabel: e?.keyLabel ?? before?.keyLabel, payload: ans === e?.ans ? e.payload : before?.payload };
  }
  await put(db, { ...cur, ov }, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: "learn.override", entityType: "app_config", entityId: KEY, before: { key: k, ov: before }, after: { key: k, ov: ov[k] ?? null } });
}

/** 미니 PC 1분 보고: 매일 새벽 3시 15분(서울)에 한 번 */
export async function learnTick(db: Db, now = new Date()) {
  if (now.getUTCHours() !== 18 || now.getUTCMinutes() !== 15) return;
  await learnAll(db, null, now).catch(() => {});
}

export { SEP };
