// 읽기 전용 개발자 창구(대표 2026-12-19 "개발자 계정을 만들고 직접 서버에 들어가게 하자" → '앱에 읽기 전용 개발자 창구'):
// 대표가 설정 › 서버에서 개발자 열쇠를 발급·회수한다. 열쇠를 가진 쪽은 /api/dev/query 로 조회(SELECT)만 할 수 있다.
// 지키는 것: 쓰기 불가(읽기 전용 트랜잭션 + 조회 권한만 가진 DB 역할), 비밀 칸·로그인 표는 못 봄, 문장 하나만,
// 쓸 때마다 감사 기록, 열쇠마다 하루 첫 사용은 대표 알림, 만료일 지나면 저절로 못 씀.
// 같은 열쇠로 차 사진 보기(/api/dev/photo, 대표 2026-12-25 "따로 고쳐라")도 한다: 차 사진 폴더의 사진·동영상만, 받을 때마다 감사 기록.
// 같은 열쇠로 개발자 Q&A 창구(/api/qna/)도 쓴다(대표 2026-12-24 "토큰을 하나로 통합"): 질문 읽기·답 넣기·그 창구 설정만, 다른 자료는 여전히 읽기만.
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { decrypt, encrypt, randomToken, sha256 } from "@/modules/auth/crypto";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
import { readStored } from "./storage";
import { checkPassword } from "./server-vault";
import { GMAIL, type SmtpLogin, validMailAddr } from "./smtp";

const KEY = "dev_access";
type Actor = { id: string; roles: readonly Role[] };

/** 열쇠 앞머리. 바깥 보안(외국 접속 막기)이 이 앞머리만 보고 창구 주소를 지나가게 한다(열쇠 확인은 창구가 함) */
export const DEV_PREFIX = "absdev_";
/** 발급 기간 한도(일). 대표 2026-12-24 "1-30이니 1년으로 늘리라" */
export const DEV_MAX_DAYS = 365;
/** 한 번에 돌려주는 줄 수 한도 */
export const DEV_MAX_ROWS = 5000;
/** 한 문장 시간 한도(초) */
export const DEV_TIMEOUT_SEC = 20;
/** 열쇠 하나가 1분에 보낼 수 있는 조회 수 */
export const DEV_PER_MIN = 60;
/** 조회 권한만 가진 DB 역할 */
export const DEV_ROLE = "abs_dev_ro";
/** 통째로 못 보는 표: 로그인·인증 기록, 비밀값이 섞일 수 있는 설정·발송 설정.
 *  회사 설정은 비밀값을 지운 보기 dev_app_config 로 읽는다(마이그레이션 0154, 대표 2026-12-20) */
export const DEV_HIDDEN_TABLES = ["session", "carbook_session", "carbook_otp", "app_config", "messaging_config"] as const;
/** 못 보는 칸 이름(정규식, PostgreSQL ~): 비밀번호·토큰·PIN·암호화·해시 값 */
export const DEV_HIDDEN_COLS = "(^|_)(password|secret|secrets|token|otp|pin)(_|$)|_(enc|hash)$";

export type DevKey = {
  id: string;
  label: string;
  /** 열쇠의 sha256(열쇠 자체는 저장하지 않음) */
  hash: string;
  /** 화면에 보일 앞 몇 글자 */
  hint: string;
  at: string;
  by: string | null;
  until: string;
  revokedAt: string | null;
  lastAt: string | null;
  lastIp: string | null;
  uses: number;
};
/** 개발자 메일(개발자 2026-12-24): 새 질문을 개발자 메일로 보낸다. 대표 화면에는 없다("대표가 바꿀 필요가 없는 건데?").
 *  주소는 개발자 열쇠로(Claude 창구), 앱 비밀번호는 개발자가 한 번만 쓰는 설정 링크에서 직접 넣는다(채팅·대표 화면에 안 나옴). 암호화해 둔다 */
export type DevMail = {
  from: string;
  to: string;
  passEnc: string;
  at: string;
  lastAt: string | null;
  lastOk: boolean | null;
  lastErr: string | null;
  /** 설정 링크(열쇠 해시·기한). 비밀번호를 넣어 시험 메일이 가면 지운다 */
  link?: { hash: string; until: string } | null;
};
type Data = { keys?: DevKey[]; mail?: DevMail };

