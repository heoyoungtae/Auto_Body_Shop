// 견적 기준 저장·불러오기(app_config 'estimate.basis'). 바꿀 때마다 이력을 남기고 되돌릴 수 있다.
// 진단 번호 다시 매기기(부위 차례)도 여기서 한다: 진단을 처음 채울 때, 그리고 견적 '번호순으로 정렬'을 누를 때(고객에게 보내기 전만).
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, auditLog, estimate, roDamage, workOrder } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { BODY_TYPES, isBodyType, partLabel, SHARED_CLASSES, type BodyType, type SharedClass } from "./body-map";
import { LINE_CATEGORIES, type LineCategory } from "./estimate-rules";
import { CAT_STEPS, type CatStep, damagesInPartOrder, DEFAULT_BASIS, type EstimateBasis, type EstimateCalc, normBasis, normCalc } from "./estimate-basis";
import { baseCodeCat, CAT_RULES_MAX, catRuleText, normCatRule, normCodeCats } from "./line-cat-rules";
import { josa } from "@/modules/platform/josa";

const KEY = "estimate.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type BasisHistory = {
  at: string;
  by: string;
  what: string;
  before: EstimateBasis;
};
type Stored = EstimateBasis & { history: BasisHistory[] };

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is BasisHistory => !!h && typeof h === "object" && typeof (h as BasisHistory).at === "string");
  return { ...normBasis(d), history };
}

/** 지금 견적 기준(저장한 것이 없으면 처음 값) */
export async function loadBasis(db: Db): Promise<EstimateBasis> {
  const { history: _h, ...basis } = await loadStored(db);
  return basis;
}

export async function basisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

/** 처음 값과 다른지(화면 '처음 값으로' 단추·규칙 한눈에) */
export const isDefaultBasis = (b: EstimateBasis, k?: keyof EstimateBasis) => (k ? [k] : (Object.keys(DEFAULT_BASIS) as (keyof EstimateBasis)[])).every((x) => JSON.stringify(b[x]) === JSON.stringify(DEFAULT_BASIS[x]));

async function put(db: Db, actor: Actor, next: EstimateBasis, what: string, now: Date) {
  if (!can(actor, "settings.edit")) throw new UserError("견적 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const d = await loadStored(db);
  const { history: _h, ...before } = d;
  const clean = normBasis(next);
  if (JSON.stringify(clean) === JSON.stringify(before)) throw new UserError("바뀐 것이 없습니다");
  // 이력 시각은 되돌리기 열쇠라 겹치지 않게
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = {
    ...clean,
    history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX),
  };
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { data, updatedBy: actor.id, updatedAt: now },
    });
  await writeAudit(db, {
    actorId: actor.id,
    action: "estimate.basis",
    entityType: "app_config",
    entityId: KEY,
    before,
    after: { what, ...clean },
  });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", `견적 기준을 바꿨습니다: ${what}`, `est-basis:${at}`, "/settings/estimate-basis");
  return clean;
}

/** 부위 차례 저장(화면에서 ▲▼·자리 옮기기로 만든 전체 목록) */
export async function savePartOrder(db: Db, actor: Actor, order: string[], what = "부위 차례를 바꿈", now = new Date()) {
  const cur = await loadBasis(db);
  return put(db, actor, { ...cur, partOrder: order }, what, now);
}

export async function saveCatOrder(db: Db, actor: Actor, order: CatStep[], now = new Date()) {
  const cur = await loadBasis(db);
  return put(db, actor, { ...cur, catOrder: order }, `같은 번호 안 차례: ${order.map((s) => CAT_STEPS[s].label).join(" → ")}`, now);
}

