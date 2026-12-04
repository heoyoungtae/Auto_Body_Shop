// 테크베이 결과보고서 사진 보기(대표 2026-12-05): 우리 서버가 받아 넘긴다(앱 보안 규칙상 바깥 사진을 바로 못 띄움). 상품화 접수 권한자만
import { getDb } from "@/db/runtime";
import { techbayResultMedia } from "@/modules/partner/service";
import { UserError } from "@/modules/platform/errors";
import { currentUser } from "../../../../../_lib/session";

export async function GET(_req: Request, { params }: { params: Promise<{ order: string; item: string; photo: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const { order, item, photo } = await params;
  const i = item === "all" ? -1 : Number(item);
  const p = Number(photo);
  if (!/^[0-9a-f-]{36}$/i.test(order) || !Number.isInteger(i) || i < -1 || !Number.isInteger(p) || p < 0) return new Response("없는 사진입니다", { status: 404 });
  try {
    const m = await techbayResultMedia(await getDb(), user, order, i, p);
    return new Response(m.bytes, { headers: { "content-type": m.type, "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" } });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 404 });
    return new Response("사진을 받아 오지 못했습니다", { status: 502 });
  }
}
