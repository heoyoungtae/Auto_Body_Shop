// 돈·구매 기준(대표 2026-12-04 "모든 규칙은 설정에서", 3묶음): 통장 자동 분류 낱말, 입고 검수 항목, 협력업체 평가 항목 이름·배점.
// 처음 값은 지금까지 앱에 있던 값(bank/rules AUTO_CLASS, purchase/rules RECEIPT_CHECKS·EVAL_ITEMS) 그대로.
// 등록 기준 점수·긴급 사용 평가 기한·유효기간 알림 날수는 숫자라서 정책값에 둔다.
// 지출 계정 20개·재고 단위는 회계 장부·품목 기록과 묶여 있어 보기만 한다.
import { AUTO_CLASS, TX_CLASSES, type TxClass } from "@/modules/bank/rules";
import { IN_WORDS, OUT_WORDS, type SmsWords } from "@/modules/bank/sms-parse";
import { EVAL_ITEMS, RECEIPT_CHECKS, type EvalItem, type EvalKey, type ReceiptCfg } from "./rules";

/** 자동 분류가 있는 통장 분류(입금·출금 쪽은 분류마다 정해져 있음) */
export const AUTO_CLASSES = AUTO_CLASS.map((r) => r.cls);
export type AutoCls = (typeof AUTO_CLASSES)[number];
export const autoKinds = (c: TxClass) => AUTO_CLASS.find((r) => r.cls === c)?.kinds ?? [];
export const autoClassLabel = (c: TxClass) => TX_CLASSES[c].label;

export type MoneyBasis = {
  bankWords: Record<string, string[]>;
  /** 통장 문자를 입금·출금으로 읽는 낱말(대표 2026-12-11 수수료 문자) */
  smsWords: SmsWords;
  receipt: ReceiptCfg[];
  evalItems: EvalItem[];
};

export const DEFAULT_MONEY_BASIS: MoneyBasis = {
  bankWords: Object.fromEntries(AUTO_CLASS.map((r) => [r.cls, [...r.words]])),
  smsWords: { in: [...IN_WORDS], out: [...OUT_WORDS] },
  receipt: Object.entries(RECEIPT_CHECKS).map(([key, c]) => ({ key, label: c.label, on: true, paint: "paint" in c, builtin: true })),
  evalItems: EVAL_ITEMS.map((i) => ({ key: i.key, label: i.label, max: i.max })),
};

export const WORDS_MAX = 40;
export const RECEIPT_MAX = 15;
const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** 쉼표나 줄바꿈으로 나눈 낱말. 빈 것·겹친 것은 뺀다 */
export function normWords(raw: unknown): string[] {
  const list = typeof raw === "string" ? raw.split(/[,\n\r]+/) : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const x of list) {
    const s = txt(x, 30);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, WORDS_MAX);
}

/** 저장된 값이 어긋나도 쓸 수 있게 다듬는다(모르는 키는 버리고, 빠진 것은 처음 값) */
export function normMoneyBasis(d: Record<string, unknown>): MoneyBasis {
  const def = DEFAULT_MONEY_BASIS;
  const bw = (d.bankWords ?? {}) as Record<string, unknown>;
  const bankWords = Object.fromEntries(AUTO_CLASSES.map((c) => [c, Array.isArray(bw[c]) ? normWords(bw[c]) : def.bankWords[c]]));

  const sw = (d.smsWords ?? {}) as Record<string, unknown>;
  const side = (k: "in" | "out") => {
    const w = Array.isArray(sw[k]) ? normWords(sw[k]) : [];
    return w.length ? w : def.smsWords[k];
  };
  const smsWords = { in: side("in"), out: side("out") };

  let receipt = def.receipt;
  if (Array.isArray(d.receipt)) {
    const seen = new Set<string>();
    const list: ReceiptCfg[] = [];
    for (const x of d.receipt as Record<string, unknown>[]) {
      if (!x || typeof x.key !== "string" || seen.has(x.key)) continue;
      const builtinDef = def.receipt.find((r) => r.key === x.key);
      const label = txt(x.label, 60) || builtinDef?.label;
      if (!label) continue;
      seen.add(x.key);
      list.push({ key: x.key, label, on: x.on !== false, paint: typeof x.paint === "boolean" ? x.paint : !!builtinDef?.paint, builtin: !!builtinDef });
    }
    // 처음부터 있던 항목은 지워지지 않는다(끄기만)
    for (const b of def.receipt) if (!seen.has(b.key)) list.push(b);
    receipt = list.slice(0, RECEIPT_MAX + def.receipt.length);
  }

  let evalItems = def.evalItems;
  if (Array.isArray(d.evalItems)) {
    const got = d.evalItems as Record<string, unknown>[];
    const items = def.evalItems.map((i) => {
      const x = got.find((g) => g && g.key === i.key);
      const max = Number(x?.max);
      return { key: i.key as EvalKey, label: txt(x?.label, 30) || i.label, max: Number.isInteger(max) && max >= 0 && max <= 100 ? max : i.max };
    });
    // 배점 합이 100이 아니면(손상) 처음 값
    evalItems = items.reduce((s, i) => s + i.max, 0) === 100 ? items : def.evalItems;
  }
  return { bankWords, smsWords, receipt, evalItems };
}
