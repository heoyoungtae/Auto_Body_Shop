// 직원 Q&A(대표 2026-12-23 "앱에서 직원 Q&A 화면들 만들어 두고 네가 읽어와 답변등록"):
// 직원이 앱 사용법·작업 방법·규정을 묻는다(사진 붙이기 가능) → Claude 가 Claude 전용 열쇠(설정 › 직원 Q&A)로
// 답 기다리는 질문과 사진을 읽어 가 앱·표준서·설정을 보고 답을 넣는다.
// 답 등록 방식(설정): review 대표가 확인한 뒤 등록(처음 값) · direct 바로 등록.
// 근거가 없는 질문(급여 결정·대표 판단)은 Claude 가 짐작해 답하지 않고 '대표 답 필요'로 넘긴다.
// 열쇠는 질문 읽기·사진 받기·답 넣기만 할 수 있다(다른 자료는 못 읽고 못 고침).
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, errorLog, staffQuestion, userRole } from "@/db/schema";
import { randomToken, sha256 } from "@/modules/auth/crypto";
import { can, PERM_KEYS, PERMS } from "@/modules/auth/permissions";
import { ROLE_LABEL, type Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { nextDocNo } from "@/modules/platform/docno";
import { UserError } from "@/modules/platform/errors";
import { notifyRole, notifyUser } from "@/modules/platform/notify";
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

export const QNA_MODES = { review: "대표가 확인한 뒤 등록", direct: "바로 등록" } as const;
export type QnaMode = keyof typeof QNA_MODES;
export const QNA_DEFAULT_TOPICS = ["앱 오류·멈춤", "앱 사용법", "작업 방법", "품질·검사", "안전", "근태·급여", "규정·서류", "기타"];

export type QnaKey = { id: string; label: string; hash: string; hint: string; at: string; by: string | null; until: string; revokedAt: string | null; lastAt: string | null; uses: number };
export type QnaConfig = {
  mode: QnaMode;
  topics: string[];
  /** Claude 가 짐작하지 말고 대표에게 넘길 분야 */
  ownerTopics: string[];
  keys: QnaKey[];
  /** 고르면 늘 급함(대표에게 바로 알림)인 분야(대표 2026-12-24 "응급조치는 앱에 대한 것") */
  urgentTopics: string[];
  /** 거를 낱말: 질문에 들어 있으면 Claude 에게 보내지 않고 대표에게 넘긴다(대표 2026-12-24 "보안·기밀·개인정보는 대답하지 않는다") */
  blockWords: string[];
  /** Claude 가 답하지 않을 때 질문한 직원에게 보이는 글(까닭별) */
  declineText: Record<QnaDecline, string>;
};
/** 답하지 않는 까닭(대표 2026-12-24): 앱 보안·기밀, 개인정보, 그 직원 권한 밖 */
export const QNA_DECLINE = { security: "앱 보안·기밀", privacy: "개인정보", scope: "권한 밖" } as const;
export type QnaDecline = keyof typeof QNA_DECLINE;
export const QNA_DECLINE_TEXT: Record<QnaDecline, string> = {
  security: "앱 보안·서버·비밀번호 같은 기밀에 관한 질문에는 답하지 않습니다. 꼭 필요하면 대표에게 직접 물어 주세요.",
  privacy: "고객·직원의 개인정보에 관한 질문에는 답하지 않습니다. 업무에 필요하면 해당 화면의 권한을 가진 담당자에게 물어 주세요.",
  scope: "지금 계정의 권한 밖 업무에 관한 질문이라 답하지 않습니다. 그 업무를 맡은 담당자나 대표에게 물어 주세요.",
};
export const QNA_BLOCK_WORDS = ["비밀번호", "암호", "열쇠", "토큰", "서버 주소", "관리자 계정", "해킹", "보안 설정", "주민등록번호", "주민번호", "계좌번호", "개인정보", "다른 직원 급여", "연봉"];
const EMPTY: QnaConfig = { mode: "review", topics: QNA_DEFAULT_TOPICS, ownerTopics: ["근태·급여"], urgentTopics: ["앱 오류·멈춤"], keys: [], blockWords: QNA_BLOCK_WORDS, declineText: QNA_DECLINE_TEXT };

export async function loadQnaConfig(db: Db): Promise<QnaConfig> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return { ...EMPTY, ...((c?.data ?? {}) as Partial<QnaConfig>) };
}
async function saveQnaConfig(db: Db, cfg: QnaConfig, by: string | null) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: cfg, updatedBy: by, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: cfg, updatedBy: by, updatedAt: new Date() } });
}

