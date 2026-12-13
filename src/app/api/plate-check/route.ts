// 다른 차 사진 찾기(대표 2026-12-13): 결과보고서 창이 사진을 다 올린 뒤 따로 부른다(서버 액션은 한 번에 하나씩이라, 판독이 저장·올리기를 막지 않게 따로 연다).
// 방금 올린 사진의 번호판을 읽고 판정해 확인 안 된 의심 묶음을 돌려준다. paths 가 비면 읽지 않고 남은 묶음만.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { plateCheckNow, plateSuspects } from "@/modules/repair/plate-check";
import { loadTablet, phoneAllowed, tabletAllowed } from "@/modules/repair/tablet";
import { currentUser } from "../../_lib/session";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return Response.json({ ok: false, error: "로그인이 필요합니다" }, { status: 401 });
  const db = await getDb();
  const cfg = await loadTablet(db);
  if (!(tabletAllowed(cfg, user) || phoneAllowed(cfg, user) || can(user, "work.do") || can(user, "work.assign"))) return Response.json({ ok: false, error: "권한이 없습니다" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { roId?: unknown; paths?: unknown };
  const roId = typeof body.roId === "string" && /^[0-9a-f-]{36}$/i.test(body.roId) ? body.roId : null;
  if (!roId) return Response.json({ ok: false, error: "수리 건이 없습니다" }, { status: 400 });
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string" && p.startsWith(`report/${roId}/`)).slice(0, 60) : [];
  try {
    const groups = paths.length ? await plateCheckNow(db, roId, paths) : await plateSuspects(db, roId);
    return Response.json({ ok: true, groups });
  } catch {
    // 판독이 안 돼도 사진·작업은 그대로
    return Response.json({ ok: true, groups: [] });
  }
}
