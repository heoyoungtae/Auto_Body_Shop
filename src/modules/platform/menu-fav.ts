// ☆ 자주 쓰는 메뉴(사이드 메뉴 별표). 대표 2026-12-05 "계정별 서버 저장": 어느 PC·휴대폰으로 들어와도 같다.
// 예전에는 브라우저(localStorage 'menu:fav')에만 있었다. 서버에 아직 없으면 그 기기 값을 처음 한 번 옮긴다(_sidebar.tsx).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { appConfig } from "@/db/schema";

export const MENU_FAV_MAX = 8;
const key = (userId: string) => `menu.fav:${userId}`;

/** 앱 안 화면 주소만, 겹치지 않게, 최대 8개(마지막에 고른 것이 남음) */
export function normMenuFav(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [];
  const out: string[] = [];
  for (const h of list) if (typeof h === "string" && h.startsWith("/") && !h.startsWith("//") && h.length <= 300 && !out.includes(h)) out.push(h);
  return out.slice(-MENU_FAV_MAX);
}

/** 내 ☆ 메뉴. 서버에 저장한 적 없으면 null(그 기기 값을 옮겨 올 차례) */
export async function loadMenuFav(db: Db, userId: string): Promise<string[] | null> {
  const [c] = await db.select({ data: appConfig.data }).from(appConfig).where(eq(appConfig.key, key(userId)));
  if (!c) return null;
  return normMenuFav((c.data as { hrefs?: unknown })?.hrefs);
}

export async function saveMenuFav(db: Db, userId: string, hrefs: unknown, now = new Date()): Promise<string[]> {
  const clean = normMenuFav(hrefs);
  const data = { hrefs: clean };
  await db
    .insert(appConfig)
    .values({ key: key(userId), data, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: appConfig.key, set: { data, updatedBy: userId, updatedAt: now } });
  return clean;
}
