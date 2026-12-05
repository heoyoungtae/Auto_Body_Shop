// 거래처 원장 규칙(대표 2026-12-04 "거래명세서는 일자별로 자동, 청구서는 정해진 청구 기간별로 자동, 발행으로 번호와 함께 확정").
// 화면과 서버가 같이 쓴다(DB 없음). 기준 값은 설정 › 돈·구매 기준 › 거래처 청구(app_config 'ledger.basis')에서 고치고, 업체마다 덮어쓸 수 있다.

/** 청구 기간 종류 */
export const BILL_PERIODS = {
  month_end: "매월 1일 ~ 말일",
  month_day: "매월 ○일 마감",
  half: "보름(1~15일, 16일~말일)",
  week: "매주 ○요일 마감",
  each: "건별(거래명세서 한 장마다)",
} as const;
export type BillPeriodKind = keyof typeof BILL_PERIODS;
export const isBillPeriodKind = (s: string): s is BillPeriodKind => s in BILL_PERIODS;
export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 청구 기간 규칙(저장 글: month_end · month_day:25 · half · week:5 · each) */
export type BillPeriod = { kind: BillPeriodKind; day?: number };

export function parseBillPeriod(raw: string | null | undefined): BillPeriod | null {
  const [k, n] = String(raw ?? "").trim().split(":");
  if (!isBillPeriodKind(k)) return null;
  if (k === "month_day") {
    const d = Math.round(Number(n));
    return d >= 1 && d <= 28 ? { kind: k, day: d } : null;
  }
  if (k === "week") {
    const d = Math.round(Number(n));
    return d >= 0 && d <= 6 ? { kind: k, day: d } : null;
  }
  return { kind: k };
}
export const billPeriodText = (p: BillPeriod) => (p.kind === "month_day" || p.kind === "week" ? `${p.kind}:${p.day}` : p.kind);
export function billPeriodLabel(p: BillPeriod) {
  if (p.kind === "month_day") return `매월 ${p.day}일 마감`;
  if (p.kind === "week") return `매주 ${WEEKDAYS[p.day ?? 0]}요일 마감`;
  return BILL_PERIODS[p.kind];
}

