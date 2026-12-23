"use server";
// 개발자 Q&A 화면의 서버 동작(직원: 묻기·사진·닫기)
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { UserError } from "@/modules/platform/errors";
import { addQuestionPhoto, askQuestion, closeQuestion, removeQuestionPhoto } from "@/modules/staff/qna";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();

export async function askAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  let r = { id: "", docNo: "", blocked: false };
  let photoErr = "";
  try {
    const db = await getDb();
    r = await askQuestion(db, user, { topic: s("topic"), title: s("title"), body: s("body"), screen: s("screen"), parentId: s("parentId") || null, urgent: s("urgent") === "1", errorCode: s("errorCode") });
    // 묻기와 함께 보낸 사진(대표 2026-12-24 "첨부파일은 어디다 넣니?"). 사진 하나가 안 되어도 질문은 그대로 둔다
    for (const f of form.getAll("photos")) {
      if (r.blocked || !(f instanceof Blob) || !f.size) continue;
      try {
        await addQuestionPhoto(db, user, r.id, new Uint8Array(await f.arrayBuffer()));
      } catch (e) {
        photoErr = userMessage(e);
      }
    }
  } catch (e) {
    redirect(errorUrl("/qna/new", userMessage(e)));
  }
  redirect(noticeUrl(`/qna/${r.id}`, r.blocked ? `${r.docNo}${josa(r.docNo, "으로")} 올렸지만 앱 보안·개인정보에 관한 낱말이 있어 답하지 않습니다` : `${r.docNo}${josa(r.docNo, "으로")} 개발자에게 물었습니다. 답이 오면 알림이 갑니다${photoErr ? `. 사진 일부는 못 붙였습니다(${photoErr}). 아래에서 다시 붙이세요` : ""}`));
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
    if (intent === "solved" || intent === "unhelpful") {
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
