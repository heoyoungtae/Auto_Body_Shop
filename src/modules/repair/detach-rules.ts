// 견적 자동 규칙: 도장할 때 함께 떼는 부품(대표 2026-12-04 "내장된 기준은 알 수 없으므로 모든 규칙은 설정에서 관리").
// 설정 › 견적 자동 규칙에서 보고 더하기·고치기·켜고 끄기·지우기·처음 규칙으로 되돌리기. 바꾸면 감사 로그에 남는다.
// 이미 만든 견적 줄은 바뀌지 않고, 다음에 만드는 견적(진단에 맞추기·단가 다시 계산 포함)부터 쓴다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { isPart, partLabel } from "./body-map";
import { DEFAULT_BUILTIN, DEFAULT_DETACH_RULES, isLineCategory, isRuleWhen, lineKeyOf, RULE_WHEN, whenOf, type BuiltinRules, type DetachRule, type RuleItem, type RuleWhen } from "./estimate-rules";

export const DETACH_RULES_KEY = "estimate.also_detach";
export const DETACH_RULE_MAX = 60;
type Actor = { id: string; roles: readonly Role[] };

/** 저장된 값 → 규칙 목록(이상한 값은 뺀다). 저장한 적이 없으면 처음 규칙 */
export function cleanRules(raw: unknown): DetachRule[] | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { rules?: unknown }).rules)) return null;
  const out: DetachRule[] = [];
  for (const r of (raw as { rules: unknown[] }).rules) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    if (typeof x.id !== "string" || typeof x.paint !== "string" || !isPart(x.paint)) continue;
    const detach = Array.isArray(x.detach) ? x.detach.filter((p): p is string => typeof p === "string" && isPart(p)) : [];
    const items = cleanItems(x.items);
    if (!detach.length && !items.length) continue;
    const models = cleanModels(x.models);
    const when = Array.isArray(x.when) ? [...new Set(x.when.filter((w): w is RuleWhen => typeof w === "string" && isRuleWhen(w)))] : [];
    const rate = typeof x.rate === "string" && x.rate ? x.rate.slice(0, 60) : undefined;
    const subs = cleanModels(x.subs);
    out.push({ id: x.id, paint: x.paint, detach: [...new Set(detach)], spot: x.spot !== false, on: x.on !== false, ...(when.length ? { when } : {}), ...(items.length ? { items } : {}), ...(rate ? { rate } : {}), ...(models.length ? { models } : {}), ...(subs.length ? { subs } : {}) });
  }
  return out;
}

/** 차종 낱말(대표 2026-12-16 "포터만"): 쉼표로 나눈 글 또는 배열 → 낱말들(20자, 10개까지) */
export function cleanModels(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,，\n]/) : [];
  return [...new Set(list.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 20)).filter(Boolean))].slice(0, 10);
}

/**
 * 규칙 화면에서 바로 고르는 작업 항목(대표 2026-12-16 "세트로 설정에"): 공임 기준표 탈부착 세트와 작은 부품 탈부착.
 * 고르면 그 진단 번호에 그 항목 줄이 들어간다(금액은 그 견적의 단가표대로)
 */
export const PICK_ITEM_CODES = ["SET-catch-trim", "SET-catch-trim-mirror", "SET-mirror-trim", "RI-handle", "RI-trim", "RI-molding", "RI-emblem"] as const;

/** 규칙이 넣는 작업 항목 다듬기(이름 있는 것만, 부품 줄은 안 됨) */
export function cleanItems(raw: unknown): RuleItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RuleItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim().slice(0, 80) : "";
    const cat = typeof x.cat === "string" && isLineCategory(x.cat) && x.cat !== "part" ? x.cat : null;
    if (!name || !cat) continue;
    const code = typeof x.code === "string" && x.code.trim() ? x.code.trim().slice(0, 40) : null;
    const won = typeof x.won === "number" && Number.isFinite(x.won) ? Math.max(0, Math.min(100_000_000, Math.round(x.won))) : 0;
    if (!out.some((o) => lineKeyOf({ laborCode: o.code, name: o.name }) === lineKeyOf({ laborCode: code, name }))) out.push({ code, name, cat, won });
  }
  return out.slice(0, 10);
}

