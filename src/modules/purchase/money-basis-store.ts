// 돈·구매 기준 저장·불러오기(app_config 'money.basis'). 바꿀 때마다 이력을 남기고, 이력 한 줄을 되돌릴 수 있다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { AUTO_CLASSES, autoClassLabel, DEFAULT_MONEY_BASIS, normMoneyBasis, normWords, RECEIPT_MAX, TRADE_WORDS_MAX, type MoneyBasis } from "./money-basis";
import type { TxClass } from "@/modules/bank/rules";
import { josa } from "@/modules/platform/josa";

const KEY = "money.basis";
const HISTORY_MAX = 50;
type Actor = { id: string; roles: readonly Role[] };
export type MoneyBasisHistory = { at: string; by: string; what: string; before: Partial<MoneyBasis> };
type Stored = MoneyBasis & { history: MoneyBasisHistory[] };
const PARTS = ["bankWords", "smsWords", "receipt", "evalItems", "tradeWords"] as const;
export type MoneyPart = (typeof PARTS)[number];

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is MoneyBasisHistory => !!h && typeof h === "object" && typeof (h as MoneyBasisHistory).at === "string");
  return { ...normMoneyBasis(d), history };
}

/** 지금 돈·구매 기준(저장한 것이 없으면 처음 값) */
export async function loadMoneyBasis(db: Db): Promise<MoneyBasis> {
  const { bankWords, smsWords, receipt, evalItems, tradeWords } = await loadStored(db);
  return { bankWords, smsWords, receipt, evalItems, tradeWords };
}

export async function moneyBasisHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

export const isDefaultMoney = (b: MoneyBasis, k: MoneyPart) => JSON.stringify(b[k]) === JSON.stringify(DEFAULT_MONEY_BASIS[k]);

const mustEdit = (actor: Actor) => {
  if (!can(actor, "settings.edit")) throw new UserError("돈·구매 기준은 대표가 바꿉니다(권한표 '설정 바꾸기')");
};

async function put(db: Db, actor: Actor, next: MoneyBasis, what: string, now: Date) {
  mustEdit(actor);
  const d = await loadStored(db);
  const cur: MoneyBasis = { bankWords: d.bankWords, smsWords: d.smsWords, receipt: d.receipt, evalItems: d.evalItems, tradeWords: d.tradeWords };
  const clean = normMoneyBasis(next as unknown as Record<string, unknown>);
  const before: Partial<MoneyBasis> = {};
  for (const k of PARTS) if (JSON.stringify(clean[k]) !== JSON.stringify(cur[k])) (before as Record<string, unknown>)[k] = cur[k];
  if (!Object.keys(before).length) throw new UserError("바뀐 것이 없습니다");
  const last = d.history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const data: Stored = { ...clean, history: [...d.history, { at, by: actor.id, what, before }].slice(-HISTORY_MAX) };
  await db.insert(appConfig).values({ key: KEY, data, updatedBy: actor.id, updatedAt: now }).onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "money.basis", entityType: "app_config", entityId: KEY, before, after: { what } });
  return clean;
}

/** 통장 자동 분류: 분류 하나의 낱말(쉼표·줄바꿈으로 나눔) */
export async function saveBankWords(db: Db, actor: Actor, cls: string, raw: string, now = new Date()) {
  mustEdit(actor);
  if (!(AUTO_CLASSES as string[]).includes(cls)) throw new UserError("자동 분류가 없는 분류입니다");
  const cur = await loadMoneyBasis(db);
  const words = normWords(raw);
  const old = cur.bankWords[cls] ?? [];
  const add = words.filter((w) => !old.includes(w));
  const del = old.filter((w) => !words.includes(w));
  const what = [add.length ? `+${add.join("·")}` : "", del.length ? `−${del.join("·")}` : ""].filter(Boolean).join(" ") || "차례";
  return put(db, actor, { ...cur, bankWords: { ...cur.bankWords, [cls]: words } }, `통장 분류 ${autoClassLabel(cls as TxClass)}: ${what}`, now);
}

/** 통장 문자 읽기: 입금(in)·출금(out)으로 읽는 낱말. 한쪽이 비면 읽을 수 없어 막는다 */
export async function saveSmsWords(db: Db, actor: Actor, side: string, raw: string, now = new Date()) {
  mustEdit(actor);
  if (side !== "in" && side !== "out") throw new UserError("입금·출금 중 하나를 골라 주세요");
  const words = normWords(raw);
  if (!words.length) throw new UserError(`${side === "in" ? "입금" : "출금"}${josa(side === "in" ? "입금" : "출금", "으로")} 읽는 낱말을 하나 이상 적어 주세요`);
  const cur = await loadMoneyBasis(db);
  const old = cur.smsWords[side];
  const add = words.filter((w) => !old.includes(w));
  const del = old.filter((w) => !words.includes(w));
  const what = [add.length ? `+${add.join("·")}` : "", del.length ? `−${del.join("·")}` : ""].filter(Boolean).join(" ") || "차례";
  return put(db, actor, { ...cur, smsWords: { ...cur.smsWords, [side]: words } }, `문자 ${side === "in" ? "입금" : "출금"} 낱말: ${what}`, now);
}

