// 구매·자재·외주(STD-07): 협력업체 대장·평가 F-07-01, 발주서·입고 검수 F-07-02, 재고, 외주 의뢰 F-07-03
import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { appUser, createdAt, id } from "./platform";
import { assetColumns } from "./asset";
import { estimate, estimateLine, repairOrder } from "./repair";
import { chemical } from "./safety";
import { branch, branchId } from "./branch";

export type SupplierDocFile = { doc: string; path: string; name: string; at: string; by: string };

/**
 * 국세청 사업자 상태(휴·폐업 조회) 최근 결과. cd: 01 계속 · 02 휴업 · 03 폐업 · none 국세청에 없는 번호 · "" 아직 못 받음.
 * at 받은 때, since 이 상태가 처음 나온 때, ack* 휴·폐업을 회계·대표가 확인한 기록(상태가 바뀌면 풀림),
 * tryAt·tryMsg 마지막으로 못 받은 때와 이유(인증키 승인 전 등).
 */
export type SupplierNts = {
  cd: "" | "01" | "02" | "03" | "none";
  status: string;
  taxType: string;
  taxTypeCd: string;
  endDt: string;
  at: string;
  since: string;
  ackAt?: string;
  ackBy?: string;
  ackNote?: string;
  tryAt?: string;
  tryMsg?: string;
};

/**
 * 협력업체(F-07-01). status: candidate 후보(평가 전·평가 중) / proposed 등록 제안(대표 승인 대기) / registered 등록 /
 * rejected 등록 안 함 / stopped 거래 중지
 */
export const supplier = pgTable(
  "supplier",
  {
    id: id(),
    name: text("name").notNull(),
    bizNo: text("biz_no"),
    /** parts 부품 · paint 도료 · consumable 소모품 · outsource 외주 가공 · waste 폐기물 위탁 */
    kinds: jsonb("kinds").$type<string[]>().notNull().default([]),
    items: text("items"),
    contactName: text("contact_name"),
    phone: text("phone"),
    email: text("email"),
    leadDays: integer("lead_days"),
    returnTerms: text("return_terms"),
    /** 확인한 서류(사업자등록·단가표·TDS·MSDS·인허가·보험) */
    docs: jsonb("docs").$type<string[]>().notNull().default([]),
    /** 올린 서류 파일(그림·PDF). 통장 사본(bankbook)은 계좌 권한자만 열어 봄 */
    docFiles: jsonb("doc_files").$type<SupplierDocFile[]>().notNull().default([]),
    note: text("note"),
    status: text("status").notNull().default("candidate"),
    /** 최근 평가 점수 */
    score: integer("score"),
    /** 긴급 1회 사용(미등록 업체): 쓴 날과 등록 평가를 마쳐야 하는 날 */
    emergencyOn: text("emergency_on"),
    emergencyDue: text("emergency_due"),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    stopReason: text("stop_reason"),
    /**
     * 대금 입금 계좌. 계좌번호는 민감 키로 암호화(bankAccountEnc), 화면·감사 기록에는 가린 번호(bankAccountMasked)만.
     * 바꾸면 확인(bankVerified*)이 풀리고, 계좌 권한자가 업체에 전화로 확인해야 지급에 씁니다(계좌 바꿔치기 사기 방지).
     */
    bankName: text("bank_name"),
    bankAccountEnc: text("bank_account_enc"),
    bankAccountMasked: text("bank_account_masked"),
    bankHolder: text("bank_holder"),
    bankChangedBy: uuid("bank_changed_by").references(() => appUser.id),
    bankChangedAt: timestamp("bank_changed_at", { withTimezone: true }),
    bankVerifiedBy: uuid("bank_verified_by").references(() => appUser.id),
    bankVerifiedAt: timestamp("bank_verified_at", { withTimezone: true }),
    bankVerifyNote: text("bank_verify_note"),
    /** 결제 조건: now 즉시 · month_end 당월 말 · next_end 익월 말 · next_day 익월 payDay일. 발주서가 불러온다 */
    payTerm: text("pay_term").notNull().default("next_end"),
    payDay: integer("pay_day"),
    /** 국세청 휴·폐업 조회 결과(매달 1일 자동, 등록·번호 바꿀 때, 상세 화면 단추) */
    nts: jsonb("nts").$type<SupplierNts>(),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("supplier_status_idx").on(t.status)],
);

