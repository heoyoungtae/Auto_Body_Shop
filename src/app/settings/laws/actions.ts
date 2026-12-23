"use server";
// 설정 › 법령 근거: 법제처 Open API OC 값·지금 확인·개정 확인했음(대표)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { checkLaws, saveLawKey } from "@/modules/money/law-watch";
import { ackLaw } from "@/modules/law/store";
import { lawViewHref } from "@/modules/law/cite";
import { errorUrl, noticeUrl, requireOwner, userMessage } from "../../_lib/session";

const PATH = "/settings/laws";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveLawKeyAction(form: FormData) {
  const user = await requireOwner();
  const clear = s(form, "intent") === "clear";
  try {
    await saveLawKey(await getDb(), user, clear ? "" : s(form, "lawKey"));
  } catch (e) {
    redirect(errorUrl(PATH, userMessage(e)));
  }
  redirect(noticeUrl(PATH, clear ? "OC 값을 지웠습니다. 법령 확인이 멈춥니다" : "OC 값을 저장했습니다. '지금 확인'으로 바로 시험해 보세요"));
}

export async function checkLawsAction() {
  const user = await requireOwner();
  const r = await checkLaws(await getDb(), new Date(), { force: true, actorId: user.id });
  redirect(r.status === "done" ? noticeUrl(PATH, r.message) : errorUrl(PATH, `확인하지 못했습니다: ${r.message}`));
}

export async function ackLawVersionAction(form: FormData) {
  const user = await requireOwner();
  const law = s(form, "law");
  const back = lawViewHref(law);
  try {
    await ackLaw(await getDb(), user, law);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "개정을 확인했습니다"));
}
