"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { saveTablet } from "@/modules/repair/tablet";
import { PART_TASKS } from "@/modules/repair/parts-task";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/tablet";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveTabletAction(form: FormData) {
  const user = await requireUser();
  const sw = new Set(form.getAll("sw").map(String));
  const zones: Record<string, string> = {};
  for (const p of PART_TASKS) {
    const v = s(form, `zone_${p}`);
    if (v) zones[p] = v;
  }
  const mode = s(form, "rscSend");
  try {
    await saveTablet(await getDb(), user, {
      on: sw.has("on"),
      phone: sw.has("phone"),
      clockFirst: sw.has("clockFirst"),
      pinAsk: sw.has("pinAsk"),
      fullscreen: sw.has("fullscreen"),
      spSend: sw.has("spSend"),
      partsOnSend: sw.has("partsOnSend"),
      accounts: form.getAll("accounts").map(String),
      pilot: form.getAll("pilot").map(String),
      idleMin: Number(s(form, "idleMin")) || 3,
      failStop: Number(s(form, "failStop")) || 2,
      rscSend: mode === "pilot" || mode === "all" ? mode : "off",
      zones,
    });
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "작업장 태블릿 설정을 저장했습니다"));
}