export async function loadDetachRules(db: Db): Promise<{ rules: DetachRule[]; saved: boolean; pairOnce: boolean; builtin: BuiltinRules }> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, DETACH_RULES_KEY));
  const [po] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, PAIR_ONCE_KEY));
  const [bi] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, BUILTIN_KEY));
  const pairOnce = (po?.data as { on?: unknown } | undefined)?.on !== false;
  const builtin = cleanBuiltin(bi?.data);
  const saved = cleanRules(c?.data);
  if (!saved) return { rules: DEFAULT_DETACH_RULES, saved: false, pairOnce, builtin };
  // 처음 규칙은 지우지 않는다(대표 2026-12-16 "기본 항목은 삭제가 없어야"): 예전에 지운 것은 꺼진 채로 다시 보인다
  const rules = [...saved, ...DEFAULT_DETACH_RULES.filter((d) => !saved.some((x) => x.id === d.id)).map((d) => ({ ...d, on: false }))];
  return { rules, saved: true, pairOnce, builtin };
}

/** 앱 기본 규칙 켜고 끄기(대표 2026-12-16 "앱에 박힌 것도 기본 항목으로"). 처음 값은 모두 켬 */
export const BUILTIN_KEY = "estimate.builtin_rules";
export function cleanBuiltin(raw: unknown): BuiltinRules {
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { smallDetach: d.smallDetach !== false, replaceDetach: d.replaceDetach !== false, material: d.material !== false };
}
export async function toggleBuiltin(db: Db, actor: Actor, key: string) {
  mustEdit(actor);
  if (!(key in DEFAULT_BUILTIN)) throw new UserError("없는 앱 기본 규칙입니다");
  const { builtin: before } = await loadDetachRules(db);
  const k = key as keyof BuiltinRules;
  const data = { ...before, [k]: !before[k] };
  const now = new Date();
  await db.insert(appConfig).values({ key: BUILTIN_KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "estimate.detach_rules", entityType: "app_config", entityId: BUILTIN_KEY, before, after: data });
  return data[k];
}

/** 좌우 램프(헤드램프·리어램프) 탈부착은 한쪽이든 양쪽이든 한 줄·한 값(대표 2026-12-04, 처음 값 켜짐) */
export const PAIR_ONCE_KEY = "estimate.detach_pair_once";
export async function savePairOnce(db: Db, actor: Actor, on: boolean) {
  mustEdit(actor);
  const { pairOnce: before } = await loadDetachRules(db);
  const now = new Date();
  const data = { on };
  await db.insert(appConfig).values({ key: PAIR_ONCE_KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "estimate.detach_rules", entityType: "app_config", entityId: PAIR_ONCE_KEY, before: { pairOnce: before }, after: { pairOnce: on } });
}

/** 규칙 한 줄 설명(예: "운전석 앞펜더 도장 → 운전석 헤드램프·앞범퍼 탈부착") */
/** 규칙의 작업 이름(예: "판금+도장·도장만·교환") */
export const whenText = (r: { when?: RuleWhen[] }) => whenOf(r).map((w) => RULE_WHEN[w]).join("·");
export const ruleText = (r: Pick<DetachRule, "paint" | "detach" | "when" | "items" | "models" | "subs">) =>
  `${r.models?.length ? `[${r.models.join("·")}만] ` : ""}${partLabel(r.paint)}${subsText(r)} ${whenText(r)} → ${[r.detach.length ? `${r.detach.map(partLabel).join("·")} 탈부착` : "", ...(r.items ?? []).map((i) => `'${i.name}'`)].filter(Boolean).join(" · ")}`;
/** 작은 부품 낱말 규칙 표시(예: "(가니시·클래딩·스키드만)") */
export const subsText = (r: { subs?: string[] }) => (r.subs?.length ? `(${[...new Set(r.subs.map((w) => w.replace(/가니쉬/, "가니시")))].join("·")}만)` : "");
/** 고른 작업 → 저장 값(처음 값과 같으면 비움) */
export function checkWhen(raw: string[]): RuleWhen[] | undefined {
  const w = [...new Set(raw.filter(isRuleWhen))];
  if (!w.length) throw new UserError("어떤 작업일 때 넣을지 하나 이상 골라 주세요");
  const order = Object.keys(RULE_WHEN) as RuleWhen[];
  w.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return w.join() === whenOf({}).join() ? undefined : w;
}

