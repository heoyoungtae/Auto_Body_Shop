"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { devMailLinkState, useDevMailLink } from "@/modules/platform/dev-access";
import { noteLoginFail } from "@/modules/platform/security";
import { sendMail } from "@/modules/platform/smtp";
import { errorUrl, requestMeta, userMessage } from "../../_lib/session";

/** 개발자가 설정 링크에서 앱 비밀번호를 넣는다(로그인 없음, 링크 열쇠가 곧 권한). 시험 메일이 가야 저장한다 */
export async function saveDevMailPassAction(form: FormData) {
  const token = String(form.get("token") ?? "");
  const db = await getDb();
  try {
    if (!(await devMailLinkState(db, token)).ok) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    await useDevMailLink(db, token, String(form.get("pass") ?? ""), (login, from, to) =>
      sendMail(login, { from, fromName: "개발자 Q&A", to: [to], subject: "[시험] 개발자 Q&A 메일", text: "앱에서 보낸 시험 메일입니다. 이 메일이 보이면 직원이 올린 새 질문도 이 주소로 옵니다." }),
    );
  } catch (e) {
    redirect(errorUrl(`/dev-mail/${token}`, userMessage(e)));
  }
  redirect(`/dev-mail/${token}?done=1`);
}
