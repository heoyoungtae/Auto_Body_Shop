// 개발자 Q&A Claude 창구: 앱 비밀번호 넣을 설정 링크(30분, 한 번). 링크는 개발자에게 전하고, 비밀번호는 개발자가 그 화면에 직접 넣는다
import { appBase } from "@/modules/money/ar-confirm";
import { makeDevMailLink } from "@/modules/platform/dev-access";
import { UserError } from "@/modules/platform/errors";
import { denied, qnaKeyOf } from "../../_key";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { db, key } = await qnaKeyOf(req);
  if (!key) return denied();
  try {
    const { token, until } = await makeDevMailLink(db, key);
    return Response.json({ url: `${appBase()}/dev-mail/${token}`, until });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "링크를 만들지 못했습니다" }, { status: 400 });
  }
}
