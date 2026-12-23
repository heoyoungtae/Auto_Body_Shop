// 개발자 Q&A Claude 창구: 답 넣기. { answer, basis, shared?, note } 등록 · { hold: true, answer, basis } 답 준비 중(초안) · { decline: "security"|"privacy"|"scope"|"decision", note } 답하지 않음
import { UserError } from "@/modules/platform/errors";
import { claudeAnswer } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../../../_key";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  try {
    const r = await claudeAnswer(db, key, id, { answer: str(b.answer), basis: str(b.basis), note: str(b.note), hold: b.hold === true, shared: b.shared === true, decline: str(b.decline) });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "답을 넣지 못했습니다" }, { status: 400 });
  }
}
