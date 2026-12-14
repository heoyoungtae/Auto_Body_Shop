import { and, desc, eq, inArray, isNotNull, isNull, lt, ne } from "drizzle-orm";
import type { Role } from "../auth/roles";
import { usersWithRole } from "../approval/line";
import type { Db } from "@/db/client";
import { notification, userRole } from "@/db/schema";
import { schedulePush } from "./staff-push";
import { hiddenHrefs, linkHidden } from "./features";
import { classifyNotice, latestPattern, type NotifyBasis, wordHit, workerPass } from "./notify-basis";
import { loadNotifyBasis } from "./notify-basis-store";

/** 꺼 둔 기능(설정 › 간소화 › 안 쓰는 기능 끄기)의 화면으로 가는 알림은 만들지 않는다 */
async function offLink(db: Db, link?: string) {
  return !!link && linkHidden(link, await hiddenHrefs(db));
}

/** 종에 띄울 안 읽은 수. 중요도 '참고'는 세지 않는다(대표 2026-12-07) */
export async function unreadCount(db: Db, userId: string): Promise<number> {
  const [rows, b] = await Promise.all([
    db.select({ title: notification.title, link: notification.link }).from(notification).where(and(eq(notification.userId, userId), isNull(notification.readAt))).limit(2000),
    loadNotifyBasis(db),
  ]);
  return rows.filter((r) => classifyNotice(r, b).level !== "info").length;
}

/**
 * '마지막 것만 남김' 정리(알림 화면을 열 때): 규칙에 맞는 안 읽은 알림은 모양마다 가장 새 것 하나만 남기고 읽음으로.
 * 규칙이 생기기 전에 쌓인 것(대표 2026-12-07 "안읽음 거르기가 안되는 것 같은데?" — 새 버전 알림 73건)과 규칙을 새로 더한 때를 맞춘다.
 */
export async function tidyLatest(db: Db, userId: string, now = new Date()) {
  const b = await loadNotifyBasis(db);
  if (!b.latestOnly.length) return 0;
  const rows = await db
    .select({ id: notification.id, title: notification.title })
    .from(notification)
    .where(and(eq(notification.userId, userId), isNull(notification.readAt)))
    .orderBy(desc(notification.createdAt))
    .limit(2000);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const r of rows) {
    const pat = latestPattern(r.title, b);
    if (!pat) continue;
    if (seen.has(pat)) ids.push(r.id);
    else seen.add(pat);
  }
  for (let i = 0; i < ids.length; i += 500) await db.update(notification).set({ readAt: now }).where(inArray(notification.id, ids.slice(i, i + 500)));
  return ids.length;
}

/** 알림 화면에 싣는 수. 그보다 오래된 것은 '모두 읽음'으로만 정리된다 */
export const NOTICE_LIST_MAX = 500;

export async function listNotifications(db: Db, userId: string, limit = NOTICE_LIST_MAX) {
  return db.select().from(notification).where(eq(notification.userId, userId)).orderBy(desc(notification.createdAt)).limit(limit);
}

/** 안 읽은 알림만(대시보드 '최근 알림'). 읽은 것은 알림 화면에서 본다 */
export async function listUnreadNotifications(db: Db, userId: string, limit = 18) {
  return db
    .select()
    .from(notification)
    .where(and(eq(notification.userId, userId), isNull(notification.readAt)))
    .orderBy(desc(notification.createdAt))
    .limit(limit);
}

export async function markAllRead(db: Db, userId: string) {
  await db.update(notification).set({ readAt: new Date() }).where(and(eq(notification.userId, userId), isNull(notification.readAt)));
}

/** 한 건 읽음·안 읽음(알림 화면의 ●/○). 내 알림만 */
export async function setNoticeRead(db: Db, userId: string, id: string, read: boolean, now = new Date()) {
  await db
    .update(notification)
    .set({ readAt: read ? now : null })
    .where(and(eq(notification.id, id), eq(notification.userId, userId), read ? isNull(notification.readAt) : isNotNull(notification.readAt)));
}

