"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { setPhotoStage } from "@/modules/repair/photo-records";
import { requireUser, userMessage } from "../../_lib/session";

/** 사진 공정 고치기(빈 값 = 찍은 시각대로). 화면은 그대로 두고 결과만 돌려준다 */
export async function setStageAction(path: string, stage: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    await setPhotoStage(await getDb(), user, path, stage || null);
  } catch (e) {
    return { ok: false, error: userMessage(e) };
  }
  revalidatePath("/repairs/photos");
  return { ok: true };
}
