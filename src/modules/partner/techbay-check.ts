// 테크베이 작업 내용 확인(입고로 넘길 때). 대표 결정 2026-11-22.
// 테크베이에서 불러온 상담을 입고하면 먼저 작업 항목을 줄마다 풀어 보여 주고(techbay-items), 직원이 △·✕ 줄을 모두 정리해야 입고된다.
// 확인한 결과는 portal_order.checked 에 남고(누가·언제·줄마다), 상담의 손상 부위 글·그림·손상 유형·예비 판단을 채운다.
// 입고 도면의 수리 대상(O)은 상담 그림에서 넘어가고, 진단 줄은 요청 한 줄마다 따로 만든다(seedFromCheck).
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, consultation, portalOrder, vehicle, vehicleColor } from "@/db/schema";
import { colorJoin, vehicleCols } from "@/modules/customer/colors";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { carOf, partLabel, type CarLook } from "@/modules/repair/body-map";
import {
  type CheckedLine,
  checkCount,
  checkText,
  cleanWords,
  isWorkRequest,
  type LineItem,
  type OurMethod,
  parseLine,
  KIND_CONSULT,
  type LineDecision,
  parseOrderItems,
  REQ_METHOD_CONSULT,
  resolveCheck,
  type Word,
  wordFrom,
  zonesOfCheck,
} from "./techbay-items";
import { cleanOverrides, isCustomSub, normWord, ruleRow, RULE_ROWS, type RuleOverrides, SUB_HOME_CHOICES } from "./techbay-rule-set";
import { josa } from "@/modules/platform/josa";
import { notifyRole } from "@/modules/platform/notify";
import { extraParts, reasonFromMemo, reworkMemo, withMemoBad } from "./rework-memo";

export class TechbayCheckError extends UserError {}
type Actor = { id: string; roles: readonly Role[] };
const WORDS = "techbay.words";
const WORD_MAX = 200;

export async function loadWords(db: Db): Promise<Word[]> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, WORDS));
  return cleanWords((c?.data as { list?: unknown } | undefined)?.list);
}
async function saveWords(db: Db, list: Word[], by: string) {
  const data = { list: list.slice(-WORD_MAX) };
  await db.insert(appConfig).values({ key: WORDS, data, updatedBy: by, updatedAt: new Date() }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: new Date() } });
}

/** 설정 › 차 부위에서 기억한 말 지우기(공장장·대표) */
export async function removeWord(db: Db, actor: Actor, word: string) {
  if (!can(actor, "diag.confirm")) throw new TechbayCheckError("기억한 말은 공장장·대표가 지웁니다");
  const before = await loadWords(db);
  const list = before.filter((w) => w.word !== word);
  if (list.length === before.length) throw new TechbayCheckError("없는 말입니다");
  await saveWords(db, list, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.word_remove", entityType: "app_config", entityId: WORDS, before: before.find((w) => w.word === word) });
}

// ── 기본 규칙 고치기·되돌리기(대표 결정 2026-12-03) ─────────────────────
// 앱 원본 낱말표는 그대로 두고 고친 것(줄마다 더한 낱말·뺀 낱말)만 app_config techbay.rules 에 둔다.
// 바꿀 때마다 바꾸기 전 전체를 이력에 남겨(최근 30번) 그때로 되돌릴 수 있다. 공장장이 바꾸면 대표에게 알린다.
const RULES = "techbay.rules";
const HISTORY_MAX = 30;
export type RuleHistory = { at: string; by: string; what: string; before: RuleOverrides };
type RulesData = { rows: RuleOverrides; history: RuleHistory[] };

async function loadRulesData(db: Db): Promise<RulesData> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, RULES));
  const d = (c?.data ?? {}) as Partial<RulesData>;
  return { rows: cleanOverrides(d.rows), history: Array.isArray(d.history) ? d.history.slice(-HISTORY_MAX) : [] };
}
export async function loadRules(db: Db): Promise<RuleOverrides> {
  return (await loadRulesData(db)).rows;
}
export async function rulesHistory(db: Db) {
  return (await loadRulesData(db)).history.slice().reverse();
}
async function putRules(db: Db, actor: Actor, rows: RuleOverrides, what: string, now: Date) {
  if (!can(actor, "diag.confirm")) throw new TechbayCheckError("기본 규칙은 공장장·대표가 고칩니다");
  const d = await loadRulesData(db);
  const next = cleanOverrides(rows);
  if (JSON.stringify(next) === JSON.stringify(d.rows)) throw new TechbayCheckError("바뀐 것이 없습니다");
  // 이력 시각은 되돌리기 열쇠라 겹치지 않게
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: RulesData = { rows: next, history: [...d.history, { at, by: actor.id, what, before: d.rows }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: RULES, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "techbay.rules", entityType: "app_config", entityId: RULES, before: d.rows, after: { what, rows: next } });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", `테크베이 기본 규칙을 바꿨습니다: ${what}`, `tb-rules:${now.toISOString()}`, "/settings/techbay?tab=words");
}
const wordList = (s: string) => [...new Set(s.split(/[,，\n]/).map(normWord).filter(Boolean))];