/** 입력 검사(화면과 서버 같이) */
export function checkRule(paint: string, detach: string[], items: RuleItem[] = []): DetachRule["detach"] {
  if (!isPart(paint)) throw new UserError("작업하는 부위를 골라 주세요");
  const list = [...new Set(detach.filter(isPart))];
  if (!list.length && !items.length) throw new UserError("함께 떼는 부위를 하나 이상 골라 주세요");
  return list;
}

async function put(db: Db, actor: Actor, before: DetachRule[], rules: DetachRule[], what: string) {
  const data = { rules };
  const now = new Date();
  await db.insert(appConfig).values({ key: DETACH_RULES_KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "estimate.detach_rules", entityType: "app_config", entityId: DETACH_RULES_KEY, before: { rules: before.map(ruleText) }, after: { what, rules: rules.filter((r) => r.on).map(ruleText) } });
}

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("견적 자동 규칙은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

export type RuleInput = { id?: string; paint: string; detach: string[]; spot: boolean; on?: boolean; when?: string[]; picks?: RuleItem[]; models?: string; subs?: string };

/** 더하기(id 없음)·고치기(id 있음) */
export async function saveDetachRule(db: Db, actor: Actor, input: RuleInput) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  // 화면에서 고르는 항목(세트·작은 부품)은 고른 대로, 견적에서 저장한 다른 항목은 그대로 둔다
  const pickable = new Set<string>(PICK_ITEM_CODES);
  const kept = (before.find((r) => r.id === input.id)?.items ?? []).filter((i) => !(i.code && pickable.has(i.code)));
  const items = input.picks ? cleanItems([...kept, ...input.picks]) : before.find((r) => r.id === input.id)?.items ?? [];
  const models = cleanModels(input.models ?? "");
  const subs = cleanModels(input.subs ?? "");
  const detach = checkRule(input.paint, input.detach, items);
  const when = checkWhen(input.when ?? whenOf({}));
  const w = { ...(when ? { when } : {}), ...(items.length ? { items } : {}), ...(models.length ? { models } : {}), ...(subs.length ? { subs } : {}) };
  let id = input.id ?? "";
  const next = before.map((r) => ({ ...r }));
  if (input.id) {
    const i = next.findIndex((r) => r.id === input.id);
    if (i < 0) throw new UserError("없는 규칙입니다(다른 사람이 지웠을 수 있음)");
    const { when: _old, items: _oi, models: _om, subs: _os, ...rest } = next[i];
    void _old;
    void _oi;
    void _om;
    void _os;
    next[i] = { ...rest, paint: input.paint, detach, spot: input.spot, on: input.on ?? rest.on, ...w };
  } else {
    if (next.length >= DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
    id = `r${Date.now().toString(36)}`;
    next.push({ id, paint: input.paint, detach, spot: input.spot, on: true, ...w });
  }
  const rule = next.find((r) => r.id === id)!;
  await put(db, actor, before, next, `${input.id ? "고침" : "더함"}: ${ruleText(rule)}`);
  return rule;
}

export async function toggleDetachRule(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  const r = before.find((x) => x.id === id);
  if (!r) throw new UserError("없는 규칙입니다");
  const next = before.map((x) => (x.id === id ? { ...x, on: !x.on } : x));
  await put(db, actor, before, next, `${r.on ? "끔" : "켬"}: ${ruleText(r)}`);
  return { ...r, on: !r.on };
}

/** 앱이 처음 넣어 둔 규칙인가(지우기 없음, 끄기·처음 값으로만) */
export const isDefaultRule = (id: string) => DEFAULT_DETACH_RULES.some((d) => d.id === id);

export async function removeDetachRule(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  const r = before.find((x) => x.id === id);
  if (!r) throw new UserError("없는 규칙입니다");
  if (isDefaultRule(id)) throw new UserError("처음 규칙은 지우지 않습니다. 쓰지 않으려면 끄세요(●)");
  await put(db, actor, before, before.filter((x) => x.id !== id), `지움: ${ruleText(r)}`);
  return r;
}

export async function resetDetachRules(db: Db, actor: Actor) {
  mustEdit(actor);
  const { rules: before, builtin } = await loadDetachRules(db);
  await put(db, actor, before, DEFAULT_DETACH_RULES, "처음 규칙으로 되돌림");
  if (JSON.stringify(builtin) !== JSON.stringify(DEFAULT_BUILTIN)) {
    const now = new Date();
    await db.insert(appConfig).values({ key: BUILTIN_KEY, data: DEFAULT_BUILTIN, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data: DEFAULT_BUILTIN, updatedBy: actor.id, updatedAt: now } });
    await writeAudit(db, { actorId: actor.id, action: "estimate.detach_rules", entityType: "app_config", entityId: BUILTIN_KEY, before: builtin, after: DEFAULT_BUILTIN });
  }
}