/** 평가(등록 평가·정기 평가). scores: 품질·납기·가격·서류·안전환경 점수, stats: 앱 실적(납기 준수율·불량 입고·클레임) */
export const supplierEval = pgTable(
  "supplier_eval",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => supplier.id),
    /** initial 등록 평가 / annual 정기 평가 */
    kind: text("kind").notNull(),
    year: integer("year").notNull(),
    scores: jsonb("scores").$type<Record<string, number>>().notNull(),
    total: integer("total").notNull(),
    stats: jsonb("stats").$type<Record<string, number | null>>().notNull().default({}),
    note: text("note"),
    evaluatedBy: uuid("evaluated_by")
      .notNull()
      .references(() => appUser.id),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
    /** 대표 확정(정기 평가) */
    confirmedBy: uuid("confirmed_by").references(() => appUser.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    /** ok 유지 / improve 개선 요청 / stop 거래 중지 */
    outcome: text("outcome"),
  },
  (t) => [index("supplier_eval_sup_idx").on(t.supplierId)],
);

/**
 * 발주서(F-07-02). kind: repair 수리 건 부품(견적에서 자동) / stock 도료·소모품(재고)
 * status: draft 작성 / review 승인 대기 / approved 승인(발주서 보낼 수 있음) / sent 보냄 / partial 일부 입고 / received 입고 끝 / cancelled 취소
 */
export const purchaseOrder = pgTable(
  "purchase_order",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    kind: text("kind").notNull(),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    repairOrderId: uuid("repair_order_id").references(() => repairOrder.id),
    estimateId: uuid("estimate_id").references(() => estimate.id),
    status: text("status").notNull().default("draft"),
    /** 공급가 합계와 부가세 포함 금액(전결은 부가세 포함으로 본다) */
    supplyWon: integer("supply_won").notNull().default(0),
    totalWon: integer("total_won").notNull().default(0),
    /** 요청 납기와 업체가 회신한 납기 */
    dueOn: text("due_on"),
    replyDueOn: text("reply_due_on"),
    /** 결제 조건(업체 값을 불러오고 건마다 바꿀 수 있음). 비어 있으면 업체 값 */
    payTerm: text("pay_term"),
    payDay: integer("pay_day"),
    note: text("note"),
    approverRole: text("approver_role"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    returnNote: text("return_note"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => appUser.id),
    /** phone 전화 · message 문자·메신저 · email 메일 · fax 팩스 · visit 방문 */
    sentVia: text("sent_via"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    /** 세금계산서·거래명세서 연결(STD-12) */
    invoiceNo: text("invoice_no"),
    invoiceOn: text("invoice_on"),
    invoiceBy: uuid("invoice_by").references(() => appUser.id),
    cancelReason: text("cancel_reason"),
    /** 이미 지출 결의로 낸 돈(거래보고로 넣은 지난 매입): 이 발주서로는 낼 돈(채무)을 만들지 않는다. 지출 결의 표와 서로 잇지 않으려 uuid 만 둔다 */
    paidByExpenseId: uuid("paid_by_expense_id"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("purchase_order_no_uq").on(t.docNo), index("purchase_order_status_idx").on(t.status), index("purchase_order_ro_idx").on(t.repairOrderId)],
);

/** 발주 줄: 품명·품번·규격·부품 코드·수량·단가, 들어온 수량·불합격 수량 */
export const purchaseLine = pgTable(
  "purchase_line",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrder.id),
    seq: integer("seq").notNull(),
    name: text("name").notNull(),
    partNo: text("part_no"),
    spec: text("spec"),
    /** 견적의 부품 코드(A·B·C·D·F). 견적과 달라지면 안 됨 */
    partCode: text("part_code"),
    qty: integer("qty").notNull().default(1),
    unitWon: integer("unit_won").notNull().default(0),
    estimateLineId: uuid("estimate_line_id").references(() => estimateLine.id),
    stockItemId: uuid("stock_item_id").references(() => stockItem.id),
    receivedQty: integer("received_qty").notNull().default(0),
    rejectedQty: integer("rejected_qty").notNull().default(0),
    note: text("note"),
    /** 도착(대표 2026-12-10): 작업자가 부품 칸 '끝'을 누른 때·사람. 입고 검수(수량·상태)는 사무실이 따로 */
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    arrivedBy: uuid("arrived_by"),
  },
  (t) => [index("purchase_line_order_idx").on(t.orderId)],
);

