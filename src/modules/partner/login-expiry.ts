// 로그인 만료 대비(대표 2026-12-15 "상품화 로그인 만료 전에 대표/공장장에게 미리 알림, 관제 토큰 만료 전 새벽에 다시 로그인").
// 상품화: 휴대폰 인증이라 사람이 해야 한다 → 만료 며칠 전부터 매일 정한 시각에 알림(만료 시각·어디서 하는지). 다시 로그인하면 만료가 멀어져 저절로 그친다.
// 관제: 회사 계정 비밀번호가 있으니 앱이 만료 며칠 전 새벽에 스스로 다시 로그인한다. 실패할 때만 대표에게 알린다.
// 기준은 설정 › 테크베이 › 연결 '로그인 만료 대비'(app_config techbay-login-expiry).
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { notifyRole } from "@/modules/platform/notify";
import { seoulDate, seoulDateTime } from "@/modules/platform/time";

const KEY = "techbay-login-expiry";
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const EXPIRY_ROLES = ["owner", "plant_manager", "advisor"] as const;
export type ExpiryRole = (typeof EXPIRY_ROLES)[number];
export const EXPIRY_ROLE_LABEL: Record<ExpiryRole, string> = { owner: "대표", plant_manager: "공장장", advisor: "상담원" };

export type ExpiryConf = {
  /** 상품화: 만료 며칠 전부터 알림, 매일 몇 시, 누구에게 */
  spDays: number;
  spAt: string;
  spTo: ExpiryRole[];
  /** 관제: 켬, 만료 며칠 전, 몇 시에 다시 로그인, 만료를 알 수 없는 토큰이면 받은 뒤 며칠로 보나 */
  rscOn: boolean;
  rscDays: number;
  rscAt: string;
  rscTokenDays: number;
};
export const EXPIRY_DEFAULTS: ExpiryConf = { spDays: 7, spAt: "09:00", spTo: ["owner", "plant_manager"], rscOn: true, rscDays: 3, rscAt: "04:00", rscTokenDays: 30 };
type State = { spDay?: string | null; rscDay?: string | null; rscLast?: { at: string; ok: boolean; msg?: string } | null };

const num = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def);
export function normExpiry(raw: unknown): ExpiryConf {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    spDays: num(d.spDays, EXPIRY_DEFAULTS.spDays, 1, 30),
    spAt: typeof d.spAt === "string" && HM.test(d.spAt) ? d.spAt : EXPIRY_DEFAULTS.spAt,
    spTo: Array.isArray(d.spTo) ? EXPIRY_ROLES.filter((k) => (d.spTo as unknown[]).includes(k)) : EXPIRY_DEFAULTS.spTo,
    rscOn: d.rscOn !== false,
    rscDays: num(d.rscDays, EXPIRY_DEFAULTS.rscDays, 1, 20),
    rscAt: typeof d.rscAt === "string" && HM.test(d.rscAt) ? d.rscAt : EXPIRY_DEFAULTS.rscAt,
    rscTokenDays: num(d.rscTokenDays, EXPIRY_DEFAULTS.rscTokenDays, 1, 365),
  };
}

async function load(db: Db): Promise<{ conf: ExpiryConf; state: State }> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  return { conf: normExpiry(d.conf), state: (d.state ?? {}) as State };
}
async function save(db: Db, patch: Record<string, unknown>, by: string | null) {
  const data = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: sql`${appConfig.data} || excluded.data`, updatedBy: by, updatedAt: new Date() } });
}

/** 서울 시각 "HH:MM" */
export const seoulHm = (now: Date) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(11, 16);

/** 상품화 만료 알림을 오늘 보낼 때인가(만료 spDays 일 전부터, spAt 이 지났고, 오늘 아직 안 보냄) */
export function spAlertDue(c: ExpiryConf, exp: string | null, now: Date, sentDay: string | null | undefined): boolean {
  if (!exp) return false;
  const t = Date.parse(exp);
  if (!Number.isFinite(t) || t <= now.getTime()) return false;
  if (t - now.getTime() > c.spDays * 86400_000) return false;
  if (seoulHm(now) < c.spAt) return false;
  return sentDay !== seoulDate(now);
}

/** 관제 다시 로그인할 때인가(만료 rscDays 일 전부터, rscAt 이 지났고, 오늘 아직 안 함) */
export function rscReloginDue(c: ExpiryConf, exp: string | null, now: Date, doneDay: string | null | undefined): boolean {
  if (!c.rscOn || !exp) return false;
  const t = Date.parse(exp);
  if (!Number.isFinite(t)) return false;
  if (t - now.getTime() > c.rscDays * 86400_000) return false;
  if (seoulHm(now) < c.rscAt) return false;
  return doneDay !== seoulDate(now);
}

export function spExpiryText(exp: string) {
  return `상품화 앱 로그인이 ${seoulDateTime(exp)}에 끝납니다. 설정 › 테크베이 › 연결 탭에서 '연결 끊기' → 휴대폰 번호로 '인증번호 받기' → 인증번호를 넣고 로그인해 주세요`;
}

/** 1분 보고에서 부름 */
export async function loginExpiryTick(db: Db, now = new Date(), f?: typeof fetch) {
  const { conf, state } = await load(db);
  const { techbayStatus } = await import("./service");
  const st = await techbayStatus(db).catch(() => null);
  if (st?.connected && spAlertDue(conf, st.exp ?? null, now, state.spDay)) {
    const text = spExpiryText(st.exp as string);
    for (const r of conf.spTo) await notifyRole(db, r as Role, text, `sp-login-exp-${seoulDate(now)}`, "/settings/techbay?tab=connect");
    await save(db, { state: { ...state, spDay: seoulDate(now) } }, null);
  }
  const { rscInfo, rscRelogin, rscTokenExpiry } = await import("./rsc-service");
  const info = await rscInfo(db);
  if (!info.username || !info.hasPassword) return;
  const tok = await rscTokenExpiry(db, conf.rscTokenDays);
  if (!rscReloginDue(conf, tok.exp, now, state.rscDay)) return;
  const day = seoulDate(now);
  try {
    await rscRelogin(db, f);
    await save(db, { state: { ...state, rscDay: day, rscLast: { at: now.toISOString(), ok: true } } }, null);
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : "까닭 모름";
    await save(db, { state: { ...state, rscDay: day, rscLast: { at: now.toISOString(), ok: false, msg } } }, null);
    await notifyRole(db, "owner", `관제 토큰이 끝나기 전 다시 로그인하지 못했습니다(${msg}). 설정 › 테크베이 › 관제시스템 탭에서 회사 계정 비밀번호를 확인해 주세요`, `rsc-relogin-${day}`, "/settings/techbay?tab=rsc");
  }
}

export async function loginExpiryInfo(db: Db) {
  const { conf, state } = await load(db);
  const { rscTokenExpiry } = await import("./rsc-service");
  const tok = await rscTokenExpiry(db, conf.rscTokenDays).catch(() => ({ exp: null, at: null }));
  return { conf, state, rscExp: tok.exp };
}

export async function saveLoginExpiry(db: Db, actor: { id: string; roles: readonly Role[] }, input: Partial<ExpiryConf>) {
  if (!can(actor, "settings.edit")) throw new UserError("로그인 만료 대비는 대표가 정합니다(권한표 '설정 바꾸기')");
  const { conf } = await load(db);
  const next = normExpiry({ ...conf, ...input });
  await save(db, { conf: next }, actor.id);
  await writeAudit(db, { actorId: actor.id, action: "techbay.login_expiry", entityType: "app_config", entityId: KEY, before: conf, after: next });
  return next;
}