// ── 처음 값과 견주기(대표 2026-12-16 "처음 규칙으로 되돌리기도 각 규칙에, 현재 설정과 기본설정을 보여주고 확인받아야") ──
/** 규칙 하나의 뜻(켬·부분 도장 포함)을 견줄 글 */
export const ruleFull = (r: DetachRule) => `${r.on ? "" : "(꺼짐) "}${ruleText(r)}${r.spot ? "" : " · 부분 도장 땐 안 넣음"}${r.rate ? " · 업체 견적만" : ""}`;
const sameRule = (a: DetachRule, b: DetachRule) => ruleFull(a) === ruleFull(b) && JSON.stringify((a.items ?? []).map((i) => [i.code, i.name, i.won])) === JSON.stringify((b.items ?? []).map((i) => [i.code, i.name, i.won]));
/** 처음 규칙 하나: 지금과 다른가(지웠으면 missing) */
export function defaultState(rules: DetachRule[], id: string): "same" | "changed" | "missing" | null {
  const d = DEFAULT_DETACH_RULES.find((x) => x.id === id);
  if (!d) return null;
  const c = rules.find((x) => x.id === id);
  return !c ? "missing" : sameRule(c, d) ? "same" : "changed";
}
export type ResetRow = { what: string; now: string; first: string; kind: "same" | "changed" | "add" | "drop" };
/** 되돌리면 무엇이 바뀌나(id 하나 또는 'all') */
export function resetPreview(rules: DetachRule[], builtin: BuiltinRules, id: string, builtinNames: Record<keyof BuiltinRules, string>): ResetRow[] {
  const rows: ResetRow[] = [];
  const one = (d: DetachRule) => {
    const c = rules.find((x) => x.id === d.id);
    rows.push({ what: partLabel(d.paint), now: c ? ruleFull(c) : "(없음 — 지웠음)", first: ruleFull(d), kind: !c ? "add" : sameRule(c, d) ? "same" : "changed" });
  };
  if (id !== "all") {
    const d = DEFAULT_DETACH_RULES.find((x) => x.id === id);
    if (d) one(d);
    return rows;
  }
  for (const d of DEFAULT_DETACH_RULES) one(d);
  for (const c of rules) if (!DEFAULT_DETACH_RULES.some((d) => d.id === c.id)) rows.push({ what: partLabel(c.paint), now: ruleFull(c), first: "(없음 — 빠짐)", kind: "drop" });
  for (const k of Object.keys(DEFAULT_BUILTIN) as (keyof BuiltinRules)[]) rows.push({ what: `앱 기본: ${builtinNames[k]}`, now: builtin[k] ? "켬" : "끔", first: DEFAULT_BUILTIN[k] ? "켬" : "끔", kind: builtin[k] === DEFAULT_BUILTIN[k] ? "same" : "changed" });
  return rows;
}
/** 처음 규칙 하나만 처음 값으로(지웠으면 다시 넣음) */
export async function resetOneRule(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const d = DEFAULT_DETACH_RULES.find((x) => x.id === id);
  if (!d) throw new UserError("처음 규칙이 아닙니다(직접 더한 규칙은 처음 값이 없습니다)");
  const { rules: before } = await loadDetachRules(db);
  const has = before.some((x) => x.id === id);
  if (!has && before.length >= DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
  const next = has ? before.map((x) => (x.id === id ? d : x)) : [...before, d];
  await put(db, actor, before, next, `처음 값으로: ${ruleText(d)}`);
  return d;
}

/** 한꺼번에 바꾸기(설정 › 견적 기준 엑셀 올리기). 줄마다 검사한다 */
export async function replaceDetachRules(db: Db, actor: Actor, rules: DetachRule[], what: string) {
  mustEdit(actor);
  if (rules.length > DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
  const next = rules.map((r) => ({ ...r, detach: checkRule(r.paint, r.detach, r.items) }));
  const { rules: before } = await loadDetachRules(db);
  await put(db, actor, before, next, what);
}

// ── 견적에서 바로 규칙으로(대표 결정 2026-12-07 "자동 견적과 다르게 추가되는 것이 있을 때 바로 규칙으로 선택 저장") ──
// 견적에서 손으로 더한 줄 → '규칙으로 저장', 자동으로 들어간 줄을 지웠으면 → '다음부터 안 넣기'.
// 대표(설정 바꾸기)는 바로 저장하고, 다른 직원(견적 쓰는 사람)은 요청을 남기면 대표에게 알림이 가고 설정 › 견적 자동 규칙에서 받아들인다.

/** 좌우 부위의 반대쪽(운전석 ↔ 조수석). 가운데 부위는 null */
export const mirrorPart = (part: string) => (/^l_/.test(part) ? `r_${part.slice(2)}` : /^r_/.test(part) ? `l_${part.slice(2)}` : null);
/** 이름 속 좌우 말 바꾸기 */
export const mirrorName = (name: string) =>
  name.replace(/운전석|조수석|왼쪽|오른쪽/g, (w) => ({ 운전석: "조수석", 조수석: "운전석", 왼쪽: "오른쪽", 오른쪽: "왼쪽" })[w as "운전석"]);

/** 견적에서 만든 규칙 초안 */
export type RuleDraft = { paint: string; when: string[]; spot: boolean; items: RuleItem[]; detach: string[]; rate?: string | null; mirror: boolean };
/** 지울 대상: 'p:부위' 또는 'i:줄 열쇠' */
export type DropTarget = { ruleId: string; target: string };

function draftRules(d: RuleDraft): Omit<DetachRule, "id">[] {
  const items = cleanItems(d.items);
  const detach = checkRule(d.paint, d.detach, items);
  const when = checkWhen(d.when);
  const one: Omit<DetachRule, "id"> = { paint: d.paint, detach, spot: d.spot, on: true, ...(when ? { when } : {}), ...(items.length ? { items } : {}), ...(d.rate ? { rate: d.rate } : {}) };
  const m = d.mirror ? mirrorPart(d.paint) : null;
  if (!m) return [one];
  const flip = (p: string) => mirrorPart(p) ?? p;
  return [one, { ...one, paint: m, detach: detach.map(flip), ...(items.length ? { items: items.map((i) => ({ ...i, name: mirrorName(i.name) })) } : {}) }];
}

/** 대표: 바로 더한다. 같은 부위·작업·범위·업체 규칙이 있으면 거기에 합친다 */
export async function addDraftRules(db: Db, actor: Actor, d: RuleDraft) {
  mustEdit(actor);
  const adds = draftRules(d);
  const { rules: before } = await loadDetachRules(db);
  const next = before.map((r) => ({ ...r }));
  const texts: string[] = [];
  const same = (a: Omit<DetachRule, "id">, b: DetachRule) => a.paint === b.paint && whenOf(a).join() === whenOf(b).join() && a.spot === b.spot && (a.rate ?? "") === (b.rate ?? "") && !b.models?.length;
  for (const a of adds) {
    const hit = next.find((r) => r.on && same(a, r));
    if (hit) {
      hit.detach = [...new Set([...hit.detach, ...a.detach])];
      const items = [...(hit.items ?? [])];
      for (const i of a.items ?? []) if (!items.some((x) => lineKeyOf({ laborCode: x.code, name: x.name }) === lineKeyOf({ laborCode: i.code, name: i.name }))) items.push(i);
      if (items.length) hit.items = items;
      texts.push(ruleText(hit));
    } else {
      if (next.length >= DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
      const r = { ...a, id: `r${Date.now().toString(36)}${next.length}` };
      next.push(r);
      texts.push(ruleText(r));
    }
  }
  await put(db, actor, before, next, `견적에서 저장: ${texts.join(" / ")}`);
  return texts;
}

/** 대표: 규칙에서 그 부위·작업 항목을 뺀다. 남는 것이 없으면 규칙을 끈다(지우지 않음) */
export async function dropRuleTarget(db: Db, actor: Actor, t: DropTarget) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  const r = before.find((x) => x.id === t.ruleId);
  if (!r) throw new UserError("없는 규칙입니다(다른 사람이 바꿨을 수 있음)");
  const detach = t.target.startsWith("p:") ? r.detach.filter((p) => p !== t.target.slice(2)) : r.detach;
  const items = t.target.startsWith("i:") ? (r.items ?? []).filter((i) => lineKeyOf({ laborCode: i.code, name: i.name }) !== t.target.slice(2)) : r.items ?? [];
  const empty = !detach.length && !items.length;
  const nr: DetachRule = empty ? { ...r, on: false } : { ...r, detach, items };
  if (!nr.items?.length) delete nr.items;
  await put(db, actor, before, before.map((x) => (x.id === r.id ? nr : x)), `견적에서 안 넣기: ${empty ? `끔 ${ruleText(r)}` : ruleText(nr)}`);
  return empty ? `규칙을 껐습니다: ${ruleText(r)}` : `규칙에서 뺐습니다. 이제: ${ruleText(nr)}`;
}

// ── 직원 요청(대표 승인) ─────────────────────────
export const RULE_REQ_KEY = "estimate.rule_requests";
export type RuleRequest = { id: string; at: string; by: string; text: string; add?: RuleDraft; drop?: DropTarget; link?: string };

export async function loadRuleRequests(db: Db): Promise<RuleRequest[]> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, RULE_REQ_KEY));
  const list = (c?.data as { list?: unknown } | undefined)?.list;
  return Array.isArray(list) ? (list.filter((x) => x && typeof x === "object" && typeof (x as RuleRequest).id === "string") as RuleRequest[]) : [];
}
async function putRequests(db: Db, list: RuleRequest[], by: string) {
  const data = { list: list.slice(-50) };
  const now = new Date();
  await db.insert(appConfig).values({ key: RULE_REQ_KEY, data, updatedBy: by, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: now } });
}

