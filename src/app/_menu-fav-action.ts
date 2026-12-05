"use server";
// ☆ 자주 쓰는 메뉴를 내 계정에 저장·메뉴 열어 본 횟수 기록(modules/platform/menu-fav.ts)
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { clearMenuUse, recordMenuUse, saveMenuFav, saveMenuFavPrefs, type MenuFav, type MenuOrder, type MenuUse } from "@/modules/platform/menu-fav";
import { requireUser } from "./_lib/session";
import { MENU, TOP } from "./_menu";

const HREFS = [...TOP, ...MENU.flatMap((g) => g.items)].map((i) => i.href).filter((h): h is string => !!h);

export async function setMenuFav(hrefs: string[]): Promise<MenuFav> {
  const user = await requireUser();
  return saveMenuFav(await getDb(), user.id, hrefs);
}

/** 📌 고정·내 차례 방식(null = 회사 처음 값) */
export async function setMenuFavPrefs(patch: { pins?: string[]; order?: MenuOrder | null }): Promise<MenuFav> {
  const user = await requireUser();
  const r = await saveMenuFavPrefs(await getDb(), user.id, patch);
  revalidatePath("/", "layout");
  return r;
}

/** 메뉴를 열었다(사이드 메뉴에 있는 화면만 센다) */
export async function recordMenuOpen(href: string): Promise<MenuUse | null> {
  const user = await requireUser();
  if (!HREFS.includes(href)) return null;
  return recordMenuUse(await getDb(), user.id, href);
}

export async function clearMenuOpen() {
  const user = await requireUser();
  await clearMenuUse(await getDb(), user.id);
  revalidatePath("/", "layout");
}
