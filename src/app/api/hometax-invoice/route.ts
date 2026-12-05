// 홈택스 전자(세금)계산서 일괄발급 엑셀 내려받기(대표 결정 2026-12-05 "청구 발행 + 홈택스 엑셀").
// ?bill=<청구서 id>(여러 개 가능)이면 그 청구서, 없으면 지금 낼 때가 된 것 모두. 필수 칸이 비면 돌아가서 무엇이 빈지 알린다.
import { getDb } from "@/db/runtime";
import { hometaxFile } from "@/modules/money/tax-invoice";
import { UserError } from "@/modules/platform/errors";
import { currentUser, errorUrl } from "../../_lib/session";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  const u = new URL(req.url);
  const bills = u.searchParams.getAll("bill").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const back = bills.length === 1 ? `/money/accounts/bills/${bills[0]}` : "/money/accounts/ledger";
  try {
    const f = await hometaxFile(await getDb(), user, bills);
    return new Response(new Uint8Array(f.buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(null, { status: 303, headers: { location: errorUrl(back, e.message) } });
    throw e;
  }
}
