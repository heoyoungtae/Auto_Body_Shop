"use server";
// 설정 › 테크베이 › 기본 규칙 고치기·되돌리기(대표 결정 2026-12-03)
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { resetRules, restoreRules, saveRuleRow } from "@/modules/partner/techbay-check";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const BASE = "/settings/techbay?tab=words";

/** 한 줄: 저장(save)·시험만(try)·원래대로(reset) */
export async function ruleRowAction(form: FormData) {
  const user = await requireUser();
  const key = str(form, "key");
  const keep = form.getAll("keep").map(String);
  const all = form.getAll("all").map(String);
  const remove = all.filter((w) => !keep.includes(w));
  const add = str(form, "add");
  const intent = str(form, "intent");
  if (intent === "try") {
    const q = new URLSearchParams({ tab: "words", edit: key, draft: JSON.stringify({ remove, add }), try: str(form, "try") });
    redirect(`/settings/techbay?${q}#rule-${key}`);
  }
  let msg = "";
  try {
    const db = await getDb();
    if (intent === "reset") {
      await resetRules(db, user, { key });
      msg = "그 줄을 원래대로 되돌렸습니다";
    } else {
      await saveRuleRow(db, user, key, { remove, add });
      msg = "기본 규칙을 바꿨습니다. 앞으로 확인하는 테크베이 주문부터 이 규칙으로 읽습니다(이미 확인한 주문은 그대로)";
    }
  } catch (e) {
    redirect(errorUrl(`${BASE}&edit=${encodeURIComponent(key)}#rule-${key}`, userMessage(e)));
  }
  redirect(noticeUrl(`${BASE}#rule-${key}`, msg));
}

/** 묶음·전체 원래대로, 이력으로 되돌리기 */
export async function rulesResetAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    const db = await getDb();
    const at = str(form, "at");
    const group = str(form, "group");
    if (at) {
      await restoreRules(db, user, at);
      msg = "그때 상태로 되돌렸습니다";
    } else {
      await resetRules(db, user, group ? { group } : {});
      msg = group ? `'${group}' 묶음을 원래대로 되돌렸습니다` : "모든 기본 규칙을 원래대로 되돌렸습니다";
    }
  } catch (e) {
    redirect(errorUrl(BASE, userMessage(e)));
  }
  redirect(noticeUrl(BASE, msg));
}

/** 시험해 보기(저장하지 않음) */
export async function ruleTryAction(form: FormData) {
  await requireUser();
  const q = new URLSearchParams({ tab: "words", try: str(form, "try") });
  redirect(`/settings/techbay?${q}#rule-try`);
}