/** 직원: 요청을 남기고 대표에게 알린다(대표가 누르면 바로 저장) */
export async function requestRule(db: Db, actor: Actor, req: { add?: RuleDraft; drop?: DropTarget; link?: string }) {
  if (!can(actor, "estimate.write")) throw new UserError("견적을 쓰는 사람만 규칙을 요청합니다");
  let text = "";
  if (req.add) text = `더하기: ${draftRules(req.add).map((r) => ruleText(r)).join(" / ")}`;
  else if (req.drop) {
    const r = (await loadDetachRules(db)).rules.find((x) => x.id === req.drop!.ruleId);
    if (!r) throw new UserError("없는 규칙입니다");
    const t = req.drop.target;
    const what = t.startsWith("p:") ? `${partLabel(t.slice(2))} 탈부착` : `'${(r.items ?? []).find((i) => lineKeyOf({ laborCode: i.code, name: i.name }) === t.slice(2))?.name ?? t.slice(2)}'`;
    text = `안 넣기: ${ruleText(r)} 에서 ${what} 빼기`;
  } else throw new UserError("무엇을 요청할지 모릅니다");
  const list = await loadRuleRequests(db);
  const id = `q${Date.now().toString(36)}${list.length}`;
  await putRequests(db, [...list, { id, at: new Date().toISOString(), by: actor.id, text, ...req }], actor.id);
  await writeAudit(db, { actorId: actor.id, action: "estimate.rule_request", entityType: "app_config", entityId: RULE_REQ_KEY, after: { text } });
  const { notifyRole } = await import("@/modules/platform/notify");
  await notifyRole(db, "owner", `견적 자동 규칙 요청: ${text}`, `rule-req-${id}`, "/settings/estimate-rules#requests");
  return text;
}

/** 대표: 요청 받아들이기·물리기 */
export async function decideRuleRequest(db: Db, actor: Actor, id: string, ok: boolean) {
  mustEdit(actor);
  const list = await loadRuleRequests(db);
  const q = list.find((x) => x.id === id);
  if (!q) throw new UserError("없는 요청입니다(이미 처리했을 수 있음)");
  let msg = "요청을 물렸습니다";
  if (ok) msg = q.add ? `더했습니다: ${(await addDraftRules(db, actor, q.add)).join(" / ")}` : await dropRuleTarget(db, actor, q.drop!);
  await putRequests(db, list.filter((x) => x.id !== id), actor.id);
  await writeAudit(db, { actorId: actor.id, action: "estimate.rule_decide", entityType: "app_config", entityId: RULE_REQ_KEY, after: { text: q.text, ok } });
  return msg;
}
