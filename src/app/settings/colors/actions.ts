"use server";
// 설정 › 차량 색상 코드(대표 2026-12-18): 색상 코드 줄 더하기·고치기·지우기
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { ColorError, deleteColor, saveColor } from "@/modules/customer/colors";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

export async function colorAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "").trim();
  const id = s("id");
  const back = `/settings/colors${id ? `?id=${id}` : "?new=1"}`;
  let msg = "";
  try {
    if (!can(user, "diag.confirm") && !can(user, "settings.edit")) throw new ColorError("색상 코드는 공장장·대표가 고칩니다");
    const db = await getDb();
    if (s("intent") === "delete") {
      await deleteColor(db, user.id, id);
      msg = "색상 코드를 지웠습니다";
    } else {
      await saveColor(db, user.id, {
        id: id || undefined,
        maker: s("maker"),
        code: s("code"),
        name: s("name"),
        coat: s("coat"),
        gloss: s("gloss"),
        kind: s("kind"),
        family: s("family"),
        hex: s("hex"),
        models: s("models").split(/[\n,，]/),
        note: s("note"),
      });
      msg = id ? "색상 코드를 고쳤습니다. 이 코드를 쓰는 모든 차에 같이 보입니다" : "색상 코드를 더했습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl("/settings/colors", msg));
}
