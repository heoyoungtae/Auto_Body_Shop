// 수리 건(RO)과 입고 점검표(F-02-01, STD-02). 수리 건은 상담 일지에서만 만든다(고객·차량·보험·손상을 그대로 불러옴).
import { boolean, index, integer, jsonb, pgTable, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUser, createdAt, id } from "./platform";
import { consultation, customer, vehicle } from "./customer";

/** 수리 건 상태. intake=입고 점검 중, checked=점검·서명 끝(견적 대기). 견적·작업·출고 단계는 다음 개발에서 더한다 */
export const RO_STATUSES = ["intake", "checked", "estimating", "working", "inspecting", "ready", "delivered", "cancelled"] as const;

import { PHOTO_SLOTS, type BodyMark } from "@/modules/repair/rules";
import type { Rework } from "@/modules/repair/rework-rules";
import type { PartsOut } from "@/modules/repair/parts-out-rules";
import type { NoRepair } from "@/modules/repair/no-repair-rules";
import { branchId, workplaceId } from "./branch";
export { PHOTO_SLOTS, type BodyMark };

export const repairOrder = pgTable(
  "repair_order",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    formRev: text("form_rev").notNull().default("v0.2"),
    status: text("status", { enum: RO_STATUSES }).notNull().default("intake"),
    /** 고객에게 수리 완료(출고 대기) 안내를 보낸 때 */
    readyNoticeAt: timestamp("ready_notice_at", { withTimezone: true }),
    consultationId: uuid("consultation_id")
      .notNull()
      .references(() => consultation.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicle.id),
    /** 상담에서 불러온 보험 정보(견적·청구가 이어 쓴다) */
    insurance: text("insurance").notNull().default("self"),
    insurer: text("insurer"),
    claimNo: text("claim_no"),
    inAt: timestamp("in_at", { withTimezone: true }).notNull().defaultNow(),
    /** 탁송 입고(고객 없이 기사와 점검) */
    delivered: boolean("delivered_by_driver").notNull().default(false),
    driverName: text("driver_name"),
    // ── 입고 점검(F-02-01)
    mileage: integer("mileage"),
    fuelPct: integer("fuel_pct"),
    bodyNotes: jsonb("body_notes").$type<string[]>().notNull().default([]),
    warningLights: text("warning_lights"),
    marks: jsonb("marks").$type<BodyMark[]>().notNull().default([]),
    valuables: text("valuables"),
    valuablesNone: boolean("valuables_none").notNull().default(false),
    devices: jsonb("devices").$type<string[]>().notNull().default([]),
    keyCount: integer("key_count"),
    keyTag: text("key_tag"),
    /** 시트·핸들·바닥 커버 설치(STD-02 4절 8단계) */
    coversOn: boolean("covers_on").notNull().default(false),
    /** 세워 둔 곳(지정 구역) */
    parkSpot: text("park_spot"),
    intakeNote: text("intake_note"),
    // ── 고객 확인(서명)
    agreeChecked: boolean("agree_checked").notNull().default(false),
    agreeMove: boolean("agree_move").notNull().default(false),
    /** 간소화 '작업 지시서 자동'을 이 건에서는 하지 않음(공장장이 직접 만들고 배정) */
    manualWorkOrder: boolean("manual_work_order").notNull().default(false),
    signerName: text("signer_name"),
    signaturePath: text("signature_path"),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    advisorId: uuid("advisor_id").references(() => appUser.id),
    // ── 손상 진단(STD-02 5절): 기술자가 적고 공장장이 확인하면 견적으로
    diagnosedBy: uuid("diagnosed_by").references(() => appUser.id),
    diagnosedAt: timestamp("diagnosed_at", { withTimezone: true }),
    diagConfirmedBy: uuid("diag_confirmed_by").references(() => appUser.id),
    diagConfirmedAt: timestamp("diag_confirmed_at", { withTimezone: true }),
    /** 공장장 판단: 외주 진단 필요 여부·메모 */
    diagNote: text("diag_note"),
    /** 내 차 수첩에서 손님에게 보이지 않을 사진 경로(입고·검사 사진 중 직원이 뺀 것) */
    customerHiddenPhotos: jsonb("customer_hidden_photos").$type<string[]>().notNull().default([]),
    /** 보증 재작업(대표 2026-12-07 테크베이 재접수): 전부/일부 보증, 지난 수리 건, 재접수 까닭(누구·어떻게·내용), 흠 종류. 보통 수리 건은 비어 있다 */
    rework: jsonb("rework").$type<Rework>(),
    /** 부품대기 출고(대표 2026-12-07): 부품이 늦어 명세서 없이 먼저 내보냈다가 같은 수리 건으로 다시 받은 기록(방문마다 한 줄). 마지막 줄에 backAt이 없으면 지금 차가 밖에 있다 */
    partsOut: jsonb("parts_out").$type<PartsOut[]>().notNull().default([]),
    /** 수리 없이 출고(대표 2026-12-10 부품비 과다 등): 상태는 '취소'로 두고 화면에는 '수리 없이 출고'. 거래명세서·청구서에 올라가지 않는다 */
    noRepair: jsonb("no_repair").$type<NoRepair>(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("repair_order_no_uq").on(t.docNo), uniqueIndex("repair_order_consult_uq").on(t.consultationId), index("repair_order_status_idx").on(t.status), index("repair_order_vehicle_idx").on(t.vehicleId)],
);