/** 한 줄 고치기: 쓰지 않을 기본 낱말(remove)과 더할 낱말(add, 쉼표로) */
export async function saveRuleRow(db: Db, actor: Actor, key: string, input: { remove: string[]; add: string }, now = new Date()) {
  const def = ruleRow(key);
  if (!def) throw new TechbayCheckError("없는 규칙 줄입니다");
  const add = wordList(input.add);
  if (add.some((w) => w.length > 20)) throw new TechbayCheckError("더할 낱말은 20자까지입니다");
  const cur = await loadRules(db);
  // 직접 더한 작은 부품은 붙일 부위를 그대로 둔다
  const home = isCustomSub(key) ? { home: cur[key]?.home ?? "" } : {};
  const rows = { ...cur, [key]: { add, remove: input.remove.map(normWord), ...home } };
  await putRules(db, actor, rows, isCustomSub(key) ? `작은 부품 '${key.slice(4)}' 낱말 고침` : `${def.group} 한 줄 고침`, now);
}

/**
 * 작은 부품 새로 더하기(대표 2026-12-21 '번호판 가드 고정핀 - 교체'가 부위를 못 찾아 빠짐):
 * 이름·알아들을 낱말·부위 없을 때 붙일 큰 부위. molding 이면 견적 기준 › 계산 비율 '몰딩 낱말'에도 이름을 더해
 * 견적이 큰 판 교환이 아니라 그 부품(부품 줄 + 작은 부품 탈부착)으로 잡히게 한다
 */
export async function addSmallPart(db: Db, actor: Actor, input: { name: string; words: string; home: string; molding: boolean }, now = new Date()) {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name) throw new TechbayCheckError("부품 이름을 적어 주세요");
  if (name.length > 20) throw new TechbayCheckError("부품 이름은 20자까지입니다");
  if (/[|()[\]\\]/.test(name)) throw new TechbayCheckError("부품 이름에 | ( ) [ ] 는 쓸 수 없습니다");
  const key = `sub:${name}`;
  if (!isCustomSub(key)) throw new TechbayCheckError(`'${name}'${josa(name, "은")} 앱에 이미 있는 작은 부품입니다. 그 줄의 '고치기'로 낱말을 더하세요`);
  const cur = await loadRules(db);
  if (cur[key]) throw new TechbayCheckError(`'${name}'${josa(name, "은")} 이미 더한 작은 부품입니다`);
  const home = input.home === "-" ? "" : input.home;
  if (home && !SUB_HOME_CHOICES.some(([w]) => w === home)) throw new TechbayCheckError("붙일 부위를 다시 골라 주세요");
  const add = wordList(input.words).filter((w) => w !== normWord(name));
  if (add.some((w) => w.length > 20)) throw new TechbayCheckError("낱말은 20자까지입니다");
  await putRules(db, actor, { ...cur, [key]: { ...(add.length ? { add } : {}), home } }, `작은 부품 '${name}' 더함`, now);
  if (!input.molding) return { molding: "skip" as const };
  const { loadBasis, saveCalc } = await import("@/modules/repair/estimate-basis-store");
  const { smallPartOf } = await import("@/modules/repair/estimate-rules");
  const b = await loadBasis(db);
  if (smallPartOf(name, b.calc)) return { molding: "already" as const };
  // 견적 기준은 '설정 바꾸기' 권한(대표)만 바꾼다. 공장장이 더하면 대표가 계산 비율에서 더하도록 알린다
  if (!can(actor, "settings.edit")) {
    await notifyRole(db, "owner", `작은 부품 '${name}'${josa(name, "을")} 더했습니다. 견적에서 작은 부품으로 계산하려면 설정 › 견적 기준 › 계산 비율 '몰딩 낱말'에 '${name}'${josa(name, "을")} 더해 주세요`, `tb-sub:${name}`, "/settings/estimate-basis?tab=calc");
    return { molding: "owner" as const };
  }
  await saveCalc(db, actor, { moldingWords: [...b.calc.moldingWords, name] }, now);
  return { molding: "added" as const };
}

