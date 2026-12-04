// 직원 앱 서비스 워커(public/sw.js)가 푸시를 받으면 여기서 띄울 알림 글을 가져간다(로그인 쿠키 필요). 가져간 글은 다시 주지 않는다
// 자리 비우기로 잠긴 동안은 설정(앱 설정 › 잠긴 동안 알림 내용 숨김)에 따라 '새 알림 N건'으로만 준다(고객 이름·번호가 화면에 뜨지 않게).
import { getDb } from "@/db/runtime";
import { loadAppLook } from "@/modules/platform/app-look";
import { takeStaffInbox } from "@/modules/platform/staff-push";
import { sessionUser } from "../../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await sessionUser();
  if (!me) return Response.json([], { status: 401 });
  const db = await getDb();
  const rows = await takeStaffInbox(db, me.id);
  if (me.locked && rows.length && (await loadAppLook(db)).lock.hide)
    return Response.json([{ id: rows[0].id, title: `새 알림 ${rows.length}건`, body: "앱 잠금을 풀면 볼 수 있습니다", url: "/notifications" }], { headers: { "Cache-Control": "no-store" } });
  return Response.json(rows, { headers: { "Cache-Control": "no-store" } });
}
