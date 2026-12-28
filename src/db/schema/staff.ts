// 직원 명부(F-11-01 근로자 명부)·역량 표(F-11-02), STD-11. 계정(app_user)에 붙는 인사 기록.
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { appUser, createdAt, id } from "./platform";
import { branch, branchId, MAIN_BRANCH_ID } from "./branch";

export type License = { name: string; no: string; on: string };

export type InsBaseRow = { from: string; pension: number | null; health: number | null };

/** 근로자 명부(근로기준법 제41조·시행령 제20조 기재 사항). 생년월일·주소는 암호화해 둔다 */
export const staffProfile = pgTable("staff_profile", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => appUser.id),
  /** 소속 지점(1단계는 모두 본점). 지원 근무 지점은 2단계에 더한다 */
  homeBranchId: uuid("home_branch_id")
    .notNull()
    .default(MAIN_BRANCH_ID)
    .references(() => branch.id),
  /** 종사 업무(직무) */
  job: text("job"),
  gender: text("gender"),
  birthEnc: text("birth_enc"),
  addressEnc: text("address_enc"),
  /** 이력(경력·학력 요약) */
  career: text("career"),
  hiredOn: text("hired_on"),
  /** regular=기간 정함 없음, fixed=기간제, part=단시간 */
  contractKind: text("contract_kind"),
  contractEnd: text("contract_end"),
  licenses: jsonb("licenses").$type<License[]>().notNull().default([]),
  /** 퇴직일·사유(퇴직 점검표 F-11-07과 연결) */
  leftOn: text("left_on"),
  leftReason: text("left_reason"),
  /** 휴대폰·비상연락처(이름·관계·번호 JSON) — 암호화 */
  phoneEnc: text("phone_enc"),
  emergencyEnc: text("emergency_enc"),
  /**
   * 4대보험 신고 보수(대표 2026-12-23 "보수월액으로"): 공단에 신고한 국민연금 기준소득월액·건강보험 보수월액, 적용 시작 달(YYYY-MM) 이력.
   * 있으면 임금명세서 국민연금·건강·장기요양을 이 값으로 계산(고지액과 같게), 없으면 그 달 과세 보수로
   */
  insBases: jsonb("ins_bases").$type<InsBaseRow[]>().notNull().default([]),
  updatedBy: uuid("updated_by").references(() => appUser.id),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** 역량 평가 기록(쌓기만 함). 공장장이 매기고 대표가 확인한 것(confirmedAt)이 현재 단계 */
export const competency = pgTable(
  "competency",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    skill: text("skill").notNull(),
    level: integer("level").notNull(),
    note: text("note"),
    assessedOn: text("assessed_on").notNull(),
    assessedBy: uuid("assessed_by").references(() => appUser.id),
    confirmedBy: uuid("confirmed_by").references(() => appUser.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("competency_user_skill_idx").on(t.userId, t.skill)],
);

/**
 * 직원 서류: 근로계약서(F-11-01)·정보보호 서약서(F-13-02)·퇴직 비밀유지 확인서(F-13-03).
 * 서명하면 내용(terms)·당사자 인적 사항(partyEnc, 암호화)·사업장 정보(shop)를 그때 값으로 고정한다.
 * 상태: draft(작성 중) → ready(대표 확인, 서명 대기) → signed / cancelled. 지우지 않는다.
 */