/** 계산 비율·작은 부품 낱말 저장 */
export async function saveCalc(db: Db, actor: Actor, raw: Partial<Record<keyof EstimateCalc, unknown>>, now = new Date()) {
  const cur = await loadBasis(db);
  const calc = normCalc({ ...cur.calc, ...raw });
  const what: string[] = [];
  if (calc.spotPct !== cur.calc.spotPct) what.push(`부분 도장 ${cur.calc.spotPct}% → ${calc.spotPct}%`);
  if (calc.innerPct !== cur.calc.innerPct) what.push(`내판 ${cur.calc.innerPct}% → ${calc.innerPct}%`);
  for (const k of ["moldingWords", "spoilerWords", "notSmallWords", "bitWords"] as const) {
    const add = calc[k].filter((w) => !cur.calc[k].includes(w));
    const del = cur.calc[k].filter((w) => !calc[k].includes(w));
    if (add.length || del.length) what.push(`${k === "moldingWords" ? "몰딩" : k === "spoilerWords" ? "스포일러" : k === "bitWords" ? "판 교환 아닌 부품" : "작은 부품 아님"} 낱말${add.length ? ` +${add.join("·")}` : ""}${del.length ? ` −${del.join("·")}` : ""}`);
  }
  return put(db, actor, { ...cur, calc }, `계산 비율: ${what.join(", ") || "바꿈"}`, now);
}

/** 손으로 적은 줄 구분 낱말 또는 차형 낱말 저장(묶음 키 → 쉼표로 나눈 낱말). 넘어온 키만 바꾼다 */
export async function saveWordSets(db: Db, actor: Actor, set: "catWords" | "bodyWords", input: Record<string, string>, now = new Date()) {
  const cur = await loadBasis(db);
  const sets = cur[set] as Record<string, string[]>;
  if (Object.keys(input).some((k) => !(k in sets))) throw new UserError("고칠 묶음을 찾지 못했습니다");
  const next = normBasis({ ...cur, [set]: { ...sets, ...input } });
  const after = next[set] as Record<string, string[]>;
  const what = Object.keys(sets)
    .map((k) => {
      const add = after[k].filter((w) => !sets[k].includes(w));
      const del = sets[k].filter((w) => !after[k].includes(w));
      const name = set === "catWords" ? LINE_CATEGORIES[k as LineCategory] : BODY_TYPES[k as BodyType];
      return add.length || del.length ? `${name}${add.length ? ` +${add.join("·")}` : ""}${del.length ? ` −${del.join("·")}` : ""}` : "";
    })
    .filter(Boolean)
    .join(", ");
  return put(db, actor, next, `${set === "catWords" ? "구분 낱말" : "차형 낱말"}: ${what || "차례 바꿈"}`, now);
}

/** 공용 그림 저장(차급 → 그림, 설정 › 차종). 넘어온 차급만 바꾼다. 차량에 옮겨 둔 차형은 부르는 쪽이 다시 맞춘다(linkVehicleModels) */
export async function saveSharedBody(db: Db, actor: Actor, input: Partial<Record<SharedClass, string>>, now = new Date()) {
  const cur = await loadBasis(db);
  for (const [k, v] of Object.entries(input)) if (!(k in SHARED_CLASSES) || !isBodyType(v)) throw new UserError("고를 수 없는 그림입니다");
  const next = normBasis({ ...cur, sharedBody: { ...cur.sharedBody, ...input } });
  const what = (Object.keys(SHARED_CLASSES) as SharedClass[])
    .filter((k) => next.sharedBody[k] !== cur.sharedBody[k])
    .map((k) => `${SHARED_CLASSES[k]} ${BODY_TYPES[cur.sharedBody[k]]} → ${BODY_TYPES[next.sharedBody[k]]}`)
    .join(", ");
  return put(db, actor, next, `공용 그림: ${what || "바꿈"}`, now);
}

// ── 항목 구분 기준(대표 2026-12-08 "제안대로 진행") ─────────────────
export type CatRuleOp = { op: "save"; rule: unknown } | { op: "toggle" | "delete" | "up" | "down"; id: string };

