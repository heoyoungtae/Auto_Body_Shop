"use server";
// 매입처 청구서 대조 확인·취소(대표 2026-12-04 "청구서 증빙 첨부, 대조 확인 후 결의")
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { cancelApBill, checkApBill, type ApBillUpload } from "@/modules/money/ap-bill";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const back = (id: string) => `/money/payables/ledger?s=${id}`;

export async function checkApBillAction(form: FormData) {
  const user = await requireUser();
  const supplierId = str(form, "supplierId");
  const files: ApBillUpload[] = [];
  for (const v of form.getAll("files")) if (v instanceof File && v.size) files.push({ name: v.name, bytes: new Uint8Array(await v.arrayBuffer()) });
  let msg: string;
  try {
    const d = str(form, "amountWon").replace(/[^\d]/g, "");
    const r = await checkApBill(await getDb(), user, { supplierId, payableIds: form.getAll("p").map(String), billNo: str(form, "billNo"), billedOn: str(form, "billedOn"), amountWon: d ? Number(d) : null, diffNote: str(form, "diffNote"), files, discountWon: Number(str(form, "discountWon").replace(/[^\d]/g, "")) || 0 });
    msg = `청구서를 대조해 확인했습니다(${r.count}건 ${won(r.ourWon)}${r.discount ? `, 매입할인 ${won(r.discount)}` : ""}${r.diff ? `, 차이 ${won(r.diff)}` : ""}). 이제 지급 결의할 수 있습니다`;
  } catch (e) {
    redirect(errorUrl(back(supplierId), userMessage(e)));
  }
  redirect(noticeUrl(back(supplierId), msg));
}

export async function cancelApBillAction(form: FormData) {
  const user = await requireUser();
  const supplierId = str(form, "supplierId");
  try {
    await cancelApBill(await getDb(), user, str(form, "id"), str(form, "reason"));
  } catch (e) {
    redirect(errorUrl(back(supplierId), userMessage(e)));
  }
  redirect(noticeUrl(back(supplierId), "청구서 대조 확인을 취소했습니다. 묶였던 매입 건은 다시 '대조 전'입니다"));
}
