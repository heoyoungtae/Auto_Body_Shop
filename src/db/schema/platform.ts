// 공통 플랫폼 테이블 — 앱 설계서 2장(사용자·권한), 7장(데이터 모델), 8장(결재·정책값), 9장(감사 로그)
import { boolean, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const id = () => uuid("id").primaryKey().defaultRandom();
export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** 사내 표준서 2.2의 역할 7종. 한 사람이 여러 역할을 가질 수 있다 */
/** tablet = 작업장 태블릿 계정(사람이 아님, 권한 없음, 등록한 태블릿에서만 저절로 로그인, 대표 2026-12-11) */
export const ROLE_VALUES = ["owner", "plant_manager", "advisor", "technician", "quality", "safety", "accounting", "tablet"] as const;

export const appUser = pgTable(
  "app_user",
  {
    id: id(),
    /** 로그인 아이디(영문·숫자, 소문자로 저장) */
    loginId: text("login_id").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** 휴대폰 번호(앱 계층에서 암호화) */
    phoneEnc: text("phone_enc"),
    active: boolean("active").notNull().default(true),
    /** 연속 로그인 실패 횟수와 잠금 해제 시각 */
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /** 퇴직 점검표(F-11-07) 확정일. 있으면 로그인 불가 */
    retiredOn: date("retired_on"),
    /** 내 서명 그림(보관 폴더 상대 경로). 견적서·정비명세서의 작성자 칸에 찍힌다 */
    signaturePath: text("signature_path"),
    /** 첫 로그인·초기화 뒤 반드시 새 비밀번호를 정해야 함(임시 비밀번호로 들어온 상태) */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** 임시 비밀번호(암호화). 직원이 새 비밀번호를 정하면 지운다. 대표·회계가 다시 보거나 문자로 보낼 수 있게 */
    tempPasswordEnc: text("temp_password_enc"),
    /** 임시 비밀번호를 쓸 수 있는 기한 */
    tempPasswordUntil: timestamp("temp_password_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** 자리 비우기 잠금을 푸는 숫자 PIN(4~6자리)의 해시. 없으면 비밀번호로 푼다(앱 설정 2026-12-04) */
    lockPinHash: text("lock_pin_hash"),
    /** 본인 관제(테크베이 관제시스템) 아이디·비밀번호(암호화)·로그인 토큰(암호화)·확인한 때(대표 2026-12-10) */
    rscLogin: text("rsc_login"),
    rscPasswordEnc: text("rsc_password_enc"),
    rscTokenEnc: text("rsc_token_enc"),
    rscCheckedAt: timestamp("rsc_checked_at", { withTimezone: true }),
    /** 작업장 태블릿 얼굴 인식 동의한 때(본인만 켜고 끔, 대표 2026-12-11). 비면 동의 안 함 */
    faceConsentAt: timestamp("face_consent_at", { withTimezone: true }),
    /** 얼굴 특징값(숫자 128개 × 몇 개, JSON 을 암호화). 사진은 저장하지 않음. 동의 끄기·퇴사 때 바로 지움 */
    faceDescEnc: text("face_desc_enc"),
    faceEnrolledAt: timestamp("face_enrolled_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("app_user_login_uq").on(t.loginId)],
);

export const userRole = pgTable(
  "user_role",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    role: text("role", { enum: ROLE_VALUES }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

export const session = pgTable(
  "session",
  {
    /** 쿠키 토큰의 SHA-256. 토큰 자체는 저장하지 않는다 */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    /** 마지막으로 화면을 연 때(5분 단위로만 갱신) */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** 자리 비우기 잠금(앱 설정 2026-12-04): 잠긴 때. 잠긴 동안 이 세션으로는 화면·파일을 열 수 없다 */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    /** 잠금 PIN 을 연달아 틀린 횟수(5번이면 로그아웃) */
    pinFails: integer("pin_fails").notNull().default(0),
    /** 휴대폰 오래 유지(대표 2026-12-12): 쓸 때마다 만료를 설정 › 앱 설정 '휴대폰 로그인 유지' 일수만큼 다시 늘린다 */
    long: boolean("long").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

/** 감사 로그: 추가만 한다(9.3). 수정·삭제하는 코드는 두지 않는다 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("audit_log_entity_idx").on(t.entityType, t.entityId), index("audit_log_at_idx").on(t.at)],
);

/** 정책값(부록 D) 변경 이력. 가장 최근 시행분이 현재 값. 없으면 코드의 기본값(제안값) */
export const policySetting = pgTable(
  "policy_setting",
  {
    id: id(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    /** 근거가 된 문서 개정 요청서(F-Q-05) 번호 */
    revisionRequestNo: text("revision_request_no"),
    reason: text("reason").notNull(),
    changedBy: uuid("changed_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index("policy_setting_key_idx").on(t.key, t.effectiveFrom)],
);

/** 전결 규정표(부록 B). 한 줄이 규칙 하나: 업무별로 금액(또는 비율) 구간과 최종 승인 역할 */
export const delegationRule = pgTable(
  "delegation_rule",
  {
    id: id(),
    task: text("task").notNull(),
    /** 이 값 이하까지 이 역할이 최종 승인. null 이면 상한 없음 */
    upTo: integer("up_to"),
    approverRole: text("approver_role", { enum: ROLE_VALUES }).notNull(),
    /** 같은 업무 안에서 낮은 순서부터 맞춰 본다 */
    seq: integer("seq").notNull(),
    note: text("note"),
    effectiveFrom: date("effective_from").notNull(),
    revisionRequestNo: text("revision_request_no"),
    changedBy: uuid("changed_by").references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index("delegation_rule_task_idx").on(t.task, t.effectiveFrom)],
);

/** 문서 번호 일련번호: 접두어 + 연월(YYMM)별 */
export const docSequence = pgTable(
  "doc_sequence",
  {
    prefix: text("prefix").notNull(),
    period: text("period").notNull(),
    last: integer("last").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.prefix, t.period] })],
);

/** 대표 부재 시 대리 승인(10.3-7: 공장장) */
export const proxyAssignment = pgTable("proxy_assignment", {
  id: id(),
  principalId: uuid("principal_id")
    .notNull()
    .references(() => appUser.id),
  proxyId: uuid("proxy_id")
    .notNull()
    .references(() => appUser.id),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(),
  createdAt: createdAt(),
});

export const notification = pgTable(
  "notification",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    /** 같은 알림을 두 번 만들지 않기 위한 키(예: lube:EQ-001:2026-11-08) */
    dedupeKey: text("dedupe_key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** 직원 휴대폰에 푸시(깨우기)를 보낸 때. 보냈으면 다시 깨우지 않는다(modules/platform/staff-push.ts) */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    /** 휴대폰 서비스 워커가 가져가 알림으로 띄운 때 */
    pushShownAt: timestamp("push_shown_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notification_user_idx").on(t.userId, t.readAt), uniqueIndex("notification_dedupe_uq").on(t.userId, t.dedupeKey)],
);

/** 직원 휴대폰 푸시 받을 곳(홈 화면에 둔 직원 앱, 2026-11-21). 기기마다 한 줄 */
export const staffPush = pgTable(
  "staff_push",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    endpoint: text("endpoint").notNull(),
    userAgent: text("user_agent"),
    lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("staff_push_endpoint_uq").on(t.endpoint), index("staff_push_user_idx").on(t.userId)],
);

/** 주기 작업 실행 기록(8.6). 같은 작업·같은 날은 한 번만 */
export const jobRun = pgTable(
  "job_run",
  {
    id: id(),
    job: text("job").notNull(),
    runDate: date("run_date").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ok: boolean("ok"),
    message: text("message"),
  },
  (t) => [uniqueIndex("job_run_uq").on(t.job, t.runDate)],
);

/** 앱 전체 설정(키 하나에 JSON 하나). 예: calendar = 영업 요일·공휴일 제외 여부 */
export const appConfig = pgTable("app_config", {
  key: text("key").primaryKey(),
  data: jsonb("data").notNull().default({}),
  updatedBy: uuid("updated_by").references(() => appUser.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 설정에서 넣은 날: holiday(공휴일 추가) · closed(가게 휴무) · open(특별 영업일) */
export const shopDay = pgTable("shop_day", {
  date: date("date").primaryKey(),
  kind: text("kind").notNull(),
  name: text("name").notNull().default(""),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: createdAt(),
});

/**
 * 오류 기록(대표 2026-11-20): 앱에서 난 오류(화면·저장)와 미니 PC 가 모아 보낸 서버 오류(앱·DB·관문·시스템).
 * 같은 오류는 fingerprint(숫자 등을 지운 내용)로 묶어 본다. code = 직원 화면의 '오류 번호'. 90일 보관
 */
export const errorLog = pgTable(
  "error_log",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** app(화면·저장 중) · browser(화면 그리기 중 브라우저) · net(휴대폰 등 연결 끊김, 고장 아님) · server(앱 프로그램 출력) · db · caddy(관문) · system(미니 PC) */
    kind: text("kind").notNull(),
    fingerprint: text("fingerprint").notNull(),
    message: text("message").notNull(),
    detail: text("detail").notNull().default(""),
    path: text("path").notNull().default(""),
    userId: uuid("user_id"),
    code: text("code").notNull().default(""),
  },
  (t) => [index("error_log_at_idx").on(t.at), index("error_log_fp_idx").on(t.fingerprint, t.at), index("error_log_code_idx").on(t.code)],
);

/**
 * 지금 이 전표를 열어 둔 사람(동시 수정 알림, 2026-11-20).
 * 화면이 20초마다 알리고, 1분 넘게 소식이 없으면 나간 것으로 본다. 기록이 아니라 잠깐 쓰는 표다.
 */
export const editPresence = pgTable(
  "edit_presence",
  {
    /** 전표 열쇠(예: estimate:<id>) */
    doc: text("doc").notNull(),
    userId: uuid("user_id").notNull().references(() => appUser.id, { onDelete: "cascade" }),
    /** 화면 하나하나(같은 사람이 창을 둘 열 수도 있다) */
    tab: text("tab").notNull(),
    /** 칸을 고치기 시작했으면 true(그저 보는 중이면 false) */
    editing: boolean("editing").notNull().default(false),
    since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.doc, t.tab] }), index("edit_presence_at_idx").on(t.at)],
);

/**
 * 설정 바꾼 기록(대표 2026-12-09 "모든 설정 이력관리·롤백", 설정 › 바꾼 이력). 추가만 한다.
 * area: cfg(app_config 키) · policy(정책값·공임 기준표) · partner_rate(업체 단가) · delegation(전결) · roles(계정 역할) · 표 이름(insurer·branch·workplace·shop_day·messaging_config)
 * app_config·별도 표·정책값·업체 단가는 DB 트리거가 스스로 남긴다(0113). before 가 비었으면 그 전엔 없었음(처음 값).
 * 비밀 값은 'secret:…' 지문으로만 남고 되돌리기에서 빠진다. kind=revert 면 revert_of 의 바꿈을 되돌린 것
 */
export const settingChange = pgTable(
  "setting_change",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    area: text("area").notNull(),
    key: text("key").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    actorId: uuid("actor_id"),
    kind: text("kind").notNull().default("change"),
    revertOf: integer("revert_of"),
    meta: jsonb("meta"),
  },
  (t) => [index("setting_change_key_idx").on(t.area, t.key, t.at), index("setting_change_at_idx").on(t.at)],
);

/** 보관 시점(이름 붙인 때): '단가 바꾸기 전'처럼 찍어 두고 그때로 되돌린다 */
export const settingMark = pgTable("setting_mark", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  name: text("name").notNull(),
  actorId: uuid("actor_id"),
});

/**
 * app_config 키별 기록 규칙(트리거가 읽음). pattern 은 LIKE(가장 긴 것이 이김).
 * mode skip = 설정이 아님(직원 개인 화면값·앱이 스스로 쓰는 상태). keep = 이 칸만 설정, ignore = 상태 칸(점 경로, * = 모든 항목), secret = 비밀 값
 */
export const settingTrack = pgTable("setting_track", {
  pattern: text("pattern").primaryKey(),
  mode: text("mode").notNull().default("track"),
  keep: text("keep").array().notNull().default([]),
  ignore: text("ignore").array().notNull().default([]),
  secret: text("secret").array().notNull().default([]),
  note: text("note").notNull().default(""),
});

/** 작업장 태블릿 얼굴 확인 기록(시범 통과율·걸린 시간, 대표 2026-12-11). 특징값·사진은 남기지 않는다. kind: face = 얼굴 견줌 · pin = 얼굴 실패 뒤 PIN */
export const faceTry = pgTable(
  "face_try",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    kind: text("kind").notNull(),
    ok: boolean("ok").notNull(),
    /** 이름 누른 때부터 통과까지(카메라 켜기·얼굴 찾기 포함) */
    ms: integer("ms"),
    /** 거리×1000(작을수록 닮음). 기준값 고를 때 참고 */
    dist: integer("dist"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("face_try_user_at_idx").on(t.userId, t.at)],
);

/**
 * 법령 판(대표 2026-12-23 "법령도 자동 갱신, 신구대조표가 있으면 알림"). 법제처에서 받은 법령 한 판(법령일련번호 MST)마다 한 줄.
 * first = 처음 받은 기준 판(알리지 않음). changedJos = 앱 근거 조 중 앞 판과 글이 달라진 조. oldNew = 신구조문대비표(없으면 exists false).
 */
export const lawVersion = pgTable(
  "law_version",
  {
    id: id(),
    law: text("law").notNull(),
    mst: text("mst").notNull(),
    promulgated: text("promulgated").notNull().default(""),
    effective: text("effective").notNull().default(""),
    /** 제개정 구분(일부개정·타법개정 등) */
    kind: text("kind").notNull().default(""),
    /** 개정 이유·주요 내용(앞부분) */
    reason: text("reason").notNull().default(""),
    oldNew: jsonb("old_new"),
    /** 이 판의 별표·서식 목록(본문 응답의 별표단위). null = 아직 안 받음 */
    byl: jsonb("byl"),
    changedJos: jsonb("changed_jos").notNull().default([]),
    first: boolean("first").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    ackedBy: uuid("acked_by").references(() => appUser.id),
    ackedAt: timestamp("acked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("law_version_uq").on(t.law, t.mst)],
);

/** 법령 판의 조문(앱 근거로 쓰는 조만). body = 조문 제목·내용·항·호·목을 줄로 이은 글 */
export const lawArticle = pgTable(
  "law_article",
  {
    id: id(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => lawVersion.id, { onDelete: "cascade" }),
    jo: text("jo").notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull(),
  },
  (t) => [uniqueIndex("law_article_uq").on(t.versionId, t.jo)],
);

/**
 * 약속 점검(대표 2026-12-25 "빈틈과 헛점, 버그를 찾아 단단한 앱으로"): 늘 지켜져야 할 약속(promise-check.ts)에 어긋난 것.
 * 매일 새벽 점검이 찾으면 줄을 더하고, 다음 점검에서 안 보이면 resolved_at 을 채운다. 새로 생긴 것은 개발자 Q&A 로 자동으로 묻는다(question_id)
 */
export const promiseFinding = pgTable(
  "promise_finding",
  {
    id: id(),
    /** 약속 열쇠(PROMISES) */
    check: text("check").notNull(),
    /** 무엇이 어긋났는지(작업 지시서 id 등) */
    target: text("target").notNull(),
    /** 차량번호·전표 번호 */
    label: text("label").notNull(),
    detail: text("detail").notNull(),
    href: text("href"),
    firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    questionId: uuid("question_id"),
  },
  (t) => [index("promise_finding_open_idx").on(t.check, t.target)],
);
