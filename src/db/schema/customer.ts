// 고객·차량·개인정보 동의·상담 일지 — 사내 표준서 STD-01(상담·예약), STD-13(개인정보), 양식 F-01-01·F-13-01, 설계서 7.2
import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUser, createdAt, id } from "./platform";
import { branchId } from "./branch";

/** 고객. 연락처는 암호화하고, 찾기는 HMAC(phoneHash)로 한다. 같은 번호는 한 고객으로 다시 쓴다 */
export const customer = pgTable(
  "customer",
  {
    id: id(),
    name: text("name").notNull(),
    phoneEnc: text("phone_enc"),
    phoneHash: text("phone_hash"),
    phoneMasked: text("phone_masked"),
    memo: text("memo"),
    /**
     * 고객 구분: person 개인 · business 업체(렌터카·중고차 상품화·법인 차량 등). 업체 고객은 사업자번호·결제 조건으로
     * 외상 출고하고 월말에 업체별 청구서 한 장으로 받는다(대표 결정 2026-11-17). 업체는 개인정보 동의 대상이 아니다
     */
    kind: text("kind").notNull().default("person"),
    bizNo: text("biz_no"),
    /** 업체 담당자 이름(연락처는 위 phone 칸이 업체 대표번호) */
    contactName: text("contact_name"),
    /** 세금계산서 받을 이메일 */
    taxEmail: text("tax_email"),
    /** 세금계산서 공급받는자 칸(대표 2026-12-05 홈택스 엑셀): 대표자 성명(필수)·사업장 주소·업태·종목 — 사업자등록증 그대로 */
    ceoName: text("ceo_name"),
    bizAddress: text("biz_address"),
    bizType: text("biz_type"),
    bizItem: text("biz_item"),
    /** 결제 조건(PAY_TERMS: now 출고 때 · month_end 당월 말 · next_end 익월 말 · next_day 익월 payDay일) */
    payTerm: text("pay_term"),
    payDay: integer("pay_day"),
    /** 외상 한도(원, 부가세 포함). 비우면 한도 없음. 넘으면 출고 때 경고·확인 */
    creditLimitWon: integer("credit_limit_won"),
    /** 세금계산서: monthly 월 합계(청구서 한 장) · each 건별(출고마다) */
    invoiceMode: text("invoice_mode").notNull().default("monthly"),
    /** 업체 쪽 주문 앱(우리가 접속해 주문 확인·진행 상태 등록): techbay 테크베이 · other 그 밖의 앱. 비우면 없음 */
    portal: text("portal"),
    portalUrl: text("portal_url"),
    /** 그쪽 앱 쓰는 요령(로그인 방법·상태 이름 등). 아이디·비밀번호는 적지 않는다 */
    portalNote: text("portal_note"),
    /** 거래명세서(업체가 정한 양식, 테크베이 2026-12-02) 머리 칸: 업체명(그쪽에 등록된 우리 이름)·수신·구분. 비우면 자동(테크베이 연결 이름·업체 이름) */
    tradeFrom: text("trade_from"),
    tradeTo: text("trade_to"),
    tradeKind: text("trade_kind"),
    /** 청구 기간(대표 2026-12-04): 비우면 설정 › 거래처 청구 기준의 기본값. month_end · month_day:N · half · week:W(0 일~6 토) · each */
    billPeriod: text("bill_period"),
    /** 거래명세서 양식: app 우리 앱 양식 · techbay 테크베이 요구 양식. 비우면 기본값 */
    tradeForm: text("trade_form"),
    /** 수납 단위(빈 값 = 설정 기본값): bill 청구서별 · ro 수리 건별도 받음(대표 2026-12-04 "테크베이는 청구서별 수납") */
    payBy: text("pay_by"),
    /** 업체 확인(대표 2026-12-05 확인 링크): trade 거래명세서마다 · bill 청구서마다 · off 받지 않음. 비우면 기본값 */
    confirmBy: text("confirm_by"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** 보관 기간이 지나 이름·연락처를 지운 날(설계서 9.2). 지운 뒤에도 업무 기록은 남는다 */
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    /** 내 차 수첩: 처음 문자 인증으로 들어온 때와 마지막으로 연 때 */
    carbookAt: timestamp("carbook_at", { withTimezone: true }),
    carbookSeenAt: timestamp("carbook_seen_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("customer_phone_uq").on(t.phoneHash), index("customer_name_idx").on(t.name)],
);

/**
 * 차량 색상 코드 표(대표 2026-12-18 "차량에 저장되는 컬러코드를 따로 테이블을 만들고 차량에는 그 코드를 불러와 저장").
 * 한 줄 = 제조사 + 색상 코드 하나. 같은 코드를 여러 차종이 함께 쓴다(vehicle_color_model).
 * 관제에서 받은 도장 정보(색 이름·코트·광·색 종류·색 계열)도 이 줄에 함께 둔다. 코드를 모르는 차의 색은 code 없이 그 차 전용 줄로 둔다.
 */
export const vehicleColor = pgTable(
  "vehicle_color",
  {
    id: id(),
    /** 제조사(차량 칸 제조사와 같은 글). 모르면 비움 */
    maker: text("maker"),
    /** 색상 코드(대문자, 예: SWP). 비면 코드 모르는 차 한 대의 색 */
    code: text("code"),
    /** 색상 이름(예: 스노우 화이트 펄) */
    name: text("name"),
    /** 색 값(예: #BCBAB9). 두 톤이면 여럿. 색상 코드 옆 원·차 그림 칠에 쓴다 */
    hex: jsonb("hex").$type<string[]>(),
    /** 도장 코트 수 1·2·3 */
    coat: integer("coat"),
    /** 광: glossy 유광 · matte 무광 */
    gloss: text("gloss"),
    /** 색 종류: solid 솔리드 · metal 메탈·펄 */
    kind: text("kind"),
    /** 색 계열(관제 color_family: white·black·graphite·silver·other …) */
    family: text("family"),
    /** 관제에서 받은 도장 정보 원래 값({color, color_code, coat_type, gloss_type, color_type, color_family})과 받은 때 */
    rscRaw: jsonb("rsc_raw").$type<Record<string, unknown>>(),
    rscAt: timestamp("rsc_at", { withTimezone: true }),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("vehicle_color_code_idx").on(t.code)],
);

/** 이 색상 코드를 쓰는 차종(한 코드 = 여러 차종). 차를 이 색에 이을 때 그 차종이 저절로 더해진다 */
export const vehicleColorModel = pgTable(
  "vehicle_color_model",
  {
    colorId: uuid("color_id")
      .notNull()
      .references(() => vehicleColor.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
  },
  (t) => [uniqueIndex("vehicle_color_model_uq").on(t.colorId, t.model), index("vehicle_color_model_idx").on(t.model)],
);

/**
 * 차종 표(대표 2026-12-20 "진행", "모두 확인하여 처음부터 제대로"): 제조사 → 차종(세대) → 부분변경 세 단계.
 * 제조사: 이름·다른 이름(상품화 '쉐보레(GM대우)' 등)·국산/수입·차대번호 앞자리(WMI).
 */
export const vehicleMaker = pgTable(
  "vehicle_maker",
  {
    id: id(),
    name: text("name").notNull(),
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    /** 국산·수입(dom·imp). 차종에 따로 적지 않으면 이 값 */
    origin: text("origin"),
    /** 차대번호 앞자리(제작사 식별 부호, 예: KNA) */
    wmi: jsonb("wmi").$type<string[]>().notNull().default([]),
    inactive: boolean("inactive").notNull().default(false),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("vehicle_maker_name_uq").on(t.name)],
);

/** 차종(세대): 제조사 + 차종 + 세대 한 줄. 세대를 나누지 않는 차종은 세대 없이 한 줄. 차형·국산/수입(비면 제조사 값)은 여기서 정한다 */
export const vehicleModel = pgTable(
  "vehicle_model",
  {
    id: id(),
    makerId: uuid("maker_id")
      .notNull()
      .references(() => vehicleMaker.id),
    /** 표준 차종 이름(예: 쏘렌토) */
    name: text("name").notNull(),
    /** 세대 코드(예: UM) */
    gen: text("gen"),
    genName: text("gen_name"),
    yearFrom: integer("year_from"),
    yearTo: integer("year_to"),
    /** 차형(body-map BODY_TYPES) */
    bodyType: text("body_type"),
    /** 국산·수입. 비면 제조사 값 */
    origin: text("origin"),
    /** 다른 이름(예: XM3 = 아르카나) */
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    /** 쓰지 않음: 짝짓기·고르기에서 뺀다(이미 이어진 차는 그대로) */
    inactive: boolean("inactive").notNull().default(false),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("vehicle_model_maker_idx").on(t.makerId)],
);

/** 부분변경: 차종(세대) 아래 판매 이름·기간·동력(hev·ev, 비면 일반). 동력이 다르면 줄을 나눈다(부품이 다를 수 있음). 부품은 이 단위로 맞춘다 */
export const vehicleModelFl = pgTable(
  "vehicle_model_fl",
  {
    id: id(),
    modelId: uuid("model_id")
      .notNull()
      .references(() => vehicleModel.id),
    /** 판매 이름(예: 더 뉴 쏘렌토) */
    name: text("name").notNull(),
    yearFrom: integer("year_from"),
    yearTo: integer("year_to"),
    power: text("power"),
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("vehicle_model_fl_uq").on(t.modelId, t.name)],
);

/** 차량. 차량번호는 띄어쓰기를 뺀 값으로 저장하고 한 대는 한 줄이다(소유자가 바뀌면 고객을 바꾼다) */
export const vehicle = pgTable(
  "vehicle",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    plateNo: text("plate_no").notNull(),
    /** 차대번호(VIN 17자리). 제조사·연식을 여기서 읽는다 */
    vin: text("vin"),
    maker: text("maker"),
    model: text("model"),
    year: integer("year"),
    /** 세대 코드(예: CN7). src/modules/customer/generations.ts 목록 */
    generation: text("generation"),
    /** 트림(세부 모델). 고정 목록 없이 이 공업사 기록에서 추천 */
    trim: text("trim"),
    /** 차량 색상(색상 코드 표 vehicle_color 한 줄을 불러와 씀, 대표 2026-12-18). 색 이름·색 값·코트·광·색 종류·색 계열은 그 표에 한 번만 둔다 */
    colorId: uuid("color_id").references(() => vehicleColor.id),
    /** 차종(세대)·부분변경(대표 2026-12-20). 비면 아직 짝짓지 못한 차(설정 › 차종 '짝 확인') */
    modelId: uuid("model_id").references(() => vehicleModel.id),
    flId: uuid("fl_id").references(() => vehicleModelFl.id),
    /** 사람이 '짝 확인'에서 고른 짝이면 true: 앱이 다시 맞추지 않는다. 앱이 지은 짝(false)은 10분마다 최신 규칙·값으로 다시 맞춘다 */
    modelPick: boolean("model_pick").notNull().default(false),
    /** 이은 차종 줄의 차형·국산수입(차종 표 값을 옮겨 둔 것, 10분마다·짝지을 때 맞춤). 차량 칸(bodyType·origin)을 비워 두면 이 값을 쓴다(2단계, 대표 2026-12-21 '진행') */
    modelBody: text("model_body"),
    modelOrigin: text("model_origin"),
    /** 상품화 앱이 보낸 차 이름(판매 기간 포함, 예: 기아 더 뉴 쏘렌토 (17년~20년)) */
    srcName: text("src_name"),
    /** 국산·수입(dom·imp). 비우면 제조사로 짐작(partner-rate-rules originOf) */
    origin: text("origin"),
    /** 수리 사양: 레이더·센서·카메라·램프·선루프 등(VEHICLE_OPTIONS 키). 3코트·무광은 색상 표 코트·광으로만 */
    options: jsonb("options").$type<string[]>().notNull().default([]),
    /** 입고 점검에서 수리 사양을 한 번 확인한 때(대표 2026-12-21 3단계). 비어 있으면 다음 입고 점검에서 묻는다(테크베이 차는 묻지 않음) */
    optionsCheckedAt: timestamp("options_checked_at", { withTimezone: true }),
    /** 차형(세단·해치백·SUV·승합·픽업·화물, body-map BODY_TYPES). 비우면 차종 이름으로 짐작 */
    bodyType: text("body_type"),
    /** 마지막으로 안 주행거리(km)와 그날. 상담 때는 고객 말, 입고 때는 계기판 확인 값 */
    mileage: integer("mileage"),
    mileageOn: date("mileage_on"),
    /** 자동차등록증의 최초 등록일(법정 견적서·정비명세서의 등록년월일 칸). 처음 견적 때 한 번 받는다 */
    registeredOn: date("registered_on"),
    /** 연료(가솔린·디젤·LPG·하이브리드·전기 등). 상품화 앱 차량 정보에서 채움(대표 2026-12-15) */
    fuel: text("fuel"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("vehicle_plate_uq").on(t.plateNo), index("vehicle_customer_idx").on(t.customerId), uniqueIndex("vehicle_vin_uq").on(t.vin).where(sql`${t.vin} is not null`), index("vehicle_color_id_idx").on(t.colorId), index("vehicle_model_id_idx").on(t.modelId)],
);

export const CONSENT_METHODS = ["phone", "visit", "online"] as const;

/** 개인정보 수집·이용 동의(F-13-01). 받을 때마다 한 줄. 지금 상태는 가장 최근 줄이다 */
export const consent = pgTable(
  "consent",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** 동의서 문구 판(바뀌면 다시 받는다) */
    version: text("version").notNull(),
    required: boolean("required").notNull(),
    photo: boolean("photo").notNull().default(false),
    marketing: boolean("marketing").notNull().default(false),
    method: text("method", { enum: CONSENT_METHODS }).notNull(),
    /** 철회면 true. 필수 동의 철회는 더 연락하지 않는다는 뜻 */
    withdrawal: boolean("withdrawal").notNull().default(false),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => appUser.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("consent_customer_idx").on(t.customerId, t.at)],
);

export const CONSULT_CHANNELS = ["phone", "visit", "message", "online", "insurer", "partner"] as const;
export const CONSULT_RESULTS = ["open", "reserved", "recontact", "declined", "converted"] as const;
export const INSURANCE_TYPES = ["self", "own", "other"] as const;

/** 상담 일지(F-01-01). 번호 CS-연월-순번 */
export const consultation = pgTable(
  "consultation",
  {
    id: id(),
    branchId: branchId(),
    docNo: text("doc_no").notNull(),
    formRev: text("form_rev").notNull().default("v0.2"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    channel: text("channel", { enum: CONSULT_CHANNELS }).notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid("vehicle_id").references(() => vehicle.id),
    /** 손상 유형(찌그러짐·긁힘·도장 박리·부식·기타), 부위, 경위 */
    damageTypes: jsonb("damage_types").$type<string[]>().notNull().default([]),
    damageParts: text("damage_parts"),
    /** 차 그림에서 찍은 손상 부위(부위·면·칸·기호, 입고 도면과 같은 모양). 입고 때 수리 대상(O)으로 넘어간다 */
    damageZones: jsonb("damage_zones").$type<{ part: string; view: string; cell: number; kind: string }[]>().notNull().default([]),
    cause: text("cause"),
    photoCount: integer("photo_count").notNull().default(0),
    /** 고객이 내 차 수첩에서 보낸 사진(STORAGE_DIR 경로). 직원이 받은 상담에는 비어 있다 */
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    /** 고객이 말한 주행거리(km, 대략) */
    mileage: integer("mileage"),
    /** 예비 판단: 수리 방법, 구조물 손상 의심 */
    methods: jsonb("methods").$type<string[]>().notNull().default([]),
    structural: boolean("structural").notNull().default(false),
    insurance: text("insurance", { enum: INSURANCE_TYPES }).notNull().default("self"),
    insurer: text("insurer"),
    claimNo: text("claim_no"),
    /** 고객 요구 확인란 */
    wantDate: date("want_date"),
    partsPref: text("parts_pref"),
    rental: boolean("rental").notNull().default(false),
    needs: text("needs"),
    /** 예상 금액 범위와 '실차 진단 후 확정' 안내 여부 */
    estMin: integer("est_min"),
    estMax: integer("est_max"),
    estNoticed: boolean("est_noticed").notNull().default(false),
    result: text("result", { enum: CONSULT_RESULTS }).notNull().default("open"),
    reservedAt: timestamp("reserved_at", { withTimezone: true }),
    /** 한도를 넘겨 예약할 때 공장장 동의를 받았다는 표시 */
    overCapacityOk: boolean("over_capacity_ok").notNull().default(false),
    recontactOn: date("recontact_on"),
    closeReason: text("close_reason"),
    /** 회신 기한(정책값 '상담 회신 기한'으로 계산)과 회신한 때 */
    replyDue: date("reply_due"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    confirmSentAt: timestamp("confirm_sent_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** 어느 상담에서 불러와 만들었는지 */
    fromId: uuid("from_id"),
    /** 홈페이지(jmotors.co.kr) 견적 요청이면 'web'. 내 차 수첩 사진 상담은 비어 있다(경로는 둘 다 online) */
    source: text("source"),
    /** 손님에게 보이는 답(비밀 답변): 요청한 손님만 내 차 수첩에서 본다 */
    webReply: text("web_reply"),
    webReplyAt: timestamp("web_reply_at", { withTimezone: true }),
    webReplyBy: uuid("web_reply_by").references(() => appUser.id),
    advisorId: uuid("advisor_id").references(() => appUser.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("consultation_no_uq").on(t.docNo),
    index("consultation_customer_idx").on(t.customerId),
    index("consultation_result_idx").on(t.result),
    index("consultation_reserved_idx").on(t.reservedAt),
  ],
);

/** 문자·알림톡 링크로 받는 동의 요청. 링크 토큰은 해시만 저장. 기한 안에 동의가 없으면 연락처를 지운다 */
export const consentRequest = pgTable(
  "consent_request",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    consultId: uuid("consult_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    sentOk: boolean("sent_ok").notNull().default(false),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("consent_request_token_uq").on(t.tokenHash), index("consent_request_customer_idx").on(t.customerId)],
);

/**
 * 업체 쪽 주문 앱의 주문(테크베이 등). 우리 상담(CS)·수리 건(RO)과 그쪽 주문번호를 잇고,
 * 그쪽 앱에 등록해야 할 진행 상태(입고·작업 시작·수리 완료·출고)를 누가 언제 등록했는지 남긴다
 */
export const portalOrder = pgTable(
  "portal_order",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customer.id),
    /** techbay · other */
    platform: text("platform").notNull(),
    /** 그쪽 주문 식별값(테크베이 hash_id, 손으로 적은 주문번호) */
    extId: text("ext_id").notNull(),
    /** 화면에 보일 그쪽 주문번호 */
    extNo: text("ext_no"),
    requestedAt: text("requested_at"),
    plateNo: text("plate_no"),
    /** 불러올 때 받은 내용(차량·요청 항목·메모) */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    consultationId: uuid("consultation_id").references(() => consultation.id),
    /** 부품대기 재입고로 이어 받은 수리 건(대표 2026-12-07). 비면 상담에서 연 수리 건(보통 주문) */
    repairOrderId: uuid("repair_order_id"),
    /** 그쪽 앱에 등록한 진행 상태 */
    posted: jsonb("posted").$type<PortalPosted[]>().notNull().default([]),
    /** 입고로 넘길 때 확인한 작업 항목 풀이(대표 결정 2026-11-22). 비면 아직 확인 안 함 */
    checked: jsonb("checked").$type<{ at: string; by: string; lines: unknown[] }>(),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("portal_order_ext_uq").on(t.platform, t.extId), index("portal_order_consult_idx").on(t.consultationId)],
);

/** 그쪽 앱에 등록했다고 남긴 한 줄. ext는 누를 때 그쪽 앱에서 읽어 온 상태(테크베이 로그인돼 있을 때) */
export type PortalPosted = {
  step: string;
  at: string;
  by: string;
  note?: string;
  /** 사람이 아니라 이 앱이 그쪽 앱에 직접 보낸 것(상품화접수 건의 입고완료) */
  auto?: true;
  ext?: { status: string; label: string; at: string | null; readAt: string } | { error: string; readAt: string };
};
