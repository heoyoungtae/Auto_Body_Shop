// 개발자 Q&A Claude 창구 공통: 개발자 창구 열쇠(absdev_, 설정 › 서버) 확인. 틀리면 로그인 실패처럼 세어 주소를 막는다
// (대표 2026-12-24 "토큰을 하나로 통합": Q&A 전용 열쇠를 따로 두지 않는다)
import { getDb } from "@/db/runtime";
import { findDevKey } from "@/modules/platform/dev-access";
import { clientIp } from "@/modules/platform/security-state";
import { noteLoginFail } from "@/modules/platform/security";

export async function qnaKeyOf(req: Request) {
  const db = await getDb();
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const key = await findDevKey(db, token);
  if (!key) await noteLoginFail(db, clientIp(req.headers)).catch(() => {});
  return { db, key };
}

export const denied = () => Response.json({ error: "열쇠가 없거나 맞지 않거나 기간이 지났습니다(설정 › 서버 › 개발자 창구)" }, { status: 401 });
