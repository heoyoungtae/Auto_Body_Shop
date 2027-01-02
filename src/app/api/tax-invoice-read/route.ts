// 지급 결의 화면의 '세금계산서 파일 읽기'(대표 2027-01-02). 파일을 저장하지 않고 읽기만 해서 금액·승인번호·작성일자를 돌려준다.
import { eq } from "drizzle-orm";
import { getDb } from "@/db/runtime";
import { supplier } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import { pickInvoices, readTaxInvoiceFile } from "@/modules/money/tax-invoice-read";
import { UserError } from "@/modules/platform/errors";
import { loadShopInfo } from "@/modules/platform/shop";
import { currentUser } from "../../_lib/session";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return Response.json({ ok: false, error: "로그인이 필요합니다" }, { status: 401 });
  if (!can(user, "expense.draft")) return Response.json({ ok: false, error: "권한이 없습니다" }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ ok: false, error: "파일을 골라 주세요" }, { status: 400 });
  const supplierId = String(form?.get("supplierId") ?? "");
  const target = Number(String(form?.get("target") ?? "").replace(/[^\d]/g, "")) || 0;
  try {
    const db = await getDb();
    const shop = await loadShopInfo(db);
    const list = readTaxInvoiceFile(new Uint8Array(await file.arrayBuffer()), file.name, { shopBizNo: shop.bizNo });
    const [s] = /^[0-9a-f-]{36}$/i.test(supplierId) ? await db.select({ bizNo: supplier.bizNo }).from(supplier).where(eq(supplier.id, supplierId)) : [];
    return Response.json({ ok: true, ...pickInvoices(list, s?.bizNo, target) });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ ok: false, error: e.message });
    return Response.json({ ok: false, error: "파일을 읽지 못했습니다" });
  }
}
