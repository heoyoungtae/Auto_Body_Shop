"use server";
// 설정 › 바꾼 이력: 한 건 되돌리기·시점으로 되돌리기(대표만), 보관 시점 만들기(대표·공장장)
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { addMark, revertChange, revertToPoint, SettingHistoryError } from "@/modules/platform/setting-history";
import { errorUrl, noticeUrl, requireOwner, requireUser, userMessage } from "../../_lib/session";
import { pointTime } from "./point";

const BACK = "/settings/history";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function revertChangeAction(form: FormData) {
  const user = await requireOwner();
  const id = Number(s(form, "id"));
  const back = s(form, "back").startsWith(BACK) ? s(form, "back") : BACK;
  try {
    await revertChange(await getDb(), user, id);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(back, `#${id} 바꿈을 되돌렸습니다. 되돌린 것도 기록에 남았습니다`));
}

export async function revertPointAction(form: FormData) {
  const user = await requireOwner();
  const point = s(form, "point");
  const back = `${BACK}?point=${encodeURIComponent(point)}`;
  let n = 0;
  try {
    const db = await getDb();
    const at = await pointTime(db, point);
    if (!at) throw new SettingHistoryError("되돌릴 시점을 고르세요");
    n = await revertToPoint(db, user, at, form.getAll("pick").map(String));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(BACK, `설정 ${n}가지를 그때 값으로 되돌렸습니다`));
}

export async function addMarkAction(form: FormData) {
  const user = await requireUser();
  try {
    await addMark(await getDb(), user, s(form, "name"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "보관 시점을 만들었습니다. 나중에 '시점으로 되돌리기'에서 고릅니다"));
}
