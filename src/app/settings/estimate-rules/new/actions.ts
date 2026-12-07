"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { addDraftRules, dropRuleTarget, requestRule, type RuleDraft } from "@/modules/repair/detach-rules";
import { isLineCategory } from "@/modules/repair/estimate-rules";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../../_lib/session";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const safeBack = (b: string) => (b.startsWith("/") && !b.startsWith("//") ? b : "/settings/estimate-rules");

/** 견적에서 규칙으로 저장(대표) 또는 요청(다른 직원) */
export async function saveFromEstimateAction(form: FormData) {
  const user = await requireUser();
  const back = safeBack(s(form, "back"));
  const opt = form.getAll("opt").map(String);
  const cat = s(form, "cat");
  const draft: RuleDraft = {
    paint: s(form, "paint"),
    when: form.getAll("when").map(String),
    spot: opt.includes("spot"),
    mirror: opt.includes("mirror"),
    rate: opt.includes("rate") ? s(form, "rateId") || null : null,
    detach: [],
    items: [{ code: s(form, "code") || null, name: s(form, "name"), cat: isLineCategory(cat) ? cat : "etc", won: Number(s(form, "won")) || 0 }],
  };
  let msg = "";
  try {
    const db = await getDb();
    if (can(user, "settings.edit")) msg = `규칙으로 저장했습니다: ${(await addDraftRules(db, user, draft)).join(" / ")}. 다음에 만드는 견적부터 들어갑니다`;
    else msg = `대표에게 요청했습니다(${await requestRule(db, user, { add: draft, link: back })})`;
  } catch (e) {
    const q = new URLSearchParams();
    for (const k of ["paint", "code", "cat", "won", "name"]) q.set(k, s(form, k));
    q.set("when", draft.when.join(","));
    q.set("back", back);
    redirect(errorUrl(`/settings/estimate-rules/new?${q}`, userMessage(e)));
  }
  redirect(noticeUrl(back.split("#")[0], msg) + (back.includes("#") ? `#${back.split("#")[1]}` : ""));
}

/** 견적에서 '다음부터 안 넣기'(대표는 바로, 다른 직원은 요청) */
export async function dropFromEstimateAction(form: FormData) {
  const user = await requireUser();
  const back = safeBack(s(form, "back"));
  let msg = "";
  try {
    const db = await getDb();
    const t = { ruleId: s(form, "ruleId"), target: s(form, "target") };
    msg = can(user, "settings.edit") ? `${await dropRuleTarget(db, user, t)}. 다음에 만드는 견적부터 씁니다` : `대표에게 요청했습니다(${await requestRule(db, user, { drop: t, link: back })})`;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}
