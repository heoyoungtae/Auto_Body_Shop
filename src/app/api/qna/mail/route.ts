// 개발자 Q&A Claude 창구: 새 질문 메일 설정(개발자 2026-12-24 "대표가 바꿀 필요가 없는 건데?" → 대표 화면에서 빼고 개발자 열쇠로)
// GET 보기 · PUT { from, to } 주소 · DELETE 끄기. 앱 비밀번호는 POST /api/qna/mail/link 로 받은 링크에서 개발자가 직접 넣는다
import { clearDevMail, devMailView, setDevMailAddr } from "@/modules/platform/dev-access";
import { UserError } from "@/modules/platform/errors";
import { denied, qnaKeyOf } from "../_key";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  return Response.json({ mail: await devMailView(db) });
}

export async function PUT(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const b = (await req.json().catch(() => ({}))) as { from?: unknown; to?: unknown };
  try {
    return Response.json({ ok: true, mail: await setDevMailAddr(db, key, b) });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "메일 설정을 바꾸지 못했습니다" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  await clearDevMail(db, key);
  return Response.json({ ok: true, mail: null });
}
