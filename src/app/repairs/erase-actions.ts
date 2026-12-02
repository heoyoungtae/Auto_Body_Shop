"use server";
// 시험 입력 수리 건 지우기(대표만). 화면: /repairs/[id]/erase
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { eraseTestRepair } from "@/modules/repair/erase-test";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

export async function eraseTestAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const roId = s("roId");
  let docNo = "";
  try {
    const plan = await eraseTestRepair(await getDb(), user, roId, { confirmNo: s("confirmNo"), reason: s("reason") });
    docNo = plan.ro.docNo;
  } catch (e) {
    redirect(errorUrl(`/repairs/${roId}/erase`, userMessage(e)));
  }
  revalidatePath("/repairs");
  revalidatePath("/jobs");
  redirect(noticeUrl("/repairs", `${docNo} 시험 입력을 지웠습니다(상담·견적·사진·서명 포함). 지운 목록은 감사 로그에 남았습니다`));
}
