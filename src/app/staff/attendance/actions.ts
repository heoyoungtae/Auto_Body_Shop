"use server";
// 전 직원 근태에서 관리자가 한 사람의 하루 근태를 고친다(대표 2026-12-18)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { managerEditDay } from "@/modules/staff/attendance";
import { saveWorkHours } from "@/modules/repair/parts-task-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

export async function editDayAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const back = s("back").startsWith("/staff/attendance") ? s("back") : "/staff/attendance";
  let msg = "";
  try {
    const r = await managerEditDay(await getDb(), user, { userId: s("userId"), day: s("day"), leaveKind: s("leaveKind"), fromTime: s("fromTime"), toTime: s("toTime"), reason: s("reason") });
    msg = r.done ? `${r.doc.docNo} 고쳤습니다. 표에 바로 들어갔고 직원에게 알렸습니다` : `${r.doc.docNo} 올렸습니다. 결재 담당이 승인하면 표에 들어갑니다`;
  } catch (e) {
    redirect(errorUrl(`${back}#edit`, userMessage(e)));
  }
  redirect(noticeUrl(back.replace(/[?&]edit=[^&#]*/, "").replace(/\?$/, ""), msg));
}

/** 회사 근무 시간·휴게 고치기(대표만, 설정 › 작업·검사 기준과 같은 값) */
export async function saveHoursAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const back = s("back").startsWith("/staff/attendance") ? s("back") : "/staff/attendance";
  const close = back.replace(/[?&]basis=[^&#]*/, "").replace(/\?$/, "");
  try {
    const db = await getDb();
    await saveWorkHours(db, user, { start: s("start"), end: s("end"), breakStart: s("breakStart"), breakEnd: s("breakEnd"), dinnerStart: s("dinnerStart"), dinnerEnd: s("dinnerEnd") });
    // 끝난 공정 칸 시간을 새 기준으로 다시 잰다(기다리지 않음)
    void import("@/modules/repair/cell-minutes").then((m) => m.remeasureTick(db)).catch(() => {});
  } catch (e) {
    redirect(errorUrl(`${back}#basis`, userMessage(e)));
  }
  redirect(noticeUrl(`${close}${close.includes("?") ? "&" : "?"}basis=1#basis`, "근무 시간·휴게를 바꿨습니다. 근태 표·연장·급여·작업 시간이 새 기준으로 계산됩니다"));
}