const lines = (s: string, max = 20) => [...new Set(String(s ?? "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean))].slice(0, max);

/** 대표만. 답 등록 방식·분야 목록·대표에게 넘길 분야 */
export async function saveQnaSettings(db: Db, actor: Actor, input: { mode: string; topics: string; ownerTopics: string[]; urgentTopics: string[]; blockWords: string; declineText: Partial<Record<QnaDecline, string>> }) {
  if (!can(actor, "qna.answer")) throw new QnaError("직원 Q&A 설정은 대표가 바꿉니다");
  const cfg = await loadQnaConfig(db);
  const mode: QnaMode = input.mode === "direct" ? "direct" : "review";
  const topics = lines(input.topics);
  if (!topics.length) throw new QnaError("분야를 하나 이상 적어 주세요");
  const ownerTopics = input.ownerTopics.filter((t) => topics.includes(t));
  const urgentTopics = input.urgentTopics.filter((t) => topics.includes(t));
  const blockWords = lines(input.blockWords, 60);
  const declineText = Object.fromEntries((Object.keys(QNA_DECLINE) as QnaDecline[]).map((k) => [k, clean(input.declineText[k], 500) || QNA_DECLINE_TEXT[k]])) as Record<QnaDecline, string>;
  await saveQnaConfig(db, { ...cfg, mode, topics, ownerTopics, urgentTopics, blockWords, declineText }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "qna.settings", entityType: "app_config", entityId: KEY, before: { mode: cfg.mode, topics: cfg.topics, ownerTopics: cfg.ownerTopics }, after: { mode, topics, ownerTopics, urgentTopics } });
}

export const qnaKeyState = (k: QnaKey, now = Date.now()) => (k.revokedAt ? "revoked" : Date.parse(k.until) <= now ? "expired" : "active");

/** 대표만. 앱 비밀번호를 다시 넣어 Claude 열쇠를 발급한다. 열쇠는 이때 한 번만 돌려준다 */
export async function issueQnaKey(db: Db, actor: Actor, input: { label: string; days: number; password: string }, now = new Date()) {
  if (!can(actor, "qna.answer")) throw new QnaError("Claude 열쇠는 대표가 발급합니다");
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
  if (!can(actor, "qna.answer")) throw new QnaError("Claude 열쇠는 대표가 회수합니다");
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
export const QNA_STATUS = { waiting: "답 기다림", review: "대표 확인 대기", owner: "대표 답 필요", answered: "답함", declined: "답하지 않음", closed: "해결됨" } as const;
export type QnaStatus = keyof typeof QNA_STATUS;
export const QNA_TONE: Record<QnaStatus, "neutral" | "ok" | "warn" | "danger" | "accent"> = { waiting: "warn", review: "accent", owner: "danger", answered: "ok", declined: "neutral", closed: "neutral" };
export const QNA_SOURCE: Record<string, string> = { claude: "Claude 답", claude_edited: "Claude 답(대표가 고침)", owner: "대표 답", declined: "답하지 않음" };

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

/** 볼 수 있는 사람: 질문한 사람·대표(권한 qna.answer), 모두에게 보이기를 켠 질문은 모든 직원 */
export const canSeeQuestion = (actor: Actor, q: Pick<Q, "askerId" | "shared">) => q.askerId === actor.id || q.shared || can(actor, "qna.answer");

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
  // 보안·기밀·개인정보 낱말이 있으면 Claude 에게 보내지 않는다(Claude 창구 목록에 안 나옴)
  const blocked = blockedWord(cfg.blockWords, title, body);
  const toOwner = cfg.ownerTopics.includes(topic) || !!blocked;
  const alwaysUrgent = cfg.urgentTopics.includes(topic);
  const urgent = !!input.urgent || alwaysUrgent;
  const errorRefs = alwaysUrgent ? await recentErrors(db, actor.id, clean(input.errorCode, 40), now) : [];
  const [r] = await db
    .insert(staffQuestion)
    .values({ docNo, askerId: actor.id, topic, title, body, screen: clean(input.screen, 200) || null, urgent, errorRefs, parentId, status: toOwner ? "owner" : "waiting", claudeNote: blocked ? `거를 낱말 '${blocked}'이(가) 있어 Claude 에게 보내지 않았습니다(설정 › 직원 Q&A)` : toOwner ? `'${topic}' 분야는 설정에서 대표가 답하도록 정했습니다` : null, createdAt: now, updatedAt: now })
    .returning({ id: staffQuestion.id });
  await writeAudit(db, { actorId: actor.id, action: "qna.ask", entityType: "staff_question", entityId: docNo, after: { topic, title } });
  if (toOwner) await notifyRole(db, "owner", `직원 질문(대표 답 필요${blocked ? "·거른 질문" : ""}): ${title}`, `qna-owner-${r.id}`, `/qna/${r.id}`, { actorId: actor.id });
  // 급함: Claude 가 1시간마다 읽기 전에 대표가 Claude 에게 바로 답하게 할 수 있도록 알린다
  else if (urgent) await notifyRole(db, "owner", `급한 직원 질문: ${title} — Claude 에게 바로 답하게 하려면 Claude 대화창에 알려 주세요`, `qna-urgent-${r.id}`, `/qna/${r.id}`, { actorId: actor.id });
  return { id: r.id, docNo, toOwner };
}

/** 질문한 사람이 답 전까지 사진을 붙인다(최대 6장) */
export async function addQuestionPhoto(db: Db, actor: Actor, id: string, bytes: Uint8Array) {
  const q = await row(db, id);
  if (q.askerId !== actor.id && !can(actor, "qna.answer")) throw new QnaError("질문한 사람이 사진을 붙입니다");
  if (q.status === "closed") throw new QnaError("해결된 질문입니다");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new QnaError("사진이 비었거나 너무 큽니다(6MB까지)");
  const type = sniffImage(bytes);
  if (!type) throw new QnaError("사진 파일만 붙일 수 있습니다(JPG·PNG·WEBP)");
  if (q.photos.length >= QNA_PHOTO_MAX) throw new QnaError(`사진은 ${QNA_PHOTO_MAX}장까지입니다`);
  const path = await storeFile(`qa/${q.docNo}`, bytes, IMAGE_TYPES[type]);
  await db.update(staffQuestion).set({ photos: [...q.photos, path], updatedAt: new Date() }).where(eq(staffQuestion.id, id));
}
export async function removeQuestionPhoto(db: Db, actor: Actor, id: string, path: string) {
  const q = await row(db, id);
  if (q.askerId !== actor.id && !can(actor, "qna.answer")) throw new QnaError("질문한 사람이 사진을 뺍니다");
  await db.update(staffQuestion).set({ photos: q.photos.filter((p) => p !== path), updatedAt: new Date() }).where(eq(staffQuestion.id, id));
}

/** 질문한 사람: 답을 받고 '해결됐어요'(도움 됨) 또는 '도움 안 됨'으로 닫는다 */
export async function closeQuestion(db: Db, actor: Actor, id: string, helpful: boolean, now = new Date()) {
  const q = await row(db, id);
  if (q.askerId !== actor.id && !can(actor, "qna.answer")) throw new QnaError("질문한 사람이 닫습니다");
  if (q.status !== "answered" && q.status !== "declined") throw new QnaError("답을 받은 뒤에 닫을 수 있습니다");
  await db.update(staffQuestion).set({ status: "closed", helpful, closedAt: now, updatedAt: now }).where(eq(staffQuestion.id, id));
  await writeAudit(db, { actorId: actor.id, action: "qna.close", entityType: "staff_question", entityId: q.docNo, after: { helpful } });
}

/** 대표: 모든 직원에게 보이기(자주 묻는 질문으로) 켜고 끄기 */
export async function shareQuestion(db: Db, actor: Actor, id: string, shared: boolean) {
  if (!can(actor, "qna.answer")) throw new QnaError("모든 직원에게 보이기는 대표가 정합니다");
  const q = await row(db, id);
  await db.update(staffQuestion).set({ shared, updatedAt: new Date() }).where(eq(staffQuestion.id, id));
  await writeAudit(db, { actorId: actor.id, action: shared ? "qna.share" : "qna.unshare", entityType: "staff_question", entityId: q.docNo });
}

async function publish(db: Db, q: Q, answer: string, basis: string | null, source: string, by: string | null, now: Date) {
  await db
    .update(staffQuestion)
    .set({ status: "answered", answer, answerBasis: basis, answerSource: source, answeredBy: by, answeredAt: now, updatedAt: now })
    .where(eq(staffQuestion.id, q.id));
  // 묻고 기다리는 사람이 꼭 받아야 하는 알림이라 작업자 알림 거르기를 건너뛴다
  await notifyUser(db, q.askerId, `질문에 답이 왔습니다: ${q.title}`, `qna-answer-${q.id}-${now.getTime()}`, `/qna/${q.id}`, { always: true });
}

/** 대표: Claude 초안을 그대로 또는 고쳐서 등록하거나, 직접 답을 써서 등록한다 */
export async function ownerAnswer(db: Db, actor: Actor, id: string, input: { answer: string; basis?: string }, now = new Date()) {
  if (!can(actor, "qna.answer")) throw new QnaError("답 등록은 대표가 합니다");
  const q = await row(db, id);
  if (q.status === "closed") throw new QnaError("해결된 질문입니다");
  const answer = clean(input.answer, 6000);
  if (!answer) throw new QnaError("답을 적어 주세요");
  const basis = clean(input.basis ?? "", 1000) || null;
  const source = q.draft ? (q.draft.trim() === answer && (q.draftBasis ?? null) === basis ? "claude" : "claude_edited") : "owner";
  await publish(db, q, answer, basis, source, actor.id, now);
  await writeAudit(db, { actorId: actor.id, action: source === "owner" ? "qna.owner_answer" : "qna.approve", entityType: "staff_question", entityId: q.docNo, after: { source } });
  return { source };
}

/** 대표: Claude 에게 다시 답하게 돌려보낸다(메모를 남기면 Claude 가 읽음) */
export async function returnToClaude(db: Db, actor: Actor, id: string, note: string, now = new Date()) {
  if (!can(actor, "qna.answer")) throw new QnaError("대표가 돌려보냅니다");
  const q = await row(db, id);
  if (q.status !== "review" && q.status !== "owner" && q.status !== "declined") throw new QnaError("확인 대기·대표 답 필요·답하지 않음인 질문만 돌려보냅니다");
  await db.update(staffQuestion).set({ status: "waiting", claudeNote: clean(note, 1000) ? `대표: ${clean(note, 1000)}` : q.claudeNote, updatedAt: now }).where(eq(staffQuestion.id, id));
  await writeAudit(db, { actorId: actor.id, action: "qna.return", entityType: "staff_question", entityId: q.docNo });
}

// ── 목록 ──
export type QnaFilter = "todo" | "mine" | "shared" | "all";
export async function listQuestions(db: Db, actor: Actor, f: QnaFilter) {
  const owner = can(actor, "qna.answer");
  const where =
    f === "mine" || (!owner && f === "todo")
      ? eq(staffQuestion.askerId, actor.id)
      : f === "shared"
        ? eq(staffQuestion.shared, true)
        : f === "todo"
          ? inArray(staffQuestion.status, ["review", "owner", "waiting"])
          : owner
            ? sql`true`
            : or(eq(staffQuestion.askerId, actor.id), eq(staffQuestion.shared, true));
  return db
    .select({ q: staffQuestion, asker: appUser.name })
    .from(staffQuestion)
    .innerJoin(appUser, eq(appUser.id, staffQuestion.askerId))
    .where(where)
    .orderBy(desc(staffQuestion.createdAt))
    .limit(300);
}

export async function getQuestion(db: Db, actor: Actor, id: string) {
  const q = await row(db, id);
  if (!canSeeQuestion(actor, q)) throw new QnaError("질문한 사람과 대표만 볼 수 있는 질문입니다");
  const ids = [q.askerId, q.answeredBy].filter(Boolean) as string[];
  const names = new Map((await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids))).map((u) => [u.id, u.name]));
  const parent = q.parentId ? await row(db, q.parentId).catch(() => null) : null;
  const children = await db.select({ id: staffQuestion.id, docNo: staffQuestion.docNo, title: staffQuestion.title, status: staffQuestion.status }).from(staffQuestion).where(eq(staffQuestion.parentId, q.id));
  return { q, names, parent: parent && canSeeQuestion(actor, parent) ? parent : null, children };
}

