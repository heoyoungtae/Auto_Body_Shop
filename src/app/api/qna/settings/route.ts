// 개발자 Q&A Claude 창구: 이 창구 설정 보기(GET)·바꾸기(PUT { topics?, urgentTopics?, blockWords?, declineText? }). 앱 화면에는 없다(개발자 전용)
import { UserError } from "@/modules/platform/errors";
import { loadQnaConfig, qnaSettingsView, saveQnaSettings, type QnaSettingsInput } from "@/modules/staff/qna";
import { denied, qnaKeyOf } from "../_key";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  return Response.json(qnaSettingsView(await loadQnaConfig(db)));
}

export async function PUT(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  const b = (await req.json().catch(() => ({}))) as QnaSettingsInput;
  try {
    return Response.json({ ok: true, ...(await saveQnaSettings(db, key, b)) });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "설정을 바꾸지 못했습니다" }, { status: 400 });
  }
}
