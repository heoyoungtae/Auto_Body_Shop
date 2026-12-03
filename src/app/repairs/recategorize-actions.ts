"use server";
// 견적 줄 항목 구분 다시 분류 저장(견적 화면·거래명세서 화면 공용)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { recategorizeLines } from "@/modules/repair/line-recategorize";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

/** 돌아갈 곳: 견적 화면 또는 거래명세서 화면만 */
function safeBack(b: string) {
  const ok = /^\/(repairs\/[\w-]+\/estimate\/[\w-]+|money\/accounts\/[\w-]+\/trade)(\/category)?(\?|$)/.test(b) && !b.includes("//");
  return ok ? b.replace(/[?&](error|notice)=[^&]*/g, "") : "/repairs";
}

export async function recategorizeAction(form: FormData) {
  const user = await requireUser();
  const back = safeBack(String(form.get("back") ?? ""));
  const doneRaw = String(form.get("done") ?? "");
  const done = doneRaw ? safeBack(doneRaw) : back;
  let n = 0;
  try {
    const changes = form.getAll("ln").map(String).map((lineId) => ({ lineId, category: String(form.get(`cat_${lineId}`) ?? "") }));
    n = await recategorizeLines(await getDb(), user, changes);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(n ? done : back, n ? `항목 구분 ${n}줄을 고쳤습니다. 금액은 그대로이고, 정비명세서·거래명세서 항목별 금액에 바로 반영됩니다` : "바뀐 구분이 없습니다"));
}
