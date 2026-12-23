// 개발자 Q&A(대표 2026-12-23 "앱에서 직원 Q&A 화면들 만들어 두고 네가 읽어와 답변등록", 12-24 "개발자에게 묻고 답하는 화면"):
// 직원이 앱에 관해 개발자에게 묻는다(사진 붙이기 가능) → Claude 가 Claude 전용 열쇠(설정 › 서버)로
// 답 기다리는 질문과 사진을 읽어 가 개발자와 답을 정한 뒤 개발자 답으로 넣는다.
// 개발자 전용 창구(대표 2026-12-24 "개발자만 봐야"): 답 초안 확인은 앱 밖(개발자와 Claude 대화)에서 하고, 앱에는 최종 답만 들어간다.
// 앱의 대표 계정은 Claude 열쇠 발급·회수(설정 › 서버)만 하고 질문 초안·설정 값은 보지 않는다. 설정 값도 Claude 열쇠로 바꾼다.
// 답하지 않는 것(대표 2026-12-24): 앱 보안·기밀, 개인정보, 그 직원 권한 밖, 사업장 운영 결정(대표·관리감독자 몫).
// 열쇠는 질문 읽기·사진 받기·답 넣기·이 창구 설정만 할 수 있다(다른 자료는 못 읽고 못 고침).
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, errorLog, staffQuestion, userRole } from "@/db/schema";
import { randomToken, sha256 } from "@/modules/auth/crypto";
import { can, PERM_KEYS, PERMS } from "@/modules/auth/permissions";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyUser } from "@/modules/platform/notify";
import { checkPassword } from "@/modules/platform/server-vault";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, readStored, sniffImage, storeFile } from "@/modules/platform/storage";

export class QnaError extends UserError {}
type Actor = { id: string; roles: readonly Role[] };

// ── 설정(회사 설정 app_config 'staff_qna') ──
const KEY = "staff_qna";
/** 열쇠 앞머리. 바깥 보안(외국 접속 막기)이 이 앞머리만 보고 Q&A 창구 주소를 지나가게 한다(열쇠 확인은 창구가 함) */
export const QNA_PREFIX = "absqna_";
export const QNA_MAX_DAYS = 365;
export const QNA_PHOTO_MAX = 6;

export const QNA_DEFAULT_TOPICS = ["앱 오류·멈춤", "앱 사용법", "화면·자료 찾기", "기타"];

export type QnaKey = { id: string; label: string; hash: string; hint: string; at: string; by: string | null; until: string; revokedAt: string | null; lastAt: string | null; uses: number };
export type QnaConfig = {
  topics: string[];
  keys: QnaKey[];
  /** 고르면 늘 급함인 분야(대표 2026-12-24 "응급조치는 앱에 대한 것"). 급한 질문은 Claude 가 읽을 때 맨 앞에 */
  urgentTopics: string[];
  /** 거를 낱말: 질문에 들어 있으면 Claude 가 읽지 않고 바로 '답하지 않음'(대표 2026-12-24 "보안·기밀·개인정보는 대답하지 않는다") */
  blockWords: string[];
  /** Claude 가 답하지 않을 때 질문한 직원에게 보이는 글(까닭별) */
  declineText: Record<QnaDecline, string>;
};
/** 답하지 않는 까닭(대표 2026-12-24): 앱 보안·기밀, 개인정보, 그 직원 권한 밖, 사업장 운영 결정 */
export const QNA_DECLINE = { security: "앱 보안·기밀", privacy: "개인정보", scope: "권한 밖", decision: "운영 결정" } as const;
export type QnaDecline = keyof typeof QNA_DECLINE;
export const QNA_DECLINE_TEXT: Record<QnaDecline, string> = {
  security: "앱 보안·서버·비밀번호 같은 기밀에 관한 질문에는 답하지 않습니다. 꼭 필요하면 대표에게 직접 물어 주세요.",
  privacy: "고객·직원의 개인정보에 관한 질문에는 답하지 않습니다. 업무에 필요하면 해당 화면의 권한을 가진 담당자에게 물어 주세요.",
  scope: "지금 계정의 권한 밖 업무에 관한 질문이라 답하지 않습니다. 그 업무를 맡은 담당자나 대표에게 물어 주세요.",
  decision: "근무·급여·휴가·작업 배정 같은 사업장 운영에 관한 결정은 대표와 관리감독자가 정합니다. 대표나 공장장에게 직접 물어 주세요.",
};
export const QNA_BLOCK_WORDS = ["비밀번호", "암호", "열쇠", "토큰", "서버 주소", "관리자 계정", "해킹", "보안 설정", "주민등록번호", "주민번호", "계좌번호", "개인정보", "다른 직원 급여", "연봉"];
const EMPTY: QnaConfig = { topics: QNA_DEFAULT_TOPICS, urgentTopics: ["앱 오류·멈춤"], keys: [], blockWords: QNA_BLOCK_WORDS, declineText: QNA_DECLINE_TEXT };

