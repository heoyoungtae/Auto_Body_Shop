// 화면 계층의 세션 처리(쿠키). 권한 판단은 모두 서버에서 한다(설계서 9.1).
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { withParam } from "./url-param";
import { getDb } from "@/db/runtime";
import { isTabletOnly, type Role } from "@/modules/auth/roles";
import { getCurrentUser, type CurrentUser, type Meta } from "@/modules/auth/service";
import { UserError } from "@/modules/platform/errors";

export const SESSION_COOKIE = "abs_session";

/** 잠긴 세션도 그대로 돌려준다(잠금 화면·머리줄·안 읽은 알림 수만 쓴다) */
export async function sessionUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return getCurrentUser(await getDb(), token, new Date(), (await requestMeta()).ip);
}

/** 지금 로그인한 직원. 자리 비우기로 잠긴 세션은 없는 것으로 본다(파일·내려받기·API 가 열리지 않게) */
export async function currentUser(): Promise<CurrentUser | null> {
  const u = await sessionUser();
  return u?.locked ? null : u;
}

/** 로그인하지 않았으면 로그인 화면으로, 잠겼으면 잠금 화면으로. roles 를 주면 그중 하나가 있어야 한다 */
export async function requireUser(roles?: Role[]): Promise<CurrentUser> {
  const user = await sessionUser();
  if (user?.locked) {
    // 풀면 보던 화면으로 돌아오게 주소를 넘긴다(대표 2026-12-23 "경로변경 없이"). 주소는 proxy 가 x-path·x-search 로 넘긴다
    const h = await headers();
    const path = h.get("x-path") ?? "";
    redirect(path && path !== "/lock" ? `/lock?next=${encodeURIComponent(path + (h.get("x-search") ?? ""))}` : "/lock");
  }
  if (!user) redirect("/login");
  // 작업장 태블릿 계정(대표 2026-12-11): 태블릿 화면만 연다. 주소는 proxy 가 x-path 로 넘긴다
  if (isTabletOnly(user.roles)) {
    const path = (await headers()).get("x-path") ?? "";
    if (!path.startsWith("/work/tablet")) redirect("/work/tablet");
    return user;
  }
  // 임시 비밀번호로 들어왔으면 새 비밀번호를 정하기 전에는 다른 화면을 열 수 없다
  if (user.mustChangePassword) redirect("/account/first");
  if (roles && !user.roles.some((r) => roles.includes(r))) redirect(`/home?error=${encodeURIComponent("권한이 없습니다")}`);
  return user;
}

export const requireOwner = () => requireUser(["owner"]);

/** 휴대폰 오래 유지 쿠키(브라우저 한도 400일). 실제 만료는 서버의 세션 표가 정한다 */
export const LONG_COOKIE_HOURS = 400 * 24;

/** 쿠키 유지 시간 = 설정 › 앱 설정 '로그인 유지'(처음 12시간) */
export async function setSessionCookie(token: string, hours = 12) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: hours * 3600 });
}

export async function sessionToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function requestMeta(): Promise<Meta> {
  const h = await headers();
  // 사업장 미니 PC 는 클라우드플레어 터널로만 들어오므로 클라우드플레어가 넣는 실제 접속 주소를 쓴다(TRUST_CF_IP=1).
  // 다른 서버에서는 손님이 이 머리글을 꾸며 보낼 수 있으니 믿지 않는다.
  const cf = process.env.TRUST_CF_IP === "1" ? h.get("cf-connecting-ip")?.trim() : null;
  return { ip: cf || (h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null), userAgent: h.get("user-agent") };
}

export function errorUrl(path: string, message: string) {
  return withParam(path, "error", message);
}

export function noticeUrl(path: string, message: string) {
  return withParam(path, "notice", message);
}

/** 서비스 오류(사람이 읽을 메시지)만 화면에 보여 준다. 그 밖의 오류는 그대로 던진다 */
export function userMessage(e: unknown): string {
  if (e instanceof UserError) return e.message;
  throw e;
}