/** 입고 검수(F-07-02 검수란). 한 번 들어올 때마다 한 줄. lines: 줄마다 합격·불합격 수량과 로트·유효기간 */
export const purchaseReceipt = pgTable(
  "purchase_receipt",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrder.id),
    lines: jsonb("lines").$type<{ lineId: string; ok: number; bad: number; lot?: string | null; expiresOn?: string | null; location?: string | null }[]>().notNull(),
    /** 확인한 항목(품번·수량 대조, 외관, 포장, 유효기간·로트) */
    checks: jsonb("checks").$type<string[]>().notNull().default([]),
    badNote: text("bad_note"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    ncId: uuid("nc_id"),
    /** 불합격분 반품·교환 처리 */
    returnDoneAt: timestamp("return_done_at", { withTimezone: true }),
    returnNote: text("return_note"),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => appUser.id),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("purchase_receipt_order_idx").on(t.orderId)],
);

/**
 * 반품 전표(대표 2026-12-17 "반품 전표를 만들어야 되지 않나?"): 입고한 발주서의 물건을 업체에 돌려보낸다.
 * status: draft 작성 / review 승인 대기 / approved 승인 / sent 업체에 보냄 / done 업체 확인(끝) / cancelled 취소
 * lines: 발주 줄마다 돌려보낼 수량. bad = 검수 불합격분(돈·재고에 들어오지 않았으므로 보낼 때 돈·재고를 바꾸지 않음)
 * 보낼 때 합격분만큼 외상매입금을 줄이고(채무에 음수 줄), 차량 부품은 수리 건 원가에서, 재고 품목은 재고에서 뺀다.
 */
export type ReturnLine = { poLineId: string; name: string; partCode: string | null; qty: number; unitWon: number; bad: boolean; itemId: string | null };
export const purchaseReturn = pgTable(
  "purchase_return",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrder.id),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    repairOrderId: uuid("repair_order_id").references(() => repairOrder.id),
    status: text("status").notNull().default("draft"),
    reason: text("reason").notNull(),
    lines: jsonb("lines").$type<ReturnLine[]>().notNull(),
    /** 합격분(돈이 걸린 줄)의 공급가 합계와 부가세 포함 금액 */
    supplyWon: integer("supply_won").notNull().default(0),
    totalWon: integer("total_won").notNull().default(0),
    approverRole: text("approver_role"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** 승인자가 되돌린 이유 */
    backNote: text("back_note"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => appUser.id),
    /** 돌려보낸 방법: pickup 업체가 가져감 · deliver 갖다줌 · courier 택배 */
    sentVia: text("sent_via"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => appUser.id),
    /** 업체 반품 전표·마이너스 세금계산서 번호 */
    supplierRef: text("supplier_ref"),
    doneOn: text("done_on"),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("purchase_return_no_uq").on(t.docNo), index("purchase_return_order_idx").on(t.orderId), index("purchase_return_status_idx").on(t.status)],
);

