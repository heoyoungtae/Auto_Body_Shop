"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { answerConfirm } from "@/modules/money/ar-confirm";
import { errorUrl, requestMeta, userMessage } from "../../_lib/session";

/** 업체 담당자가 링크에서 확인·이의(로그인 없음). 토큰이 곧 권한이다 */
export async function answerConfirmAction(form: FormData) {
  const token = String(form.get("token") ?? "");
  const answer = String(form.get("answer") ?? "") === "dispute" ? "dispute" : "ok";
  try {
    await answerConfirm(await getDb(), token, { answer, name: String(form.get("name") ?? ""), note: String(form.get("note") ?? "") }, { ip: (await requestMeta()).ip });
  } catch (e) {
    redirect(errorUrl(`/confirm/${token}`, userMessage(e)));
  }
  redirect(`/confirm/${token}?done=${answer}`);
}
