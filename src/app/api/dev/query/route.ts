// 읽기 전용 개발자 창구(대표 2026-12-19): 대표가 설정 › 서버에서 발급한 개발자 열쇠로 조회(SELECT)만 한다.
// POST { sql } → { rows, rowCount, truncated, ms }. 열쇠가 틀리면 로그인 실패처럼 세어 주소를 막는다.
import { getDb } from "@/db/runtime";
import { findDevKey, runDevQuery } from "@/modules/platform/dev-access";
import { clientIp } from "@/modules/platform/security-state";
import { noteLoginFail } from "@/modules/platform/security";
import { UserError } from "@/modules/platform/errors";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const db = await getDb();
  const ip = clientIp(req.headers);
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const key = await findDevKey(db, token);
  if (!key) {
    await noteLoginFail(db, ip).catch(() => {});
    return Response.json({ error: "열쇠가 없거나 맞지 않거나 기간이 지났습니다" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { sql?: unknown };
  try {
    return Response.json(await runDevQuery(db, key, String(body.sql ?? ""), ip), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof UserError ? e.message : "조회하지 못했습니다" }, { status: 400 });
  }
}
