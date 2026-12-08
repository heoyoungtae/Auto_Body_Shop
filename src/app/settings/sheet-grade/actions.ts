"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { resetGrade, saveGrade, saveLab } from "@/modules/repair/sheet-grade";
import { cleanGrade, DEFAULT_LAB, GRADE_KEYS, isLabModel } from "@/modules/repair/sheet-grade-rules";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/sheet-grade";

export async function saveGradeAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "");
  try {
    const r = cleanGrade({ tiers: GRADE_KEYS.map((k) => ({ k, name: s(`name_${k}`), won: s(`won_${k}`), maxWon: s(`max_${k}`), signs: s(`signs_${k}`) })), puttyDepthMm: s("puttyDepthMm"), puttyWidthCm: s("puttyWidthCm") });
    if (!r.ok) throw new UserError(r.error);
    await saveGrade(await getDb(), user, r.grade);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "판금 단계표를 저장했습니다. 다음 판독부터 씁니다(견적·진단에는 아직 쓰지 않습니다)"));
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

export async function saveLabAction(form: FormData) {
  const user = await requireUser();
  const n = (k: string, d: number) => {
    const v = Number(String(form.get(k) ?? "").replace(/[,\s]/g, ""));
    return Number.isFinite(v) && String(form.get(k) ?? "").trim() !== "" ? v : d;
  };
  const model = String(form.get("model") ?? "");
  try {
    await saveLab(
      await getDb(),
      user,
      { on: form.getAll("on").includes("1"), model: isLabModel(model) ? model : DEFAULT_LAB.model, monthMax: n("monthMax", DEFAULT_LAB.monthMax), photoMax: n("photoMax", DEFAULT_LAB.photoMax), usdKrw: n("usdKrw", DEFAULT_LAB.usdKrw) },
      String(form.get("apiKey") ?? ""),
    );
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "사진 판독 설정을 저장했습니다"));
}
