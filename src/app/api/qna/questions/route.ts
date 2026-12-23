// 직원 Q&A Claude 창구: 답 기다리는 질문 읽기(대표 2026-12-23). 열쇠는 설정 › 직원 Q&A 에서 발급
import { claudeInbox } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../_key";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  return Response.json(await claudeInbox(db, key), { headers: { "Cache-Control": "no-store" } });
}