/** ① 진단 조건별 구분 규칙 고치기(한 줄 저장·켜고 끄기·지우기·▲▼) */
export async function saveCatRule(db: Db, actor: Actor, o: CatRuleOp, rateName: (id: string) => string = () => "고른 업체", now = new Date()) {
  const cur = await loadBasis(db);
  const rules = cur.catRules.map((r) => ({ ...r }));
  const cat = (c: string) => LINE_CATEGORIES[c as LineCategory] ?? c;
  let what = "";
  if (o.op === "save") {
    const r = normCatRule(o.rule, `u${now.getTime().toString(36)}`);
    if (!r) throw new UserError("줄 종류와 구분을 골라 주세요");
    const i = rules.findIndex((x) => x.id === r.id);
    if (i >= 0) rules[i] = r;
    else {
      if (rules.length >= CAT_RULES_MAX) throw new UserError(`규칙은 ${CAT_RULES_MAX}줄까지입니다`);
      rules.push(r);
    }
    what = `${i >= 0 ? "고침" : "더함"}: ${r.name || catRuleText(r, rateName, cat)}${r.on ? "" : "(꺼짐)"}`;
  } else {
    const i = rules.findIndex((x) => x.id === o.id);
    if (i < 0) throw new UserError("규칙을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
    const r = rules[i];
    const label = r.name || catRuleText(r, rateName, cat);
    if (o.op === "toggle") {
      r.on = !r.on;
      what = `${r.on ? "켬" : "끔"}: ${label}`;
    } else if (o.op === "delete") {
      rules.splice(i, 1);
      what = `지움: ${label}`;
    } else {
      const j = o.op === "up" ? i - 1 : i + 1;
      if (j < 0 || j >= rules.length) throw new UserError("더 옮길 수 없습니다");
      [rules[i], rules[j]] = [rules[j], rules[i]];
      what = `차례 ${o.op === "up" ? "위로" : "아래로"}: ${label}`;
    }
  }
  return put(db, actor, { ...cur, catRules: rules }, `항목 구분 규칙 ${what}`, now);
}

/** ② 공임 항목별 구분 저장(코드 → 구분). 처음 값과 같은 것은 빼고 저장 */
export async function saveCodeCats(db: Db, actor: Actor, input: Record<string, string>, names: Record<string, string> = {}, now = new Date()) {
  const cur = await loadBasis(db);
  const merged: Record<string, string> = { ...cur.codeCats };
  for (const [k, v] of Object.entries(input)) {
    if (!v || baseCodeCat(k) === v) delete merged[k];
    else merged[k] = v;
  }
  const next = normCodeCats(merged);
  const changed = [...new Set([...Object.keys(cur.codeCats), ...Object.keys(next)])].filter((k) => cur.codeCats[k] !== next[k]);
  const cat = (c?: string | null) => (c ? (LINE_CATEGORIES[c as LineCategory] ?? c) : "?");
  const what = changed.map((k) => `${names[k] ?? k} ${cat(cur.codeCats[k] ?? baseCodeCat(k))}→${cat(next[k] ?? baseCodeCat(k))}`).join(", ");
  return put(db, actor, { ...cur, codeCats: next }, `공임 항목 구분: ${what || "바꿈"}`, now);
}

const RESET_WHAT = { part: "부위 차례를 처음 값으로", cat: "같은 번호 안 차례를 처음 값으로", calc: "계산 비율·작은 부품 낱말을 처음 값으로", words: "차형 낱말을 처음 값으로", cats: "항목 구분 기준(규칙·공임 항목 구분·낱말)을 처음 값으로", all: "견적 기준을 모두 처음 값으로" } as const;
export type ResetWhich = keyof typeof RESET_WHAT;
export const isResetWhich = (s: string): s is ResetWhich => s in RESET_WHAT;

/** 처음 값으로(부위 차례·같은 번호 안 차례·계산 비율 중 하나 또는 모두) */
export async function resetBasis(db: Db, actor: Actor, which: ResetWhich, now = new Date()) {
  const cur = await loadBasis(db);
  const next: EstimateBasis = {
    partOrder: which === "part" || which === "all" ? DEFAULT_BASIS.partOrder : cur.partOrder,
    catOrder: which === "cat" || which === "all" ? DEFAULT_BASIS.catOrder : cur.catOrder,
    calc: which === "calc" || which === "all" ? DEFAULT_BASIS.calc : cur.calc,
    catWords: which === "cats" || which === "all" ? DEFAULT_BASIS.catWords : cur.catWords,
    bodyWords: which === "words" || which === "all" ? DEFAULT_BASIS.bodyWords : cur.bodyWords,
    catRules: which === "cats" || which === "all" ? DEFAULT_BASIS.catRules : cur.catRules,
    codeCats: which === "cats" || which === "all" ? DEFAULT_BASIS.codeCats : cur.codeCats,
    sharedBody: which === "all" ? DEFAULT_BASIS.sharedBody : cur.sharedBody,
  };
  return put(db, actor, next, RESET_WHAT[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 모습으로(그 뒤에 바꾼 다른 칸은 그대로) */
export async function revertBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const i = d.history.findIndex((x) => x.at === at);
  if (i < 0) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  const h = d.history[i];
  const { history: _h, ...cur } = d;
  // 그 바꿈 바로 뒤 모습 = 다음 이력의 '전' (없으면 지금)
  const after = normBasis(d.history[i + 1]?.before ?? cur);
  const before = normBasis({ ...after, ...h.before }); // 예전 이력에 없던 칸은 바뀌지 않은 것으로
  const next = { ...cur };
  for (const k of Object.keys(DEFAULT_BASIS) as (keyof EstimateBasis)[]) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) (next as Record<string, unknown>)[k] = before[k];
  return put(db, actor, next, `되돌림: ${h.what}`, now);
}

/** 한 자리 옮기기 설명(이력 글) */
export const movedWhat = (part: string, pos: number) => `${partLabel(part)}${josa(partLabel(part), "을")} ${pos}번째로`;

// ── 진단 번호 다시 매기기 ───────────────────────────────────────────

/** 번호를 다시 매겨도 되는지: 견적을 고객에게 보내기 전(모든 견적이 작성 중·검토 요청)이고 작업 지시서가 없을 때 */
export async function canRenumber(db: Db, roId: string) {
  const [sent] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.repairOrderId, roId), notInArray(estimate.status, ["draft", "review"])))
    .limit(1);
  if (sent) return false;
  const [wo] = await db.select({ id: workOrder.id }).from(workOrder).where(eq(workOrder.repairOrderId, roId)).limit(1);
  return !wo;
}

