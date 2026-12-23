"use server";
// 직원 Q&A 화면의 서버 동작
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { UserError } from "@/modules/platform/errors";
import { addQuestionPhoto, askQuestion, closeQuestion, ownerAnswer, removeQuestionPhoto, returnToClaude, shareQuestion } from "@/modules/staff/qna";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();

export async function askAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  let r = { id: "", docNo: "", toOwner: false };
  try {
    r = await askQuestion(await getDb(), user, { topic: s("topic"), title: s("title"), body: s("body"), screen: s("screen"), parentId: s("parentId") || null, urgent: s("urgent") === "1", errorCode: s("errorCode") });
  } catch (e) {
    redirect(errorUrl("/qna/new", userMessage(e)));
  }
  redirect(noticeUrl(`/qna/${r.id}`, `${r.docNo}${josa(r.docNo, "으로")} 물었습니다. 사진이 있으면 아래에 붙이세요. ${r.toOwner ? "이 분야는 대표가 답합니다" : "답이 오면 알림이 갑니다"}`));
}

export async function qnaAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id");
  const back = `/qna/${id}`;
  let msg = "저장했습니다";
  try {
    const db = await getDb();
    const intent = s("intent");
    if (intent === "answer") {
      const r = await ownerAnswer(db, user, id, { answer: s("answer"), basis: s("basis") });
      msg = r.source === "claude" ? "Claude 답을 그대로 등록했습니다. 질문한 직원에게 알림이 갑니다" : "답을 등록했습니다. 질문한 직원에게 알림이 갑니다";
    } else if (intent === "return") {
      await returnToClaude(db, user, id, s("note"));
      msg = "Claude 에게 돌려보냈습니다. 다음에 읽어 갈 때 다시 답합니다";
    } else if (intent === "share" || intent === "unshare") {
      await shareQuestion(db, user, id, intent === "share");
      msg = intent === "share" ? "모든 직원에게 보입니다" : "질문한 사람과 대표만 봅니다";
    } else if (intent === "solved" || intent === "unhelpful") {
      await closeQuestion(db, user, id, intent === "solved");
      msg = intent === "solved" ? "해결됨으로 닫았습니다" : "도움 안 됨으로 닫았습니다. 더 물을 것은 '이어서 묻기'로 올리세요";
    } else throw new UserError("알 수 없는 요청");
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

type R = { ok: true } | { ok: false; error: string };

export async function uploadQnaPhotoAction(form: FormData): Promise<R> {
  const user = await requireUser();
  const file = form.get("file");
  const id = String(form.get("id") ?? "");
  try {
    if (!(file instanceof Blob)) throw new UserError("사진을 고르지 않았습니다");
    await addQuestionPhoto(await getDb(), user, id, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/qna/${id}`);
  return { ok: true };
}

export async function removeQnaPhotoAction(form: FormData): Promise<R> {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  try {
    await removeQuestionPhoto(await getDb(), user, id, String(form.get("path") ?? ""));
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath(`/qna/${id}`);
  return { ok: true };
}