export async function loadQnaConfig(db: Db): Promise<QnaConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Partial<QnaConfig>;
  return { ...EMPTY, ...d, declineText: { ...QNA_DECLINE_TEXT, ...(d.declineText ?? {}) } };
}
async function saveQnaConfig(db: Db, cfg: QnaConfig, by: string | null) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: cfg, updatedBy: by, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: cfg, updatedBy: by, updatedAt: new Date() } });
}

const lines = (s: string, max = 20) => [...new Set(String(s ?? "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean))].slice(0, max);

export type QnaSettingsInput = { topics?: string[]; urgentTopics?: string[]; blockWords?: string[]; declineText?: Partial<Record<QnaDecline, string>> };

/** 이 창구 설정(분야·늘 급한 분야·거를 낱말·답하지 않을 때 글). 개발자 지시로 Claude 가 열쇠로 바꾼다. 앱 화면에는 없다 */
export function qnaSettingsView(cfg: QnaConfig) {
  return { topics: cfg.topics, urgentTopics: cfg.urgentTopics, blockWords: cfg.blockWords, declineText: cfg.declineText };
}
export async function saveQnaSettings(db: Db, key: QnaKey, input: QnaSettingsInput) {
  const cfg = await loadQnaConfig(db);
  const list = (v: unknown, max: number) => (Array.isArray(v) ? lines(v.map(String).join("\n"), max) : null);
  const topics = list(input.topics, 20) ?? cfg.topics;
  if (!topics.length) throw new QnaError("분야를 하나 이상 넣어 주세요");
  const urgentTopics = (list(input.urgentTopics, 20) ?? cfg.urgentTopics).filter((t) => topics.includes(t));
  const blockWords = list(input.blockWords, 60) ?? cfg.blockWords;
  const declineText = { ...cfg.declineText };
  for (const k of Object.keys(QNA_DECLINE) as QnaDecline[]) if (typeof input.declineText?.[k] === "string") declineText[k] = clean(input.declineText[k], 500) || QNA_DECLINE_TEXT[k];
  const next = { ...cfg, topics, urgentTopics, blockWords, declineText };
  await saveQnaConfig(db, next, null);
  await writeAudit(db, { actorId: null, action: "qna.settings", entityType: "app_config", entityId: KEY, before: qnaSettingsView(cfg), after: { ...qnaSettingsView(next), key: key.label } });
  return qnaSettingsView(next);
}

export const qnaKeyState = (k: QnaKey, now = Date.now()) => (k.revokedAt ? "revoked" : Date.parse(k.until) <= now ? "expired" : "active");

/** 대표만. 앱 비밀번호를 다시 넣어 Claude 열쇠를 발급한다. 열쇠는 이때 한 번만 돌려준다 */
export async function issueQnaKey(db: Db, actor: Actor, input: { label: string; days: number; password: string }, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new QnaError("Claude 열쇠는 대표가 발급합니다");
  await checkPassword(db, actor, input.password, "qna.key", KEY);
  const label = String(input.label ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 40) || "Claude";
  const days = Math.floor(Number(input.days));
  if (!Number.isFinite(days) || days < 1 || days > QNA_MAX_DAYS) throw new QnaError(`쓸 기간은 1~${QNA_MAX_DAYS}일 사이로 넣어 주세요`);
  const token = `${QNA_PREFIX}${randomToken(32)}`;
  const key: QnaKey = { id: randomToken(9), label, hash: sha256(token), hint: token.slice(0, QNA_PREFIX.length + 4), at: now.toISOString(), by: actor.id, until: new Date(now.getTime() + days * 86_400_000).toISOString(), revokedAt: null, lastAt: null, uses: 0 };
  const cfg = await loadQnaConfig(db);
  await saveQnaConfig(db, { ...cfg, keys: [...cfg.keys, key] }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "qna.key_issue", entityType: "app_config", entityId: KEY, after: { id: key.id, label, until: key.until } });
  return { token, key };
}

export async function revokeQnaKey(db: Db, actor: Actor, id: string, now = new Date()) {
  if (!actor.roles.includes("owner")) throw new QnaError("Claude 열쇠는 대표가 회수합니다");
  const cfg = await loadQnaConfig(db);
  const k = cfg.keys.find((x) => x.id === id);
  if (!k || k.revokedAt) throw new QnaError("그 열쇠를 찾지 못했거나 이미 회수했습니다");
  await saveQnaConfig(db, { ...cfg, keys: cfg.keys.map((x) => (x.id === id ? { ...x, revokedAt: now.toISOString() } : x)) }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "qna.key_revoke", entityType: "app_config", entityId: KEY, before: { id, label: k.label } });
}

/** 열쇠 확인. 맞으면 열쇠(쓴 시각·횟수를 남김), 아니면 null */
export async function findQnaKey(db: Db, token: string, now = new Date()): Promise<QnaKey | null> {
  if (!token.startsWith(QNA_PREFIX) || token.length < QNA_PREFIX.length + 20) return null;
  const cfg = await loadQnaConfig(db);
  const h = sha256(token);
  const k = cfg.keys.find((x) => x.hash === h);
  if (!k || qnaKeyState(k, now.getTime()) !== "active") return null;
  const used = { ...k, lastAt: now.toISOString(), uses: k.uses + 1 };
  await saveQnaConfig(db, { ...cfg, keys: cfg.keys.map((x) => (x.id === k.id ? used : x)) }, null);
  return used;
}

// ── 질문 ──
export const QNA_STATUS = { waiting: "답 기다림", review: "답 준비 중", answered: "답함", declined: "답하지 않음", closed: "해결됨" } as const;
export type QnaStatus = keyof typeof QNA_STATUS;
export const QNA_TONE: Record<QnaStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { waiting: "warn", review: "accent", answered: "ok", declined: "neutral", closed: "neutral" };
export const QNA_SOURCE: Record<string, string> = { claude: "개발자 답", declined: "답하지 않음" };
/** 답 번호: 질문 번호 + '-A'(대표 2026-12-24 "질문번호와 대답번호도") */
export const qnaAnswerNo = (docNo: string) => `${docNo}-A`;

/** 거를 낱말이 들어 있으면 그 낱말(띄어쓰기 무시) */
export function blockedWord(words: string[], ...texts: string[]) {
  const hay = texts.join(" ").replace(/\s+/g, "");
  return words.find((w) => w.trim() && hay.includes(w.replace(/\s+/g, ""))) ?? null;
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\r/g, "").trim().slice(0, max);

async function row(db: Db, id: string) {
  const [q] = await db.select().from(staffQuestion).where(eq(staffQuestion.id, id));
  if (!q) throw new QnaError("질문을 찾을 수 없습니다");
  return q;
}
type Q = typeof staffQuestion.$inferSelect;

/** 볼 수 있는 사람: 질문한 사람만. 개발자가 '모두에게 보이기'로 등록한 답은 모든 직원(대표도 따로 더 보지 않음) */
export const canSeeQuestion = (actor: Actor, q: Pick<Q, "askerId" | "shared">) => q.askerId === actor.id || q.shared;

export type AskInput = { topic: string; title: string; body: string; screen?: string; parentId?: string | null; urgent?: boolean; /** 오류 화면에서 넘어온 오류 번호 */ errorCode?: string };

/** 앱 오류·멈춤 질문에 붙일 오류 기록: 오류 화면에서 넘어온 번호, 그리고 이 직원의 지난 1시간 오류(연결 끊김 뺌) 최근 5건 */
async function recentErrors(db: Db, userId: string, code: string, now: Date) {
  const since = new Date(now.getTime() - 3_600_000);
  const rows = await db
    .select()
    .from(errorLog)
    .where(and(gte(errorLog.at, since), ne(errorLog.kind, "net"), or(eq(errorLog.userId, userId), ...(code ? [eq(errorLog.code, code)] : []))))
    .orderBy(desc(errorLog.at))
    .limit(5);
  return rows.map((e) => ({ at: e.at.toISOString(), code: e.code, kind: e.kind, message: e.message.slice(0, 300), path: e.path }));
}

/** 누구나 묻는다. 알림은 보내지 않는다(Claude 가 읽어 감). 대표에게 넘길 분야는 바로 '대표 답 필요' */
export async function askQuestion(db: Db, actor: Actor, input: AskInput, now = new Date()) {
  const cfg = await loadQnaConfig(db);
  const title = clean(input.title, 80);
  const body = clean(input.body, 3000);
  if (!title) throw new QnaError("무엇이 궁금한지 한 줄로 적어 주세요");
  if (!body) throw new QnaError("궁금한 내용을 적어 주세요(어떤 상황에서 무엇을 하려다 막혔는지)");
  const topic = cfg.topics.includes(input.topic) ? input.topic : (cfg.topics[0] ?? "기타");
  let parentId: string | null = null;
  if (input.parentId) {
    const p = await row(db, input.parentId);
    if (!canSeeQuestion(actor, p)) throw new QnaError("이어 물을 질문을 볼 수 없습니다");
    parentId = p.id;
  }
  const docNo = await nextDocNo(db, "QA", now);
  // 보안·기밀·개인정보 낱말이 있으면 Claude 가 읽지 않고 바로 '답하지 않음'(Claude 창구 목록에 안 나옴, 다음에 읽을 때 개발자에게 건수만 알림)
  const blocked = blockedWord(cfg.blockWords, title, body);
  const alwaysUrgent = cfg.urgentTopics.includes(topic);
  const urgent = !blocked && (!!input.urgent || alwaysUrgent);
  const errorRefs = alwaysUrgent && !blocked ? await recentErrors(db, actor.id, clean(input.errorCode, 40), now) : [];
  const [r] = await db
    .insert(staffQuestion)
    .values({
      docNo,
      askerId: actor.id,
      topic,
      title,
      body,
      screen: clean(input.screen, 200) || null,
      urgent,
      errorRefs,
      parentId,
      ...(blocked
        ? { status: "declined", answer: cfg.declineText.security, answerBasis: `답하지 않음: 거를 낱말`, answerSource: "declined", answeredAt: now, claudeNote: `거를 낱말 '${blocked}'` }
        : { status: "waiting" }),
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: staffQuestion.id });
  await writeAudit(db, { actorId: actor.id, action: "qna.ask", entityType: "staff_question", entityId: docNo, after: { topic, title, blocked } });
  return { id: r.id, docNo, blocked: !!blocked };
}

/** 질문한 사람이 답 전까지 사진을 붙인다(최대 6장) */
export async function addQuestionPhoto(db: Db, actor: Actor, id: string, bytes: Uint8Array) {
  const q = await row(db, id);
  if (q.askerId !== actor.id) throw new QnaError("질문한 사람이 사진을 붙입니다");
  if (q.status !== "waiting" && q.status !== "review") throw new QnaError("답이 온 질문에는 사진을 붙일 수 없습니다. 더 물을 것은 '이어서 묻기'로 올리세요");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new QnaError("사진이 비었거나 너무 큽니다(6MB까지)");
  const type = sniffImage(bytes);
  if (!type) throw new QnaError("사진 파일만 붙일 수 있습니다(JPG·PNG·WEBP)");
  if (q.photos.length >= QNA_PHOTO_MAX) throw new QnaError(`사진은 ${QNA_PHOTO_MAX}장까지입니다`);
  const path = await storeFile(`qa/${q.docNo}`, bytes, IMAGE_TYPES[type]);
  await db.update(staffQuestion).set({ photos: [...q.photos, path], updatedAt: new Date() }).where(eq(staffQuestion.id, id));
}
export async function removeQuestionPhoto(db: Db, actor: Actor, id: string, path: string) {
  const q = await row(db, id);
  if (q.askerId !== actor.id) throw new QnaError("질문한 사람이 사진을 뺍니다");
  await db.update(staffQuestion).set({ photos: q.photos.filter((p) => p !== path), updatedAt: new Date() }).where(eq(staffQuestion.id, id));
}

/** 질문한 사람: 답을 받고 '해결됐어요'(도움 됨)·'도움 안 됨'·(답하지 않음이면) '확인했어요'로 닫는다 */
export async function closeQuestion(db: Db, actor: Actor, id: string, helpful: boolean, now = new Date()) {
  const q = await row(db, id);
  if (q.askerId !== actor.id) throw new QnaError("질문한 사람이 닫습니다");
  if (q.status !== "answered" && q.status !== "declined") throw new QnaError("답을 받은 뒤에 닫을 수 있습니다");
  await db.update(staffQuestion).set({ status: "closed", helpful, closedAt: now, updatedAt: now }).where(eq(staffQuestion.id, id));
  await writeAudit(db, { actorId: actor.id, action: "qna.close", entityType: "staff_question", entityId: q.docNo, after: { helpful } });
}

// ── 목록 ──
export type QnaFilter = "mine" | "shared";
export async function listQuestions(db: Db, actor: Actor, f: QnaFilter) {
  return db
    .select({ q: staffQuestion, asker: appUser.name })
    .from(staffQuestion)
    .innerJoin(appUser, eq(appUser.id, staffQuestion.askerId))
    .where(f === "shared" ? eq(staffQuestion.shared, true) : eq(staffQuestion.askerId, actor.id))
    .orderBy(desc(staffQuestion.createdAt))
    .limit(300);
}

export async function getQuestion(db: Db, actor: Actor, id: string) {
  const q = await row(db, id);
  if (!canSeeQuestion(actor, q)) throw new QnaError("질문한 사람만 볼 수 있는 질문입니다");
  const [u] = await db.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, q.askerId));
  const parent = q.parentId ? await row(db, q.parentId).catch(() => null) : null;
  const children = await db.select({ id: staffQuestion.id, docNo: staffQuestion.docNo, title: staffQuestion.title, status: staffQuestion.status, askerId: staffQuestion.askerId, shared: staffQuestion.shared }).from(staffQuestion).where(eq(staffQuestion.parentId, q.id));
  return { q, askerName: u?.name ?? "-", parent: parent && canSeeQuestion(actor, parent) ? parent : null, children: children.filter((c) => canSeeQuestion(actor, c)) };
}

