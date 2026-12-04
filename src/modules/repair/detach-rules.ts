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
import { DEFAULT_DETACH_RULES, isRuleWhen, RULE_WHEN, whenOf, type DetachRule, type RuleWhen } from "./estimate-rules";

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
    if (typeof x.id !== "string" || typeof x.paint !== "string" || !isPart(x.paint) || !Array.isArray(x.detach)) continue;
    const detach = x.detach.filter((p): p is string => typeof p === "string" && isPart(p));
    if (!detach.length) continue;
    const when = Array.isArray(x.when) ? [...new Set(x.when.filter((w): w is RuleWhen => typeof w === "string" && isRuleWhen(w)))] : [];
    out.push({ id: x.id, paint: x.paint, detach: [...new Set(detach)], spot: x.spot !== false, on: x.on !== false, ...(when.length ? { when } : {}) });
  }
  return out;
}

export async function loadDetachRules(db: Db): Promise<{ rules: DetachRule[]; saved: boolean; pairOnce: boolean }> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, DETACH_RULES_KEY));
  const [po] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, PAIR_ONCE_KEY));
  const pairOnce = (po?.data as { on?: unknown } | undefined)?.on !== false;
  const rules = cleanRules(c?.data);
  return rules ? { rules, saved: true, pairOnce } : { rules: DEFAULT_DETACH_RULES, saved: false, pairOnce };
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
export const ruleText = (r: Pick<DetachRule, "paint" | "detach" | "when">) => `${partLabel(r.paint)} ${whenText(r)} → ${r.detach.map(partLabel).join("·")} 탈부착`;
/** 고른 작업 → 저장 값(처음 값과 같으면 비움) */
export function checkWhen(raw: string[]): RuleWhen[] | undefined {
  const w = [...new Set(raw.filter(isRuleWhen))];
  if (!w.length) throw new UserError("어떤 작업일 때 넣을지 하나 이상 골라 주세요");
  const order = Object.keys(RULE_WHEN) as RuleWhen[];
  w.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return w.join() === whenOf({}).join() ? undefined : w;
}

/** 입력 검사(화면과 서버 같이) */
export function checkRule(paint: string, detach: string[]): DetachRule["detach"] {
  if (!isPart(paint)) throw new UserError("작업하는 부위를 골라 주세요");
  const list = [...new Set(detach.filter(isPart))];
  if (!list.length) throw new UserError("함께 떼는 부위를 하나 이상 골라 주세요");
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

export type RuleInput = { id?: string; paint: string; detach: string[]; spot: boolean; on?: boolean; when?: string[] };

/** 더하기(id 없음)·고치기(id 있음) */
export async function saveDetachRule(db: Db, actor: Actor, input: RuleInput) {
  mustEdit(actor);
  const detach = checkRule(input.paint, input.detach);
  const when = checkWhen(input.when ?? whenOf({}));
  const w = when ? { when } : {};
  let id = input.id ?? "";
  const { rules: before } = await loadDetachRules(db);
  const next = before.map((r) => ({ ...r }));
  if (input.id) {
    const i = next.findIndex((r) => r.id === input.id);
    if (i < 0) throw new UserError("없는 규칙입니다(다른 사람이 지웠을 수 있음)");
    const { when: _old, ...rest } = next[i];
    void _old;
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

export async function removeDetachRule(db: Db, actor: Actor, id: string) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  const r = before.find((x) => x.id === id);
  if (!r) throw new UserError("없는 규칙입니다");
  await put(db, actor, before, before.filter((x) => x.id !== id), `지움: ${ruleText(r)}`);
  return r;
}

export async function resetDetachRules(db: Db, actor: Actor) {
  mustEdit(actor);
  const { rules: before } = await loadDetachRules(db);
  await put(db, actor, before, DEFAULT_DETACH_RULES, "처음 규칙으로 되돌림");
}

/** 한꺼번에 바꾸기(설정 › 견적 기준 엑셀 올리기). 줄마다 검사한다 */
export async function replaceDetachRules(db: Db, actor: Actor, rules: DetachRule[], what: string) {
  mustEdit(actor);
  if (rules.length > DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
  const next = rules.map((r) => ({ ...r, detach: checkRule(r.paint, r.detach) }));
  const { rules: before } = await loadDetachRules(db);
  await put(db, actor, before, next, what);
}
