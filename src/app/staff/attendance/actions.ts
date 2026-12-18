"use server";
// 전 직원 근태에서 관리자가 한 사람의 하루 근태를 고친다(대표 2026-12-18)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { managerEditDay } from "@/modules/staff/attendance";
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
