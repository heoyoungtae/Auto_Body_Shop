// ☆ 자주 쓰는 메뉴(사이드 메뉴 별표). 대표 2026-12-05 "계정별 서버 저장": 어느 PC·휴대폰으로 들어와도 같다.
// 예전에는 브라우저(localStorage 'menu:fav')에만 있었다. 서버에 아직 없으면 그 기기 값을 처음 한 번 옮긴다(_sidebar.tsx).
// 같은 날 "사용 빈도순으로": 메뉴를 열 때마다 계정별 횟수를 'menu.use:<id>'에 더한다. 값·계산은 menu-fav-rules.ts.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";
import { loadAppLook } from "./app-look";
import { bumpMenuUse, normFavPrefs, normMenuFav, normMenuUse, type MenuFav, type MenuOrder, type MenuUse } from "./menu-fav-rules";

export * from "./menu-fav-rules";

const key = (userId: string) => `menu.fav:${userId}`;
const useKey = (userId: string) => `menu.use:${userId}`;

async function read(db: Db, k: string) {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, k));
  return c ? (c.data as unknown) : undefined;
}
async function write(db: Db, k: string, userId: string, data: unknown, now: Date) {
  await db
    .insert(appConfig)
    .values({ key: k, data, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: userId, updatedAt: now } });
}

/** 내 ☆ 메뉴. 서버에 저장한 적 없으면 null(그 기기 값을 옮겨 올 차례) */
export async function loadMenuFav(db: Db, userId: string): Promise<MenuFav | null> {
  const d = await read(db, key(userId));
  return d === undefined ? null : normFavPrefs(d);
}

/** ☆ 메뉴 주소를 고친다(별표 켜고 끄기·▲▼). 📌 고정·차례 방식은 그대로 둔다 */
export async function saveMenuFav(db: Db, userId: string, hrefs: unknown, now = new Date()): Promise<MenuFav> {
  const cur = (await loadMenuFav(db, userId)) ?? normFavPrefs({});
  const data = normFavPrefs({ ...cur, hrefs: normMenuFav(hrefs) });
  await write(db, key(userId), userId, data, now);
  return data;
}

/** 📌 고정·내 차례 방식(null = 회사 처음 값 따르기) */
export async function saveMenuFavPrefs(db: Db, userId: string, patch: { pins?: unknown; order?: MenuOrder | null }, now = new Date()): Promise<MenuFav> {
  const cur = (await loadMenuFav(db, userId)) ?? normFavPrefs({});
  const data = normFavPrefs({ ...cur, ...("pins" in patch ? { pins: patch.pins } : {}), ...("order" in patch ? { order: patch.order } : {}) });
  await write(db, key(userId), userId, data, now);
  return data;
}

/** 내가 메뉴를 열어 본 기록 */
export async function loadMenuUse(db: Db, userId: string): Promise<MenuUse> {
  return normMenuUse(await read(db, useKey(userId)));
}

/** 메뉴 하나를 열었다(요즘 점수 줄이는 날 수는 설정 › 앱 설정) */
export async function recordMenuUse(db: Db, userId: string, href: string, now = new Date()): Promise<MenuUse> {
  const [uses, look] = await Promise.all([loadMenuUse(db, userId), loadAppLook(db)]);
  const next = bumpMenuUse(uses, href, now, look.menu.halfDays);
  if (next !== uses) await write(db, useKey(userId), userId, next, now);
  return next;
}

/** 열어 본 기록을 지운다(내 설정 '횟수 처음부터') */
export async function clearMenuUse(db: Db, userId: string) {
  await db.delete(appConfig).where(eq(appConfig.key, useKey(userId)));
}
