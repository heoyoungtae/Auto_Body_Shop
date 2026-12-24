// 개발자 Q&A 첨부 열기: 그 질문을 볼 수 있는 사람만(질문한 직원, 모두에게 보이게 한 질문은 모든 직원)
import { getDb } from "@/db/runtime";
import { currentUser } from "@/app/_lib/session";
import { storedHeaders } from "@/modules/platform/storage";
import { questionFile } from "@/modules/staff/qna";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const { id, n } = await params;
  try {
    const { path, bytes } = await questionFile(await getDb(), user, id, Number(n));
    return new Response(new Uint8Array(bytes), { headers: storedHeaders(path, "private, no-store") });
  } catch {
    return new Response("첨부가 없거나 볼 수 없습니다", { status: 404 });
  }
}
