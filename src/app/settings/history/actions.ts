"use server";
// 설정 › 바꾼 이력: 한 건 되돌리기·시점으로 되돌리기(대표만), 보관 시점 만들기(대표·공장장)
// 실수 막기(대표 2026-12-09): 한 건은 확인 칸(지금 → 되돌린 뒤·이유), 시점은 이유+앱 비밀번호, 되돌린 뒤 30분 안 취소 단추
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { addMark, revertChange, revertToPoint, SettingHistoryError, undoRevert } from "@/modules/platform/setting-history";
import { withParam } from "../../_lib/url-param";
import { errorUrl, noticeUrl, requireOwner, requireUser, userMessage } from "../../_lib/session";
import { pointTime } from "./point";

const BACK = "/settings/history";
/** 알림 줄 옆 '방금 되돌린 것 취소' 단추가 쓸 번호들 */
const withUndo = (url: string, ids: number[]) => (ids.length ? withParam(url, "undo", ids.join(",")) : url);
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function revertChangeAction(form: FormData) {
  const user = await requireOwner();
  const id = Number(s(form, "id"));
  const back = s(form, "back").startsWith(BACK) ? s(form, "back") : BACK;
  let ids: number[] = [];
  try {
    ids = await revertChange(await getDb(), user, id, { reason: s(form, "reason"), ackLater: form.getAll("ackLater").includes("yes") });
  } catch (e) {
    redirect(errorUrl(`${withParam(back, "revert", String(id))}#revert`, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(withUndo(noticeUrl(back, `#${id} 바꿈을 되돌렸습니다. 되돌린 것도 기록에 남았습니다`), ids));
}

export async function revertPointAction(form: FormData) {
  const user = await requireOwner();
  const point = s(form, "point");
  const back = `${BACK}?point=${encodeURIComponent(point)}`;
  let r = { n: 0, ids: [] as number[] };
  try {
    const db = await getDb();
    const at = await pointTime(db, point);
    if (!at) throw new SettingHistoryError("되돌릴 시점을 고르세요");
    r = await revertToPoint(db, user, at, form.getAll("pick").map(String), { reason: s(form, "reason"), password: String(form.get("appPassword") ?? "") });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(withUndo(noticeUrl(BACK, `설정 ${r.n}가지를 그때 값으로 되돌렸습니다`), r.ids));
}

/** 방금 되돌린 것 취소(30분 안) */
export async function undoRevertAction(form: FormData) {
  const user = await requireOwner();
  const ids = s(form, "ids").split(",").map(Number);
  let n = 0;
  try {
    n = await undoRevert(await getDb(), user, ids);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  revalidatePath("/", "layout");
  redirect(noticeUrl(BACK, `방금 되돌린 설정 ${n}가지를 되돌리기 전 값으로 돌려놓았습니다`));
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