/** 품명으로 품목 구분 가리기: 소모품(consumable)·도료(paint) 낱말. 둘 다 아니면 공구 */
export async function saveTradeWords(db: Db, actor: Actor, side: string, raw: string, now = new Date()) {
  mustEdit(actor);
  if (side !== "consumable" && side !== "paint") throw new UserError("소모품·도료 중 하나를 골라 주세요");
  const words = normWords(raw, TRADE_WORDS_MAX);
  const cur = await loadMoneyBasis(db);
  const old = cur.tradeWords[side];
  const add = words.filter((w) => !old.includes(w));
  const del = old.filter((w) => !words.includes(w));
  const what = [add.length ? `+${add.join("·")}` : "", del.length ? `−${del.join("·")}` : ""].filter(Boolean).join(" ") || "차례";
  return put(db, actor, { ...cur, tradeWords: { ...cur.tradeWords, [side]: words } }, `품목 구분 ${side === "paint" ? "도료" : "소모품"} 낱말: ${what}`, now);
}

/** 입고 검수 항목 더하기(key 없음)·고치기 */
export async function saveReceiptItem(db: Db, actor: Actor, input: { key?: string; label: string; paint: boolean }, now = new Date()) {
  mustEdit(actor);
  const label = input.label.trim();
  if (!label) throw new UserError("검수 항목 이름을 적어 주세요");
  const cur = await loadMoneyBasis(db);
  let receipt = cur.receipt;
  if (input.key) {
    if (!receipt.some((r) => r.key === input.key)) throw new UserError("없는 검수 항목입니다(다른 사람이 지웠을 수 있음)");
    receipt = receipt.map((r) => (r.key === input.key ? { ...r, label, paint: input.paint } : r));
  } else {
    if (receipt.filter((r) => !r.builtin).length >= RECEIPT_MAX) throw new UserError(`더한 검수 항목은 ${RECEIPT_MAX}개까지 둡니다`);
    receipt = [...receipt, { key: `r${now.getTime().toString(36)}`, label, on: true, paint: input.paint, builtin: false }];
  }
  return put(db, actor, { ...cur, receipt }, `입고 검수 ${input.key ? "고침" : "더함"}: ${label}`, now);
}

export async function toggleReceiptItem(db: Db, actor: Actor, key: string, now = new Date()) {
  const cur = await loadMoneyBasis(db);
  const it = cur.receipt.find((r) => r.key === key);
  if (!it) throw new UserError("없는 검수 항목입니다");
  return put(db, actor, { ...cur, receipt: cur.receipt.map((r) => (r.key === key ? { ...r, on: !r.on } : r)) }, `입고 검수 ${it.on ? "끔" : "켬"}: ${it.label}`, now);
}

export async function removeReceiptItem(db: Db, actor: Actor, key: string, now = new Date()) {
  const cur = await loadMoneyBasis(db);
  const it = cur.receipt.find((r) => r.key === key);
  if (!it) throw new UserError("없는 검수 항목입니다");
  if (it.builtin) throw new UserError("처음부터 있던 항목은 지우지 않고 끕니다");
  return put(db, actor, { ...cur, receipt: cur.receipt.filter((r) => r.key !== key) }, `입고 검수 지움: ${it.label}`, now);
}

/** 협력업체 평가 항목 이름·배점. 배점 합은 100 */
export async function saveEvalItems(db: Db, actor: Actor, input: Record<string, { label: string; max: number }>, now = new Date()) {
  mustEdit(actor);
  const cur = await loadMoneyBasis(db);
  const items = cur.evalItems.map((i) => {
    const x = input[i.key];
    if (!x) return i;
    const max = Math.round(Number(x.max));
    if (!Number.isFinite(max) || max < 0 || max > 100) throw new UserError(`${i.label}: 배점은 0~100점입니다`);
    return { ...i, label: x.label.trim() || i.label, max };
  });
  const sum = items.reduce((s, i) => s + i.max, 0);
  if (sum !== 100) throw new UserError(`배점 합이 100점이어야 합니다(지금 ${sum}점)`);
  const changed = items.filter((i, n) => i.label !== cur.evalItems[n].label || i.max !== cur.evalItems[n].max).map((i) => `${i.label} ${i.max}점`);
  return put(db, actor, { ...cur, evalItems: items }, `업체 평가: ${changed.join(", ") || "바꿈"}`, now);
}

const RESET = { bankWords: "통장 자동 분류 낱말을 처음 값으로", smsWords: "문자 읽기 낱말을 처음 값으로", receipt: "입고 검수 항목을 처음 값으로", evalItems: "업체 평가 항목을 처음 값으로", tradeWords: "품목 구분 낱말을 처음 값으로" } as const;
export const isMoneyPart = (s: string): s is MoneyPart => s in RESET;

export async function resetMoneyBasis(db: Db, actor: Actor, which: MoneyPart, now = new Date()) {
  const cur = await loadMoneyBasis(db);
  return put(db, actor, { ...cur, [which]: DEFAULT_MONEY_BASIS[which] }, RESET[which], now);
}

/** 이력 한 줄 되돌리기: 그 바꿈이 바꾼 칸만 바로 전 값으로 */
export async function revertMoneyBasis(db: Db, actor: Actor, at: string, now = new Date()) {
  const d = await loadStored(db);
  const h = d.history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다. 화면을 새로 고쳐 주세요");
  const cur = await loadMoneyBasis(db);
  return put(db, actor, { ...cur, ...h.before }, `되돌림: ${h.what}`, now);
}