/** 알림을 눌러 그 화면으로 갈 때: 읽음으로 하고 갈 주소를 준다(내 알림이 아니면 null) */
export async function openNotice(db: Db, userId: string, id: string, now = new Date()) {
  const [n] = await db.select({ link: notification.link, readAt: notification.readAt }).from(notification).where(and(eq(notification.id, id), eq(notification.userId, userId)));
  if (!n) return null;
  if (!n.readAt) await db.update(notification).set({ readAt: now }).where(eq(notification.id, id));
  return n.link?.startsWith("/") && !n.link.startsWith("//") ? n.link : "/notifications";
}

/**
 * '마지막 것만 남김'(설정 › 알림 기준): 같은 모양의 새 알림이 오면 그 사람들의 앞선 안 읽은 알림은 저절로 읽음으로.
 * 예: 새 버전 알림은 가장 새 것 하나만 남는다.
 */
async function keepLatest(db: Db, b: NotifyBasis, userIds: string[], title: string, now = new Date()) {
  const pat = latestPattern(title, b);
  if (!pat || !userIds.length) return;
  const old = await db
    .select({ id: notification.id, title: notification.title })
    .from(notification)
    .where(and(inArray(notification.userId, userIds), isNull(notification.readAt), ne(notification.title, title), lt(notification.createdAt, now)));
  const ids = old.filter((o) => wordHit(o.title, pat)).map((o) => o.id);
  if (ids.length) await db.update(notification).set({ readAt: now }).where(inArray(notification.id, ids));
}

/** 역할 전체에게 알림. dedupeKey 가 같으면 한 번만 만든다 */
export async function notifyRole(db: Db, role: Role, title: string, dedupeKey?: string, link?: string) {
  if (await offLink(db, link)) return;
  const ids = await keepWorkers(db, await usersWithRole(db, role), title);
  if (!ids.length) return;
  await db
    .insert(notification)
    .values(ids.map((userId) => ({ userId, title, link: link ?? null, dedupeKey: dedupeKey ?? null })))
    .onConflictDoNothing();
  await keepLatest(db, await loadNotifyBasis(db), ids, title);
  schedulePush();
}

/** 한 사람에게 알림(작업 배정 등) */
export async function notifyUser(db: Db, userId: string, title: string, dedupeKey?: string, link?: string, opt?: { always?: boolean }) {
  if (await offLink(db, link)) return;
  // always: 본인이 해야만 풀리는 일(올리지 못한 결재 문서 등)은 작업자 알림 거르기를 건너뛴다
  if (!opt?.always && !(await keepWorkers(db, [userId], title)).length) return;
  await db.insert(notification).values({ userId, title, link: link ?? null, dedupeKey: dedupeKey ?? null }).onConflictDoNothing();
  await keepLatest(db, await loadNotifyBasis(db), [userId], title);
  // 홈 화면에 둔 직원 앱으로 푸시(켠 사람만)
  schedulePush();
}

/** 작업자(역할이 기술자 하나뿐)에게는 설정 › 알림 기준 '작업자에게 보낼 알림' 낱말이 든 것만 보낸다(대표 2026-12-11 "알람 폭탄 금지").
 *  다른 역할을 함께 가진 사람(공장장 겸 기술자 등)은 그대로 받는다 */
export async function keepWorkers(db: Db, ids: string[], title: string, basis?: NotifyBasis): Promise<string[]> {
  if (!ids.length) return ids;
  const b = basis ?? (await loadNotifyBasis(db));
  if (workerPass(b, title)) return ids;
  const roles = await db.select({ u: userRole.userId, r: userRole.role }).from(userRole).where(inArray(userRole.userId, ids));
  const other = new Set(roles.filter((x) => x.r !== "technician").map((x) => x.u));
  const tech = new Set(roles.filter((x) => x.r === "technician").map((x) => x.u));
  return ids.filter((id) => other.has(id) || !tech.has(id));
}