// ── Claude 창구(열쇠) ──
/**
 * Claude 가 읽어 갈 질문: 답 기다림(급함 먼저). 질문자 이름·역할·권한표 업무·앞 질문과 답·사진 주소·앱 오류를 함께 준다.
 * 답 준비 중(Claude 가 개발자 확인을 기다리는 초안)은 따로 준다. 거를 낱말에 걸려 닫힌 질문은 지난 7일 건수만 준다(내용은 안 줌)
 */
export async function claudeInbox(db: Db, key: QnaKey, now = new Date()) {
  const rows = await db
    .select({ q: staffQuestion, asker: appUser.name })
    .from(staffQuestion)
    .innerJoin(appUser, eq(appUser.id, staffQuestion.askerId))
    .where(inArray(staffQuestion.status, ["waiting", "review"]))
    .orderBy(desc(staffQuestion.urgent), staffQuestion.createdAt)
    .limit(50);
  const askerIds = [...new Set(rows.map((r) => r.q.askerId))];
  const roles = askerIds.length ? await db.select({ u: userRole.userId, r: userRole.role }).from(userRole).where(inArray(userRole.userId, askerIds)) : [];
  const parentIds = rows.map((r) => r.q.parentId).filter(Boolean) as string[];
  const parents = parentIds.length ? await db.select().from(staffQuestion).where(inArray(staffQuestion.id, parentIds)) : [];
  const [blocked] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(staffQuestion)
    .where(and(eq(staffQuestion.answerBasis, "답하지 않음: 거를 낱말"), gte(staffQuestion.createdAt, new Date(now.getTime() - 7 * 86_400_000))));
  await writeAudit(db, { actorId: null, action: "qna.claude_read", entityType: "staff_question", entityId: null, after: { key: key.label, n: rows.length } });
  const roleOf = (u: string) => roles.filter((r) => r.u === u).map((r) => r.r as Role);
  const one = ({ q, asker }: (typeof rows)[number]) => {
    const p = parents.find((x) => x.id === q.parentId);
    return {
      id: q.id,
      docNo: q.docNo,
      status: q.status,
      topic: q.topic,
      urgent: q.urgent,
      errors: q.errorRefs,
      title: q.title,
      body: q.body,
      screen: q.screen,
      askedAt: q.createdAt.toISOString(),
      asker: {
        name: asker,
        roles: roleOf(q.askerId).map((r) => ROLE_LABEL[r] ?? r),
        /** 이 직원이 할 수 있는 업무(권한표). 여기 없는 업무는 답하지 않는다 */
        perms: PERM_KEYS.filter((k) => can({ roles: roleOf(q.askerId) }, k)).map((k) => PERMS[k].label),
      },
      photos: q.photos.map((_, i) => `/api/qna/questions/${q.id}/photos/${i}`),
      parent: p ? { docNo: p.docNo, title: p.title, body: p.body, answer: p.answer } : null,
      draft: q.status === "review" ? { answer: q.draft, basis: q.draftBasis, at: q.draftAt?.toISOString() ?? null } : null,
    };
  };
  return {
    /** 답하지 않을 질문(대표 2026-12-24). 걸리면 { decline: 까닭, note } 로 보낸다 */
    declineRules: {
      security: "앱 보안·기밀: 서버·접속 주소·비밀번호·열쇠·보안 설정·약점, 코드 속 비밀값, 회사 기밀(원가·이윤·거래 조건 등)",
      privacy: "개인정보: 고객·직원의 연락처·주소·주민번호·계좌·급여·건강 등, 다른 사람에 관한 정보",
      scope: "권한 밖: asker.perms 에 없는 업무를 하는 방법이나 그 화면의 자료(앱 사용법 설명도 권한 안 업무만)",
      decision: "운영 결정: 근무·급여·휴가·작업 배정·고객 응대 방침 등 대표·관리감독자가 정할 일(개발자 권한 밖)",
    },
    blockedLast7Days: blocked?.n ?? 0,
    waiting: rows.filter((r) => r.q.status === "waiting").map(one),
    preparing: rows.filter((r) => r.q.status === "review").map(one),
  };
}

