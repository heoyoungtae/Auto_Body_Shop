"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { DEFAULT_QUALITY_BASIS } from "@/modules/quality/quality-basis";
import { isQualityPart, resetQualityBasis, revertQualityBasis, saveDailyItems, savePpe, saveSurveyTexts, saveZoneNames } from "@/modules/quality/quality-basis-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/quality-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(tab: string, fn: () => Promise<unknown>, done: string) {
  const back = tab ? `${BACK}?tab=${tab}` : BACK;
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, done));
}

export async function saveZonesAction(form: FormData) {
  const user = await requireUser();
  const input = Object.fromEntries(Object.keys(DEFAULT_QUALITY_BASIS.zones).map((k) => [k, s(form, `zone_${k}`)]));
  await run("", async () => saveZoneNames(await getDb(), user, input), "구역 이름을 저장했습니다. 5S·설비·사고 화면이 이 이름을 씁니다");
}

export async function saveDailyAction(form: FormData) {
  const user = await requireUser();
  await run("", async () => saveDailyItems(await getDb(), user, s(form, "daily")), "저장했습니다. 다음 일일 점검부터 이 항목을 씁니다(지난 점검은 그때 항목 그대로)");
}

export async function saveSurveyAction(form: FormData) {
  const user = await requireUser();
  const texts = DEFAULT_QUALITY_BASIS.survey.map((_, i) => s(form, `q${i}`));
  await run("survey", async () => saveSurveyTexts(await getDb(), user, texts), "저장했습니다. 다음에 여는 설문부터 이 문항을 씁니다");
}

export async function savePpeAction(form: FormData) {
  const user = await requireUser();
  const input = Object.fromEntries(Object.keys(DEFAULT_QUALITY_BASIS.ppe).map((c, i) => [c, form.getAll(`ppe_${i}`).map(String)]));
  await run("ppe", async () => savePpe(await getDb(), user, input), "저장했습니다. 다음에 등록하는 화학물질부터 이 보호구를 미리 체크합니다");
}

export async function resetQualityAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab = w === "survey" || w === "ppe" ? w : "";
  await run(
    tab,
    async () => {
      if (!isQualityPart(w)) throw new Error("bad");
      return resetQualityBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertQualityAction(form: FormData) {
  const user = await requireUser();
  await run("history", async () => revertQualityBasis(await getDb(), user, s(form, "at")), "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}