/** 메뉴 숫자: 대표는 확인할 것(확인 대기+대표 답 필요), 직원은 아직 안 닫은 내 답 */
export async function qnaCount(db: Db, actor: Actor) {
  const where = can(actor, "qna.answer") ? inArray(staffQuestion.status, ["review", "owner"]) : and(eq(staffQuestion.askerId, actor.id), eq(staffQuestion.status, "answered"));
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(staffQuestion).where(where);
  return r?.n ?? 0;
}

// ── Claude 창구(열쇠) ──
/** Claude 가 읽어 갈 질문: 답 기다림(대표가 돌려보낸 것 포함). 질문자 이름·역할·앞 질문과 답·사진 주소를 함께 준다 */
export async function claudeInbox(db: Db, key: QnaKey) {
  const cfg = await loadQnaConfig(db);
  const rows = await db.select({ q: staffQuestion, asker: appUser.name }).from(staffQuestion).innerJoin(appUser, eq(appUser.id, staffQuestion.askerId)).where(eq(staffQuestion.status, "waiting")).orderBy(staffQuestion.createdAt).limit(50);
  const askerIds = [...new Set(rows.map((r) => r.q.askerId))];
  const roles = askerIds.length ? await db.select({ u: userRole.userId, r: userRole.role }).from(userRole).where(inArray(userRole.userId, askerIds)) : [];
  const parentIds = rows.map((r) => r.q.parentId).filter(Boolean) as string[];
  const parents = parentIds.length ? await db.select().from(staffQuestion).where(inArray(staffQuestion.id, parentIds)) : [];
  await writeAudit(db, { actorId: null, action: "qna.claude_read", entityType: "staff_question", entityId: null, after: { key: key.label, n: rows.length } });
  const roleOf = (u: string) => roles.filter((r) => r.u === u).map((r) => r.r as Role);
  return {
    mode: cfg.mode,
    ownerTopics: cfg.ownerTopics,
    /** 답하지 않을 질문(대표 2026-12-24). 걸리면 { decline: 까닭, note } 로 보낸다 */
    declineRules: {
      security: "앱 보안·기밀: 서버·접속 주소·비밀번호·열쇠·보안 설정·약점, 코드 속 비밀값, 회사 기밀(원가·이윤·거래 조건 등)",
      privacy: "개인정보: 고객·직원의 연락처·주소·주민번호·계좌·급여·건강 등, 다른 사람에 관한 정보",
      scope: "권한 밖: asker.perms 에 없는 업무를 하는 방법이나 그 화면의 자료(앱 사용법 설명도 권한 안 업무만)",
    },
    questions: rows.map(({ q, asker }) => {
      const p = parents.find((x) => x.id === q.parentId);
      return {
        id: q.id,
        docNo: q.docNo,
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
        ownerNote: q.claudeNote,
        photos: q.photos.map((_, i) => `/api/qna/questions/${q.id}/photos/${i}`),
        parent: p ? { docNo: p.docNo, title: p.title, body: p.body, answer: p.answer } : null,
      };
    }),
  };
}

