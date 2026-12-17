// 브라우저에서 화면을 그리다 난 오류(대표 2026-11-20 '오류 기록'). 로그인 안 한 손님 화면에서도 받되, 짧게 자르고
// 같은 오류가 넘치면 오류 기록 쪽에서 더 쌓지 않는다.
import { cookies } from "next/headers";
import { getDb } from "@/db/runtime";
import { getCurrentUser } from "@/modules/auth/service";
import { recordErrorSafe } from "@/modules/platform/error-log";
import { isStaleVersionError } from "@/modules/platform/stale-version";
import { isNetworkDropError } from "@/modules/platform/net-drop";
import { SESSION_COOKIE } from "../../_lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { message?: unknown; detail?: unknown; path?: unknown } | null;
  if (!body || typeof body.message !== "string" || !body.message.trim()) return new Response(null, { status: 204 });
  // 새 버전 뒤 옛 화면에서 저장을 누른 오류는 쌓지 않는다(대표 2026-12-02). 아직 옛 판인 화면이 보내 오는 것까지 여기서 거른다.
  // 단, 새로 고친 뒤에도 또 나면 화면이 repeat: true 로 보낸다(진짜 고장일 수 있음)
  if (isStaleVersionError(body.message) && (body as { repeat?: unknown }).repeat !== true) return new Response(null, { status: 204 });
  const db = await getDb();
  const user = await getCurrentUser(db, (await cookies()).get(SESSION_COOKIE)?.value).catch(() => null);
  await recordErrorSafe(db, {
    // 휴대폰 등에서 연결이 끊긴 것은 고장과 따로 '연결 끊김'으로(대표 알림 없음, 2026-12-17)
    kind: isNetworkDropError(body.message) ? "net" : "browser",
    message: body.message,
    detail: `${String(body.detail ?? "")}\n\n${req.headers.get("user-agent") ?? ""}`.trim(),
    path: String(body.path ?? ""),
    userId: user?.id ?? null,
  });
  return new Response(null, { status: 204 });
}
