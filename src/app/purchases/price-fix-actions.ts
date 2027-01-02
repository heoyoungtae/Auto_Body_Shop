"use server";
// 입고 끝난 발주서 줄 단가 바로잡기(대표 2027-01-02 "단가 2줄 바로잡고 할인")
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { fixReceivedPrice } from "@/modules/purchase/price-fix";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

export async function fixPriceAction(form: FormData) {
  const user = await requireUser();
  const back = String(form.get("back") ?? "") || `/purchases/${String(form.get("orderId") ?? "")}`;
  const d = String(form.get("unitWon") ?? "").replace(/[^\d]/g, "");
  let msg = "";
  try {
    const r = await fixReceivedPrice(await getDb(), user, { lineId: String(form.get("lineId") ?? ""), unitWon: d ? Number(d) : Number.NaN, reason: String(form.get("reason") ?? "") });
    msg = `${r.msg}. 외상매입금도 새 금액으로 맞췄습니다`;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 받은 청구서 대조 화면의 '청구서대로'(페이지를 떠나지 않고 결과만 돌려줌) */
export async function fixPriceFromBill(lineId: string, unitWon: number): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    const r = await fixReceivedPrice(await getDb(), user, { lineId, unitWon, reason: "업체 청구서 단가" });
    return { ok: true, msg: r.msg };
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
}
