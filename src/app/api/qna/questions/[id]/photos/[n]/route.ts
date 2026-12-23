// 개발자 Q&A Claude 창구: 질문에 붙인 사진 받기
import { contentTypeOf } from "@/modules/platform/storage";
import { claudePhoto } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../../../../_key";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const { id, n } = await params;
  try {
    const { path, bytes } = await claudePhoto(db, id, Number(n));
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": contentTypeOf(path), "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "사진이 없습니다" }, { status: 404 });
  }
}
