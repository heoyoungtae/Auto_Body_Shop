"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { judgeRoCase, judgeUpload, removeRun } from "@/modules/repair/sheet-grade";
import { partLabel } from "@/modules/repair/body-map";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/estimates/sheet-lab";

/** 직접 올린 사진 판독(화면에서 줄여 보냄). 견적에는 넣지 않는다 */
export async function judgeUploadAction(form: FormData): Promise<{ ok: true; error?: string } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    const files = await Promise.all(form.getAll("file").filter((f): f is File => f instanceof Blob).map(async (f) => new Uint8Array(await f.arrayBuffer())));
    const part = String(form.get("part") ?? "");
    const run = await judgeUpload(await getDb(), user, files, { part: part ? partLabel(part) : null, memo: String(form.get("memo") ?? "").trim().slice(0, 300) || null });
    revalidatePath(BACK);
    return run.error ? { ok: true, error: run.error } : { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

export async function judgeRoAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    const run = await judgeRoCase(await getDb(), user, String(form.get("damageId") ?? ""));
    msg = run.error ? `판독하지 못했습니다: ${run.error}` : `${run.docNo} ${run.label} 판독을 기록했습니다`;
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}

export async function removeRunAction(form: FormData) {
  const user = await requireUser();
  try {
    await removeRun(await getDb(), user, String(form.get("id") ?? ""));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "시험 기록 한 건을 지웠습니다"));
}
