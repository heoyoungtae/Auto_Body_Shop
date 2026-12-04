"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { isPeopleReset, resetPeopleBasis, revertPeopleBasis, saveAssignBasis, saveItemTexts } from "@/modules/staff/people-basis-store";
import { defaultPeopleBasis } from "@/modules/staff/people-basis";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/people-basis";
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

export async function saveAssignAction(form: FormData) {
  const user = await requireUser();
  const processSkill = Object.fromEntries(Object.keys(defaultPeopleBasis().processSkill).map((p) => [p, s(form, `skill_${p}`)]));
  await run("", async () => saveAssignBasis(await getDb(), user, { processSkill, assignPool: s(form, "assignPool"), assignOrder: s(form, "assignOrder") }), "저장했습니다. 다음 배정부터 이 기준을 씁니다(이미 정한 담당은 그대로)");
}

/** 항목 이름(과 기한·누가): 칸 이름은 `<필드>_<키>` */
export async function saveItemsAction(form: FormData) {
  const user = await requireUser();
  const which = s(form, "which");
  if (which !== "onboard" && which !== "review" && which !== "exit") redirect(errorUrl(BACK, "잘못된 요청입니다"));
  const def = defaultPeopleBasis()[which];
  const fields = Object.keys(Object.values(def)[0] as object);
  const input = Object.fromEntries(Object.keys(def).map((k) => [k, Object.fromEntries(fields.map((f) => [f, s(form, `${f}_${k}`)]))]));
  await run(which === "onboard" ? "onboard" : "items", async () => saveItemTexts(await getDb(), user, which, input), "저장했습니다. 다음 점검표·평가부터 이 이름을 씁니다");
}

export async function resetPeopleAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab = w === "onboard" ? "onboard" : w === "review" || w === "exit" ? "items" : "";
  await run(
    tab,
    async () => {
      if (!isPeopleReset(w)) throw new Error("bad");
      return resetPeopleBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertPeopleAction(form: FormData) {
  const user = await requireUser();
  await run("history", async () => revertPeopleBasis(await getDb(), user, s(form, "at")), "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}