/** Claude 창구: 질문 사진 한 장(답 기다림·답 준비 중일 때만) */
export async function claudePhoto(db: Db, id: string, n: number) {
  const q = await row(db, id);
  if (q.status !== "waiting" && q.status !== "review") throw new QnaError("답이 끝난 질문입니다");
  const path = q.photos[n];
  if (!path) throw new QnaError("그 사진이 없습니다");
  return { path, bytes: await readStored(path) };
}

/**
 * Claude 가 넣는다(개발자와의 대화에서 정한 대로).
 * - { hold: true, answer, basis }: 초안을 두고 '답 준비 중'(직원에게는 '답 준비 중'만 보임, 초안은 앱 화면에 안 보임)
 * - { answer, basis, shared? }: 최종 답 등록(질문한 직원에게 알림). shared 면 모든 직원이 보는 질문으로
 * - { decline: security|privacy|scope|decision, note }: 답하지 않음(설정의 안내 글)
 */
export async function claudeAnswer(db: Db, key: QnaKey, id: string, input: { answer?: string; basis?: string; hold?: boolean; shared?: boolean; decline?: string; note?: string }, now = new Date()) {
  const q = await row(db, id);
  if (q.status !== "waiting" && q.status !== "review") throw new QnaError(`답 기다림·답 준비 중인 질문만 답할 수 있습니다(지금: ${QNA_STATUS[q.status as QnaStatus] ?? q.status})`);
  const note = clean(input.note, 1000) || null;
  const done = async (set: Partial<Q>, action: string, after: Record<string, unknown>) => {
    await db.update(staffQuestion).set({ ...set, claudeNote: note, updatedAt: now }).where(eq(staffQuestion.id, id));
    await writeAudit(db, { actorId: null, action, entityType: "staff_question", entityId: q.docNo, after: { key: key.label, ...after } });
  };
  if (input.decline) {
    const why = input.decline as QnaDecline;
    if (!(why in QNA_DECLINE)) throw new QnaError("decline 은 security·privacy·scope·decision 가운데 하나입니다");
    const cfg = await loadQnaConfig(db);
    await done({ status: "declined", answer: cfg.declineText[why], answerBasis: `답하지 않음: ${QNA_DECLINE[why]}`, answerSource: "declined", answeredAt: now }, "qna.decline", { why, note });
    await notifyUser(db, q.askerId, `답이 왔습니다(${qnaAnswerNo(q.docNo)}): ${q.title}`, `qna-answer-${q.id}-${now.getTime()}`, `/qna/${q.id}`, { always: true });
    return { status: "declined" as const, answerNo: qnaAnswerNo(q.docNo) };
  }
  const answer = clean(input.answer, 6000);
  if (!answer) throw new QnaError("답(answer)이 비었습니다");
  const basis = clean(input.basis, 1000) || null;
  if (input.hold) {
    await done({ status: "review", draft: answer, draftBasis: basis, draftAt: now }, "qna.claude_draft", {});
    return { status: "review" as const };
  }
  await done({ status: "answered", answer, answerBasis: basis, answerSource: "claude", answeredAt: now, shared: !!input.shared }, "qna.claude_answer", { shared: !!input.shared });
  // 묻고 기다리는 사람이 꼭 받아야 하는 알림이라 작업자 알림 거르기를 건너뛴다
  await notifyUser(db, q.askerId, `답이 왔습니다(${qnaAnswerNo(q.docNo)}): ${q.title}`, `qna-answer-${q.id}-${now.getTime()}`, `/qna/${q.id}`, { always: true });
  return { status: "answered" as const, answerNo: qnaAnswerNo(q.docNo) };
}
