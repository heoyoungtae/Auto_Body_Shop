"use server";
// 내 설정 › 태블릿 얼굴 인식(대표 2026-12-11): 여기서는 동의 끄기·얼굴 지우기만. 동의·등록은 작업장 태블릿 ⚙ › 얼굴 등록에서만
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { clearMyFace, setFaceConsent } from "@/modules/auth/face";
import { requireUser, userMessage } from "../../_lib/session";

const PATH = "/account/app-settings";

/** 동의 끄기: 등록한 얼굴도 바로 지운다 */
export async function faceWithdrawAction(): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    await setFaceConsent(await getDb(), user.id, false);
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
  revalidatePath(PATH);
  return { ok: true, msg: "동의를 껐습니다. 등록한 얼굴 특징값을 지웠습니다. 태블릿에서는 PIN 으로 확인합니다" };
}

/** 얼굴만 지우기(동의는 그대로). 다시 등록은 태블릿에서 */
export async function faceClearMineAction(): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    await clearMyFace(await getDb(), user.id);
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
  revalidatePath(PATH);
  return { ok: true, msg: "등록한 얼굴을 지웠습니다. 다시 쓰려면 작업장 태블릿 ⚙ › 얼굴 등록에서 등록하세요" };
}
