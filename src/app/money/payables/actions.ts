"use server";
// 매입처 청구서 대조 확인·취소(대표 2026-12-04 "청구서 증빙 첨부, 대조 확인 후 결의")
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { cancelApBill, checkApBill, type ApBillUpload } from "@/modules/money/ap-bill";
import { applyBillFills, mergeByPartNo, parseFills } from "@/modules/purchase/bill-fill";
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
    // 청구서 파일로 맞춰 본 줄의 부품번호·업체 품명(대표 2027-01-02). 대조 확인은 이미 끝났으니 여기서 막히더라도 알리기만 한다
    const fills = parseFills(form.getAll("fill"));
    if (fills.length) {
      try {
        const f = await applyBillFills(await getDb(), user, supplierId, fills, str(form, "billNo") || "청구서 대조");
        const said = [f.parts ? `부품번호 ${f.parts}개` : "", f.names ? `업체 품명 ${f.names}개` : ""].filter(Boolean).join("·");
        if (said) msg += `. 품목에 ${said}를 넣었습니다`;
        if (f.linked) msg += `(품목 없던 발주 줄 ${f.linked}개도 그 번호로 이음)`;
        if (f.skipped.length) msg += `. 부품번호를 넣지 않은 품목: ${f.skipped.join(", ")}`;
      } catch (e) {
        msg += `. 부품번호·업체 품명은 넣지 못했습니다: ${userMessage(e)}`;
      }
    }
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

/** 받은 청구서 대조: 같은 부품번호인데 우리 품목이 여럿이면 고른 품명으로 합치기(페이지를 떠나지 않고 결과만) */
export async function mergePartItemsAction(itemIds: string[], name: string, partNo: string): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    const r = await mergeByPartNo(await getDb(), user, { itemIds, name, partNo });
    return { ok: true, msg: r.msg };
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
}
