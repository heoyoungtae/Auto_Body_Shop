// 확인 안 한 법령 개정으로 바뀐 근거 조(도움말 글 속 근거 옆 '개정' 표시용). 로그인한 직원만
import { getDb } from "@/db/runtime";
import { openChangedCites } from "@/modules/law/store";
import { currentUser } from "../../_lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ keys: [] }, { status: 401 });
  return Response.json({ keys: await openChangedCites(await getDb()) }, { headers: { "Cache-Control": "private, max-age=300" } });
}
