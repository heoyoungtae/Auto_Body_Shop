"use server";
// 자리 비우기 잠금(앱 설정 2묶음, 대표 2026-12-04): 잠그기·풀기·내 PIN·공용 기기 표시
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { getCurrentUser, lockSession, logout, setLockPin, shortenSession, unlockSession } from "@/modules/auth/service";
import { loadAppLook, SHARED_DEVICE_COOKIE } from "@/modules/platform/app-look";
import { dataGoKrKey } from "@/modules/platform/holidays";
import { lockWeather, type LockWeather } from "@/modules/platform/lock-weather";
import { clearSessionCookie, errorUrl, noticeUrl, requestMeta, requireUser, sessionToken, sessionUser, userMessage } from "../_lib/session";

/** 잠그기. 공용 기기로 표시한 기기는 잠그는 대신 로그아웃한다 */
export async function lockNowAction(why: "idle" | "manual"): Promise<{ loggedOut: boolean; hasPin?: boolean }> {
  const db = await getDb();
  const token = await sessionToken();
  if ((await cookies()).get(SHARED_DEVICE_COOKIE)?.value === "1") {
    await logout(db, token);
    await clearSessionCookie();
    return { loggedOut: true };
  }
  await lockSession(db, token, why);
  // 화면이 오래 열려 있었으면 PIN 을 그사이 정했을 수 있어 지금 값을 돌려준다
  const me = await getCurrentUser(db, token);
  return { loggedOut: !me, hasPin: !!me?.hasPin };
}

export async function unlockAction(secret: string): Promise<{ ok: boolean; loggedOut?: boolean; left?: number }> {
  const db = await getDb();
  const token = await sessionToken();
  const r = await unlockSession(db, token, secret);
  if (!r.ok && r.loggedOut) await clearSessionCookie();
  return r;
}

/** 잠금 화면(화면 보호기) 날씨. 잠긴 세션도 부를 수 있다(로그인한 사람만) */
export async function lockWeatherAction(): Promise<LockWeather | null> {
  if (!(await sessionUser())) return null;
  const look = await loadAppLook(await getDb());
  if (!look.lock.weather) return null;
  const db = await getDb();
  return lockWeather({ place: look.lock.place, ip: (await requestMeta()).ip ?? null, source: look.lock.source, kmaKey: look.lock.source === "kma" ? await dataGoKrKey(db) : null });
}

/** 다른 사람으로 로그인(잠금 화면) */
export async function lockLogoutAction() {
  await logout(await getDb(), await sessionToken());
  await clearSessionCookie();
  redirect("/login");
}

const BACK = "/account/app-settings";

export async function setPinAction(form: FormData) {
  const user = await requireUser();
  const pin = String(form.get("pin") ?? "");
  try {
    await setLockPin(await getDb(), user.id, String(form.get("password") ?? ""), pin);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, pin.trim() ? "잠금 PIN 을 정했습니다. 잠금 화면에서 숫자만 누르면 풀립니다" : "잠금 PIN 을 지웠습니다. 이제 비밀번호로 풉니다"));
}

/** 이 기기는 공용 기기(사무실 공용 PC 등): 손을 안 대면 잠금 대신 로그아웃 */
export async function setSharedDeviceAction(on: boolean) {
  await requireUser();
  const jar = await cookies();
  if (on) {
    jar.set(SHARED_DEVICE_COOKIE, "1", { path: "/", maxAge: 5 * 365 * 24 * 3600, sameSite: "lax", httpOnly: true });
    // 공용 기기면 휴대폰 오래 유지를 끄고 보통 시간으로 줄인다
    await shortenSession(await getDb(), await sessionToken());
  }
  else jar.delete(SHARED_DEVICE_COOKIE);
}
