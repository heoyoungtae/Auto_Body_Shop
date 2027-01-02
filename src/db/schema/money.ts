// 회계(STD-12): 입금 전표·지출 결의(F-12-01)·일일 마감·월 마감·미수 독촉 기록.
// 전표는 고치거나 지우지 않는다. 잘못 적었으면 같은 금액을 빼는 취소 전표(reversalOf)를 새로 적는다(12.4).
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { approvalDoc } from "./approval";
import { appUser, createdAt, id } from "./platform";
import { customer } from "./customer";
import { supplier } from "./purchase";
import { repairOrder } from "./repair";
import { branchId } from "./branch";

/** 입금 전표(PM). 고객 수납(카드·현금·계좌 이체)과 보험사 입금(보험 청구 입금 확인 때 자동, payer=insurer) */
export const payment = pgTable(
  "payment",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    /** card 카드 · cash 현금 · transfer 계좌 이체 */
    method: text("method").notNull(),
    /** 원(부가세 포함). 취소 전표는 음수 */
    amountWon: integer("amount_won").notNull(),
    receivedOn: text("received_on").notNull(),
    /** card_slip 카드 전표 · cash_receipt 현금영수증 · tax_invoice 세금계산서 · none 발행 안 함 */
    receiptKind: text("receipt_kind").notNull(),
    receiptNo: text("receipt_no"),
    payerName: text("payer_name"),
    note: text("note"),
    /** 취소 전표가 지우는 원래 전표 */
    reversalOf: uuid("reversal_of"),
    /** 누가 냈나: customer 고객(수납) · insurer 보험사(보험 청구 입금 확인 때 자동). 고객 미수 계산은 customer 만 */
    payer: text("payer").notNull().default("customer"),
    /** 거래처 청구서 입금이면 그 청구서(한 번 입금을 수리 건별로 나눠 적는다) */
    billId: uuid("bill_id"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payment_no_uq").on(t.docNo),
    index("payment_ro_idx").on(t.repairOrderId),
    index("payment_on_idx").on(t.receivedOn),
  ],
);

/** 고객 미수 독촉 기록(30일 지나면) */
export const arFollow = pgTable(
  "ar_follow",
  {
    id: id(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    note: text("note").notNull(),
    promisedOn: text("promised_on"),
    by: uuid("by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ar_follow_ro_idx").on(t.repairOrderId)],
);

/**
 * 지출 결의(F-12-01). 결재는 전자결재 문서(approvalDoc, 양식 F-12-01)로 하고, 여기에는 근거 전표·증빙·지급을 둔다.
 * 근거: po 발주서 · outsource 외주 의뢰서 · none(결의서 자체가 근거). 상태는 결재 문서 + paidAt·cancelledAt 으로 본다
 */
export const expense = pgTable(
  "expense",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    approvalDocId: uuid("approval_doc_id")
      .notNull()
      .references(() => approvalDoc.id),
    category: text("category").notNull(),
    /** 한 결의에 계정이 섞이면(예: 발주서에 도료와 소모품) 계정별 금액(부가세 포함). 비어 있으면 category 하나로 전액 */
    split: jsonb("split").$type<{ category: string; won: number }[]>().notNull().default([]),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    payeeName: text("payee_name").notNull(),
    sourceKind: text("source_kind").notNull().default("none"),
    sourceId: uuid("source_id"),
    sourceNo: text("source_no"),
    purpose: text("purpose").notNull(),
    supplyWon: integer("supply_won").notNull(),
    vatWon: integer("vat_won").notNull().default(0),
    amountWon: integer("amount_won").notNull(),
    /** tax_invoice 세금계산서 · card 카드 전표 · cash_receipt 현금영수증 · bill 고지서·계약서 · receipt 간이영수증 · pending 나중에 받음 */
    evidenceKind: text("evidence_kind").notNull(),
    evidenceNo: text("evidence_no"),
    evidenceOn: text("evidence_on"),
    files: jsonb("files")
      .$type<{ path: string; name: string; at: string; by: string }[]>()
      .notNull()
      .default([]),
    dueOn: text("due_on"),
    /** 경조사비(축의금·부의금 등): 거래처면 접대비, 직원이면 복리후생. 증빙은 청첩장·부고장 사진(files) */
    event: jsonb("event").$type<{ target: "client" | "staff"; kind: string; name: string; relation: string; on: string; userId?: string; overLimit?: boolean }>(),
    /** 지급 방법(예정): transfer 계좌 이체 · card 법인카드 · cash 현금 · auto 자동이체 */
    payMethod: text("pay_method").notNull(),
    paidOn: text("paid_on"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => appUser.id),
    /** 지급한 계좌(가린 번호) */
    paidTo: text("paid_to"),
    paidNote: text("paid_note"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => appUser.id),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("expense_no_uq").on(t.docNo),
    index("expense_source_idx").on(t.sourceId),
    index("expense_supplier_idx").on(t.supplierId),
  ],
);

