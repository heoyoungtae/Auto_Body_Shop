"use server";
// 설정 › 직원 Q&A: 답 등록 방식·분야·Claude 열쇠
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { UserError } from "@/modules/platform/errors";
import { noteLoginFail } from "@/modules/platform/security";
import { issueQnaKey, revokeQnaKey, saveQnaSettings } from "@/modules/staff/qna";
import { errorUrl, noticeUrl, requestMeta, requireUser, userMessage } from "../../_lib/session";

export async function saveQnaSettingsAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    await saveQnaSettings(await getDb(), user, { mode: String(form.get("mode") ?? ""), topics: String(form.get("topics") ?? ""), ownerTopics: form.getAll("ownerTopics").map(String), urgentTopics: form.getAll("urgentTopics").map(String), blockWords: String(form.get("blockWords") ?? ""), declineText: { security: String(form.get("decline.security") ?? ""), privacy: String(form.get("decline.privacy") ?? ""), scope: String(form.get("decline.scope") ?? "") } });
  } catch (e) {
    redirect(errorUrl("/settings/qna", userMessage(e)));
  }
  redirect(noticeUrl("/settings/qna", "저장했습니다"));
}

export async function issueQnaKeyAction(_prev: { token?: string; error?: string; at?: number } | null, form: FormData) {
  const user = await requireUser(["owner"]);
  const db = await getDb();
  try {
    const { token } = await issueQnaKey(db, user, { label: String(form.get("label") ?? ""), days: Number(form.get("days") ?? 0), password: String(form.get("appPassword") ?? "") });
    return { token, at: Date.now() };
  } catch (e) {
    if (e instanceof UserError && /맞지 않/.test(e.message)) await noteLoginFail(db, (await requestMeta()).ip ?? null).catch(() => {});
    return { error: userMessage(e), at: Date.now() };
  }
}

export async function revokeQnaKeyAction(form: FormData) {
  const user = await requireUser(["owner"]);
  try {
    await revokeQnaKey(await getDb(), user, String(form.get("id") ?? ""));
  } catch (e) {
    redirect(errorUrl("/settings/qna", userMessage(e)));
  }
  redirect(noticeUrl("/settings/qna", "열쇠를 회수했습니다. 이제 그 열쇠로는 질문을 읽거나 답할 수 없습니다"));
}
