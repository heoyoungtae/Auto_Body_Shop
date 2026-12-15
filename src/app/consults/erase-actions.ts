"use server";
// 시험 입력 상담 지우기(대표만). 화면: /consults/[id]/erase
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { eraseTestConsult } from "@/modules/customer/erase-consult";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

export async function eraseTestConsultAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const id = s("consultId");
  let docNo = "";
  try {
    const plan = await eraseTestConsult(await getDb(), user, id, { confirmNo: s("confirmNo"), reason: s("reason") });
    docNo = plan.cs.docNo;
  } catch (e) {
    redirect(errorUrl(`/consults/${id}/erase`, userMessage(e)));
  }
  revalidatePath("/consults");
  redirect(noticeUrl("/consults", `${docNo} 시험 상담을 지웠습니다. 지운 목록은 감사 로그에 남았습니다`));
}
