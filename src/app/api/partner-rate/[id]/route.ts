// 업체 단가표 엑셀 내려받기(설정 › 공임 기준표 › 업체 단가표). 고쳐서 같은 화면에 올리면 한꺼번에 바뀐다.
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { partnerSheet } from "@/modules/repair/partner-rate";
import { currentUser } from "../../../_lib/session";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  if (!can(user, "rates.partner") && !can(user, "estimate.write")) return new Response("권한이 없습니다", { status: 403 });
  const { id } = await params;
  const { name, file } = await partnerSheet(await getDb(), id);
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${name}_단가표.xlsx`)}`,
      "cache-control": "private, no-store",
    },
  });
}
