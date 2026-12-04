// 견적 기준 엑셀 내려받기(설정 › 견적 기준 › 엑셀로 받기). 고쳐서 '엑셀 올리기'로 다시 올린다.
import { getDb } from "@/db/runtime";
import { basisWorkbook } from "@/modules/repair/estimate-basis-xlsx";
import { seoulDate } from "@/modules/platform/time";
import { currentUser } from "../../_lib/session";

export async function GET() {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const name = `견적기준_${seoulDate()}.xlsx`;
  return new Response(new Uint8Array(await basisWorkbook(await getDb())), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
    },
  });
}