/** 진단 번호를 부위 차례로 1번부터 다시 매긴다. 바뀐 번호 수를 돌려준다 */
export async function renumberDamages(db: Db, roId: string, partOrder?: readonly string[]) {
  const order = partOrder ?? (await loadBasis(db)).partOrder;
  const ds = await db.select({ id: roDamage.id, part: roDamage.part, seq: roDamage.seq }).from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
  const next = damagesInPartOrder(ds, order);
  let moved = 0;
  for (const [i, d] of next.entries())
    if (d.seq !== i + 1) {
      await db
        .update(roDamage)
        .set({ seq: i + 1 })
        .where(eq(roDamage.id, d.id));
      moved++;
    }
  return moved;
}

// ── 견적 기준 바꾼 이력(여러 화면을 한곳에서) ─────────────────────────
export const BASIS_AUDIT: Record<string, string> = {
  "estimate.basis": "부위·같은 번호 안 차례",
  "estimate.detach_rules": "같이 넣는 작업",
  "estimate.basis_import": "엑셀 올리기",
  "labor.change": "공임 기준표",
  "labor.add": "공임 기준표 항목 더함",
  "partner_rate.create": "업체 단가표 만듦",
  "partner_rate.change": "업체 단가표",
  "partner_rate.add": "업체 단가표 항목 더함",
  "partner_rate.import": "업체 단가표 엑셀",
  "partner_rate.spot": "업체 부분 도장 비율",
  "repair.sub_parts": "세부 부위",
  "repair.sub_aliases": "세부 부위 다른 말 표",
  "repair.new_part_merge": "새로 적은 부위 합침",
  "repair.new_part_keep": "새로 적은 부위 그대로 둠",
  "repair.new_part_request": "정식 부위 요청",
  "techbay.rules": "테크베이 기본 규칙",
  "techbay.word_remove": "테크베이 기억한 말 지움",
};

/** 견적 기준과 관련된 바꿈을 최근 것부터(감사 로그) */
export async function basisAudit(db: Db, limit = 80) {
  return db
    .select({
      at: auditLog.at,
      action: auditLog.action,
      after: auditLog.after,
      by: appUser.name,
    })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.actorId))
    .where(inArray(auditLog.action, Object.keys(BASIS_AUDIT)))
    .orderBy(desc(auditLog.at))
    .limit(limit);
}

/** 감사 기록 한 줄 → 짧은 설명 */
export function auditWhat(after: unknown): string {
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  for (const k of ["what", "label", "name", "part", "code", "word", "file"]) if (typeof a[k] === "string" && a[k]) return a[k] as string;
  return "";
}