/** Claude 창구: 질문 사진 한 장(질문이 답 기다림·확인 대기일 때만) */
export async function claudePhoto(db: Db, id: string, n: number) {
  const q = await row(db, id);
  if (q.status === "closed") throw new QnaError("해결된 질문입니다");
  const path = q.photos[n];
  if (!path) throw new QnaError("그 사진이 없습니다");
  return { path, bytes: await readStored(path) };
}

/**
 * Claude 가 답을 넣는다. needOwner 면 답하지 않고 대표에게 넘긴다(note 에 까닭).
 * 설정이 review 면 초안으로(대표 알림), direct 면 바로 등록(질문자 알림).
 */
export async function claudeAnswer(db: Db, key: QnaKey, id: string, input: { answer?: string; basis?: string; needOwner?: boolean; decline?: string; note?: string }, now = new Date()) {
  const q = await row(db, id);
  if (q.status !== "waiting") throw new QnaError(`답 기다림인 질문만 답할 수 있습니다(지금: ${QNA_STATUS[q.status as QnaStatus] ?? q.status})`);
  const note = clean(input.note, 1000) || null;
  if (input.decline) {
    const why = input.decline as QnaDecline;
    if (!(why in QNA_DECLINE)) throw new QnaError("decline 은 security·privacy·scope 가운데 하나입니다");
    const cfg = await loadQnaConfig(db);
    await db
      .update(staffQuestion)
      .set({ status: "declined", answer: cfg.declineText[why] ?? QNA_DECLINE_TEXT[why], answerBasis: `답하지 않음: ${QNA_DECLINE[why]}`, answerSource: "declined", answeredAt: now, claudeNote: note, updatedAt: now })
      .where(eq(staffQuestion.id, id));
    await writeAudit(db, { actorId: null, action: "qna.decline", entityType: "staff_question", entityId: q.docNo, after: { key: key.label, why, note } });
    await notifyUser(db, q.askerId, `질문에 답이 왔습니다: ${q.title}`, `qna-answer-${q.id}-${now.getTime()}`, `/qna/${q.id}`, { always: true });
    // 보안·개인정보를 묻는 질문은 대표가 알아야 한다(권한 밖은 알리지 않음, 알림 줄이기)
    if (why !== "scope") await notifyRole(db, "owner", `Claude 가 답하지 않은 질문(${QNA_DECLINE[why]}): ${q.title}`, `qna-decline-${q.id}`, `/qna/${q.id}`);
    return { status: "declined" as const };
  }
  if (input.needOwner) {
    if (!note) throw new QnaError("대표에게 넘기는 까닭(note)을 적어 주세요");
    await db.update(staffQuestion).set({ status: "owner", claudeNote: note, draft: clean(input.answer, 6000) || null, draftBasis: clean(input.basis, 1000) || null, draftAt: input.answer ? now : null, updatedAt: now }).where(eq(staffQuestion.id, id));
    await writeAudit(db, { actorId: null, action: "qna.need_owner", entityType: "staff_question", entityId: q.docNo, after: { key: key.label, note } });
    await notifyRole(db, "owner", `직원 질문(대표 답 필요): ${q.title}`, `qna-owner-${q.id}-${now.getTime()}`, `/qna/${q.id}`);
    return { status: "owner" as const };
  }
  const answer = clean(input.answer, 6000);
  if (!answer) throw new QnaError("답(answer)이 비었습니다");
  const basis = clean(input.basis, 1000) || null;
  const cfg = await loadQnaConfig(db);
  if (cfg.mode === "direct") {
    await db.update(staffQuestion).set({ draft: answer, draftBasis: basis, draftAt: now, claudeNote: note }).where(eq(staffQuestion.id, id));
    await publish(db, q, answer, basis, "claude", null, now);
    await writeAudit(db, { actorId: null, action: "qna.claude_answer", entityType: "staff_question", entityId: q.docNo, after: { key: key.label } });
    return { status: "answered" as const };
  }
  await db.update(staffQuestion).set({ status: "review", draft: answer, draftBasis: basis, draftAt: now, claudeNote: note, updatedAt: now }).where(eq(staffQuestion.id, id));
  await writeAudit(db, { actorId: null, action: "qna.claude_draft", entityType: "staff_question", entityId: q.docNo, after: { key: key.label } });
  await notifyRole(db, "owner", `Claude 답 확인 대기: ${q.title}`, `qna-review-${q.id}-${now.getTime()}`, `/qna/${q.id}`);
  return { status: "review" as const };
}
