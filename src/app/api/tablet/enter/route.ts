// 등록한 작업장 태블릿에서 저절로 로그인(대표 2026-12-11 "태블릿 계정은 태블릿에서만 로그인").
// 로그인 화면이 이 기기에 태블릿 표시가 있으면 여기로 보낸다. 표시가 맞으면 세션을 만들고 태블릿 화면으로, 아니면 표시를 지우고 로그인 화면으로.
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/runtime";
import { loadAppLook } from "@/modules/platform/app-look";
import { deviceLogin, TABLET_DEVICE_COOKIE } from "@/modules/repair/tablet-device";
import { requestMeta, SESSION_COOKIE } from "../../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = await getDb();
  const token = req.cookies.get(TABLET_DEVICE_COOKIE)?.value;
  const s = await deviceLogin(db, token, await requestMeta());
  const to = (p: string) => new URL(p, req.nextUrl.origin);
  if (!s) {
    const res = NextResponse.redirect(to(`/login?error=${encodeURIComponent("등록이 지워진 태블릿입니다. 대표가 설정 › 작업장 태블릿에서 이 기기를 다시 등록해 주세요")}`), 303);
    res.cookies.delete(TABLET_DEVICE_COOKIE);
    return res;
  }
  const hours = (await loadAppLook(db)).lock.sessionHours;
  const res = NextResponse.redirect(to("/work/tablet"), 303);
  res.cookies.set(SESSION_COOKIE, s, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: hours * 3600 });
  return res;
}
