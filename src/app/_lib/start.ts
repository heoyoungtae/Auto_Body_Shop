// 첫 화면(앱 설정 3묶음 2026-12-04): 이 기기에서 고른 첫 화면(쿠키) > 휴대폰으로 들어온 작업자는 '내 작업' > 회사 시작 화면(설정 › 앱 설정)
import { cookies, headers } from "next/headers";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { isStartPage, loadAppLook, START_COOKIE } from "@/modules/platform/app-look";
import { loadTablet, phoneAllowed } from "@/modules/repair/tablet";
import { sessionUser } from "./session";

/** 휴대폰(태블릿 아님) 접속 */
export const isPhoneAgent = (ua: string) => /Android.+Mobile|iPhone|iPod|Mobile Safari(?!.*iPad)/i.test(ua) && !/iPad|Tablet/i.test(ua);

export async function startPage(who?: Parameters<typeof phoneAllowed>[1] | null) {
  const mine = (await cookies()).get(START_COOKIE)?.value;
  if (isStartPage(mine)) return mine;
  const db = await getDb();
  // 작업자는 휴대폰의 내 작업만으로(대표 2026-12-11): 작업 배정 권한이 없는 작업자가 휴대폰으로 들어오면 바로 내 작업
  const u = who ?? (await sessionUser());
  if (u && can(u, "work.do") && !can(u, "work.assign") && isPhoneAgent((await headers()).get("user-agent") ?? "") && phoneAllowed(await loadTablet(db), u)) return "/work/mine";
  return (await loadAppLook(db)).install.start;
}