/** 원래대로: 한 줄(key), 한 묶음(group), 전부(all) */
export async function resetRules(db: Db, actor: Actor, target: { key?: string; group?: string }, now = new Date()) {
  const cur = await loadRules(db);
  const keep = Object.fromEntries(Object.entries(cur).filter(([k]) => (target.key ? k !== target.key : target.group ? ruleRow(k)?.group !== target.group : false)));
  const what = target.key && isCustomSub(target.key) ? `작은 부품 '${target.key.slice(4)}' 뺌` : target.key ? `${ruleRow(target.key)?.group ?? ""} 한 줄 원래대로` : target.group ? `${target.group} 묶음 원래대로` : "모든 기본 규칙 원래대로";
  await putRules(db, actor, keep, what, now);
}

/** 이력의 그때(바꾸기 전) 상태로 되돌리기. at 은 이력 줄의 시각 */
export async function restoreRules(db: Db, actor: Actor, at: string, now = new Date()) {
  const h = (await loadRulesData(db)).history.find((x) => x.at === at);
  if (!h) throw new TechbayCheckError("없는 이력입니다");
  await putRules(db, actor, h.before, `이력(${at.slice(0, 16).replace("T", " ")} 바꾸기 전)으로 되돌림`, now);
}
export const RULE_KEYS = RULE_ROWS.map((r) => r.key);

type Items = { type: string; content: string; hashId?: string; bad?: number; fromMemo?: boolean }[];
const memoOfPayload = (payload: unknown) => {
  const m = (payload as { memo?: unknown } | null)?.memo;
  return typeof m === "string" ? m : "";
};

/**
 * 재접수 메모 풀이(입고 전 확인 화면·확인 마칠 때): 불량 줄 번호, 사유 → 까닭 처음 값·흠 종류 짐작,
 * 사유에만 있는 부위(요청 줄이 맡지 않은 부위). 부위는 요청 줄과 같은 규칙(parseLine)으로 읽는다
 */
export function reworkMemoOf(view: { order: { payload: unknown }; items: Items; words: Word[]; rules: RuleOverrides; car: CarLook }, lines: { no: number; items: LineItem[]; skip?: boolean }[], defectOf: (text: string) => string | null) {
  const m = reworkMemo(memoOfPayload(view.order.payload));
  if (!m.bad.length && !m.why.length) return null;
  const whyParts = m.why.flatMap((w) => parseLine(0, "", w.text, { words: view.words, body: view.car.body, rules: view.rules }).items.map((i) => i.part));
  const reqParts = lines.filter((l) => !l.skip).flatMap((l) => l.items.map((i) => i.part));
  const extra = extraParts(whyParts, reqParts);
  return {
    bad: m.bad,
    why: m.why,
    badReqs: view.items.flatMap((x, i) => (x.bad != null ? [i + 1] : [])),
    memoOnly: view.items.flatMap((x, i) => (x.fromMemo ? [i + 1] : [])),
    reason: reasonFromMemo(m),
    defect: defectOf(m.why.map((w) => w.text).join(" ")),
    extra: extra.map((p) => partLabel(p)),
  };
}
const itemsOf = (payload: unknown): Items => {
  const it = (payload as { items?: unknown } | null)?.items;
  return Array.isArray(it) ? it.filter((x): x is Items[number] => typeof x?.content === "string" && !!x.content.trim()).map((x) => ({ type: String(x.type ?? ""), content: x.content.trim(), ...(x.hashId ? { hashId: String(x.hashId) } : {}) })) : [];
};
async function orderOf(db: Db, consultationId: string) {
  const [o] = await db.select().from(portalOrder).where(and(eq(portalOrder.consultationId, consultationId), eq(portalOrder.platform, "techbay")));
  return o ?? null;
}

