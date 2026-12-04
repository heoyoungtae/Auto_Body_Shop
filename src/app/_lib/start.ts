// 첫 화면(앱 설정 3묶음 2026-12-04): 이 기기에서 고른 첫 화면(쿠키) > 회사 시작 화면(설정 › 앱 설정)
import { cookies } from "next/headers";
import { getDb } from "@/db/runtime";
import { isStartPage, loadAppLook, START_COOKIE } from "@/modules/platform/app-look";

export async function startPage() {
  const mine = (await cookies()).get(START_COOKIE)?.value;
  return isStartPage(mine) ? mine : (await loadAppLook(await getDb())).install.start;
}
