"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { removeDetachRule, resetDetachRules, ruleText, saveDetachRule, toggleDetachRule } from "@/modules/repair/detach-rules";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/estimate-rules";

/** 규칙 더하기·고치기 */
export async function saveDetachRuleAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "") || undefined;
  let msg = "";
  try {
    const r = await saveDetachRule(await getDb(), user, { id, paint: String(form.get("paint") ?? ""), detach: form.getAll("detach").map(String), spot: form.get("spot") === "on", when: form.getAll("when").map(String) });
    msg = `${id ? "고쳤습니다" : "더했습니다"}: ${ruleText(r)}. 다음에 만드는 견적부터 씁니다`;
  } catch (e) {
    redirect(errorUrl(`${BACK}${id ? `?edit=${encodeURIComponent(id)}` : "?edit=new"}#edit`, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}

/** 켜기·끄기, 지우기, 처음 규칙으로 */
export async function detachRuleOpAction(form: FormData) {
  const user = await requireUser();
  const op = String(form.get("op") ?? "");
  const id = String(form.get("id") ?? "");
  let msg = "";
  try {
    const db = await getDb();
    if (op === "toggle") {
      const r = await toggleDetachRule(db, user, id);
      msg = `${r.on ? "켰습니다" : "껐습니다"}: ${ruleText(r)}`;
    } else if (op === "remove") {
      const r = await removeDetachRule(db, user, id);
      msg = `지웠습니다: ${ruleText(r)}`;
    } else if (op === "reset") {
      await resetDetachRules(db, user);
      msg = "처음 규칙(앞펜더·뒤펜더·뒷범퍼 5개)으로 되돌렸습니다";
    } else throw new Error("알 수 없는 요청입니다");
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}
