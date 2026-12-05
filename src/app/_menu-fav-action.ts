"use server";
// ☆ 자주 쓰는 메뉴를 내 계정에 저장(modules/platform/menu-fav.ts)
import { getDb } from "@/db/runtime";
import { saveMenuFav } from "@/modules/platform/menu-fav";
import { requireUser } from "./_lib/session";

export async function setMenuFav(hrefs: string[]): Promise<string[]> {
  const user = await requireUser();
  return saveMenuFav(await getDb(), user.id, hrefs);
}
