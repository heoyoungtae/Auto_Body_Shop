"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { judgeRoCase, judgeUpload, type LabAsk, removeRun } from "@/modules/repair/sheet-grade";
import { BODY_PARTS } from "@/modules/repair/body-map";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/estimates/sheet-lab";
type Res = { ok: true } | { ok: false; error: string };

/** 화면에서 보낸 잰 점·표시·깊이. 판정은 서버가 설정 규칙으로 다시 한다 */
function askOf(form: FormData): LabAsk {
  const num = (k: string) => {
    const v = String(form.get(k) ?? "").replace(/[,\s]/g, "");
    return v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  let measure: unknown = null;
  try {
    const m = String(form.get("measure") ?? "");
    measure = m ? JSON.parse(m) : null;
  } catch {
    measure = null;
  }
  const part = String(form.get("part") ?? "");
  return {
    sheetAsked: form.getAll("asked").map(String).includes("1"),
    part: BODY_PARTS.some((p) => p.id === part) ? part : null,
    memo: String(form.get("memo") ?? "").trim().slice(0, 300) || null,
    marks: form.getAll("marks").map(String).slice(0, 40),
    depthMm: num("depthMm"),
    sizeCm: num("sizeCm"),
    agreeWon: num("agreeWon"),
    measure,
    measureIndex: num("measureIndex"),
  };
}

/** 직접 올린 사진 판독(화면에서 줄여 보냄). 견적에는 넣지 않는다 */
export async function judgeUploadAction(form: FormData): Promise<Res> {
  const user = await requireUser();
  try {
    const files = await Promise.all(form.getAll("file").filter((f): f is File => f instanceof Blob).map(async (f) => new Uint8Array(await f.arrayBuffer())));
    await judgeUpload(await getDb(), user, files, askOf(form));
    revalidatePath(BACK);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
}

/** 지난 테크베이 차 진단 줄 판독(실제 청구 금액과 맞춰 봄) */
export async function judgeRoAction(form: FormData): Promise<Res> {
  const user = await requireUser();
  try {
    await judgeRoCase(await getDb(), user, String(form.get("damageId") ?? ""), { ...askOf(form), measurePhoto: String(form.get("measurePhoto") ?? "") || null });
    revalidatePath(BACK);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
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