const DAY = 864e5;
const toT = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => toIso(toT(iso) + n * DAY);
function lastDay(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
function shiftYm(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const dd = (n: number) => String(n).padStart(2, "0");

/** 이 날(출고일)이 들어가는 청구 기간. 건별은 그날 하루 */
export function billPeriodOf(on: string, p: BillPeriod): { from: string; to: string } {
  const ym = on.slice(0, 7);
  const d = Number(on.slice(8, 10));
  switch (p.kind) {
    case "month_end":
      return { from: `${ym}-01`, to: lastDay(ym) };
    case "half":
      return d <= 15 ? { from: `${ym}-01`, to: `${ym}-15` } : { from: `${ym}-16`, to: lastDay(ym) };
    case "month_day": {
      const cut = p.day ?? 25;
      // 마감일 다음 날 ~ 다음 달 마감일
      if (d <= cut) return { from: addDays(`${shiftYm(ym, -1)}-${dd(cut)}`, 1), to: `${ym}-${dd(cut)}` };
      return { from: addDays(`${ym}-${dd(cut)}`, 1), to: `${shiftYm(ym, 1)}-${dd(cut)}` };
    }
    case "week": {
      const wd = new Date(toT(on)).getUTCDay();
      const ahead = ((p.day ?? 6) - wd + 7) % 7;
      const to = addDays(on, ahead);
      return { from: addDays(to, -6), to };
    }
    case "each":
      return { from: on, to: on };
  }
}

/** 기간 글(예: 2026-12-01 ~ 12-31) */
export function periodText(from: string, to: string) {
  if (from === to) return from;
  return from.slice(0, 4) === to.slice(0, 4) ? `${from} ~ ${to.slice(5)}` : `${from} ~ ${to}`;
}

/** 거래명세서 양식 */
export const TRADE_FORMS = { app: "우리 앱 양식", techbay: "테크베이 요구 양식" } as const;
export type TradeForm = keyof typeof TRADE_FORMS;
export const isTradeForm = (s: string): s is TradeForm => s in TRADE_FORMS;

/** 외상 업체 수납 단위 */
export const PAY_BY = { bill: "청구서별로만", ro: "수리 건별도 받음" } as const;
export type PayBy = keyof typeof PAY_BY;
export const isPayBy = (s: string): s is PayBy => s in PAY_BY;

/** 업체 확인 단위(대표 2026-12-05 확인 링크: 테크베이처럼 매일 한 장씩 나오면 청구서마다 한 번이 편하다) */
export const CONFIRM_BY = { trade: "거래명세서마다", bill: "청구서마다", off: "받지 않음" } as const;
export type ConfirmBy = keyof typeof CONFIRM_BY;
export const isConfirmBy = (s: string): s is ConfirmBy => s in CONFIRM_BY;

/** 세금계산서 '영수/청구' 표시(대표 2026-12-05 '청구 발행'): auto 발행 전에 다 받았으면 영수, 아니면 청구 */
export const INVOICE_MARKS = { auto: "자동(다 받았으면 영수, 아니면 청구)", charge: "늘 청구", receipt: "늘 영수" } as const;
export type InvoiceMark = keyof typeof INVOICE_MARKS;
export const isInvoiceMark = (s: string): s is InvoiceMark => s in INVOICE_MARKS;
/** 세금계산서를 발행할 때: confirm 업체 확인을 받으면 · issue 청구서를 발행하면 */
export const INVOICE_WHEN = { confirm: "업체 확인을 받으면 바로", issue: "청구서를 발행하면 바로" } as const;
export type InvoiceWhen = keyof typeof INVOICE_WHEN;
export const isInvoiceWhen = (s: string): s is InvoiceWhen => s in INVOICE_WHEN;
/** 월 합계 세금계산서 법정 발급 기한: 공급한 달의 다음 달 10일(부가가치세법 제34조 ③). 설정 '늦어도'는 이 날을 넘지 못한다 */
export const INVOICE_LEGAL_DAY = 10;
const validInvoiceDay = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= INVOICE_LEGAL_DAY ? n : null;
};
export const isInvoiceDay = (v: unknown) => validInvoiceDay(v) != null;

/** 거래처 청구 기준(설정): 기본 청구 기간·기본 양식·자동 발행·발행 대기 알림 */
export type LedgerBasis = {
  period: string;
  form: TradeForm;
  /** 기간이 끝나면 사람이 누르지 않아도 발행(처음: 안 함, 대표 "발행을 통해 확정") */
  autoIssue: boolean;
  /** 발행 대기가 이만큼(일) 지나도 발행하지 않으면 대표에게 알림 */
  remindDays: number;
  /** 청구서 인쇄에 출고일별 소계 줄을 넣을지(대표 2026-12-04 "일자별 소계를 넣을지는 선택") */
  daySub: boolean;
  /** 외상 업체 수납 단위(처음: 청구서별로만, 대표 2026-12-04) */
  payBy: PayBy;
  /** 청구서 전달 기한: 청구 기간이 끝난 다음 달 ○일까지(처음 5일, 대표 2026-12-04 "매월 1일~5일까지 전달") */
  sendDay: number;
  /** 매입처 청구서를 대조해 확인해야 지급 결의할 수 있는 결제 조건(처음: 월 결제 셋, 대표 2026-12-04 "청구서 증빙 첨부, 대조 확인 후 결의") */
  apCheck: string[];
  /** 업체 확인 단위(처음: 거래명세서마다, 업체마다 덮어씀) */
  confirmBy: ConfirmBy;
  /** 확인 요청 뒤 이만큼(일) 답이 없으면 '확인으로 봄'(0 = 보지 않음, 처음 7일) */
  confirmDays: number;
  /** 확인 링크가 열리는 기간(일, 처음 30일) */
  confirmLinkDays: number;
  /** 세금계산서 표시(처음: 자동 = 청구, 발행 전에 다 받았으면 영수) */
  invoiceMark: InvoiceMark;
  /** 세금계산서 발행 때(처음: 업체 확인을 받으면 바로) */
  invoiceWhen: InvoiceWhen;
  /** 확인이 안 와도 늦어도 다음 달 ○일에 발행(처음 9일, 법정 10일을 넘지 못함) */
  invoiceLastDay: number;
};
/** 매입처 결제 조건 중 청구서 대조를 고를 수 있는 것 */
export const AP_CHECK_TERMS = { month_end: "당월 말", next_end: "익월 말", next_day: "익월 ○일", now: "입고 때(현장·착불)" } as const;
export const DEFAULT_LEDGER_BASIS: LedgerBasis = { period: "month_end", form: "app", autoIssue: false, remindDays: 3, daySub: false, payBy: "bill", sendDay: 5, apCheck: ["month_end", "next_end", "next_day"], confirmBy: "trade", confirmDays: 7, confirmLinkDays: 30, invoiceMark: "auto", invoiceWhen: "confirm", invoiceLastDay: 9 };
/** 이 결제 조건의 채무는 청구서 대조가 먼저인가 */
export const needsApBill = (payTerm: string, basis: Pick<LedgerBasis, "apCheck">) => basis.apCheck.includes(payTerm);
function normApCheck(v: unknown) {
  if (!Array.isArray(v)) return DEFAULT_LEDGER_BASIS.apCheck;
  return Object.keys(AP_CHECK_TERMS).filter((k) => v.includes(k));
}

const validSendDay = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 28 ? n : null;
};
export const isSendDay = (v: unknown) => validSendDay(v) != null;

/** 청구서를 업체에 전달할 기한: 기간이 달 끝에 끝나면 다음 달 ○일, 아니면 기간 끝 다음 ○일째 */
export function billSendDeadline(periodTo: string, sendDay: number) {
  const ym = periodTo.slice(0, 7);
  if (periodTo === lastDay(ym)) return `${shiftYm(ym, 1)}-${dd(sendDay)}`;
  return addDays(periodTo, sendDay);
}

