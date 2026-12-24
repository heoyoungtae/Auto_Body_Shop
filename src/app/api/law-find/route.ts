// 설정 › 법령 근거 찾기 칸이 처음 칠 때 한 번 받는 찾기 목록(받아 둔 조문·앱 글·별표 제목). 로그인한 직원만, 법제처에는 다시 묻지 않는다
import { getDb } from "@/db/runtime";
import { lawFindIndex } from "@/modules/law/store";
import { currentUser } from "../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ laws: [] }, { status: 401 });
  return Response.json({ laws: await lawFindIndex(await getDb()) }, { headers: { "Cache-Control": "private, max-age=60" } });
}
