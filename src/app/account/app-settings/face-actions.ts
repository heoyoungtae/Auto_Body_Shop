"use server";
// 내 설정 › 태블릿 얼굴 인식(대표 2026-12-11 "개인 설정에 태블릿 안면인식 동의 체크박스"): 동의는 본인만 켜고 끈다.
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/runtime";
import { enrollFace, setFaceConsent } from "@/modules/auth/face";
import { parseDescs } from "@/modules/auth/face-rules";
import { requireUser, userMessage } from "../../_lib/session";

const PATH = "/account/app-settings";

export async function faceConsentAction(on: boolean): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    await setFaceConsent(await getDb(), user.id, on);
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
  revalidatePath(PATH);
  return { ok: true, msg: on ? "동의했습니다. 이제 '얼굴 등록'을 눌러 얼굴을 찍으세요" : "동의를 껐습니다. 등록한 얼굴 특징값을 지웠습니다. 태블릿에서는 PIN 으로 확인합니다" };
}

/** descs = 얼굴 특징값 여러 개(JSON). 사진은 오지 않는다 */
export async function faceEnrollAction(descs: string): Promise<{ ok: boolean; msg: string }> {
  const user = await requireUser();
  try {
    await enrollFace(await getDb(), user.id, parseDescs(descs));
  } catch (e) {
    return { ok: false, msg: userMessage(e) };
  }
  revalidatePath(PATH);
  return { ok: true, msg: "얼굴을 등록했습니다. 작업장 태블릿에서 이름을 누르고 얼굴을 비추면 됩니다" };
}
