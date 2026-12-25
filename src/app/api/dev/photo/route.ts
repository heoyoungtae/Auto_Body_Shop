// 개발자 창구 차 사진 보기(읽기만, 대표 2026-12-25): 개발자 열쇠로 차 사진 폴더(ro·wo·report·tb-req)의 사진·동영상만 받는다.
// GET ?path=ro/ro-2612-0001/….webp[&edge=1200] → 파일. edge 를 주면 긴 쪽을 그 칸 이하 JPG로 줄여 준다(200~2400).
// 경로는 조회 창구(/api/dev/query)로 ro_photo·work_step.photos·photo_meta 등에서 찾는다. 열쇠가 틀리면 로그인 실패처럼 센다.
import { getDb } from "@/db/runtime";
import { findDevKey, readDevPhoto } from "@/modules/platform/dev-access";
import { clientIp } from "@/modules/platform/security-state";
import { noteLoginFail } from "@/modules/platform/security";
import { UserError } from "@/modules/platform/errors";
import { storedHeaders } from "@/modules/platform/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const db = await getDb();
  const ip = clientIp(req.headers);
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const key = await findDevKey(db, token);
  if (!key) {
    await noteLoginFail(db, ip).catch(() => {});
    return Response.json({ error: "열쇠가 없거나 맞지 않거나 기간이 지났습니다" }, { status: 401 });
  }
  const url = new URL(req.url);
  try {
    const { rel, bytes } = await readDevPhoto(db, key, url.searchParams.get("path") ?? "", ip);
    const edge = Math.floor(Number(url.searchParams.get("edge") ?? 0));
    if (edge >= 200 && edge <= 2400 && !rel.endsWith(".mp4")) {
      const { shrinkPhoto } = await import("@/modules/partner/result-photos");
      const small = await shrinkPhoto(bytes, edge).catch(() => null);
      if (small) return new Response(new Uint8Array(small), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    }
    return new Response(new Uint8Array(bytes), { headers: storedHeaders(rel, "no-store") });
  } catch (e) {
    const msg = e instanceof UserError ? e.message : "받지 못했습니다";
    return Response.json({ error: msg }, { status: msg === "없는 파일입니다" ? 404 : 400 });
  }
}