/** 입고 전에 작업 내용 확인이 필요한가(테크베이 주문이고, 작업 항목이 있고, 아직 확인 안 함) */
export async function needsTechbayCheck(db: Db, consultationId: string) {
  const o = await orderOf(db, consultationId);
  return !!o && !o.checked && itemsOf(o.payload).length > 0;
}

/** 확인 화면 값: 줄마다 풀이, 차 모양, 기억한 말 */
export async function techbayCheckView(db: Db, consultationId: string) {
  const o = await orderOf(db, consultationId);
  if (!o) return null;
  const [c] = await db.select().from(consultation).where(eq(consultation.id, consultationId));
  if (!c) return null;
  const [v] = c.vehicleId ? await db.select(vehicleCols).from(vehicle).leftJoin(vehicleColor, colorJoin).where(eq(vehicle.id, c.vehicleId)) : [];
  const car: CarLook = carOf(v);
  const words = await loadWords(db);
  // 재접수 메모의 '불량N' 줄도 요청 줄로(작업 항목에 없으면 끝에 더함, 대표 2026-12-10)
  const items = withMemoBad(itemsOf(o.payload), memoOfPayload(o.payload));
  const rules = await loadRules(db);
  // 배운 답(대표 2026-12-07): 같은 문장에 직원이 매번 고른 것을 처음 값으로 채운다(직원이 바꿀 수 있음). 고리를 피하려 동적으로 불러온다
  const L = await import("@/modules/learn/classify-learn-store");
  const lc = await L.loadLearn(db);
  const suggest = L.reqSuggestions(lc, items, words, car.body, rules, (k) => L.pickFrom(lc, "req", k));
  return { order: o, consult: c, plateNo: v?.plateNo ?? o.plateNo ?? "", mileage: v?.mileage ?? null, car, words, rules, items, suggest, lines: parseOrderItems(items, words, car.body, rules), checked: o.checked as { at: string; by: string; lines: CheckedLine[] } | null };
}

/**
 * 확인 마치기: 줄마다 고른 것을 서버에서 다시 풀어 보고, 남은 줄이 있으면 막는다.
 * remember: 고쳐 적어 알아본 줄 가운데 '다음부터 이렇게 알아듣기'를 고른 줄 번호.
 */
