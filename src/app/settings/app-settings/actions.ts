"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { normLook, resetAppLook, revertAppLook, saveAppLook } from "@/modules/platform/app-look";
import { PANEL_HELP } from "@/modules/help/panels";
import { UserError } from "@/modules/platform/errors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/app-settings";

/** 처음 접어 둘 패널: 체크해 둔 것 + '패널 더하기' 칸(목록에서 고른 '이름 (id)' 또는 이름·id 그대로) */
function foldList(form: FormData) {
  const keep = form.getAll("foldClosed").map(String);
  const add = String(form.get("foldAdd") ?? "").trim();
  if (add) {
    const id = add.match(/\(([^()]+)\)\s*$/)?.[1] ?? add;
    const hit = id in PANEL_HELP ? id : Object.entries(PANEL_HELP).find(([, h]) => h.title === add)?.[0];
    if (!hit) throw new UserError(`'${add}' 패널을 찾지 못했습니다. 칸을 누르면 나오는 목록에서 고르세요`);
    keep.push(hit);
  }
  return keep.filter((k) => k in PANEL_HELP);
}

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
        lock: { pcMin: s("lockPc"), mobileMin: s("lockMobile"), phoneMin: s("lockPhone"), sharedMin: s("lockShared"), method: s("lockMethod"), hide: s("lockHide") === "1", sessionHours: s("sessionHours"), phoneDays: s("phoneDays"), text: s("lockText"), weather: s("lockWeather") === "1", place: s("lockPlace"), source: s("lockSource") },
        install: { display: s("display"), start: s("start"), hint: s("hint") === "1", hintDays: s("hintDays"), askPush: s("askPush") === "1", horn: s("horn") === "1" },
        menu: { order: s("menuOrder"), halfDays: s("menuHalf") },
        panels: { closed: foldList(form), diagAfterWork: s("foldDiag") === "1" },
        live: { on: s("liveOn") === "1", backupSec: s("liveBackup") },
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