export const staffDocument = pgTable(
  "staff_document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docNo: text("doc_no").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("draft"),
    terms: jsonb("terms").$type<Record<string, unknown>>().notNull(),
    partyEnc: text("party_enc"),
    shop: jsonb("shop").$type<Record<string, string>>(),
    signPath: text("sign_path"),
    /** self=본인 로그인 서명, in_person=담당자 앞에서 대면 서명 */
    signedVia: text("signed_via"),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signedBy: uuid("signed_by").references(() => appUser.id),
    approvedBy: uuid("approved_by").references(() => appUser.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredHow: text("delivered_how"),
    deliveredBy: uuid("delivered_by").references(() => appUser.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("staff_document_user_idx").on(t.userId, t.kind)],
);

/**
 * 교육 기록(F-11-03, STD-11 5절): 계획란(연간 계획·월) → 이수란(실시일·시간·강사·이수자 서명) → 효과란(직무 교육, 1개월 뒤).
 * 상태: planned → done / cancelled. 지우지 않는다.
 */
export const training = pgTable(
  "training",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docNo: text("doc_no").notNull().unique(),
    year: integer("year").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    /** 계획 달(YYYY-MM). 수시 교육은 비울 수 있음 */
    plannedMonth: text("planned_month"),
    plannedHours: real("planned_hours"),
    target: text("target"),
    organizerId: uuid("organizer_id").references(() => appUser.id),
    status: text("status").notNull().default("planned"),
    heldOn: text("held_on"),
    hours: real("hours"),
    instructor: text("instructor"),
    content: text("content"),
    effectDue: text("effect_due"),
    effectMethod: text("effect_method"),
    effectResult: text("effect_result"),
    effectNote: text("effect_note"),
    effectBy: uuid("effect_by").references(() => appUser.id),
    effectAt: timestamp("effect_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    /** 진행 방식: class 모여서 · online 앱에서 개별 학습 · both 둘 다(대표 결정 2026-11-12) */
    mode: text("mode").notNull().default("class"),
    /** 확인 문제 합격 점수(%). 문제가 없으면 쓰지 않음 */
    passScore: integer("pass_score").notNull().default(80),
    /** 외부 기관 수료증을 올려 이수할 수 있음(법정 교육) */
    allowCert: boolean("allow_cert").notNull().default(false),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("training_year_idx").on(t.year)],
);

/** 이수자(교육 한 건 × 직원). 본인이 앱에서 서명(signedAt)해야 이수 확인 */
export const trainingAttendee = pgTable(
  "training_attendee",
  {
    id: serial("id").primaryKey(),
    trainingId: uuid("training_id")
      .notNull()
      .references(() => training.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    hours: real("hours").notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    /** 앱 학습 시한(대상 배정 때 정함). 없으면 모여서 하는 교육 */
    dueOn: text("due_on"),
    /** 다 본 자료 id */
    viewed: jsonb("viewed").$type<string[]>().notNull().default([]),
    /** 실제로 자료를 본 시간(초). 계획 시간을 넘게 잡지 않음 */
    studiedSec: integer("studied_sec").notNull().default(0),
    score: integer("score"),
    attempts: integer("attempts").notNull().default(0),
    /** 이수한 방법: class 집합 · online 앱 학습 · cert 외부 수료증 */
    how: text("how"),
    certFile: jsonb("cert_file").$type<{ path: string; name: string }>(),
  },
  (t) => [uniqueIndex("training_attendee_uq").on(t.trainingId, t.userId)],
);

/**
 * 교육 자료(앱 개별 학습). kind: file 파일(PDF·사진·짧은 영상) · video 영상 링크 · link 외부 자료 링크 · manual 사내 교재 · std 표준서.
 * 링크는 매달 1일 살아 있는지 확인한다(linkOk).
 */
export const trainingMaterial = pgTable(
  "training_material",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainingId: uuid("training_id")
      .notNull()
      .references(() => training.id),
    ord: integer("ord").notNull().default(0),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    url: text("url"),
    filePath: text("file_path"),
    fileName: text("file_name"),
    manualId: uuid("manual_id"),
    docId: uuid("doc_id"),
    /** 보는 데 걸리는 시간(분) — 학습 시간 상한 계산 */
    minutes: integer("minutes"),
    linkOk: boolean("link_ok"),
    linkCheckedAt: timestamp("link_checked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("training_material_tr_idx").on(t.trainingId)],
);

/** 확인 문제(객관식). answer 는 choices 의 순번(0부터) */
export const trainingQuestion = pgTable(
  "training_question",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trainingId: uuid("training_id")
      .notNull()
      .references(() => training.id),
    ord: integer("ord").notNull().default(0),
    question: text("question").notNull(),
    choices: jsonb("choices").$type<string[]>().notNull(),
    answer: integer("answer").notNull(),
  },
  (t) => [index("training_question_tr_idx").on(t.trainingId)],
);

/**
 * 사내 교재(TM-001…): 우리 표준서·공정·설비·사용 도료처럼 우리만의 내용. 대표 승인 후 교육 자료로 쓴다.
 * stdRevs: 승인할 때 근거 표준서의 판 — 표준서 판이 바뀌면 '개정 필요'.
 */
export const trainingManual = pgTable("training_manual", {
  id: uuid("id").primaryKey().defaultRandom(),
  no: text("no").notNull().unique(),
  title: text("title").notNull(),
  rev: integer("rev").notNull().default(0),
  /** draft 작성 중 · approved 승인(사용 중) · retired 폐기 */
  status: text("status").notNull().default("draft"),
  body: text("body").notNull().default(""),
  /** 그림·PDF 붙임 */
  files: jsonb("files").$type<{ path: string; name: string }[]>().notNull().default([]),
  /** 영상 링크(유튜브 일부 공개 등) */
  videoUrl: text("video_url"),
  stdRevs: jsonb("std_revs").$type<{ docId: string; no: string; rev: string }[]>().notNull().default([]),
  history: jsonb("history").$type<{ rev: number; approvedAt: string; by: string; note: string }[]>().notNull().default([]),
  changeNote: text("change_note"),
  approvedBy: uuid("approved_by").references(() => appUser.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 급여대장(F-11-05) 한 달 치. 상태: draft(회계 계산) → submitted(대표 승인 대기) → approved → paid.
 * 사람별 금액은 payslip 에 암호화해 두고, 여기에는 합계만 둔다.
 */
export const payrollRun = pgTable("payroll_run", {
  id: uuid("id").primaryKey().defaultRandom(),
  docNo: text("doc_no").notNull().unique(),
  ym: text("ym").notNull().unique(),
  status: text("status").notNull().default("draft"),
  payDate: text("pay_date").notNull(),
  headcount: integer("headcount").notNull().default(0),
  totalGross: integer("total_gross").notNull().default(0),
  totalDeduct: integer("total_deduct").notNull().default(0),
  totalNet: integer("total_net").notNull().default(0),
  returnReason: text("return_reason"),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => appUser.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  paidBy: uuid("paid_by").references(() => appUser.id),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** 임금명세서(사람 한 명 한 달). 금액·계산 방법 전부를 dataEnc(SlipData JSON)로 암호화 */
export const payslip = pgTable(
  "payslip",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRun.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    dataEnc: text("data_enc").notNull(),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("payslip_run_user_uq").on(t.runId, t.userId)],
);

/**
 * 인사평가(F-11-06, STD-11 6절): 매년 12월. 앱 기록 근거(evidence, 평가 시작 때 고정) + 항목별 점수(1~5) + 면담.
 * 상태: draft(공장장 작성) → interview(면담·본인 의견) → confirmed(대표 확정). 확정하면 다음 해 교육 계획에 필요 교육을 올린다.
 */
export const perfReview = pgTable(
  "perf_review",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docNo: text("doc_no").notNull().unique(),
    year: integer("year").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    status: text("status").notNull().default("draft"),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
    scores: jsonb("scores")
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    comments: jsonb("comments")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    total: real("total"),
    grade: text("grade"),
    strengths: text("strengths"),
    improve: text("improve"),
    trainingNeeds: text("training_needs"),
    wageNote: text("wage_note"),
    interviewedOn: text("interviewed_on"),
    employeeComment: text("employee_comment"),
    employeeAckAt: timestamp("employee_ack_at", { withTimezone: true }),
    reviewerId: uuid("reviewer_id").references(() => appUser.id),
    confirmedBy: uuid("confirmed_by").references(() => appUser.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    trainingId: uuid("training_id").references(() => training.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("perf_review_year_user_uq").on(t.year, t.userId)],
);

export type ExitItem = {
  done: boolean;
  by?: string;
  at?: string;
  note?: string;
};
/**
 * 퇴직 처리 점검표(F-11-07, STD-11 7절·취업규칙 제42조). 퇴직일·사유와 항목별 확인. open → closed.
 * 항목: 반납·인계·비밀유지 확인서·계정 잠금·임금·퇴직금 정산(14일 안)·4대 보험 상실 신고·경력증명서.
 */
export const exitCheck = pgTable("exit_check", {
  id: uuid("id").primaryKey().defaultRandom(),
  docNo: text("doc_no").notNull().unique(),
  userId: uuid("user_id")
    .notNull()
    .references(() => appUser.id),
  leftOn: text("left_on").notNull(),
  reason: text("reason").notNull(),
  noticeOn: text("notice_on"),
  settleDue: text("settle_due").notNull(),
  status: text("status").notNull().default("open"),
  items: jsonb("items").$type<Record<string, ExitItem>>().notNull().default({}),
  /** 퇴직소득: irp = 연금계좌(IRP)로 옮겨 원천징수를 미룸(소득세법 제146조②) */
  retire: jsonb("retire").$type<{ irp?: boolean }>().notNull().default({}),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  closedBy: uuid("closed_by").references(() => appUser.id),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * 출퇴근 기록(사용자 결정 2026-11-11: 공업사 와이파이에서만 버튼). 한 사람 하루 한 줄.
 * 고치지 않는다. 빠졌거나 틀리면 근태 신청서의 '출퇴근 정정'(F-11-04)으로 승인받고, 계산은 정정 값을 먼저 쓴다.
 */
export const workDay = pgTable(
  "work_day",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    day: text("day").notNull(),
    inAt: timestamp("in_at", { withTimezone: true }).notNull(),
    inIp: text("in_ip"),
    outAt: timestamp("out_at", { withTimezone: true }),
    outIp: text("out_ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("work_day_user_day_uq").on(t.userId, t.day), index("work_day_day_idx").on(t.day)],
);

/**
 * 직원 서류함(대표 지시 2026-11-12): 이력서·자격증 사본·경력증명서 등. 파일은 민감정보 키로 암호화해 보관(hr/ 폴더)하고
 * /api/staff-files/[id] 로만 연다(대표·회계·본인). 지우면 파일은 바로 지우고 줄은 기록으로 남긴다.
 */
export const staffFile = pgTable(
  "staff_file",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    /** resume 이력서 · license 자격증 사본 · career 경력·재직 증명 · edu 졸업·교육 수료 · health 건강진단 · bank 급여 통장 사본 · other 기타 */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    /** 자격증 사본이면 명부의 자격증 이름(연결) */
    licenseName: text("license_name"),
    path: text("path"),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => appUser.id),
    /** 본인이 올린 것은 대표·회계가 확인한다 */
    checkedBy: uuid("checked_by").references(() => appUser.id),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => appUser.id),
    removeReason: text("remove_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("staff_file_user_idx").on(t.userId)],
);

/**
 * 연차 사용 촉진(근로기준법 제61조, STD-11 7.4). round 1 = 회사가 남은 일수를 알리고 쓸 날을 정해 내라고 촉구(앱이 기간에 자동 발송),
 * round 2 = 직원이 10일 안에 내지 않으면 회사가 쓸 날을 정해 통보. 직원이 앱에서 받았음을 확인하면 confirmedAt.
 * 연차 연도 끝에 남은 연차를 보상할지 판단하는 근거 기록이라 지우지 않는다.
 */
export const leaveNotice = pgTable(
  "leave_notice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    round: integer("round").notNull(),
    /** 연차 연도 */
    yearFrom: text("year_from").notNull(),
    yearTo: text("year_to").notNull(),
    /** 보낼 때 남은 일수 */
    remain: real("remain").notNull(),
    sentOn: text("sent_on").notNull(),
    sentBy: uuid("sent_by").references(() => appUser.id),
    /** 2차: 회사가 정한 쓸 날(쉼표로) */
    dates: text("dates"),
    /** 1차에 직원이 낸 쓸 날 */
    planText: text("plan_text"),
    planOn: text("plan_on"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("leave_notice_uq").on(t.userId, t.yearFrom, t.round)],
);

/**
 * 일용근로자(대표 2026-12-23 '추천대로 진행'): 바쁠 때 하루·며칠 쓰는 사람. 로그인 계정 없이 등록한다(작업 칸을 누르지 않음).
 * 일당제(daily) 또는 시급제(hourly)와 금액, 기본 근무시간, 기본 보조 공정을 둔다. 주민등록번호는 근로내용확인신고·원천징수에만 쓰고 암호화한다.
 */
export const dailyWorker = pgTable("daily_worker", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  phoneEnc: text("phone_enc"),
  /** 주민등록번호(외국인등록번호) — 암호화 */
  rrnEnc: text("rrn_enc"),
  /** 주소(근로자 명부용, 30일 넘게 쓸 때) — 암호화 */
  addressEnc: text("address_enc"),
  /** 입금 계좌 {bank, account, holder} — 암호화 */
  bankEnc: text("bank_enc"),
  /** 입사일(처음 값 = 등록한 날, 고칠 수 있음). 계속 고용 기간은 실제 일한 날로 센다 */
  hiredOn: text("hired_on"),
  /** 종사 업무 */
  job: text("job").notNull().default("작업 보조"),
  /** 근로내용확인신고 직종 부호(신고 때 적음) */
  jobCode: text("job_code"),
  /** daily=일당제, hourly=시급제 */
  payType: text("pay_type").notNull().default("daily"),
  payAmount: integer("pay_amount").notNull().default(0),
  workStart: text("work_start").notNull().default("09:00"),
  workEnd: text("work_end").notNull().default("18:00"),
  breakStart: text("break_start").default("12:00"),
  breakEnd: text("break_end").default("13:00"),
  /** 기본 보조 공정(detach=탈부착, sheet=판금, putty=샌딩, paint=도장) */
  helps: jsonb("helps").$type<string[]>().notNull().default([]),
  /** 외국인(체류자격 확인 대상) */
  foreigner: boolean("foreigner").notNull().default(false),
  /** 외국인 체류자격(취업 가능) 확인한 날 */
  stayCheckedOn: text("stay_checked_on"),
  /** 근로계약서 서명 받아 한 부 준 날 */
  contractSignedOn: text("contract_signed_on"),
  note: text("note"),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => appUser.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => appUser.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 일용근로자가 일한 날(하루 한 줄). 저장할 때 임금·고용보험·소득세(일용근로소득)를 그날 기준으로 계산해 고정한다.
 * 지급하면 paidAt. 지급한 날은 고치거나 지우지 않는다.
 */
export const dailyWork = pgTable(
  "daily_work",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workerId: uuid("worker_id")
      .notNull()
      .references(() => dailyWorker.id),
    workDate: text("work_date").notNull(),
    workStart: text("work_start").notNull(),
    workEnd: text("work_end").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    /** 휴게 뺀 근무(분) = 작업시간 분석의 보조 시간 */
    minutes: integer("minutes").notNull(),
    /** 정한 근무(분, 등록한 기본 시간에서 휴게 뺌) */
    schedMinutes: integer("sched_minutes").notNull(),
    helps: jsonb("helps").$type<string[]>().notNull().default([]),
    payType: text("pay_type").notNull(),
    payAmount: integer("pay_amount").notNull(),
    basePay: integer("base_pay").notNull().default(0),
    otMinutes: integer("ot_minutes").notNull().default(0),
    otPay: integer("ot_pay").notNull().default(0),
    gross: integer("gross").notNull().default(0),
    /** 고용보험 근로자 몫 */
    insEmployment: integer("ins_employment").notNull().default(0),
    /** 근로자 몫을 회사가 냄(설정 '4대 보험 근로자 몫 회사 부담') */
    insByCompany: boolean("ins_by_company").notNull().default(false),
    /** 회사 몫 고용·산재보험(그날 설정 요율, 예전 기록은 비어 있어 지금 요율로 셈) */
    insEmployer: integer("ins_employer"),
    /** 지급 방법: transfer 계좌 이체 · cash 현금 */
    payMethod: text("pay_method").notNull().default("transfer"),
    taxable: integer("taxable").notNull().default(0),
    incomeTax: integer("income_tax").notNull().default(0),
    localTax: integer("local_tax").notNull().default(0),
    net: integer("net").notNull().default(0),
    legal5: boolean("legal5").notNull().default(true),
    note: text("note"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => appUser.id),
    createdBy: uuid("created_by").references(() => appUser.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("daily_work_uq").on(t.workerId, t.workDate), index("daily_work_date_idx").on(t.workDate)],
);

/**
 * 개발자 Q&A(대표 2026-12-23·24): 직원이 앱에 관해 개발자에게 묻고, Claude 가 열쇠로 읽어 개발자와 정한 답을 넣는다.
 * status: waiting 답 기다림 · review 답 준비 중(초안은 개발자만, 앱 화면에 안 보임) · answered 답함 · declined 답하지 않음 · closed 해결됨(질문자가 닫음)
 * 번호: 질문 docNo(QA-YYMM-NNNN), 답 번호 = 질문 번호 + '-A'(질문 하나에 답 하나, 더 물으면 새 질문).
 * shared: 개발자가 답을 등록할 때 모두에게 보이게 하면 다른 직원도 읽는다(자주 묻는 질문). 아니면 질문자만.
 */
export const staffQuestion = pgTable(
  "staff_question",
  {
    id: id(),
    docNo: text("doc_no").notNull(),
    /** 묻는 직원. 비면 앱이 스스로 올린 질문(약속 점검, 2026-12-25) — 개발자만 봄 */
    askerId: uuid("asker_id").references(() => appUser.id),
    /** 분야(이 창구 설정의 분야 목록) */
    topic: text("topic").notNull().default("앱 사용법"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** 어느 화면에서 막혔는지(앱 주소나 화면 이름) */
    screen: text("screen"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    /** 급함: 1시간마다 읽기를 기다리지 않고 대표에게 알려 바로 답하게 한다 */
    urgent: boolean("urgent").notNull().default(false),
    /** 늘 급한 분야(앱 오류·멈춤)일 때 묻기 직전 그 직원의 앱 오류 기록(error_log)을 붙인다 */
    errorRefs: jsonb("error_refs").$type<{ at: string; code: string; kind: string; message: string; path: string }[]>().notNull().default([]),
    /** 이어서 묻기: 앞 질문 */
    parentId: uuid("parent_id"),
    status: text("status").notNull().default("waiting"),
    /** Claude 초안(확인 뒤 등록 방식) */
    draft: text("draft"),
    draftBasis: text("draft_basis"),
    draftAt: timestamp("draft_at", { withTimezone: true }),
    /** Claude 가 대표에게 남긴 말(답하지 못한 까닭 등) */
    claudeNote: text("claude_note"),
    answer: text("answer"),
    /** 답의 근거(표준서 조항·설정 위치·화면) */
    answerBasis: text("answer_basis"),
    /** claude · owner(대표가 직접 씀) · claude_edited(대표가 고쳐서 등록) */
    answerSource: text("answer_source"),
    answeredBy: uuid("answered_by").references(() => appUser.id),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    shared: boolean("shared").notNull().default(false),
    helpful: boolean("helpful"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("staff_question_no_uq").on(t.docNo), index("staff_question_status_idx").on(t.status), index("staff_question_asker_idx").on(t.askerId)],
);