export const roPhoto = pgTable(
  "ro_photo",
  {
    id: id(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    slot: text("slot", { enum: PHOTO_SLOTS }).notNull(),
    path: text("path").notNull(),
    width: integer("width"),
    height: integer("height"),
    bytes: integer("bytes").notNull(),
    note: text("note"),
    /** 진단 줄(손상 부위)에 붙인 근접 사진이면 그 줄. 입고 사진은 비어 있다 */
    damageId: uuid("damage_id"),
    /** 몇 번째 입고 때 찍었는지(부품대기 재입고면 2·3…, 대표 2026-12-07) */
    visit: integer("visit").notNull().default(1),
    takenBy: uuid("taken_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index("ro_photo_ro_idx").on(t.repairOrderId)],
);

/** 손상 진단 줄: 부위마다 크기·깊이·도장 손상 범위·꺾임, 도막 두께, 수리 방법(STD-02 5절) */
export const roDamage = pgTable(
  "ro_damage",
  {
    id: id(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    seq: integer("seq").notNull(),
    /** 차체 도면 부위 id(BODY_PARTS) */
    part: text("part").notNull(),
    /** 고른 면(전개도 right·top·left·front·rear)과 그 면의 3×3 칸(0~8). 비면 부위 전체 */
    view: text("view"),
    cells: jsonb("cells").$type<number[]>().notNull().default([]),
    /** 세부 부위(범퍼 커버·하단 스포일러 등, 직접 적은 것 포함) */
    subPart: text("sub_part"),
    kind: text("kind").notNull(),
    sizeCm: integer("size_cm"),
    depthMm: integer("depth_mm"),
    /** none·clear·base·primer·metal */
    paintLayer: text("paint_layer").notNull().default("none"),
    crease: boolean("crease").notNull().default(false),
    /** 찢어짐·플라스틱 파손 */
    broken: boolean("broken").notNull().default(false),
    /** 보강재·프레임 손상 의심, 도어·트렁크 간격 틀어짐 */
    structural: boolean("structural").notNull().default(false),
    /** 도막 두께(μm): 손상 패널·인접 패널 각 3곳 이상 */
    filmPanel: jsonb("film_panel").$type<number[]>().notNull().default([]),
    filmAdjacent: jsonb("film_adjacent").$type<number[]>().notNull().default([]),
    /** partial·paint(도장만)·replace·detach(탈부착)·outsource·none(수리 안 함). 덴트(pdr)·광택(polish)은 2026-11-22에 없앴다 */
    method: text("method").notNull(),
    /** 앱이 기준표로 제안한 방법(다르게 고르면 사유 필요) */
    suggested: text("suggested").notNull(),
    methodReason: text("method_reason"),
    calibrate: boolean("calibrate").notNull().default(false),
    /** 도장 범위: full=한판(판 전체), part=부분도색(판 단가의 절반, 대표 2026-12-01) */
    paintScope: text("paint_scope").notNull().default("full"),
    /** 안쪽(내판)도 도장(판 도장의 50%) */
    innerPanel: boolean("inner_panel").notNull().default(false),
    /** 탈부착도 함께(도장하며 떼었다 붙임, 유격 재조립 등) */
    withDetach: boolean("with_detach").notNull().default(false),
    /** 할 작업(탈부착·판금·replace·paint·spot, works.ts). 견적 줄이 기준이라 줄을 고치면 저절로 맞춘다(대표 2026-12-12). 비면 예전 method 로 읽는다 */
    works: jsonb("works").$type<string[]>(),
    note: text("note"),
    /** 이 진단 줄이 맡은 업체(테크베이) 요청 번호들(입고 전 확인의 줄 번호, '요3'). 비면 우리가 더한 작업('추') — 대표 2026-12-06 */
    reqNos: jsonb("req_nos").$type<number[]>().notNull().default([]),
    /** 판금 단계(설정 › 견적 기준 › 판금 단계의 basic·bumper·heavy·agree). 비면 부위로 한판(기본)·범퍼 복원. 견적 판금 줄에서 고른다(대표 2026-12-09) */
    sheetGrade: text("sheet_grade"),
    /** 협의 단계일 때 정한 판금 금액(원) */
    sheetWon: integer("sheet_won"),
    /** 입고 도면 O 표시에서 저절로 만든 줄. 다시 점검으로 도면을 고치면 서명 때 도면에 맞춰 고치거나 지운다 */
    fromIntake: boolean("from_intake").notNull().default(false),
    /** 사람이 진단 칸에서 이 줄을 저장한 때. 비면 앱이 요청 글·도면으로 채운 줄('진단 전'): 손상 종류·도장 손상·정도는 짐작이라 화면에 안 보인다(대표 2026-12-10) */
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ro_damage_ro_idx").on(t.repairOrderId)],
);

/** 견적서(F-03-02, 법정 서식 별지 제89호의3). 추가 견적은 같은 수리 건에 차수(rev)를 올려 새로 만든다 */
export const ESTIMATE_STATUSES = ["draft", "review", "approved", "sent", "accepted", "partial", "declined", "void"] as const;

export const estimate = pgTable(
  "estimate",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    rev: integer("rev").notNull().default(1),
    /** 견적구분: insurance=보험, general=일반 */
    kind: text("kind").notNull(),
    status: text("status", { enum: ESTIMATE_STATUSES }).notNull().default("draft"),
    paintGrade: text("paint_grade").notNull().default("solid"),
    /** 서식의 차량 칸을 낼 때의 값으로 고정(나중에 차량 기록이 바뀌어도 낸 견적은 그대로) */
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull().default({}),
    partsWon: integer("parts_won").notNull().default(0),
    laborWon: integer("labor_won").notNull().default(0),
    vatWon: integer("vat_won").notNull().default(0),
    totalWon: integer("total_won").notNull().default(0),
    dueDate: text("due_date"),
    issuedOn: text("issued_on"),
    validUntil: text("valid_until"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => appUser.id),
    reviewedBy: uuid("reviewed_by").references(() => appUser.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** 고객 승인 링크(문자·알림톡). 토큰은 해시만 둔다 */
    approvalTokenHash: text("approval_token_hash"),
    approvalSentAt: timestamp("approval_sent_at", { withTimezone: true }),
    approvalSentOk: boolean("approval_sent_ok"),
    /** 고객(보험사) 승인 기록(STD-03 5절): 언제·누가·어떤 방법(link 링크, store 매장 서명, insurer 보험사 회신)·본인 확인 */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalMethod: text("approval_method"),
    approverName: text("approver_name"),
    approvalRef: text("approval_ref"),
    approvalSignature: text("approval_signature"),
    approvalRecordedBy: uuid("approval_recorded_by").references(() => appUser.id),
    /** 이 견적을 계산한 단가(대표 결정 2026-12-01): '기본 공임 기준표', '보험사 ○○ 계약 공임', '업체 단가표: 테크베이' 등 */
    rateLabel: text("rate_label"),
    /** 업체 단가표로 계산했으면 그 업체와 기준일(입고일). 단가표를 바꿔도 이 견적은 이 날짜 단가로 계산한다(소급 없음) */
    rateCustomerId: uuid("rate_customer_id").references(() => customer.id),
    rateOn: text("rate_on"),
    /** 국산(dom)·수입(imp). 업체 단가표가 국산·수입으로 나뉠 때 쓴다(처음 값은 제조사로) */
    origin: text("origin"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("estimate_no_uq").on(t.docNo), index("estimate_ro_idx").on(t.repairOrderId), index("estimate_approval_token_idx").on(t.approvalTokenHash)],
);

/** 견적 항목. 부품이면 코드(A 신품·B 재제조·C 중고·D 인증대체·F 수입)·수량·단가, 공임이면 표준 시간과 금액 */
export const estimateLine = pgTable(
  "estimate_line",
  {
    id: id(),
    estimateId: uuid("estimate_id")
      .notNull()
      .references(() => estimate.id),
    seq: integer("seq").notNull(),
    payer: text("payer").notNull().default("general"),
    category: text("category").notNull(),
    damageId: uuid("damage_id"),
    laborCode: text("labor_code"),
    name: text("name").notNull(),
    partCode: text("part_code"),
    partNo: text("part_no"),
    qty: integer("qty").notNull().default(1),
    unitWon: integer("unit_won").notNull().default(0),
    laborMinutes: integer("labor_minutes").notNull().default(0),
    laborWon: integer("labor_won").notNull().default(0),
    /** 고객(보험사) 승인: null=아직, true=승인, false=승인 안 함 */
    approved: boolean("approved"),
    note: text("note"),
    /** 견적을 고쳐 새 차수로 베낀 줄이면 처음 줄(맨 앞 차수)의 id. 발주·작업 지시서를 새 차수에 이어 붙일 때 쓴다 */
    fromLineId: uuid("from_line_id"),
    /** 부품 줄의 등록 품목(stock_item). 원칙(대표 2026-12-01): 등록되지 않은 부품은 쓰지 않는다. 발주 줄이 이 품목을 이어받는다 */
    stockItemId: uuid("stock_item_id"),
    /** 같은 부위 번호 안 작업항목 번호(②-1의 1, 번호 없는 줄은 기-1). 고객에게 보내기 전에는 줄 차례대로 다시 매기고, 보낸 뒤에는 그대로 둔다(대표 2026-12-06) */
    subNo: integer("sub_no"),
    /** 보증 재작업 줄(대표 2026-12-07): 받지 않는 원래 금액(공임 줄=공임, 부품 줄=단가). 값이 있으면 이 줄 금액은 0원이다 */
    warrantyWon: integer("warranty_won"),
    /** 부품 줄: 주문할 업체(대표 2026-12-08: 거래처가 그때그때 달라 견적에서 고른다). 비우면 자동 발주서가 '업체 고를 발주서'로 가 공장장이 고른다 */
    supplierId: uuid("supplier_id"),
  },
  (t) => [index("estimate_line_est_idx").on(t.estimateId)],
);

/** 작업 지시서(F-04-01, STD-04). 승인한 견적 줄만으로 만든다 */
/** cancelled = 수리 없이 출고로 닫은 지시서(대표 2026-12-10). 작업 보드·관제 따라가기에서 빠진다 */
export const WO_STATUSES = ["planned", "working", "done", "cancelled"] as const;

export const workOrder = pgTable(
  "work_order",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    estimateId: uuid("estimate_id")
      .notNull()
      .references(() => estimate.id),
    status: text("status", { enum: WO_STATUSES }).notNull().default("planned"),
    /** 공정 방식(대표 2026-12-05): parts=파츠×작업(관제와 같음), steps=예전 12공정·3묶음(백업 방식) */
    mode: text("mode").notNull().default("steps"),
    /** 출고 약속일(견적의 출고 예정일에서 불러옴) */
    dueDate: text("due_date"),
    /** 제조사 수리 매뉴얼·도료 TDS 특이사항(용접 방식, 교환 불가 부품, 건조 조건) */
    note: text("note"),
    createdBy: uuid("created_by").references(() => appUser.id),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("work_order_no_uq").on(t.docNo), index("work_order_ro_idx").on(t.repairOrderId)],
);

/** 관제 값으로 바꾸기 전 우리 앱 공정 값(되돌리기·비교용) */
export type AppRecord = { assignee: string | null; startedAt: string | null; startedBy: string | null; endedAt: string | null; endedBy: string | null; actualMinutes: number | null; note: string | null; at: string };

/** 공정 한 줄: 담당·예정일·표준 시간, 시작·끝, 자주 검사, 사진, 공정별 기록(배합·건조 조건·용접 방식) */
export const workStep = pgTable(
  "work_step",
  {
    id: id(),
    workplaceId: workplaceId(),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrder.id),
    seq: integer("seq").notNull(),
    process: text("process").notNull(),
    /** 파츠×작업 방식의 파츠(관제 파츠 이름: 앞범퍼·차체 …). null = 차 단위(외주·보정·재작업) 또는 예전 방식 */
    part: text("part"),
    lineIds: jsonb("line_ids").$type<string[]>().notNull().default([]),
    assignee: uuid("assignee").references(() => appUser.id),
    /** 담당의 역량이 단독 배정 기준 미만일 때 함께 지정하는 지도자(역량 3단계 이상) */
    mentor: uuid("mentor").references(() => appUser.id),
    planDate: text("plan_date"),
    stdMinutes: integer("std_minutes").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedBy: uuid("started_by").references(() => appUser.id),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => appUser.id),
    actualMinutes: integer("actual_minutes"),
    /** 작업 시간 초 단위(대표 2026-12-20 "반올림이 아니라 초단위까지 계산하라"). 분석·합계는 이 값, actualMinutes 는 화면용 반올림 분 */
    actualSeconds: integer("actual_seconds"),
    checks: jsonb("checks").$type<string[]>().notNull().default([]),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    detail: jsonb("detail").$type<Record<string, string>>().notNull().default({}),
    note: text("note"),
    /** 관제 값으로 바꾸기 전 우리 앱 값(담당·시작·끝·끝낸 사람·걸린 분). 우리 배정과 관제 실제를 비교하려고 남긴다(대표 2026-12-05) */
    appRecord: jsonb("app_record").$type<AppRecord>(),
    /** 관제가 출고 때 저절로 완료한 칸(작업자 미상, 작업 효율 평가에서 뺌) */
    rscAuto: boolean("rsc_auto").notNull().default(false),
    /** 우리 앱만 칸(대표 2026-12-14): 테크베이 차인데 관제에 없는 작업. 견적에 그 작업 이름 줄이 있어 남겼고, 관제로는 보내지 않는다 */
    rscLocal: boolean("rsc_local").notNull().default(false),
    /** 부품대기 출고 때 남은 공정(차가 밖에 있는 동안 관제 자동완료를 받지 않고 작업 보드에서 뺀다). 재입고 때 비운다 */
    waitParts: timestamp("wait_parts", { withTimezone: true }),
    /** 새 기준 소급 때 옛 공정 시간을 나눠 넣은 추정값(테크베이 차는 관제 실제 값이라 false) */
    estimated: boolean("estimated").notNull().default(false),
    /** 관제 작업 번호(assigned_task id). 한 번 짝지으면 이름 대신 이 번호로 따라간다(대표 2026-12-06) */
    rscTaskId: integer("rsc_task_id"),
    /** 통계·평가 구분(대표 2026-12-07·12-22): follow=차체 탈거·장착 자동(다른 파츠 칸으로 채움, 평가 뺌), common=차체 샌딩·조색/도장(공통, 판당 시간),
     *  rsc_only=견적에 탈부착 없는 관제 탈거·장착(관제만, 평가·미완 알림 뺌). null=보통 */
    stat: text("stat"),
    /** 공통 칸의 판 수(도장 작업항목 수, 판당 시간 = 걸린 분 ÷ 판 수) */
    panels: integer("panels"),
    /** 공장장이 '실제로 뗌'으로 확인(관제만 표시 끔) */
    statFixed: boolean("stat_fixed").notNull().default(false),
    /** 차체 탈거·장착 자동으로 바꾸는 날(대표 2026-12-22) 이미 사람이 누른 차체 칸: 자동으로 다시 채우지 않고 누른 그대로 둔다 */
    bodyManual: boolean("body_manual").notNull().default(false),
  },
  (t) => [index("work_step_wo_idx").on(t.workOrderId)],
);

/** 공정 방식을 바꿀 때(새 기준 소급) 옛 공정 줄 백업. '이전 방식으로 되돌리기'에서 다시 넣는다(대표 2026-12-05 "혹시 모를 백업") */
export const workStepBackup = pgTable(
  "work_step_backup",
  {
    id: id(),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrder.id),
    mode: text("mode").notNull(),
    rows: jsonb("rows").$type<Record<string, unknown>[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("work_step_backup_wo_uq").on(t.workOrderId)],
);

/** 최종 검사(F-05-01, STD-05). 회차마다 한 줄. 검사자는 주 작업자가 아니어야 한다 */
export const inspection = pgTable(
  "inspection",
  {
    id: id(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrder.id),
    round: integer("round").notNull().default(1),
    inspector: uuid("inspector")
      .notNull()
      .references(() => appUser.id),
    /** 검사 독립성 예외(인원 부족으로 작업자가 검사) 사유 */
    independenceNote: text("independence_note"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    passed: jsonb("passed").$type<string[]>().notNull().default([]),
    gapMm: integer("gap_mm_x10"),
    filmUm: jsonb("film_um").$type<number[]>().notNull().default([]),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    /** pass / fail, 판정 전에는 null */
    result: text("result"),
    fails: jsonb("fails").$type<{ key: string; why: string }[]>().notNull().default([]),
    failNote: text("fail_note"),
    judgedAt: timestamp("judged_at", { withTimezone: true }),
  },
  (t) => [index("inspection_ro_idx").on(t.repairOrderId)],
);

/** 점검·정비명세서(법정 서식 별지 제89호의2)와 인수 확인(F-05-02) */
export const repairStatement = pgTable(
  "repair_statement",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    estimateId: uuid("estimate_id")
      .notNull()
      .references(() => estimate.id),
    /** 발급 때 고정: 차량·사업자·일자·정비 내역(승인한 견적 줄)·보증 */
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull().default({}),
    partsWon: integer("parts_won").notNull().default(0),
    laborWon: integer("labor_won").notNull().default(0),
    vatWon: integer("vat_won").notNull().default(0),
    totalWon: integer("total_won").notNull().default(0),
    mileageOut: integer("mileage_out"),
    issuedOn: text("issued_on").notNull(),
    issuedBy: uuid("issued_by").references(() => appUser.id),
    // ── 인도·인수
    payMethod: text("pay_method"),
    notices: jsonb("notices").$type<string[]>().notNull().default([]),
    receiverName: text("receiver_name"),
    proxy: boolean("proxy").notNull().default(false),
    proxyNote: text("proxy_note"),
    signature: text("signature"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredBy: uuid("delivered_by").references(() => appUser.id),
    /** 외상 출고(payMethod=credit): 결제 조건으로 정한 받을 날. 청구서에 묶이면 청구서의 받을 날을 따른다 */
    creditDueOn: text("credit_due_on"),
    /** 묶인 거래처 청구서(ar_bill) */
    billId: uuid("bill_id"),
    /** 거래명세서 '정비 및 수리 작업내용'을 손으로 고친 글(줄마다 한 항목). 비우면 업체 주문 작업 요청 줄을 쓴다 */
    tradeWork: text("trade_work"),
    /** 일자별 거래명세서(trade_doc, TS). 외상 출고하면 그 업체·출고일 거래명세서에 저절로 들어간다(대표 2026-12-04) */
    tradeDocId: uuid("trade_doc_id"),
    /** 청구서에서 '빼기'(다음 기간으로 넘김): 이 날짜가 든 청구 기간에 모인다. 비우면 출고일 */
    billDeferOn: text("bill_defer_on"),
    billDeferNote: text("bill_defer_note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("repair_statement_no_uq").on(t.docNo), index("repair_statement_ro_idx").on(t.repairOrderId)],
);

/** 보험 청구 진행(STD-03 6절 → STD-12): info 접수 정보 → requested 손해사정 요청 → scoped 승인 범위 확인 → claimed 청구 → paid 입금 확인 */
export const CLAIM_STATUSES = ["info", "requested", "scoped", "claimed", "paid"] as const;

/** 보험사 목록(AOS 보험사설정 참고, 2026-11-23 대표 결정): 보험사·공제조합·렌터카. 보험사별 계약 단가·부품 할인율·보상 담당자 */
export const INSURER_KINDS = ["insurer", "mutual", "rental"] as const;
export type InsurerContact = { name: string; role?: string; phone?: string; email?: string };
export const insurer = pgTable(
  "insurer",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: INSURER_KINDS }).notNull().default("insurer"),
    /** 보험사와 정한 시간당 공임(원). 비우면 공임 기준표의 시간당 공임 */
    rateWon: integer("rate_won"),
    /** 부품 할인율(0.1% 단위 정수, 25 = 2.5%). 정산 때 부품 할인 금액 제안에 씀 */
    partsDiscountX10: integer("parts_discount_x10"),
    contacts: jsonb("contacts").$type<InsurerContact[]>().notNull().default([]),
    note: text("note"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insurer_name_uq").on(t.name)],
);

/** 보험사가 줄마다 인정한 금액(줄 id → 금액·사유). 빠진 줄은 전액 인정 */
export type LineAdjust = Record<string, { won: number; note?: string }>;
/** AOS 진행 기록(설정에서 'AOS 씀'을 켰을 때만 화면에 보임). 값은 기록한 때(ISO) */
export type ClaimAos = { estimateAt?: string; claimAt?: string; guaranteeAt?: string; closedAt?: string };

/** 보험 청구 기록. 한 수리 건에 청구처(보험사)가 여럿일 수 있다(쌍방 과실, seq 1·2…). 번호 CH-연월-순번. 금액은 모두 부가세 포함 원 */
export const insuranceClaim = pgTable(
  "insurance_claim",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    status: text("status", { enum: CLAIM_STATUSES }).notNull().default("info"),
    /** 청구처 순번(1부터). 쌍방 과실이면 2번째 보험사가 2 */
    seq: integer("seq").notNull().default(1),
    // ── 1. 접수 확인(입고 당일)
    insurer: text("insurer").notNull(),
    /** 보험사 목록에서 고른 보험사(손으로 적었으면 비어 있음) */
    insurerId: uuid("insurer_id").references(() => insurer.id),
    claimNo: text("claim_no").notNull(),
    /** own=자차, other=대물(상대 보험) */
    coverage: text("coverage").notNull(),
    /** 우리 고객의 과실 비율(%) */
    faultPct: integer("fault_pct"),
    /** 자기부담금(출고 때 고객에게 받음) */
    deductibleWon: integer("deductible_won").notNull().default(0),
    adjusterName: text("adjuster_name"),
    adjusterPhone: text("adjuster_phone"),
    // ── 2. 손해사정 요청(입고 후 1영업일)
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    requestedBy: uuid("requested_by").references(() => appUser.id),
    requestNote: text("request_note"),
    // ── 3. 승인 범위 확인
    adjustedWon: integer("adjusted_won"),
    /** 보험사가 인정하지 않은 금액 중 고객이 내기로 합의한 금액 */
    customerExtraWon: integer("customer_extra_won").notNull().default(0),
    scopeNote: text("scope_note"),
    /** 정산 공제(AOS 정산 화면): 감가상각(고객 부담)·부품 할인·잔존물(공업사 몫)·기타 공제 */
    depreciationWon: integer("depreciation_won").notNull().default(0),
    partsDiscountWon: integer("parts_discount_won").notNull().default(0),
    salvageWon: integer("salvage_won").notNull().default(0),
    otherDeductWon: integer("other_deduct_won").notNull().default(0),
    /** 기타 공제를 누가 메우나: customer 고객 · shop 공업사 */
    otherDeductPayer: text("other_deduct_payer").notNull().default("shop"),
    otherDeductNote: text("other_deduct_note"),
    /** 보험사가 줄마다 인정한 금액(인정 못 받은 줄만) */
    lineAdjust: jsonb("line_adjust").$type<LineAdjust>().notNull().default({}),
    /** 손해사정 결과에 대한 우리 입장: none 아직 · agreed 동의 · disputed 이의 제기 중 */
    dispute: text("dispute").notNull().default("none"),
    disputeNote: text("dispute_note"),
    disputedAt: timestamp("disputed_at", { withTimezone: true }),
    scopedAt: timestamp("scoped_at", { withTimezone: true }),
    scopedBy: uuid("scoped_by").references(() => appUser.id),
    // ── 5. 청구(출고 후 3영업일)
    claimedWon: integer("claimed_won"),
    docs: jsonb("docs").$type<string[]>().notNull().default([]),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimedBy: uuid("claimed_by").references(() => appUser.id),
    // ── 6. 입금 확인(회계)
    paidOn: text("paid_on"),
    paidWon: integer("paid_won"),
    cutWon: integer("cut_won"),
    cutReason: text("cut_reason"),
    paidBy: uuid("paid_by").references(() => appUser.id),
    /** 30일 미입금 독촉한 때 */
    dunnedAt: timestamp("dunned_at", { withTimezone: true }),
    dunNote: text("dun_note"),
    /** 미결(청구 뒤 아직 안 끝난 건) 결과: agreed 합의 · disagreed 미합의 */
    settle: text("settle"),
    aos: jsonb("aos").$type<ClaimAos>().notNull().default({}),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insurance_claim_no_uq").on(t.docNo), uniqueIndex("insurance_claim_ro_seq_uq").on(t.repairOrderId, t.seq), index("insurance_claim_ro_idx").on(t.repairOrderId), index("insurance_claim_status_idx").on(t.status)],
);

/** 보험 청구 연락 이력(AOS 미결관리 참고): 독촉·확인 요청 메모·보험사 답·합의·미합의·이의 제기 */
export const CLAIM_NOTE_KINDS = ["dun", "memo", "reply", "agreed", "disagreed", "dispute", "aos"] as const;
export const claimNote = pgTable(
  "claim_note",
  {
    id: id(),
    claimId: uuid("claim_id")
      .notNull()
      .references(() => insuranceClaim.id),
    kind: text("kind", { enum: CLAIM_NOTE_KINDS }).notNull(),
    note: text("note").notNull(),
    by: uuid("by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("claim_note_claim_idx").on(t.claimId)],
);

/**
 * 업체별 단가표(대표 결정 2026-12-01, 테크베이 별도 단가). 공임 기준표 항목 코드마다 국산·수입 고정 금액(원, 부가세 별도)을 시행일과 함께 쌓는다.
 * 같은 코드의 새 줄이 생겨도 지난 줄은 지우지 않는다(이력). valueWon 이 비면 '단가 없음'(견적에서 금액을 적음)으로 되돌린 것.
 * 업체 전용 항목·부분 도장 비율은 app_config 'partner_rates' 에 둔다.
 */
export const partnerRate = pgTable(
  "partner_rate",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** 공임 기준표 코드(PNT-door, RI-bumper …), 판금은 'SHT-부위:손상'(SHT-door:dent), 업체 전용 항목은 P-001 */
    code: text("code").notNull(),
    /** dom=국산, imp=수입 */
    origin: text("origin").notNull(),
    valueWon: integer("value_won"),
    effectiveFrom: text("effective_from").notNull(),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index("partner_rate_customer_idx").on(t.customerId, t.code)],
);

/**
 * 테크베이 관제 기록(읽기만, 대표 2026-12-05): 작업 시작·완료(누가)와 파츠 이동(어디서 어디로·누가).
 * 관제 차를 따라 우리 공정을 진행하고, 쌓인 기록은 통계·나중의 배정 근거로 쓴다. 관제 기록 번호로 겹치지 않게 넣는다
 */
export const rscLog = pgTable(
  "rsc_log",
  {
    id: id(),
    /** task=작업 기록(시작·완료), move=이동 */
    kind: text("kind").notNull(),
    rscId: integer("rsc_id").notNull(),
    rscVehicleId: integer("rsc_vehicle_id").notNull(),
    plate: text("plate").notNull(),
    repairOrderId: uuid("repair_order_id").references(() => repairOrder.id),
    partId: integer("part_id"),
    partName: text("part_name"),
    /** 관제 작업 번호(같은 작업의 시작·완료를 잇는다) */
    rscTaskId: integer("rsc_task_id"),
    task: text("task"),
    /** started·completed·moved */
    event: text("event").notNull(),
    worker: text("worker"),
    /** 출고 때 관제가 저절로 완료한 것(작업자 없음) */
    auto: boolean("auto").notNull().default(false),
    fromLoc: text("from_loc"),
    toLoc: text("to_loc"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("rsc_log_uq").on(t.kind, t.rscId), index("rsc_log_ro_idx").on(t.repairOrderId), index("rsc_log_at_idx").on(t.at)],
);

/**
 * 사진 한 장의 찍은 시각·공정(대표 2026-12-09 "결과보고서 사진으로 공정별 분류"). 사진은 저장 경로로 잇는다(ro_photo·work_step.photos·inspection.photos 어디든).
 * 저장할 때 숨은 정보(EXIF)를 지우므로 그 전에 찍은 시각만 읽어 여기에 남긴다. 줄이 있으면 '읽어 봄'(시각이 없던 사진도 다시 읽지 않음)
 */
export const photoMeta = pgTable(
  "photo_meta",
  {
    path: text("path").primaryKey(),
    /** 사진 속 찍은 시각(없으면 null) */
    takenAt: timestamp("taken_at", { withTimezone: true }),
    /** 우리 서버가 받은(또는 시각을 읽어 본) 때 */
    gotAt: timestamp("got_at", { withTimezone: true }).notNull().defaultNow(),
    /** techbay=상품화 앱 결과보고서, app=우리 앱에서 올림 */
    src: text("src").notNull(),
    /** 직원이 고친 공정(손상 전·탈거…완성). null 이면 찍은 시각으로 저절로 나눈다 */
    stage: text("stage"),
    stageBy: uuid("stage_by").references(() => appUser.id),
    stageAt: timestamp("stage_at", { withTimezone: true }),
    // ── 사진 정보·번호판 판독(대표 2026-12-13, 0128) ──
    /** 이 사진이 붙은 수리 건 */
    roId: uuid("ro_id"),
    /** 올린 사람(직원 번호, 상품화 앱에서 받은 것은 'sp') */
    upBy: text("up_by"),
    /** camera = 앱 카메라로 바로 찍음, gallery = 갤러리에서 고름 */
    how: text("how"),
    /** tablet = 작업장 태블릿, phone = 휴대폰 '내 작업', board = 사무실 작업 공정 */
    device: text("device"),
    /** 사진 지문(같은 사진을 두 차에 올렸나 보기) */
    dhash: text("dhash"),
    /** 읽은 번호판 숫자('' = 번호판 없음) */
    plate: text("plate"),
    plateRaw: text("plate_raw"),
    plateDet: real("plate_det"),
    plateOcr: real("plate_ocr"),
    /** 번호판 폭 ÷ 사진 폭 */
    plateW: real("plate_w"),
    /** 번호판을 읽어 본 때(null = 아직) */
    readAt: timestamp("read_at", { withTimezone: true }),
    readMs: integer("read_ms"),
    readErr: text("read_err"),
    /** 다른 차 사진 같음: 그 차 수리 건 */
    suspectRo: uuid("suspect_ro"),
    /** plate = 번호판이 그 차, burst = 같은 묶음에 그 차 번호판, dup = 같은 사진이 그 차에도 있음 */
    suspectWhy: text("suspect_why"),
    suspectAt: timestamp("suspect_at", { withTimezone: true }),
    /** '이 차가 맞음'을 누른 사람·때(다시 의심하지 않음) */
    okBy: uuid("ok_by"),
    okAt: timestamp("ok_at", { withTimezone: true }),
    /** 공장장에게 알린 때 */
    toldAt: timestamp("told_at", { withTimezone: true }),
  },
  (t) => [index("photo_meta_taken_idx").on(t.takenAt), index("photo_meta_ro_idx").on(t.roId), index("photo_meta_suspect_idx").on(t.suspectRo)],
);

/** 작업장 결과보고서 한 항목의 사진·동영상(찍는 대로 올라감, 대표 2026-12-10) */
export type WorkReportMedia = { path: string; kind: "photo" | "video"; at: string; by: string; takenAt?: string | null; /** 상품화 앱 파일 번호(우리가 보낸 뒤, 또는 그쪽에서 받아 온 것) */ spId?: string | number; /** sp = 상품화 앱에서 테크베이 쪽이 올려 받아 온 것(우리 앱에서 빼지 않음) */ src?: "sp"; /** 상품화 완료 뒤라 상품화 앱에 못 간 사진(그때 시각, 대표 2026-12-11 썸네일 위 '미전송') */ late?: string; /** 찍는 순간 이 차에서 하던 공정과 그 공정 칸(태블릿·휴대폰, 대표 2026-12-13) */ stage?: string; step?: string };
/** 작업장 결과보고서 한 항목(테크베이 = 요청 줄, 일반 고객 = 진단 부위). result = pending·fail·done·""(미입력) */
export type WorkReportItem = { key: string; no: number | null; type: string; content: string; result: string; memo: string; media: WorkReportMedia[]; by?: string; at?: string; /** 상품화 앱에 보낸 뒤 우리 앱에서 뺀 사진 번호(다음 보내기 때 그쪽에서도 뺌) */ spDrop?: (string | number)[]; /** 마지막으로 맞춘 상품화 앱 결과·특이사항(대표 2026-12-11: 그쪽에서 바뀌면 우리 값도 바꿈) */ spSeen?: { result: string; memo: string }; /** 원본(상품화 앱)의 지금 값 — 합칠 때만 쓰고 저장하지 않음 */ sp?: { result: string; memo: string }; /** 상품화 완료 뒤라 상품화 앱에 못 간 특이사항(우리가 적은 글 그대로, 대표 2026-12-11 못 간 부분만 취소줄) */ spLate?: { memo: string; at: string }; /** 견적 승인(입고) 뒤 상품화 앱에 새로 생긴 요청(요N+) — 원본에서 매번 다시 붙임 */ late?: boolean; /** 상품화 앱 쪽 사진·동영상 수 — 원본에서 매번 다시 붙임 */ spMedia?: number };

/**
 * 작업장 결과보고서(대표 2026-12-10, 작업장 태블릿·휴대폰): 상품화 앱 결과보고서와 같은 모양으로 우리 앱에 먼저 저장.
 * 수리 건마다 한 장. 사진은 더하기만(동시에 올려도 안 겹침), 결과·특이사항은 version 으로 동시 수정 보호.
 * spState: 상품화 앱 보내기(설정, 처음 끔) — queued·sent·failed, 비면 안 보냄
 */
export const workReport = pgTable(
  "work_report",
  {
    id: id(),
    repairOrderId: uuid("repair_order_id")
      .notNull()
      .references(() => repairOrder.id),
    items: jsonb("items").$type<WorkReportItem[]>().notNull().default([]),
    /** 교환/판금 부위 체크(상품화 앱 result_accident_repairs 모양, 대표 2026-12-14). 비면 아직 우리 앱에서 저장 안 함 */
    acc: jsonb("acc").$type<{ part: string; repair: "exchange" | "weld" }[]>(),
    /** 교환/판금을 마지막으로 상품화 앱과 맞춘 값(보냈거나 그쪽 값과 같았음). 그 뒤 그쪽이 바꾼 것은 덮지 않는다 */
    accSeen: jsonb("acc_seen").$type<{ part: string; repair: "exchange" | "weld" }[]>(),
    version: integer("version").notNull().default(1),
    spState: text("sp_state"),
    spNote: text("sp_note"),
    spAt: timestamp("sp_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => appUser.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("work_report_ro_uq").on(t.repairOrderId)],
);
