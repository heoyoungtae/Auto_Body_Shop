"use server";
// 반품 전표(대표 2026-12-17) 화면의 서버 동작
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { purchaseOrder, purchaseReturn } from "@/db/schema";
import { withLock } from "@/modules/platform/fresh";
import { UserError } from "@/modules/platform/errors";
import { approveReturn, cancelReturn, createReturn, doneReturn, saveReturn, sendReturn, submitReturn } from "@/modules/purchase/return";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

const num = (v: FormDataEntryValue | null) => {
  const d = String(v ?? "").replace(/[^\d]/g, "");
  return d ? Number(d) : 0;
};

/** 줄마다 ok_{발주 줄}·bad_{발주 줄} 칸, 한 개씩 받은 줄은 pick(고름 = 1개) */
const formLines = (form: FormData) => {
  const pick = new Set(form.getAll("pick").map(String));
  return form.getAll("poLineId").map(String).map((poLineId) => ({ poLineId, ok: num(form.get(`ok_${poLineId}`)) || (pick.has(poLineId) ? 1 : 0), bad: num(form.get(`bad_${poLineId}`)) }));
};

/** 발주서 화면의 '반품 전표 만들기' */
export async function createReturnAction(form: FormData) {
  const user = await requireUser();
  const orderId = String(form.get("orderId") ?? "");
  let id = "";
  try {
    const root = await getDb();
    await withLock(root, purchaseOrder, orderId, async (db) => {
      id = await createReturn(db, user, orderId, { lines: formLines(form), reason: String(form.get("reason") ?? "") });
    });
  } catch (e) {
    redirect(errorUrl(`/purchases/${orderId}#returns`, userMessage(e)));
  }
  redirect(noticeUrl(`/purchases/returns/${id}`, "반품 전표를 만들었습니다. 확인하고 승인을 요청하세요"));
}

const submitMsg = (role: string) => (role === "self" ? "승인자가 본인이라 올리면서 승인했습니다(간소화). 업체에 돌려보내세요" : `승인을 요청했습니다(${role === "owner" ? "대표" : "공장장"} 승인)`);

export async function returnAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const id = s("id");
  const back = `/purchases/returns/${id}`;
  let msg = "저장했습니다";
  try {
    const root = await getDb();
    await withLock(root, purchaseReturn, id, async (db) => {
      const intent = form.getAll("intent").map(String).pop();
      if (intent === "save") {
        await saveReturn(db, user, id, { lines: formLines(form), reason: s("reason") });
        // 띠의 '승인 요청'은 고치는 양식을 함께 보낸다: 먼저 저장한 뒤 승인을 요청한다
        if (s("then") === "submit") msg = submitMsg(await submitReturn(db, user, id));
      } else if (intent === "approve") {
        const ok = s("ok") === "1";
        await approveReturn(db, user, id, ok, s("decideNote"));
        msg = ok ? "승인했습니다. 공장장이 업체에 돌려보냅니다" : "되돌렸습니다";
      } else if (intent === "send") {
        await sendReturn(db, user, id, { via: s("via") });
        msg = "업체에 보냈다고 기록했습니다. 외상매입금·원가·재고에 반영했습니다";
      } else if (intent === "done") {
        await doneReturn(db, user, id, { doneOn: s("doneOn"), supplierRef: s("supplierRef") });
        msg = "업체 확인을 적었습니다. 반품을 마쳤습니다";
      } else if (intent === "cancel") {
        await cancelReturn(db, user, id, s("cancelReason"));
        msg = "반품 전표를 취소했습니다";
      } else throw new UserError("알 수 없는 요청");
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}
