"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { resetGrade, saveGrade } from "@/modules/repair/sheet-grade";
import { cleanGrade, GRADE_KEYS } from "@/modules/repair/sheet-grade-rules";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/sheet-grade";

export async function saveGradeAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "");
  try {
    const r = cleanGrade({ tiers: GRADE_KEYS.map((k) => ({ k, name: s(`name_${k}`), won: s(`won_${k}`), maxWon: s(`max_${k}`), signs: s(`signs_${k}`) })) });
    if (!r.ok) throw new UserError(r.error);
    await saveGrade(await getDb(), user, r.grade);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "판금 단계표를 저장했습니다. 그 뒤에 고르는 판금 줄부터 새 금액이 들어갑니다"));
}

export async function resetGradeAction() {
  const user = await requireUser();
  try {
    await resetGrade(await getDb(), user);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "판금 단계표를 가이드라인 처음 값으로 되돌렸습니다"));
}
