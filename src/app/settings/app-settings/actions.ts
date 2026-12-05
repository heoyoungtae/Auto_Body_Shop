"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { normLook, resetAppLook, revertAppLook, saveAppLook } from "@/modules/platform/app-look";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/app-settings";

export async function saveAppLookAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "");
  try {
    await saveAppLook(
      await getDb(),
      user,
      normLook({
        name: s("name"),
        shortName: s("shortName"),
        themeColor: s("themeColor"),
        bgColor: s("bgColor"),
        accent: s("accent"),
        defaults: { theme: s("defTheme"), font: s("defFont"), density: s("defDensity") },
        lock: { pcMin: s("lockPc"), mobileMin: s("lockMobile"), sharedMin: s("lockShared"), method: s("lockMethod"), hide: s("lockHide") === "1", sessionHours: s("sessionHours"), text: s("lockText"), weather: s("lockWeather") === "1", place: s("lockPlace"), source: s("lockSource") },
        install: { display: s("display"), start: s("start"), hint: s("hint") === "1", hintDays: s("hintDays"), askPush: s("askPush") === "1", horn: s("horn") === "1" },
        menu: { order: s("menuOrder"), halfDays: s("menuHalf") },
      }),
    );
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(BACK, "앱 설정을 저장했습니다. 모든 직원 화면에 바로 적용됩니다(설치한 앱의 이름·색은 다시 설치해야 바뀔 수 있음)"));
}

export async function resetAppLookAction() {
  const user = await requireUser();
  try {
    await resetAppLook(await getDb(), user);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(BACK, "처음 값으로 돌렸습니다"));
}

export async function revertAppLookAction(form: FormData) {
  const user = await requireUser();
  try {
    await revertAppLook(await getDb(), user, String(form.get("at") ?? ""));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(BACK, "되돌렸습니다"));
}
