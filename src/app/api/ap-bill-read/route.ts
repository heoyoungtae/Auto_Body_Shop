// 받은 청구서 대조의 '청구서 파일로 줄마다 맞춰 보기'(대표 2027-01-02). 파일은 저장하지 않고 읽기만 한다.
import { getDb } from "@/db/runtime";
import { compareBillFile } from "@/modules/money/ap-bill-lines";
import { UserError } from "@/modules/platform/errors";
import { currentUser } from "../../_lib/session";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return Response.json({ ok: false, error: "로그인이 필요합니다" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ ok: false, error: "파일을 골라 주세요" }, { status: 400 });
  const ids = (form?.getAll("p") ?? []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  try {
    const r = await compareBillFile(await getDb(), user, { supplierId: String(form?.get("supplierId") ?? ""), payableIds: ids, bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ ok: false, error: e.message });
    return Response.json({ ok: false, error: "파일을 읽지 못했습니다" });
  }
}
