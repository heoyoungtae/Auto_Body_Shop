// 직원 Q&A Claude 창구: 답 넣기. { answer, basis, note } · { needOwner: true, note } · { decline: "security"|"privacy"|"scope", note }(답하지 않음)
import { UserError } from "@/modules/platform/errors";
import { claudeAnswer } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../../../_key";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as { answer?: unknown; basis?: unknown; needOwner?: unknown; decline?: unknown; note?: unknown };
  try {
    const r = await claudeAnswer(db, key, id, { answer: typeof b.answer === "string" ? b.answer : "", basis: typeof b.basis === "string" ? b.basis : "", note: typeof b.note === "string" ? b.note : "", needOwner: b.needOwner === true, decline: typeof b.decline === "string" ? b.decline : "" });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "답을 넣지 못했습니다" }, { status: 400 });
  }
}
