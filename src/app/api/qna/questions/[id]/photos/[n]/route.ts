// 개발자 Q&A Claude 창구: 질문에 붙인 첨부 받기(사진·PDF·동영상·엑셀·한글 등)
import { storedHeaders } from "@/modules/platform/storage";
import { claudePhoto } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../../../../_key";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const { id, n } = await params;
  try {
    const { path, bytes } = await claudePhoto(db, id, Number(n));
    return new Response(new Uint8Array(bytes), { headers: storedHeaders(path, "no-store") });
  } catch {
    return Response.json({ error: "첨부가 없습니다" }, { status: 404 });
  }
}