/** 재고 품목(도료·소모품·상비 부품). qty 가 장부 수량, safetyQty 아래로 떨어지면 발주 알림 */
export const stockItem = pgTable(
  "stock_item",
  {
    id: id(),
    name: text("name").notNull(),
    /** paint 도료 · consumable 소모품 · part 상비 부품 */
    kind: text("kind").notNull(),
    spec: text("spec"),
    unit: text("unit").notNull().default("개"),
    location: text("location"),
    safetyQty: integer("safety_qty").notNull().default(0),
    qty: integer("qty").notNull().default(0),
    /** 최근 매입 단가(공급가). 발주 단가 불러오기·실사 기본값에 씀 */
    unitWon: integer("unit_won").notNull().default(0),
    /** 장부 재고 금액(이동평균법, 공급가). 평균 단가 = valueWon ÷ qty. 입출고 때 stock/cost.ts 가 맞춘다 */
    valueWon: integer("value_won").notNull().default(0),
    /** 유효기간 관리(도료·퍼티·경화제) */
    expiryTracked: boolean("expiry_tracked").notNull().default(false),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    /** 단가를 적은 방식: excluded 부가세 별도 · included 부가세 포함(공급가로 바꿔 unitWon 에 저장) · none 부가세 없음(면세·간이과세 업체). unitWon 은 늘 공급가 */
    vatMode: text("vat_mode").notNull().default("excluded"),
    /** 한 단위(캔·통)의 용량·중량. 예: 4 L, 1 kg. 조색 사용량 환산·화학물질 월 사용량에 씀 */
    packAmount: doublePrecision("pack_amount"),
    packUnit: text("pack_unit"),
    /** 지출 계정(money/rules EXP_CATEGORIES). 비우면 구분에서 정한다(도료→도료, 소모품→소모품, 상비 부품→부품) */
    expCategory: text("exp_category"),
    /** 화학물질 목록(F-09-02) 연결. MSDS 는 그쪽 한 곳에서 관리한다 */
    chemicalId: uuid("chemical_id").references(() => chemical.id),
    /** 관리 방식(rules TRACK_MODES): qty 수량 관리 · count 실사로 관리 · none 관리 안 함 */
    trackMode: text("track_mode").notNull().default("qty"),
    /**
     * 묶음 구매(박스로 사서 낱개로 씀): buyUnit 사는 단위(박스), buyQty 입수(1박스 = 40롤).
     * qty·safetyQty·valueWon 은 낱개(unit) 기준, unitWon 은 사는 단위 1개의 공급가. 낱개 원가 = unitWon ÷ buyQty
     */
    buyUnit: text("buy_unit"),
    buyQty: integer("buy_qty"),
    /** false = 사용 중지(목록·발주·사용에서 빠짐) */
    active: boolean("active").notNull().default(true),
    /** 소진 후 중지: 새 발주는 막고 남은 것은 쓴다. 0이 되면 사용 중지로 바뀜 */
    windDown: boolean("wind_down").notNull().default(false),
    /** 중지 사유: discontinued 단종 · replaced 대체품으로 바꿈 · unused 안 씀 · other 기타 */
    stopReason: text("stop_reason"),
    stopNote: text("stop_note"),
    replacedById: uuid("replaced_by_id").references((): AnyPgColumn => stockItem.id),
    stoppedBy: uuid("stopped_by").references(() => appUser.id),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    /** 부품번호(제조사 순정 번호를 기준으로). 업체 품번은 업체 단가표(supName)에 둔다. 찾기·같은 부품 알아보기에 쓴다 */
    partNo: text("part_no"),
    /** 부품 코드(car-part PART_SOURCES, 법정 부품 코드): maker A 신품 제작사(순정) · vendor A 신품 부품업체 · reman B 재제조품 · used C 중고품 · cert D 인증대체부품 · import F 수입부품 */
    source: text("source"),
    /** 적용 범위(car-part FIT_SCOPES): dedicated 전용(한 차종·세대) · shared 공용(여러 차종) · universal 범용(규격품) */
    fitScope: text("fit_scope"),
    /** 간편 등록(견적·자동 발주)으로 생겨 업체·사진 등을 채워야 하는 품목. 공장장이 품목 화면에서 저장하면 풀린다 */
    needsReview: boolean("needs_review").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("stock_item_kind_idx").on(t.kind), index("stock_item_part_no_idx").on(t.partNo)],
);

/**
 * 차량 부품이 맞는 차종(여러 줄). 모델·세대가 비면 그 제조사 전체, 연식이 비면 그 세대 전체.
 * position 은 손상 부위 이름(앞범퍼 등) — 견적 찾기에서 부위로 거른다
 */
export const stockItemFit = pgTable(
  "stock_item_fit",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    maker: text("maker"),
    model: text("model"),
    generation: text("generation"),
    yearFrom: integer("year_from"),
    yearTo: integer("year_to"),
    position: text("position"),
    /** 차종 표 짝(대표 2026-12-21 '진행'): 부분변경(fl)이 같으면 연식과 상관없이 맞음. 부분변경을 모르면 차종(세대)+연식. 둘 다 없으면 글자(제조사·모델·세대·연식)로 */
    modelId: uuid("model_id"),
    flId: uuid("fl_id"),
    createdAt: createdAt(),
  },
  (t) => [index("stock_item_fit_item_idx").on(t.itemId), index("stock_item_fit_model_idx").on(t.model), index("stock_item_fit_fl_idx").on(t.flId)],
);

