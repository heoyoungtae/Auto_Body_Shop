"use server";
// 앱 설정 › 내 설정(대표 2026-12-04): 밝기·글자 크기·촘촘함. 보통은 내 계정에 저장하고,
// '이 기기만 다르게'를 켠 기기는 쿠키에 따로 적는다(그 기기에서는 그것이 먼저).
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { clearUserUi, deviceUiCookie, isStartPage, START_COOKIE, effectiveUi, loadAppLook, loadUserUi, normUi, parseDeviceUi, saveUserUi, UI_DEVICE_COOKIE, type UiPrefs } from "@/modules/platform/app-look";
import { requireUser } from "../../_lib/session";

const YEAR = 365 * 24 * 3600;

async function current(userId: string) {
  const db = await getDb();
  const jar = await cookies();
  const device = parseDeviceUi(jar.get(UI_DEVICE_COOKIE)?.value);
  const [look, mine] = await Promise.all([loadAppLook(db), loadUserUi(db, userId)]);
  return { db, jar, device, look, mine, eff: effectiveUi(look, mine, device) };
}

/** 밝기·글자·촘촘함 하나를 바꾼다(계정 메뉴 빠른 단추·앱 설정 화면) */
export async function setMyUi(patch: Partial<UiPrefs>) {
  const user = await requireUser();
  const { db, jar, device } = await current(user.id);
  if (device) {
    const next = normUi({ ...device, ...patch }, device);
    jar.set(UI_DEVICE_COOKIE, deviceUiCookie(next), { path: "/", maxAge: YEAR, sameSite: "lax" });
  } else {
    await saveUserUi(db, user.id, patch);
  }
  revalidatePath("/", "layout");
}

/** 이 기기만 다르게 켜기(지금 모양을 이 기기에 복사)·끄기(내 계정 설정으로 돌아감) */
export async function setDeviceOnly(on: boolean) {
  const user = await requireUser();
  const { jar, eff } = await current(user.id);
  if (on) jar.set(UI_DEVICE_COOKIE, deviceUiCookie({ theme: eff.theme, font: eff.font, density: eff.density }), { path: "/", maxAge: YEAR, sameSite: "lax" });
  else jar.delete(UI_DEVICE_COOKIE);
  revalidatePath("/", "layout");
}

/** 내 설정을 지우고 회사 처음 값을 따른다 */
export async function resetMyUi() {
  const user = await requireUser();
  const { db, jar } = await current(user.id);
  await clearUserUi(db, user.id);
  jar.delete(UI_DEVICE_COOKIE);
  revalidatePath("/", "layout");
}

/** 이 기기 첫 화면(앱을 켜거나 로그인하면 여기로). 비우면 회사 시작 화면 */
export async function setStartPageAction(page: string) {
  await requireUser();
  const jar = await cookies();
  if (isStartPage(page)) jar.set(START_COOKIE, page, { path: "/", maxAge: 5 * YEAR, sameSite: "lax" });
  else jar.delete(START_COOKIE);
}
