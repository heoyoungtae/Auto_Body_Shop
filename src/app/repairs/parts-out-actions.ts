"use server";
// 수리 건 '부품대기 출고' 패널·불러온 주문 '이어 받기' 단추(대표 2026-12-07 '같은 수리 건 이어가기')
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { rolesFor } from "@/modules/auth/permissions";
import { receptionSyncText, syncTechbayReception } from "@/modules/partner/service";
import { backFromParts, resumeFromOrder, sendOutForParts } from "@/modules/repair/parts-out";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const STAFF = rolesFor("repair.write");
const at = (roId: string) => `/repairs/${roId}`;

export async function sendOutAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const roId = String(form.get("roId") ?? "");
  let msg = "";
  try {
    const r = await sendOutForParts(await getDb(), user, roId, {
      lineIds: form.getAll("line").map(String),
      note: String(form.get("note") ?? ""),
      receiver: String(form.get("receiver") ?? ""),
      payMethod: String(form.get("payMethod") ?? ""),
      receiptKind: String(form.get("receiptKind") ?? ""),
      receiptNo: String(form.get("receiptNo") ?? ""),
    });
    const p = r.prepaid;
    msg = p
      ? `부품대기로 먼저 내보냈습니다. 정비명세서 ${p.statementNo}${josa(p.statementNo, "을")} 선납 문구와 함께 발행했습니다${p.amountWon ? ` · ${p.amountWon.toLocaleString("ko-KR")}원 받음` : p.method === "receivable" ? " · 미수(회계에 알림)" : ""}. '정비명세서 인쇄'로 1부를 고객에게 드리세요. 남은 공정 ${r.steps}개는 재입고 때 이어 합니다`
      : `부품대기로 먼저 내보냈습니다(정비명세서·청구는 끝난 뒤 한 번). 남은 공정 ${r.steps}개는 재입고 때 이어 합니다`;
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#parts-out`, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), msg) + "#parts-out");
}

/** 상품화 주문 없이 다시 받기(업체가 다시 접수하지 않은 경우) */
export async function backAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const roId = String(form.get("roId") ?? "");
  let msg = "";
  try {
    const r = await backFromParts(await getDb(), user, roId);
    msg = `${r.visit}차 입고로 다시 받았습니다. 남은 공정 ${r.steps}개를 이어 하세요. 입고 사진은 '${r.visit}차 입고 사진'에 올립니다`;
  } catch (e) {
    redirect(errorUrl(`${at(roId)}#parts-out`, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), msg) + "#parts-out");
}

/** 불러온 재입고 주문을 부품대기로 나가 있던 수리 건에 이어 붙이기 → 상품화 앱에 이 주문 입고완료 */
export async function resumeAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const consultId = String(form.get("consultId") ?? "");
  const roId = String(form.get("roId") ?? "");
  const back = String(form.get("back") ?? "") || `/consults/${consultId}/techbay-check`;
  let msg = "";
  try {
    const db = await getDb();
    const r = await resumeFromOrder(db, user, consultId, roId);
    const sync = receptionSyncText(await syncTechbayReception(db, user, { orderId: r.orderId }));
    msg = `${r.docNo}에 ${r.visit}차 입고로 이어 받았습니다(새 견적 없음). 남은 공정 ${r.steps}개를 이어 하세요${r.added.length ? `. 앞 주문에 없던 요청 ${r.added.length}줄이 있어 공장장에게 알렸습니다` : ""}${sync}`;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(at(roId), msg) + "#parts-out");
}