export type CheckRework = { mode: string; priorRoId: string; reason: string; via: string; from: string; badReqs?: number[]; defectGuess?: string | null };
export async function confirmTechbayCheck(db: Db, actor: Actor, consultationId: string, decisions: Record<number, LineDecision>, remember: number[] = [], now = new Date(), rework?: CheckRework | null) {
  if (!can(actor, "consult.write") && !can(actor, "repair.write")) throw new TechbayCheckError("상담·입고를 하는 사람만 확인합니다");
  const view = await techbayCheckView(db, consultationId);
  if (!view) throw new TechbayCheckError("테크베이 주문과 이어진 상담이 아닙니다");
  if (view.consult.result === "converted") throw new TechbayCheckError("이미 입고한 상담입니다");
  const r = resolveCheck(view.items, decisions, view.words, view.car.body, view.rules);
  if (r.open.length) throw new TechbayCheckError(`아직 정리하지 않은 줄이 있습니다: ${r.open.map((o) => `${o.no}번(${o.why})`).join(", ")}`);
  // 다음부터 알아듣기: 고쳐 적어서 알아본 줄만
  const learned: Word[] = [];
  for (const no of remember) {
    const l = r.lines.find((x) => x.no === no);
    if (!l || l.skip || !l.items.length || l.read === l.text) continue;
    const w = wordFrom(l.text, l.items);
    if (w) learned.push(w);
  }
  if (learned.length) await saveWords(db, cleanWords([...view.words.filter((w) => !learned.some((x) => x.word === w.word)), ...learned]), actor.id);
  const zones = zonesOfCheck(r.lines, view.car.body);
  const text = checkText(r.lines);
  const c = view.consult;
  const types = [...new Set([...c.damageTypes, ...zones.map((z) => KIND_CONSULT[z.kind])])];
  const methods = [...new Set([...c.methods, ...r.lines.flatMap((l) => (l.method ? [REQ_METHOD_CONSULT[l.method]] : []))])];
  await db
    .update(consultation)
    .set({ damageZones: zones, damageParts: text || c.damageParts, damageTypes: types, methods, updatedAt: now })
    .where(eq(consultation.id, consultationId));
  // 줄마다 상품화 앱 항목 번호를 붙여 둔다(결과보고서·관제와 잇는 열쇠, 대표 2026-12-06)
  // 보증 재작업(대표 2026-12-07): 여기서 고르면 입고할 때 수리 건에 넘어가고 견적 줄이 0원(보증)으로 만들어진다
  const rw = rework && rework.mode && rework.mode !== "none" ? rework : null;
  if (rw && !["all", "part"].includes(rw.mode)) throw new TechbayCheckError("보증 재작업 방식을 다시 골라 주세요");
  const itemOf = (no: number) => view.items[no - 1];
  const lines = r.lines.map((l) => ({ ...l, ...(itemOf(l.no)?.hashId ? { ext: itemOf(l.no)!.hashId } : {}), ...(itemOf(l.no)?.bad != null ? { bad: itemOf(l.no)!.bad } : {}), ...(itemOf(l.no)?.fromMemo ? { fromMemo: true } : {}) }));
  // 재접수 메모: 불량 줄 번호를 보증 재작업에 넘기고(일부 보증이면 이 줄만 보증), 사유에만 있는 부위는 공장장에게 알린다
  const { loadReworkConfig } = await import("@/modules/repair/rework-store");
  const { guessDefect } = await import("@/modules/repair/rework-rules");
  const rcfg = await loadReworkConfig(db);
  const rm = reworkMemoOf(view, lines, (t) => guessDefect(t, rcfg));
  const rwFull = rw ? { ...rw, badReqs: rw.badReqs?.length ? rw.badReqs : (rm?.badReqs ?? []), defectGuess: rw.defectGuess ?? rm?.defect ?? null } : null;
  const checked = { at: now.toISOString(), by: actor.id, lines, ...(rwFull ? { rework: rwFull } : {}) };
  await db.update(portalOrder).set({ checked }).where(eq(portalOrder.id, view.order.id));
  const n = checkCount(r.lines);
  await writeAudit(db, { actorId: actor.id, action: "techbay.check", entityType: "consultation", entityId: c.docNo, after: { ...n, learned: learned.map((w) => w.word), ...(rw ? { rework: rw.mode } : {}), ...(rm?.memoOnly.length ? { memoBad: rm.memoOnly } : {}) } });
  if (rm?.extra.length)
    await notifyRole(db, "plant_manager", `재접수 사유에만 있는 부위 ${rm.extra.length}곳(${rm.extra.join(", ")}): ${view.plateNo} 상담 ${c.docNo}. 요청 줄에는 없습니다. 테크베이에 다시 고칠 부위인지 확인하세요`, `rework-extra-${consultationId}`, `/consults/${consultationId}`);
  return { ...n, learned: learned.length };
}

/** 진단 줄 미리 만들기용: 확인한 줄(입고 전 확인을 마친 테크베이 주문만) */
export async function checkedLines(db: Db, consultationId: string): Promise<CheckedLine[] | null> {
  const o = await orderOf(db, consultationId);
  const lines = (o?.checked as { lines?: CheckedLine[] } | null)?.lines;
  return Array.isArray(lines) ? lines : null;
}

