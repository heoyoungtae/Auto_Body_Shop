// 작업장 태블릿 기기 등록(대표 2026-12-11 "태블릿 계정은 태블릿에서만 로그인되게").
// 브라우저는 기기 번호를 알려 주지 않으므로, 대표(설정 고침 권한)가 그 태블릿에서 한 번 '이 기기 등록'을 누르면
// 그 기기에 표시(쿠키, 오래 감)를 남기고 서버에는 그 표시의 지문만 둔다. 작업장 태블릿 계정은 비밀번호로 로그인하지 않고,
// 등록한 기기에서 앱을 열면 그 기기에 정한 계정으로 저절로 로그인된다. 기기를 지우면 그 기기는 다시 로그인되지 않는다.
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig, appUser, session, userRole } from "@/db/schema";
import { randomToken, sha256 } from "@/modules/auth/crypto";
import { can } from "@/modules/auth/permissions";
import { isTabletOnly, type Role } from "@/modules/auth/roles";
import { createUser, openSession, type Meta } from "@/modules/auth/service";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";

const KEY = "work.tablet.devices";
export const TABLET_DEVICE_COOKIE = "abs_tablet";
type Actor = { id: string; roles: Role[] };
export type TabletDevice = { id: string; name: string; hash: string; userId: string; at: string; by: string; lastAt?: string | null };

export async function tabletDevices(db: Db): Promise<TabletDevice[]> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, KEY));
  const list = (c?.data as { list?: TabletDevice[] } | undefined)?.list;
  return Array.isArray(list) ? list : [];
}
async function put(db: Db, list: TabletDevice[], by: string | null) {
  await db
    .insert(appConfig)
    .values({ key: KEY, data: { list }, updatedBy: by })
    .onConflictDoUpdate({ target: appConfig.key, set: { data: { list }, updatedBy: by, updatedAt: new Date() } });
}

/** 작업장 태블릿 계정(역할이 '작업장 태블릿'뿐인 계정) */
export async function tabletAccounts(db: Db) {
  const rows = await db.select({ id: appUser.id, name: appUser.name, loginId: appUser.loginId, role: userRole.role }).from(appUser).innerJoin(userRole, eq(userRole.userId, appUser.id)).where(eq(appUser.active, true));
  const by = new Map<string, { id: string; name: string; loginId: string; roles: string[] }>();
  for (const r of rows) by.set(r.id, { ...r, roles: [...(by.get(r.id)?.roles ?? []), r.role] });
  return [...by.values()].filter((u) => isTabletOnly(u.roles)).map(({ id, name, loginId }) => ({ id, name, loginId }));
}

/** 이 기기 등록: 표시(쿠키에 넣을 값)를 돌려준다 */
export async function registerDevice(db: Db, actor: Actor, name: string, userId: string, now = new Date()) {
  if (!can(actor, "settings.edit")) throw new UserError("태블릿 기기는 대표가 등록합니다");
  const nm = name.trim().slice(0, 30);
  if (!nm) throw new UserError("기기 이름을 적어 주세요(예: 태블릿 1)");
  if (!(await tabletAccounts(db)).some((u) => u.id === userId)) throw new UserError("역할이 '작업장 태블릿'인 계정을 골라 주세요(직원 등록에서 만듦)");
  const list = await tabletDevices(db);
  if (list.some((d) => d.name === nm)) throw new UserError(`'${nm}' 이름의 기기가 이미 있습니다`);
  const token = randomToken();
  const dev: TabletDevice = { id: randomToken(8), name: nm, hash: sha256(token), userId, at: now.toISOString(), by: actor.id };
  await put(db, [...list, dev], actor.id);
  // 사람이 쓰지 않는 계정이라 임시 비밀번호로 새 비밀번호 정하기를 묻지 않는다
  await db.update(appUser).set({ mustChangePassword: false, tempPasswordEnc: null, tempPasswordUntil: null }).where(eq(appUser.id, userId));
  await writeAudit(db, { actorId: actor.id, action: "tablet.device_add", entityType: "app_config", entityId: KEY, after: { id: dev.id, name: nm, userId } });
  return token;
}

/** 기기 지우기: 그 계정의 로그인도 모두 끝낸다(다른 등록 기기는 다음에 열 때 저절로 다시 로그인) */
export async function removeDevice(db: Db, actor: Actor, id: string) {
  if (!can(actor, "settings.edit")) throw new UserError("태블릿 기기는 대표가 지웁니다");
  const list = await tabletDevices(db);
  const d = list.find((x) => x.id === id);
  if (!d) throw new UserError("기기를 찾지 못했습니다");
  await put(db, list.filter((x) => x.id !== id), actor.id);
  await db.delete(session).where(inArray(session.userId, [d.userId]));
  await writeAudit(db, { actorId: actor.id, action: "tablet.device_remove", entityType: "app_config", entityId: KEY, before: { id: d.id, name: d.name, userId: d.userId } });
}

export async function deviceOf(db: Db, token: string | null | undefined) {
  if (!token) return null;
  const h = sha256(token);
  return (await tabletDevices(db)).find((d) => d.hash === h) ?? null;
}

/** 등록한 기기에서 저절로 로그인: 세션 표시를 돌려준다(기기가 지워졌거나 계정이 꺼졌으면 null) */
export async function deviceLogin(db: Db, token: string | null | undefined, meta: Meta = {}, now = new Date()) {
  const d = await deviceOf(db, token);
  if (!d) return null;
  const [u] = await db.select({ active: appUser.active, retiredOn: appUser.retiredOn }).from(appUser).where(eq(appUser.id, d.userId));
  if (!u?.active || u.retiredOn) return null;
  const list = await tabletDevices(db);
  await put(
    db,
    list.map((x) => (x.id === d.id ? { ...x, lastAt: now.toISOString() } : x)),
    null,
  );
  return openSession(db, d.userId, { ...meta, userAgent: `${d.name} · ${meta.userAgent ?? ""}`.slice(0, 400) }, now, "auth.device_login");
}

/** 작업장 태블릿 계정 만들기(직원 명부 없이 로그인 계정만). 비밀번호는 아무도 모르게 길게(비밀번호 로그인은 막혀 있음) */
export async function createTabletAccount(db: Db, actor: Actor, name: string, loginId: string) {
  if (!can(actor, "settings.edit")) throw new UserError("태블릿 계정은 대표가 만듭니다");
  return createUser(db, actor.id, { name: name.trim() || "작업장 태블릿", loginId, roles: ["tablet"], password: `${randomToken(18)}a1` });
}
