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
import { DEFAULT_DETACH_RULES, paintable, type DetachRule } from "./estimate-rules";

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
    out.push({ id: x.id, paint: x.paint, detach: [...new Set(detach)], spot: x.spot !== false, on: x.on !== false });
  }
  return out;
}

export async function loadDetachRules(db: Db): Promise<{ rules: DetachRule[]; saved: boolean }> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, DETACH_RULES_KEY));
  const rules = cleanRules(c?.data);
  return rules ? { rules, saved: true } : { rules: DEFAULT_DETACH_RULES, saved: false };
}

/** 규칙 한 줄 설명(예: "운전석 앞펜더 도장 → 운전석 헤드램프·앞범퍼 탈부착") */
export const ruleText = (r: Pick<DetachRule, "paint" | "detach">) => `${partLabel(r.paint)} 도장 → ${r.detach.map(partLabel).join("·")} 탈부착`;

/** 입력 검사(화면과 서버 같이) */
export function checkRule(paint: string, detach: string[]): DetachRule["detach"] {
  if (!isPart(paint) || !paintable(paint)) throw new UserError("도장하는 부위를 골라 주세요(유리·램프·그릴·휠은 도장하지 않음)");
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

export type RuleInput = { id?: string; paint: string; detach: string[]; spot: boolean; on?: boolean };

/** 더하기(id 없음)·고치기(id 있음) */
export async function saveDetachRule(db: Db, actor: Actor, input: RuleInput) {
  mustEdit(actor);
  const detach = checkRule(input.paint, input.detach);
  const { rules: before } = await loadDetachRules(db);
  const next = before.map((r) => ({ ...r }));
  if (input.id) {
    const i = next.findIndex((r) => r.id === input.id);
    if (i < 0) throw new UserError("없는 규칙입니다(다른 사람이 지웠을 수 있음)");
    next[i] = { ...next[i], paint: input.paint, detach, spot: input.spot, on: input.on ?? next[i].on };
  } else {
    if (next.length >= DETACH_RULE_MAX) throw new UserError(`규칙은 ${DETACH_RULE_MAX}개까지 둡니다`);
    const id = `r${Date.now().toString(36)}`;
    next.push({ id, paint: input.paint, detach, spot: input.spot, on: true });
  }
  const rule = next.find((r) => r.paint === input.paint && r.detach.join() === detach.join())!;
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
