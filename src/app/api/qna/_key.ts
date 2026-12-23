// 개발자 Q&A Claude 창구 공통: 열쇠 확인(틀리면 로그인 실패처럼 세어 주소를 막는다)
import { getDb } from "@/db/runtime";
import { findQnaKey } from "@/modules/staff/qna";
import { clientIp } from "@/modules/platform/security-state";
import { noteLoginFail } from "@/modules/platform/security";

export async function qnaKeyOf(req: Request) {
  const db = await getDb();
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const key = await findQnaKey(db, token);
  if (!key) await noteLoginFail(db, clientIp(req.headers)).catch(() => {});
  return { db, key };
}

export const denied = () => Response.json({ error: "열쇠가 없거나 맞지 않거나 기간이 지났습니다(설정 › 서버 › Claude 열쇠)" }, { status: 401 });