/**
 * 품목 문서: 시험성적서·ICP 성적서·인증서 등. MSDS 는 화학물질 목록에서 관리하므로 여기 두지 않는다.
 * kind: coa 시험성적서 · icp ICP 성적서(유해물질) · cert 인증서 · other 기타. result: pass 적합 · fail 부적합 · null 해당 없음.
 * lot 이 있으면 그 로트에만 해당하는 성적서. active=false 는 새 판으로 바뀌었거나 뺀 문서(지우지 않고 남긴다)
 */
export const stockItemDoc = pgTable(
  "stock_item_doc",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    kind: text("kind").notNull(),
    title: text("title"),
    issuer: text("issuer"),
    issuedOn: text("issued_on"),
    expiresOn: text("expires_on"),
    result: text("result"),
    lot: text("lot"),
    path: text("path"),
    fileName: text("file_name"),
    note: text("note"),
    active: boolean("active").notNull().default(true),
    uploadedBy: uuid("uploaded_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index("stock_item_doc_item_idx").on(t.itemId)],
);

/** 유효기간이 있는 품목의 로트별 남은 수량(선입선출: 유효기간 빠른 것부터 뺀다) */
export const stockLot = pgTable(
  "stock_lot",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    lot: text("lot"),
    expiresOn: text("expires_on").notNull(),
    qty: integer("qty").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("stock_lot_item_idx").on(t.itemId)],
);

