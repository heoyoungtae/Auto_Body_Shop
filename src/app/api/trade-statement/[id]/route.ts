// 거래명세서 엑셀 내려받기(회계 › 업체 외상 › 거래명세서). 대표 양식과 같은 칸으로 채운 파일(테크베이에 메일로 보낼 때).
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { tradeStatement } from "@/modules/money/trade-statement";
import { tradeFileName, tradeXlsx } from "@/modules/money/trade-xlsx";
import { UserError } from "@/modules/platform/errors";
import { currentUser } from "../../../_lib/session";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  if (!can(user, "money.view")) return new Response("권한이 없습니다", { status: 403 });
  const { id } = await params;
  const u = new URL(req.url);
  try {
    const view = await tradeStatement(await getDb(), id, { billId: u.searchParams.get("bill"), statementIds: u.searchParams.getAll("st") });
    return new Response(new Uint8Array(tradeXlsx(view)), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(tradeFileName(view))}`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
