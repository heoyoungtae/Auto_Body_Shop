// 열려 있는 직원 앱이 1분마다 묻는 안 읽은 알림 수. 늘었으면 클랙슨 소리를 내고 화면 숫자를 새로 그린다(_app-alerts.tsx)
// 자리 비우기로 잠긴 동안에도 숫자만은 준다(소리는 나되 내용은 잠금 화면 뒤에 가려짐).
import { getDb } from "@/db/runtime";
import { unreadCount } from "@/modules/platform/notify";
import { sessionUser } from "../../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await sessionUser();
  if (!me) return Response.json({ n: 0 }, { status: 401 });
  return Response.json({ n: await unreadCount(await getDb(), me.id) }, { headers: { "Cache-Control": "no-store" } });
}
