"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { isCatStep } from "@/modules/repair/estimate-basis";
import { resetBasis, revertBasis, saveCatOrder, savePartOrder } from "@/modules/repair/estimate-basis-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/estimate-basis";
const ids = (form: FormData, k: string) =>
  String(form.get(k) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export async function savePartOrderAction(form: FormData) {
  const user = await requireUser();
  try {
    await savePartOrder(await getDb(), user, ids(form, "order"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "부위 차례를 저장했습니다. 새로 채우는 진단과 견적 '번호순으로 정렬'부터 이 차례로 번호가 붙습니다(이미 고객에게 보낸 견적의 번호는 그대로)"));
}

export async function saveCatOrderAction(form: FormData) {
  const user = await requireUser();
  try {
    await saveCatOrder(await getDb(), user, ids(form, "cats").filter(isCatStep));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "같은 번호 안 차례를 저장했습니다. 새 견적과 '번호순으로 정렬'부터 이 차례로 놓입니다"));
}

export async function resetBasisAction(form: FormData) {
  const user = await requireUser();
  const w = String(form.get("which") ?? "");
  const which = w === "part" || w === "cat" ? w : "all";
  try {
    await resetBasis(await getDb(), user, which);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "처음 값으로 돌렸습니다"));
}

export async function revertBasisAction(form: FormData) {
  const user = await requireUser();
  try {
    await revertBasis(await getDb(), user, String(form.get("at") ?? ""));
  } catch (e) {
    redirect(errorUrl(`${BACK}?tab=history`, userMessage(e)));
  }
  redirect(noticeUrl(`${BACK}?tab=history`, "그 바꿈 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)"));
}
