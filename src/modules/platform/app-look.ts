// 앱 설정 저장·불러오기(app_config). 값·계산은 app-look-rules.ts(화면에서도 씀)
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "./audit";
import { UserError } from "./errors";
import { notifyRole } from "./notify";
import { DEFAULT_LOOK, lookDiff, normLook, normUi, type AppLook, type UiPrefs } from "./app-look-rules";

export * from "./app-look-rules";

const KEY = "app";
const userKey = (id: string) => `ui.user:${id}`;
const HISTORY_MAX = 50;
export type LookHistory = { at: string; by: string; what: string; before: AppLook };
type Stored = AppLook & { history: LookHistory[] };

async function loadStored(db: Db): Promise<Stored> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const d = (c?.data ?? {}) as Record<string, unknown>;
  const history = (Array.isArray(d.history) ? d.history : []).filter((h): h is LookHistory => !!h && typeof h === "object" && typeof (h as LookHistory).at === "string");
  return { ...normLook(d), history };
}

/** 지금 앱 설정(회사 전체). 저장한 것이 없으면 처음 값 */
export async function loadAppLook(db: Db): Promise<AppLook> {
  const { history: _h, ...look } = await loadStored(db);
  return look;
}

export async function lookHistory(db: Db) {
  return (await loadStored(db)).history.slice().reverse();
}

type Actor = { id: string; roles: readonly Role[] };

async function put(db: Db, actor: Actor, next: AppLook, what: string | null, now: Date) {
  if (!can(actor, "settings.edit")) throw new UserError("앱 설정(회사 전체)은 대표가 바꿉니다(권한표 '설정 바꾸기')");
  const d = await loadStored(db);
  const { history, ...before } = d;
  const clean = normLook(next);
  const diff = lookDiff(before, clean);
  if (!diff) throw new UserError("바뀐 것이 없습니다");
  const last = history.at(-1)?.at;
  const at = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : now.toISOString();
  const label = what ?? diff;
  const data: Stored = { ...clean, history: [...history, { at, by: actor.id, what: label, before }].slice(-HISTORY_MAX) };
  await db
    .insert(appConfig)
    .values({ key: KEY, data, updatedBy: actor.id, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: actor.id, updatedAt: now } });
  await writeAudit(db, { actorId: actor.id, action: "app.look", entityType: "app_config", entityId: KEY, before, after: { what: label, ...clean } });
  if (!actor.roles.includes("owner")) await notifyRole(db, "owner", `앱 설정을 바꿨습니다: ${label}`, `app-look:${at}`, "/settings/app-settings");
  return clean;
}

export async function saveAppLook(db: Db, actor: Actor, next: AppLook, now = new Date()) {
  return put(db, actor, next, null, now);
}

export async function resetAppLook(db: Db, actor: Actor, now = new Date()) {
  return put(db, actor, DEFAULT_LOOK, "처음 값으로 되돌림", now);
}

/** 이력의 한 시점 바로 앞 값으로 되돌린다 */
export async function revertAppLook(db: Db, actor: Actor, at: string, now = new Date()) {
  const h = (await loadStored(db)).history.find((x) => x.at === at);
  if (!h) throw new UserError("되돌릴 이력을 찾지 못했습니다");
  return put(db, actor, h.before, `${at.slice(0, 16).replace("T", " ")} 바꾸기 전으로 되돌림`, now);
}

/** 내 설정(계정). 고친 적 없으면 null(회사 처음 값을 따름) */
export async function loadUserUi(db: Db, userId: string): Promise<UiPrefs | null> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, userKey(userId)));
  return c ? normUi(c.data) : null;
}

export async function saveUserUi(db: Db, userId: string, patch: Partial<UiPrefs>, now = new Date()) {
  const cur = (await loadUserUi(db, userId)) ?? (await loadAppLook(db)).defaults;
  const data = normUi({ ...cur, ...patch }, cur);
  await db
    .insert(appConfig)
    .values({ key: userKey(userId), data, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: userId, updatedAt: now } });
  return data;
}

/** 내 설정을 지워 회사 처음 값을 따르게 */
export async function clearUserUi(db: Db, userId: string) {
  await db.delete(appConfig).where(eq(appConfig.key, userKey(userId)));
}