export function normLedgerBasis(d: Record<string, unknown>): LedgerBasis {
  const period = parseBillPeriod(String(d.period ?? "")) ? String(d.period) : DEFAULT_LEDGER_BASIS.period;
  const form = isTradeForm(String(d.form ?? "")) ? (d.form as TradeForm) : DEFAULT_LEDGER_BASIS.form;
  const rd = Math.round(Number(d.remindDays));
  const cd = Math.round(Number(d.confirmDays));
  const cl = Math.round(Number(d.confirmLinkDays));
  return { period, form, autoIssue: d.autoIssue === true, remindDays: Number.isFinite(rd) && rd >= 0 && rd <= 30 ? rd : DEFAULT_LEDGER_BASIS.remindDays, daySub: d.daySub === true, payBy: isPayBy(String(d.payBy ?? "")) ? (d.payBy as PayBy) : DEFAULT_LEDGER_BASIS.payBy, sendDay: validSendDay(d.sendDay) ?? DEFAULT_LEDGER_BASIS.sendDay, apCheck: normApCheck(d.apCheck), confirmBy: isConfirmBy(String(d.confirmBy ?? "")) ? (d.confirmBy as ConfirmBy) : DEFAULT_LEDGER_BASIS.confirmBy, confirmDays: Number.isFinite(cd) && cd >= 0 && cd <= 60 ? cd : DEFAULT_LEDGER_BASIS.confirmDays, confirmLinkDays: Number.isFinite(cl) && cl >= 1 && cl <= 90 ? cl : DEFAULT_LEDGER_BASIS.confirmLinkDays, invoiceMark: isInvoiceMark(String(d.invoiceMark ?? "")) ? (d.invoiceMark as InvoiceMark) : DEFAULT_LEDGER_BASIS.invoiceMark, invoiceWhen: isInvoiceWhen(String(d.invoiceWhen ?? "")) ? (d.invoiceWhen as InvoiceWhen) : DEFAULT_LEDGER_BASIS.invoiceWhen, invoiceLastDay: validInvoiceDay(d.invoiceLastDay) ?? DEFAULT_LEDGER_BASIS.invoiceLastDay };
}

/** 업체 하나에 실제로 쓰는 청구 기간·양식(업체 값 > 기본값) */
export function customerLedgerRule(c: { billPeriod?: string | null; tradeForm?: string | null; payBy?: string | null; confirmBy?: string | null }, basis: LedgerBasis) {
  const own = parseBillPeriod(c.billPeriod);
  const period = own ?? parseBillPeriod(basis.period) ?? { kind: "month_end" as const };
  const form: TradeForm = isTradeForm(c.tradeForm ?? "") ? (c.tradeForm as TradeForm) : basis.form;
  const payBy: PayBy = isPayBy(c.payBy ?? "") ? (c.payBy as PayBy) : basis.payBy;
  const confirmBy: ConfirmBy = isConfirmBy(c.confirmBy ?? "") ? (c.confirmBy as ConfirmBy) : basis.confirmBy;
  return { period, periodOwn: !!own, form, formOwn: isTradeForm(c.tradeForm ?? ""), payBy, payByOwn: isPayBy(c.payBy ?? ""), confirmBy, confirmByOwn: isConfirmBy(c.confirmBy ?? "") };
}

/** 청구 기간 고르기 목록(한 칸으로 고름) */
export const BILL_PERIOD_OPTIONS: { value: string; label: string }[] = [
  { value: "month_end", label: BILL_PERIODS.month_end },
  { value: "half", label: BILL_PERIODS.half },
  ...Array.from({ length: 28 }, (_, i) => ({ value: `month_day:${i + 1}`, label: `매월 ${i + 1}일 마감` })),
  ...WEEKDAYS.map((w, i) => ({ value: `week:${i}`, label: `매주 ${w}요일 마감` })),
  { value: "each", label: BILL_PERIODS.each },
];

/** 거래명세서 번호(확정 뒤 고친 판은 뒤에 -1, -2) */
export const tradeDocNoText = (d: { docNo: string; rev?: number | null }) => (d.rev ? `${d.docNo}-${d.rev}` : d.docNo);

/** 거래명세서 상태: open 작성 중(출고 당일) · confirmed 확정(출고일 지남) · locked 청구서 발행으로 잠김 */
export type TradeDocState = "open" | "confirmed" | "locked";
export const TRADE_DOC_STATES: Record<TradeDocState, string> = { open: "작성 중", confirmed: "확정", locked: "청구 잠김" };
export function tradeDocState(d: { tradeOn: string; confirmedAt?: Date | string | null }, billed: boolean, today: string): TradeDocState {
  if (billed) return "locked";
  return d.confirmedAt || d.tradeOn < today ? "confirmed" : "open";
}
