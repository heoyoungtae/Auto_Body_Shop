"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { getCurrentUser, keepLong, loginWithPassword, logout } from "@/modules/auth/service";
import { cookies } from "next/headers";
import { startPage } from "../_lib/start";
import { loadAppLook, SHARED_DEVICE_COOKIE } from "@/modules/platform/app-look";
import { noteLoginFail } from "@/modules/platform/security";
import { clearSessionCookie, LONG_COOKIE_HOURS, errorUrl, requestMeta, sessionToken, setSessionCookie, userMessage } from "../_lib/session";

export async function loginAction(form: FormData) {
  let token: string;
  const meta = await requestMeta();
  // 개인 휴대폰은 오래 유지(설정 › 앱 설정 '휴대폰 로그인 유지'), 공용 기기 표시를 켠 기기는 보통 시간
  const long = await keepLong(await getDb(), meta.userAgent, (await cookies()).get(SHARED_DEVICE_COOKIE)?.value === "1");
  try {
    token = await loginWithPassword(await getDb(), String(form.get("loginId") ?? ""), String(form.get("password") ?? ""), meta, new Date(), { long });
  } catch (e) {
    // 한 주소에서 실패가 몰리면(여러 계정 번갈아 시도 포함) 그 주소를 잠시 막는다(대표 2026-11-21)
    await noteLoginFail(await getDb(), meta.ip ?? null).catch(() => {});
    redirect(errorUrl("/login", userMessage(e)));
  }
  // 오래 유지는 쿠키를 넉넉히(브라우저 한도 400일) 두고, 실제 만료는 서버가 쓸 때마다 늘리며 판단한다
  await setSessionCookie(token, long ? LONG_COOKIE_HOURS : (await loadAppLook(await getDb())).lock.sessionHours);
  // 첫 로그인(임시 비밀번호)이면 새 비밀번호부터 정한다
  const u = await getCurrentUser(await getDb(), token);
  redirect(u?.mustChangePassword ? "/account/first" : await startPage(u));
}

export async function logoutAction() {
  await logout(await getDb(), await sessionToken());
  await clearSessionCookie();
  redirect("/login");
}