// ── 입고 뒤: 기타 요구로 둔 판금·도장 요청 줄(대표 질문 2026-12-01 "요구가 3건인데 진단은 1건") ──
/** 진단에 들어가지 않은 판금·도장·교환 요청 줄. 지금 규칙·낱말 사전으로 다시 풀어 본다(why 가 비어야 바로 넣을 수 있다) */
export type TechbayGap = { no: number; type: string; text: string; items: LineItem[]; method: OurMethod | null; why: string | null };

/** covered: 진단 줄이 맡은 요청 번호들(ro_damage.req_nos). 주면 '진단 줄로 넣음' 기록 대신 지금 진단 줄로 본다(넣은 뒤 지운 줄도 다시 잡는다, 대표 2026-12-06) */
export async function techbayGaps(db: Db, consultationId: string, body?: CarLook["body"], covered?: ReadonlySet<number>): Promise<TechbayGap[]> {
  const o = await orderOf(db, consultationId);
  const lines = (o?.checked as { lines?: CheckedLine[] } | null)?.lines;
  if (!Array.isArray(lines)) return [];
  const [words, rules] = await Promise.all([loadWords(db), loadRules(db)]);
  const out: TechbayGap[] = [];
  for (const l of lines) {
    if (l.kept || (l as { gone?: string }).gone || (covered ? covered.has(l.no) : !l.skip && l.items.length)) continue;
    if (!isWorkRequest(l.read || l.text, rules)) continue;
    // 직원이 고쳐 적은 글이 있으면 그것, 못 알아보면 원문으로도 풀어 본다
    let p = parseLine(l.no, l.type, l.text, { read: l.read, words, body, rules });
    if (!p.items.length && l.read !== l.text) p = parseLine(l.no, l.type, l.text, { words, body, rules });
    const m = p.method === "partial" || p.method === "sheet" || p.method === "paint" || p.method === "replace" ? p.method : null;
    out.push({ no: l.no, type: l.type, text: l.text, items: p.items, method: m, why: !p.items.length ? (p.issues[0] ?? "부위 이름을 찾지 못했습니다") : p.issues[0] ?? null });
  }
  return out;
}

/** 줄 하나를 정리했다고 남긴다: 진단 줄로 넣었으면 그 부위로, 아니면 kept. 상담 손상 부위 글·그림도 맞춘다 */
export async function settleTechbayLine(db: Db, consultationId: string, no: number, patch: { items: LineItem[]; method: OurMethod | null } | { kept: true }, body?: CarLook["body"], now = new Date()) {
  const o = await orderOf(db, consultationId);
  const ck = o?.checked as { at: string; by: string; lines: CheckedLine[] } | null;
  if (!o || !ck?.lines) throw new TechbayCheckError("테크베이 확인 기록이 없습니다");
  const lines = ck.lines.map((l) => (l.no !== no ? l : "kept" in patch ? { ...l, kept: true } : { ...l, skip: false, items: patch.items, method: patch.method, addedAt: now.toISOString() }));
  await db.update(portalOrder).set({ checked: { ...ck, lines } }).where(eq(portalOrder.id, o.id));
  if ("kept" in patch) return;
  const [c] = await db.select().from(consultation).where(eq(consultation.id, consultationId));
  if (!c) return;
  const zones = zonesOfCheck(lines, body);
  const types = [...new Set([...c.damageTypes, ...zones.map((z) => KIND_CONSULT[z.kind])])];
  const methods = [...new Set([...c.methods, ...(patch.method ? [REQ_METHOD_CONSULT[patch.method]] : [])])];
  await db.update(consultation).set({ damageZones: zones, damageParts: checkText(lines) || c.damageParts, damageTypes: types, methods, updatedAt: now }).where(eq(consultation.id, consultationId));
}

/** 입고 전 확인에서 고른 보증 재작업(입고할 때 수리 건으로 넘김) */
export async function checkedRework(db: Db, consultationId: string): Promise<CheckRework | null> {
  const o = await orderOf(db, consultationId);
  return ((o?.checked as { rework?: CheckRework } | null)?.rework as CheckRework | undefined) ?? null;
}