async function load(db: Db): Promise<Data> {
  const [c] = await db.select().from(appConfig).where(eq(appConfig.key, KEY));
  return (c?.data ?? {}) as Data;
}
async function save(db: Db, data: Data, by: string | null) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: by, updatedAt: new Date() } });
}

function ownerOnly(actor: Actor) {
  if (!actor.roles.includes("owner")) throw new UserError("개발자 창구는 대표만 다룹니다");
}

export type DevKeyState = "active" | "expired" | "revoked";
export const devKeyState = (k: DevKey, now = Date.now()): DevKeyState => (k.revokedAt ? "revoked" : Date.parse(k.until) <= now ? "expired" : "active");

/** 화면용(최근 발급 먼저). 열쇠 해시는 빼고 돌려준다 */
export async function devKeysView(db: Db, now = Date.now()) {
  const d = await load(db);
  return (d.keys ?? [])
    .map(({ hash: _h, ...k }) => ({ ...k, state: devKeyState({ ...k, hash: "" }, now) }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** 대표만. 앱 비밀번호를 다시 넣어 열쇠를 발급한다. 열쇠는 이때 한 번만 돌려준다 */
export async function issueDevKey(db: Db, actor: Actor, input: { label: string; days: number; password: string }, now = new Date()) {
  ownerOnly(actor);
  const u = await checkPassword(db, actor, input.password, "server.dev_key", KEY);
  const label = String(input.label ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 40);
  if (!label) throw new UserError("누가 쓸 열쇠인지 이름을 넣어 주세요(예: Claude)");
  const days = Math.floor(Number(input.days));
  if (!Number.isFinite(days) || days < 1 || days > DEV_MAX_DAYS) throw new UserError(`쓸 기간은 1~${DEV_MAX_DAYS}일 사이로 넣어 주세요`);
  const token = `${DEV_PREFIX}${randomToken(32)}`;
  const key: DevKey = {
    id: randomToken(9),
    label,
    hash: sha256(token),
    hint: token.slice(0, DEV_PREFIX.length + 4),
    at: now.toISOString(),
    by: actor.id,
    until: new Date(now.getTime() + days * 86_400_000).toISOString(),
    revokedAt: null,
    lastAt: null,
    lastIp: null,
    uses: 0,
  };
  const d = await load(db);
  await save(db, { ...d, keys: [...(d.keys ?? []), key] }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.dev_key_issue", entityType: "app_config", entityId: KEY, after: { id: key.id, label, until: key.until } });
  await notifyRole(db, "owner", `개발자 열쇠를 발급했습니다(${label}, ${days}일, ${u.name}). 본인이 아니면 설정 › 서버 › 개발자 창구에서 바로 회수하세요`, `dev-key-issue:${key.id}`, "/settings/server#dev");
  return { token, key };
}

/** 대표만. 열쇠 회수(바로 못 씀) */
export async function revokeDevKey(db: Db, actor: Actor, id: string, now = new Date()) {
  ownerOnly(actor);
  const d = await load(db);
  const k = (d.keys ?? []).find((x) => x.id === id);
  if (!k) throw new UserError("그 열쇠를 찾지 못했습니다");
  if (k.revokedAt) throw new UserError("이미 회수한 열쇠입니다");
  await save(db, { ...d, keys: (d.keys ?? []).map((x) => (x.id === id ? { ...x, revokedAt: now.toISOString() } : x)) }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "server.dev_key_revoke", entityType: "app_config", entityId: KEY, before: { id, label: k.label } });
}

// ── 개발자 메일 ──
export const DEV_MAIL_LINK_MIN = 30;

/** Claude 창구용: 비밀번호는 넣었는지만 */
export async function devMailView(db: Db, now = Date.now()) {
  const m = (await load(db)).mail;
  if (!m) return null;
  const { passEnc, link, ...rest } = m;
  return { ...rest, hasPass: !!passEnc, linkOpenUntil: link && Date.parse(link.until) > now ? link.until : null };
}

const cleanAddr = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** 개발자 열쇠로: 보내는 Gmail·받는 주소(받는 주소를 비우면 보내는 주소로). 비밀번호는 그대로 둔다 */
export async function setDevMailAddr(db: Db, key: DevKey, input: { from?: unknown; to?: unknown }, now = new Date()) {
  const d = await load(db);
  const from = cleanAddr(input.from) || d.mail?.from || "";
  const to = cleanAddr(input.to) || d.mail?.to || from;
  if (!validMailAddr(from)) throw new UserError("보내는 Gmail 주소를 바르게 넣어 주세요(from)");
  if (!validMailAddr(to)) throw new UserError("받는 주소를 바르게 넣어 주세요(to)");
  // 보내는 계정이 바뀌면 그 계정의 앱 비밀번호가 아니므로 비운다
  const passEnc = d.mail && d.mail.from === from ? d.mail.passEnc : "";
  const mail: DevMail = { from, to, passEnc, at: now.toISOString(), lastAt: d.mail?.lastAt ?? null, lastOk: d.mail?.lastOk ?? null, lastErr: d.mail?.lastErr ?? null, link: d.mail?.link ?? null };
  await save(db, { ...d, mail }, null);
  await writeAudit(db, { actorId: null, action: "server.dev_mail", entityType: "app_config", entityId: KEY, after: { from, to, key: key.label } });
  return devMailView(db, now.getTime());
}

/** 개발자 열쇠로: 메일 끄기(주소·비밀번호 지움) */
export async function clearDevMail(db: Db, key: DevKey) {
  const { mail: _m, ...d } = await load(db);
  await save(db, d, null);
  await writeAudit(db, { actorId: null, action: "server.dev_mail", entityType: "app_config", entityId: KEY, after: { off: true, key: key.label } });
}

/** 개발자 열쇠로: 앱 비밀번호를 넣을 설정 링크 열쇠(30분, 한 번). 앞서 만든 링크는 못 쓰게 된다 */
export async function makeDevMailLink(db: Db, key: DevKey, now = new Date()) {
  const d = await load(db);
  if (!d.mail) throw new UserError("보내는 주소를 먼저 넣어 주세요(PUT {from, to})");
  const token = randomToken(24);
  const until = new Date(now.getTime() + DEV_MAIL_LINK_MIN * 60_000).toISOString();
  await save(db, { ...d, mail: { ...d.mail, link: { hash: sha256(token), until } } }, null);
  await writeAudit(db, { actorId: null, action: "server.dev_mail", entityType: "app_config", entityId: KEY, after: { link: until, key: key.label } });
  return { token, until };
}

/** 설정 링크가 쓸 수 있는지. 쓸 수 있으면 보내는 주소 */
export async function devMailLinkState(db: Db, token: string, now = Date.now()): Promise<{ ok: true; from: string; to: string } | { ok: false }> {
  const m = (await load(db)).mail;
  if (!m?.link || !token || m.link.hash !== sha256(token) || Date.parse(m.link.until) <= now) return { ok: false };
  return { ok: true, from: m.from, to: m.to };
}

/** 설정 링크에서: 앱 비밀번호로 시험 메일을 보내 보고, 가면 저장하고 링크를 닫는다. 안 가면 저장하지 않는다(링크는 기한까지 다시 쓸 수 있음) */
export async function useDevMailLink(db: Db, token: string, rawPass: string, send: (login: SmtpLogin, from: string, to: string) => Promise<void>, now = new Date()) {
  const st = await devMailLinkState(db, token, now.getTime());
  if (!st.ok) throw new UserError("링크 기한이 지났거나 이미 쓴 링크입니다. 새 링크를 받아 주세요");
  const pass = String(rawPass ?? "").replace(/\s+/g, "");
  if (!/^[a-z]{16}$/i.test(pass)) throw new UserError("앱 비밀번호는 Google 이 준 영문 16자리입니다(띄어쓰기는 빼도 됩니다)");
  try {
    await send({ ...GMAIL, user: st.from, pass }, st.from, st.to);
  } catch (e) {
    throw new UserError(`시험 메일을 못 보내서 저장하지 않았습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
  const d = await load(db);
  if (!d.mail) throw new UserError("메일 설정이 지워졌습니다");
  await save(db, { ...d, mail: { ...d.mail, passEnc: encrypt(pass, "sensitive"), link: null, lastAt: now.toISOString(), lastOk: true, lastErr: null } }, null);
  await writeAudit(db, { actorId: null, action: "server.dev_mail", entityType: "app_config", entityId: KEY, after: { pass: "넣음(설정 링크)" } });
  return st;
}

/** 보낼 때 쓰는 로그인 정보. 설정이 없으면 null */
export async function devMailLogin(db: Db): Promise<{ login: SmtpLogin; from: string; to: string } | null> {
  const m = (await load(db)).mail;
  if (!m?.passEnc) return null;
  return { login: { ...GMAIL, user: m.from, pass: decrypt(m.passEnc) }, from: m.from, to: m.to };
}

/** 마지막으로 보낸 결과(Claude 창구에서 읽음) */
export async function noteDevMail(db: Db, ok: boolean, err: string | null, now = new Date()) {
  const d = await load(db);
  if (!d.mail) return;
  await save(db, { ...d, mail: { ...d.mail, lastAt: now.toISOString(), lastOk: ok, lastErr: ok ? null : (err ?? "").slice(0, 300) } }, null);
}

/** 열쇠 확인. 맞고 쓸 수 있으면 그 열쇠, 아니면 null */
export async function findDevKey(db: Db, token: string, now = Date.now()): Promise<DevKey | null> {
  if (!token.startsWith(DEV_PREFIX) || token.length < DEV_PREFIX.length + 20) return null;
  const h = sha256(token);
  const k = ((await load(db)).keys ?? []).find((x) => x.hash === h);
  return k && devKeyState(k, now) === "active" ? k : null;
}

/** 문장 점검: 조회 한 문장만. 걸리면 까닭, 괜찮으면 다듬은 문장 */
export function checkDevSql(raw: string): { ok: true; text: string } | { ok: false; why: string } {
  const text = String(raw ?? "").trim().replace(/;\s*$/, "").trim();
  if (!text) return { ok: false, why: "문장이 비어 있습니다" };
  if (text.length > 20_000) return { ok: false, why: "문장이 너무 깁니다" };
  if (text.includes(";")) return { ok: false, why: "한 번에 한 문장만 보냅니다(; 를 쓸 수 없음)" };
  if (!/^(select|with)\b/i.test(text)) return { ok: false, why: "조회(SELECT·WITH)만 할 수 있습니다" };
  const bad = /\b(set_config|current_setting|pg_terminate_backend|pg_cancel_backend|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|lo_get|lo_open|dblink\w*|pg_reload_conf|pg_rotate_logfile|pg_promote|pg_sleep\w*|pg_advisory\w*|copy|into)\b/i.exec(text);
  if (bad) return { ok: false, why: `쓸 수 없는 낱말입니다: ${bad[1]}` };
  return { ok: true, text };
}

/** 회사 설정 읽기용 보기(비밀값 지움) */
export const DEV_CONFIG_VIEW = "dev_app_config";

const minute = new Map<string, { at: number; n: number }>();
let roleAt = 0;
let superUser: boolean | null = null;

/** 조회 권한만 가진 역할을 만들고, 숨길 표·칸을 뺀 나머지에 조회 권한을 준다(10분마다 다시: 새 표가 생겨도 따라감) */
export async function ensureDevRole(db: Db, now = Date.now()) {
  if (now - roleAt < 10 * 60_000) return;
  const hidden = DEV_HIDDEN_TABLES.map((t) => `'${t}'`).join(",");
  await db.execute(sql.raw(`DO $$
DECLARE t record; cols text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DEV_ROLE}') THEN CREATE ROLE ${DEV_ROLE} NOLOGIN; END IF;
  BEGIN EXECUTE format('GRANT ${DEV_ROLE} TO %I', current_user); EXCEPTION WHEN OTHERS THEN NULL; END;
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${DEV_ROLE}';
  EXECUTE 'GRANT USAGE ON SCHEMA public TO ${DEV_ROLE}';
  FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type IN ('BASE TABLE', 'VIEW') AND table_name NOT IN (${hidden}) LOOP
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t.table_name AND column_name !~ '${DEV_HIDDEN_COLS}';
    IF cols IS NOT NULL THEN EXECUTE format('GRANT SELECT (%s) ON %I TO ${DEV_ROLE}', cols, t.table_name); END IF;
  END LOOP;
END $$`));
  roleAt = now;
}
/** 시험용: 역할 다시 만들기 */
export function resetDevRoleCache() {
  roleAt = 0;
  superUser = null;
  minute.clear();
  photoMinute.clear();
}

const rowsOf = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? r : ((r as { rows?: Record<string, unknown>[] })?.rows ?? []));

/** 조회 하나. 읽기 전용 트랜잭션 안에서 조회 권한만 가진 역할로 돈다. 쓸 때마다 감사 기록 */
export async function runDevQuery(db: Db, key: DevKey, raw: string, ip: string | null, now = new Date()) {
  const c = checkDevSql(raw);
  if (!c.ok) throw new UserError(c.why);
  const m = minute.get(key.id);
  const t = now.getTime();
  if (m && t - m.at < 60_000) {
    if (m.n >= DEV_PER_MIN) throw new UserError(`1분에 ${DEV_PER_MIN}번까지만 조회할 수 있습니다`);
    m.n++;
  } else minute.set(key.id, { at: t, n: 1 });
  await ensureDevRole(db, t);
  if (superUser === null) superUser = !!rowsOf(await db.execute(sql.raw("SELECT rolsuper AS s FROM pg_roles WHERE rolname = current_user")))[0]?.s;
  const started = Date.now();
  let rows: Record<string, unknown>[] = [];
  let error: string | null = null;
  try {
    rows = await db.transaction(async (tx) => {
      await tx.execute(sql.raw("SET TRANSACTION READ ONLY"));
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${DEV_TIMEOUT_SEC * 1000}`));
      // 창구 조회가 틀려도 DB 기록(오류 목록의 DB 오류)에는 남기지 않는다(대표 2026-12-20): 실패는 아래 감사 기록에만 남는다
      if (superUser) {
        await tx.execute(sql.raw("SET LOCAL log_min_messages = panic"));
        await tx.execute(sql.raw("SET LOCAL log_min_error_statement = panic"));
      }
      await tx.execute(sql.raw(`SET LOCAL ROLE ${DEV_ROLE}`));
      return rowsOf(await tx.execute(sql.raw(`SELECT * FROM (${c.text}) AS q LIMIT ${DEV_MAX_ROWS + 1}`)));
    });
  } catch (e) {
    // 앞머리 'Failed query: …' 대신 DB 가 말한 까닭을 돌려준다
    const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : "";
    error = (cause || (e instanceof Error ? e.message : String(e))).slice(0, 500);
    if (/permission denied for (table|relation) app_config/.test(error)) error += ` — 회사 설정은 ${DEV_CONFIG_VIEW}(비밀값 지운 보기)로 읽으세요`;
  }
  const ms = Date.now() - started;
  const truncated = rows.length > DEV_MAX_ROWS;
  if (truncated) rows = rows.slice(0, DEV_MAX_ROWS);
  const d = await load(db);
  await save(db, { ...d, keys: (d.keys ?? []).map((x) => (x.id === key.id ? { ...x, lastAt: now.toISOString(), lastIp: ip, uses: (x.uses ?? 0) + 1 } : x)) }, null);
  await writeAudit(db, { actorId: null, action: "server.dev_query", entityType: "app_config", entityId: KEY, after: { key: key.label, sql: c.text.slice(0, 4000), rows: rows.length, ms, ...(error ? { error } : {}) }, ip });
  const day = new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
  await notifyRole(db, "owner", `개발자 창구를 썼습니다(${key.label}). 본인이 발급한 열쇠가 아니면 설정 › 서버 › 개발자 창구에서 회수하세요`, `dev-use:${key.id}:${day}`, "/settings/server#dev").catch(() => {});
  if (error) throw new UserError(`조회 오류: ${error}`);
  return { rows, rowCount: rows.length, truncated, ms };
}