/** 재고 움직임. reason: receive 입고 / use 사용 / count 실사 조정(처음 등록 포함) / discard 폐기(유효기간 경과) */
export const stockMove = pgTable(
  "stock_move",
  {
    id: id(),
    branchId: branchId(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    qty: integer("qty").notNull(),
    reason: text("reason").notNull(),
    ref: text("ref"),
    repairOrderId: uuid("repair_order_id").references(() => repairOrder.id),
    lot: text("lot"),
    note: text("note"),
    /** 그때의 단가(입고=매입 공급가, 나머지=이동평균)와 금액(+들어옴, −나감). 과거 시점 재고 금액·매출원가·회전율의 근거 */
    unitWon: integer("unit_won"),
    amountWon: integer("amount_won"),
    by: uuid("by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("stock_move_item_idx").on(t.itemId, t.at)],
);

/** 재고 실사(월말 도료·고가 소모품, 분기 말 전체). lines: 품목별 장부·실물 수량 */
export const stockCount = pgTable("stock_count", {
  id: id(),
  branchId: branchId(),
  /** monthly 월말 / quarterly 분기 말 */
  kind: text("kind").notNull(),
  lines: jsonb("lines").$type<{ itemId: string; name: string; book: number; actual: number; unitWon: number }[]>().notNull(),
  bookWon: integer("book_won").notNull(),
  diffWon: integer("diff_won").notNull(),
  note: text("note"),
  ncId: uuid("nc_id"),
  countedBy: uuid("counted_by")
    .notNull()
    .references(() => appUser.id),
  countedAt: timestamp("counted_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 재고 이동 전표(본점·지점 3단계, 대표 결정 2026-11-19). 보낸 지점이 '보내기'를 하면 보낸 곳 재고에서 빠지고(이동 중),
 * 받는 지점이 '받음 확인'을 하면 받는 곳 재고에 들어간다. 금액은 보낼 때의 평균 단가. 회사 전체 재고(stock_item)는 바뀌지 않는다.
 * status: sent 이동 중 / received 받음 / cancelled 취소(보낸 곳으로 되돌림)
 */
export const stockTransfer = pgTable("stock_transfer", {
  id: id(),
  docNo: text("doc_no").notNull().unique(),
  fromBranchId: uuid("from_branch_id")
    .notNull()
    .references(() => branch.id),
  toBranchId: uuid("to_branch_id")
    .notNull()
    .references(() => branch.id),
  status: text("status").notNull().default("sent"),
  /** 받은 수량(got)은 받음 확인 때 적는다. 모자라면 차이를 받는 곳 실사 조정으로 남긴다 */
  lines: jsonb("lines").$type<{ itemId: string; name: string; unit: string; qty: number; unitWon: number; got?: number }[]>().notNull(),
  amountWon: integer("amount_won").notNull().default(0),
  note: text("note"),
  sentBy: uuid("sent_by")
    .notNull()
    .references(() => appUser.id),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  receivedBy: uuid("received_by").references(() => appUser.id),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  receivedNote: text("received_note"),
});

/**
 * 외주 의뢰(F-07-03). workType: frame 프레임 교정 · adas 첨단운전보조 보정 · glass 유리 · electric 전장 · wheel 휠 복원 · other
 * status: draft 작성 / review 승인 대기 / approved 승인 / requested 의뢰함 / out 차량 반출 / returned 결과 받음 / accepted 수용(끝) / cancelled 취소
 */
export const outsourceJob = pgTable(
  "outsource_job",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => supplier.id),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    workType: text("work_type").notNull(),
    scope: text("scope").notNull(),
    required: text("required").notNull(),
    dueOn: text("due_on").notNull(),
    amountWon: integer("amount_won").notNull().default(0),
    /** 차를 업체로 옮기는지(출장 작업이면 false) */
    moveOut: boolean("move_out").notNull().default(true),
    status: text("status").notNull().default("draft"),
    approverRole: text("approver_role"),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    returnNote: text("return_note"),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    /** 반출 전 고객 사전 알림(상담원) */
    customerNoticeAt: timestamp("customer_notice_at", { withTimezone: true }),
    customerNoticeBy: uuid("customer_notice_by").references(() => appUser.id),
    customerNoticeNote: text("customer_notice_note"),
    outAt: timestamp("out_at", { withTimezone: true }),
    outKm: integer("out_km"),
    inAt: timestamp("in_at", { withTimezone: true }),
    inKm: integer("in_km"),
    /** 결과(사진·보정 성적서) */
    resultNote: text("result_note"),
    resultPhotos: jsonb("result_photos").$type<string[]>().notNull().default([]),
    resultAt: timestamp("result_at", { withTimezone: true }),
    resultBy: uuid("result_by").references(() => appUser.id),
    /** 재작업 요청 횟수와 마지막 사유 */
    redoCount: integer("redo_count").notNull().default(0),
    redoNote: text("redo_note"),
    acceptedBy: uuid("accepted_by").references(() => appUser.id),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("outsource_job_no_uq").on(t.docNo), index("outsource_job_ro_idx").on(t.repairOrderId), index("outsource_job_status_idx").on(t.status)],
);

/**
 * 비품·자산(F-07-04). no: 관리 번호(FX-001). asset: 정책값(자산 비품 기준 금액) 이상이면 자산 비품
 * status: in_use 사용 중 / lost 분실 / broken 파손 / disposed 처분
 */
export const fixture = pgTable(
  "fixture",
  {
    id: id(),
    branchId: branchId(),
    no: text("no").notNull(),
    name: text("name").notNull(),
    /** tool 공구 · ppe 보호구 · it 전산(저장장치) · furniture 집기 · vehicle 차량·운반 · other */
    category: text("category").notNull(),
    spec: text("spec"),
    purchasedOn: text("purchased_on"),
    priceWon: integer("price_won").notNull().default(0),
    asset: boolean("asset").notNull().default(false),
    location: text("location"),
    holderId: uuid("holder_id").references(() => appUser.id),
    /** 개인 지급품 수령 확인(사용자) */
    receivedAt: timestamp("received_at", { withTimezone: true }),
    warrantyUntil: text("warranty_until"),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    /** 지출 결의(F-12-01) 번호·근거 */
    expenseRef: text("expense_ref"),
    labeledAt: timestamp("labeled_at", { withTimezone: true }),
    status: text("status").notNull().default("in_use"),
    note: text("note"),
    /** 처분: 방법(sell 매각 · scrap 폐기 · donate 기증)·근거·저장장치 자료 삭제 확인 */
    disposedOn: text("disposed_on"),
    disposeMethod: text("dispose_method"),
    disposeNote: text("dispose_note"),
    dataWiped: boolean("data_wiped"),
    /** 관리자(정). 사용자(holder)와 따로 — 공용 비품도 책임자가 있다 */
    managerId: uuid("manager_id").references(() => appUser.id),
    ...assetColumns(),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("fixture_no_uq").on(t.no), index("fixture_holder_idx").on(t.holderId)],
);

/** 비품 이력: register 등록 · move 위치·사용자 변경 · receive 수령 확인 · check 연 1회 실물 확인 · lost 분실 · broken 파손 · found 되찾음·수리 · dispose 처분 */
export const fixtureEvent = pgTable(
  "fixture_event",
  {
    id: id(),
    fixtureId: uuid("fixture_id")
      .notNull()
      .references(() => fixture.id),
    kind: text("kind").notNull(),
    detail: text("detail"),
    by: uuid("by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("fixture_event_fx_idx").on(t.fixtureId, t.at)],
);

/**
 * 업체별 단가표(품목 × 업체, 대표 요청 2026-11-20 "같은 품목이라도 거래처별 단가가 다를 수 있다").
 * unitWon 은 늘 공급가. supName·supUnit 은 그 업체 견적서에 적힌 품명·단위(다음 견적서를 저절로 맞추는 데 씀).
 * source: quote 견적서 · receive 입고 검수(발주 단가) · manual 품목 고치기·처음 등록
 */
export const supplierPrice = pgTable(
  "supplier_price",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => supplier.id),
    unitWon: integer("unit_won").notNull(),
    vatMode: text("vat_mode").notNull().default("excluded"),
    supName: text("sup_name"),
    supUnit: text("sup_unit"),
    /** 이 업체의 입수(1박스 = ?개). 업체마다 다를 수 있어 따로 둔다. 비면 품목 입수 */
    packQty: integer("pack_qty"),
    quotedOn: text("quoted_on"),
    validUntil: text("valid_until"),
    source: text("source").notNull(),
    ref: text("ref"),
    updatedBy: uuid("updated_by").references(() => appUser.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("supplier_price_item_sup_idx").on(t.itemId, t.supplierId), index("supplier_price_sup_idx").on(t.supplierId)],
);

/** 단가 변동 이력. 단가가 바뀔 때마다(처음 포함) 한 줄. beforeWon 이 null 이면 처음 들어온 단가 */
export const priceHistory = pgTable(
  "price_history",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => stockItem.id),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    beforeWon: integer("before_won"),
    afterWon: integer("after_won").notNull(),
    source: text("source").notNull(),
    ref: text("ref"),
    quoteId: uuid("quote_id"),
    by: uuid("by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_history_item_idx").on(t.itemId, t.at)],
);

export type QuoteLine = {
  /** 견적서 원문 */
  supName: string;
  spec: string | null;
  supUnit: string | null;
  qty: number;
  /** 견적서에 적힌 단가(부가세 방식은 견적서 전체 vatMode) */
  unitWon: number;
  amountWon: number | null;
  /** 판정: same 같은 품목(단가만 갱신) · similar 비슷한 품목(확인 필요) · new 새 품목 · dup 같은 견적서 안 중복(건너뜀) */
  match: "same" | "similar" | "new" | "dup";
  itemId: string | null;
  candidates: { id: string; name: string; spec: string | null; score: number }[];
  /** 새 품목일 때 추천값 */
  name: string;
  kind: string;
  unit: string;
  packAmount: number | null;
  packUnit: string | null;
  /** 묶음 입수(1 BOX = ?개)와 낱개 단위. 견적서·양식에서 읽거나 사람이 적음 */
  buyQty?: number | null;
  baseUnit?: string | null;
  /** 추천 관리 방식과 이유 */
  track?: string;
  trackReason?: string;
  note: string | null;
};

/**
 * 받은 견적서(단가표) 한 장. 엑셀·CSV 올리기나 붙여넣기로 읽어 draft 로 두고, 표에서 확인한 뒤 done(일괄 등록).
 * 사진 읽기(AI)는 나중에 붙인다(source: file · paste · photo)
 */
export const priceQuote = pgTable(
  "price_quote",
  {
    id: id(),
    docNo: text("doc_no").notNull().unique(),
    supplierId: uuid("supplier_id").references(() => supplier.id),
    /** 견적서에서 읽은 사업자번호·업체명(업체를 못 찾았을 때 새 업체 등록에 불러옴) */
    readBizNo: text("read_biz_no"),
    readName: text("read_name"),
    quotedOn: text("quoted_on").notNull(),
    validUntil: text("valid_until"),
    vatMode: text("vat_mode").notNull().default("excluded"),
    source: text("source").notNull(),
    fileName: text("file_name"),
    path: text("path"),
    lines: jsonb("lines").$type<QuoteLine[]>().notNull(),
    /** 견적서에 적힌 합계(공급가). 줄 합계와 다르면 경고 */
    readTotalWon: integer("read_total_won"),
    totalWon: integer("total_won").notNull().default(0),
    status: text("status").notNull().default("draft"),
    added: integer("added").notNull().default(0),
    updated: integer("updated").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (t) => [index("price_quote_sup_idx").on(t.supplierId)],
);
