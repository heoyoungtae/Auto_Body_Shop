"use server";
// 설정 › 법령 근거: 법제처 Open API OC 값·지금 확인·개정 확인했음(대표)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { checkLaws, saveLawKey } from "@/modules/money/law-watch";
import { ackLaw } from "@/modules/law/store";
import { lawKeyOf, lawViewHref } from "@/modules/law/cite";
import { saveArtAreas } from "@/modules/law/areas";
import { UserError } from "@/modules/platform/errors";
import { LAW_REFS } from "@/modules/law/store";
import { connBack } from "../connections/back";
import { errorUrl, noticeUrl, requireOwner, userMessage } from "../../_lib/session";

const PATH = "/settings/laws";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveLawKeyAction(form: FormData) {
  const user = await requireOwner();
  const clear = s(form, "intent") === "clear";
  const back = connBack(form, PATH);
  try {
    await saveLawKey(await getDb(), user, clear ? "" : s(form, "lawKey"));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, clear ? "OC 값을 지웠습니다. 법령 확인이 멈춥니다" : "OC 값을 저장했습니다. '지금 확인'으로 바로 시험해 보세요"));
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

/** 조문 업무 분야 고치기(대표) */
export async function saveArtAreasAction(form: FormData) {
  const user = await requireOwner();
  const law = s(form, "law");
  const jo = s(form, "jo");
  const back = `${lawViewHref(law)}#jo-${jo}`;
  try {
    const ref = LAW_REFS.find((r) => lawKeyOf(r.law) === lawKeyOf(law) && r.jo === jo);
    if (!ref) throw new UserError("앱 근거 조문이 아닙니다");
    await saveArtAreas(await getDb(), user, ref, form.getAll("area").map(String));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "분야를 고쳤습니다"));
}