// ── 차 사진 보기(읽기만, 대표 2026-12-25) ──
// DB 에는 사진 경로만 있고 파일은 서버 디스크에 있어 조회 창구로는 못 받았다. 차 사진 폴더의 사진·동영상만 열고,
// 직원 서류·계약서·서명·증빙 등 다른 폴더는 열지 않는다.
/** 열 수 있는 차 사진 폴더: 수리 건(입고·진단·출고검사), 작업 지시서(작업·테크베이 결과보고서), 작업장 결과보고서, 테크베이 요청 사진 */
export const DEV_PHOTO_DIRS = ["ro", "wo", "report", "tb-req"] as const;
const DEV_PHOTO_EXT = /\.(jpg|jpeg|webp|png|mp4)$/;
/** 열쇠 하나가 1분에 받을 수 있는 사진 수 */
export const DEV_PHOTO_PER_MIN = 120;
const photoMinute = new Map<string, { at: number; n: number }>();

/** 차 사진 경로인지. 맞으면 다듬은 경로, 아니면 까닭 */
export async function checkDevPhoto(db: Db, raw: string): Promise<{ ok: true; rel: string } | { ok: false; why: string }> {
  const rel = String(raw ?? "").trim().replace(/^\/+/, "").replace(/^api\/files\//, "").toLowerCase();
  if (!rel || rel.length > 300 || rel.includes("..") || rel.includes("\\") || !/^[a-z0-9][a-z0-9/_.-]*$/.test(rel)) return { ok: false, why: "잘못된 파일 경로입니다" };
  const top = rel.split("/")[0];
  if (!(DEV_PHOTO_DIRS as readonly string[]).includes(top)) return { ok: false, why: `차 사진 폴더(${DEV_PHOTO_DIRS.join("·")})의 파일만 받을 수 있습니다` };
  if (!DEV_PHOTO_EXT.test(rel)) return { ok: false, why: "사진·동영상(jpg·webp·png·mp4)만 받을 수 있습니다" };
  // 고객 인수·입고 서명 그림은 같은 수리 건 폴더에 있으므로 따로 막는다
  if (rel.endsWith(".png")) {
    const sig = rowsOf(
      await db.execute(sql`SELECT 1 AS x FROM repair_order WHERE signature_path = ${rel} UNION ALL SELECT 1 FROM repair_statement WHERE signature = ${rel} LIMIT 1`),
    );
    if (sig.length) return { ok: false, why: "서명 그림은 받을 수 없습니다" };
  }
  return { ok: true, rel };
}

/** 차 사진 하나 받기. 쓸 때마다 감사 기록, 열쇠마다 하루 첫 사용은 대표 알림(조회와 같은 알림 하나) */
export async function readDevPhoto(db: Db, key: DevKey, raw: string, ip: string | null, now = new Date()) {
  const t = now.getTime();
  const m = photoMinute.get(key.id);
  if (m && t - m.at < 60_000) {
    if (m.n >= DEV_PHOTO_PER_MIN) throw new UserError(`1분에 ${DEV_PHOTO_PER_MIN}장까지만 받을 수 있습니다`);
    m.n++;
  } else photoMinute.set(key.id, { at: t, n: 1 });
  const c = await checkDevPhoto(db, raw);
  let bytes: Buffer | null = null;
  let error: string | null = c.ok ? null : c.why;
  if (c.ok) {
    try {
      bytes = await readStored(c.rel);
    } catch {
      error = "없는 파일입니다";
    }
  }
  const d = await load(db);
  await save(db, { ...d, keys: (d.keys ?? []).map((x) => (x.id === key.id ? { ...x, lastAt: now.toISOString(), lastIp: ip, uses: (x.uses ?? 0) + 1 } : x)) }, null);
  await writeAudit(db, { actorId: null, action: "server.dev_photo", entityType: "app_config", entityId: KEY, after: { key: key.label, path: String(raw ?? "").slice(0, 300), ...(bytes ? { bytes: bytes.length } : {}), ...(error ? { error } : {}) }, ip });
  const day = new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
  await notifyRole(db, "owner", `개발자 창구를 썼습니다(${key.label}). 본인이 발급한 열쇠가 아니면 설정 › 서버 › 개발자 창구에서 회수하세요`, `dev-use:${key.id}:${day}`, "/settings/server#dev").catch(() => {});
  if (!c.ok || !bytes) throw new UserError(error ?? "받지 못했습니다");
  return { rel: c.rel, bytes };
}