/** 일일 마감(12.4): 그날 수납 합계와 카드 단말기 합계·세어 본 현금을 맞춘다 */
export const dailyClose = pgTable(
  "daily_close",
  {
    id: id(),
    branchId: branchId(),
    day: text("day").notNull(),
    cardWon: integer("card_won").notNull(),
    cashWon: integer("cash_won").notNull(),
    transferWon: integer("transfer_won").notNull(),
    cardTerminalWon: integer("card_terminal_won").notNull(),
    cashCountedWon: integer("cash_counted_won").notNull(),
    diffWon: integer("diff_won").notNull(),
    note: text("note"),
    closedBy: uuid("closed_by").references(() => appUser.id),
    closedAt: timestamp("closed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("daily_close_branch_day_uq").on(t.branchId, t.day)],
);

/** 월 마감(12.4): 회계가 매출·매입·미수·미지급을 모아 올리고 대표가 승인한다. status: submitted · approved · returned */
export const monthClose = pgTable(
  "month_close",
  {
    id: id(),
    ym: text("ym").notNull(),
    status: text("status").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    note: text("note"),
    preparedBy: uuid("prepared_by").references(() => appUser.id),
    preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull(),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    returnNote: text("return_note"),
  },
  (t) => [uniqueIndex("month_close_ym_uq").on(t.ym)],
);

/**
 * 외상매입금·미지급금(채무). 입고 검수가 끝난 발주서·결과를 수용한 외주 의뢰서에서 저절로 생긴다(입고·세금계산서 날짜).
 * kind: trade 외상매입금(부품·도료·소모품 등 본업 매입) · other 미지급금(설비·공구 등 그 밖의 매입).
 * 업체별 지급 결의(expense.sourceKind = settle)에 묶이면 settleExpenseId 가 생기고, 그 결의를 지급하면 갚은 것이다.
 * 결의를 취소하면 다시 풀린다. 금액은 부가세 포함
 */
export const payable = pgTable(
  "payable",
  {
    id: id(),
    kind: text("kind").notNull(),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    payeeName: text("payee_name").notNull(),
    /** po 발주서 · outsource 외주 의뢰서 */
    sourceKind: text("source_kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    sourceNo: text("source_no").notNull(),
    category: text("category").notNull(),
    split: jsonb("split").$type<{ category: string; won: number }[]>().notNull().default([]),
    supplyWon: integer("supply_won").notNull(),
    vatWon: integer("vat_won").notNull(),
    amountWon: integer("amount_won").notNull(),
    /** 채무가 생긴 날(입고일, 세금계산서가 먼저면 그 날) */
    accruedOn: text("accrued_on").notNull(),
    /** 결제 조건으로 계산한 지급 기한(은행 쉬는 날이면 바로 앞 영업일) */
    dueOn: text("due_on").notNull(),
    payTerm: text("pay_term").notNull(),
    invoiceNo: text("invoice_no"),
    settleExpenseId: uuid("settle_expense_id").references(() => expense.id),
    /** 대조해 확인한 매입처 청구서(대표 2026-12-04 "청구서 증빙 첨부, 대조 확인 후 결의") */
    apBillId: uuid("ap_bill_id").references(() => apBill.id),
    createdAt: createdAt(),
  },
  (t) => [index("payable_supplier_idx").on(t.supplierId), index("payable_source_idx").on(t.sourceId), index("payable_settle_idx").on(t.settleExpenseId)],
);

/**
 * 매입처 청구서(대표 2026-12-04): 매입처가 보낸 청구서 증빙을 붙이고 우리 매입(채무) 합계와 대조해 확인한다.
 * 결제 조건이 월 결제(설정)인 채무는 확인된 청구서에 묶여야 지급 결의할 수 있다
 */
export const apBill = pgTable(
  "ap_bill",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => supplier.id),
    /** 업체가 붙인 청구서 번호(없으면 비움) */
    billNo: text("bill_no"),
    /** 청구일(업체 청구서에 적힌 날) */
    billedOn: text("billed_on").notNull(),
    /** 청구 기간(묶은 채무가 생긴 첫날~끝날) */
    periodFrom: text("period_from").notNull(),
    periodTo: text("period_to").notNull(),
    /** 업체 청구 금액 */
    amountWon: integer("amount_won").notNull(),
    /** 대조 때 우리 매입 합계 */
    ourWon: integer("our_won").notNull(),
    /** 금액이 다를 때 까닭 */
    diffNote: text("diff_note"),
    /** 매입할인(부가세 포함, 양수): 업체가 깎아 준 금액. 대조 때 음수 채무(sourceKind discount)로 함께 묶여 외상이 청구 금액과 같아진다(대표 2027-01-02) */
    discountWon: integer("discount_won").notNull().default(0),
    files: jsonb("files").$type<{ path: string; name: string; at: string; by: string }[]>().notNull().default([]),
    checkedBy: uuid("checked_by")
      .notNull()
      .references(() => appUser.id),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelNote: text("cancel_note"),
    createdAt: createdAt(),
  },
  (t) => [index("ap_bill_supplier_idx").on(t.supplierId)],
);

/**
 * 거래명세서(TS, 대표 2026-12-04): 업체 고객의 외상 출고를 업체·출고일마다 한 장으로 저절로 묶는다.
 * 금액은 묶인 정비명세서(repair_statement.trade_doc_id)에서 계산하고, 청구서가 발행되면 잠긴다
 */
export const tradeDoc = pgTable(
  "trade_doc",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** 출고일(YYYY-MM-DD, 서울) */
    tradeOn: text("trade_on").notNull(),
    /** 확정한 때(출고일이 지나면 저절로, 대표 2026-12-04). 확정하면 작업내용 글을 그대로 굳힌다 */
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    /** 확정 뒤 고친 횟수(번호 뒤 -1, -2). 고칠 때마다 까닭을 적는다 */
    rev: integer("rev").notNull().default(0),
    revNote: text("rev_note"),
    revisedAt: timestamp("revised_at", { withTimezone: true }),
    /** 업체에 준 날과 그때의 판(rev) */
    sentOn: text("sent_on"),
    sentRev: integer("sent_rev"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("trade_doc_no_uq").on(t.docNo), uniqueIndex("trade_doc_day_uq").on(t.customerId, t.tradeOn)],
);

/**
 * 업체 확인 링크(대표 2026-12-05 "업체 확인을 어디서 어떻게"→ 확인 링크): 거래명세서(trade)나 청구서(bill)를 업체 담당자가
 * 로그인 없이 링크로 열어 '확인' 또는 '이의(까닭)'를 누른다. 링크는 문자·알림톡으로 보내거나 직원이 카카오톡에 붙여 보낸다.
 * 토큰은 해시만 둔다. 거래명세서를 고치면(rev) 예전 확인은 그 판에만 맞다
 */
export const arConfirm = pgTable(
  "ar_confirm",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** trade 거래명세서 · bill 청구서 */
    kind: text("kind").notNull(),
    docId: uuid("doc_id").notNull(),
    /** 링크를 만들 때 거래명세서 판(rev). 청구서는 0 */
    docRev: integer("doc_rev").notNull().default(0),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** sms 문자·알림톡 · share 직원이 카카오톡 등으로 공유 */
    via: text("via").notNull().default("share"),
    sentOk: boolean("sent_ok"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    /** ok 확인 · dispute 이의 */
    answer: text("answer"),
    answerName: text("answer_name"),
    answerNote: text("answer_note"),
    answerIp: text("answer_ip"),
  },
  (t) => [uniqueIndex("ar_confirm_token_uq").on(t.tokenHash), index("ar_confirm_doc_idx").on(t.kind, t.docId)],
);

/**
 * 거래처 청구서(BL). 업체 고객의 외상 출고(정비명세서)를 달마다 한 장으로 모아 청구한다.
 * 받을 날은 업체 결제 조건으로 계산하고, 입금은 수리 건별 입금 전표(payment.billId)로 나눠 적는다
 */
export const arBill = pgTable(
  "ar_bill",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** 청구하는 달(YYYY-MM, 출고일 기준) */
    ym: text("ym").notNull(),
    /** 청구 기간(대표 2026-12-04 기간별 자동 청구서). 예전에 손으로 만든 청구서는 비어 있음 */
    periodFrom: text("period_from"),
    periodTo: text("period_to"),
    issuedOn: text("issued_on").notNull(),
    dueOn: text("due_on").notNull(),
    payTerm: text("pay_term").notNull(),
    supplyWon: integer("supply_won").notNull(),
    vatWon: integer("vat_won").notNull(),
    totalWon: integer("total_won").notNull(),
    /** 월 합계 세금계산서(공급한 달 다음 달 10일까지 발급) */
    taxInvoiceNo: text("tax_invoice_no"),
    taxInvoiceOn: text("tax_invoice_on"),
    /** 업체에 청구서를 전달한 날(대표 2026-12-04 "매월 1일~5일까지 전달") */
    sentOn: text("sent_on"),
    note: text("note"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ar_bill_no_uq").on(t.docNo), index("ar_bill_customer_idx").on(t.customerId)],
);
