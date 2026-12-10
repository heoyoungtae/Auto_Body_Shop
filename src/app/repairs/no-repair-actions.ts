"use server";
// 수리 건 '수리 없이 출고' 단추(대표 2026-12-10)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { rolesFor } from "@/modules/auth/permissions";
import { sendOutNoRepair } from "@/modules/repair/no-repair";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";

const STAFF = rolesFor("repair.write");

export async function noRepairAction(form: FormData) {
  const user = await requireUser([...STAFF]);
  const roId = String(form.get("roId") ?? "");
  const at = `/repairs/${roId}`;
  let msg = "";
  try {
    const r = await sendOutNoRepair(await getDb(), user, roId, { reason: String(form.get("reason") ?? ""), confirmName: String(form.get("confirmName") ?? ""), confirmVia: String(form.get("confirmVia") ?? "") });
    msg = [
      "수리 없이 출고했습니다. 거래명세서·청구서에 올라가지 않습니다",
      r.cancelledPos ? `발주서 ${r.cancelledPos}장 취소` : "",
      r.returned ? `부품 ${r.returned}가지 재고로 되돌림` : "",
      r.sentPos ? `업체에 보낸 발주 ${r.sentPos}장은 공장장에게 알렸습니다` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  } catch (e) {
    redirect(errorUrl(`${at}#no-repair`, userMessage(e)));
  }
  redirect(noticeUrl(at, msg) + "#no-repair");
}
