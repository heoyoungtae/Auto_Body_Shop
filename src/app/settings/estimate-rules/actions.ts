"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { laborCatalog } from "@/modules/repair/labor-store";
import { lineNameOf } from "@/modules/repair/labor";
import { BUILTIN_RULES, DEFAULT_DETACH_RULES } from "@/modules/repair/estimate-rules";
import { decideRuleRequest, PICK_ITEM_CODES, resetOneRule, toggleBuiltin, removeDetachRule, resetDetachRules, ruleText, saveDetachRule, savePairOnce, toggleDetachRule } from "@/modules/repair/detach-rules";
import { learnedText, removeLearned, toggleLearned } from "@/modules/repair/learned-lines";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/estimate-rules";

/** 규칙 더하기·고치기 */
export async function saveDetachRuleAction(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "") || undefined;
  let msg = "";
  try {
    const db = await getDb();
    const catalog = await laborCatalog(db);
    const picks = form
      .getAll("pick")
      .map(String)
      .filter((c) => (PICK_ITEM_CODES as readonly string[]).includes(c))
      .map((c) => catalog.find((d) => d.code === c))
      .filter((d): d is NonNullable<typeof d> => !!d)
      .map((d) => ({ code: d.code, name: lineNameOf(d), cat: "detach" as const, won: d.kind === "price" ? d.value : 0 }));
    const r = await saveDetachRule(db, user, { id, paint: String(form.get("paint") ?? ""), detach: form.getAll("detach").map(String), spot: form.get("spot") === "on", when: form.getAll("when").map(String), picks, models: String(form.get("models") ?? ""), subs: String(form.get("subs") ?? "") });
    msg = `${id ? "고쳤습니다" : "더했습니다"}: ${ruleText(r)}. 다음에 만드는 견적부터 씁니다`;
  } catch (e) {
    redirect(errorUrl(`${BACK}${id ? `?edit=${encodeURIComponent(id)}` : "?edit=new"}#edit`, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}

/** 켜기·끄기, 지우기, 처음 규칙으로 */
export async function detachRuleOpAction(form: FormData) {
  const user = await requireUser();
  const op = String(form.get("op") ?? "");
  const id = String(form.get("id") ?? "");
  let msg = "";
  try {
    const db = await getDb();
    if (op === "toggle") {
      const r = await toggleDetachRule(db, user, id);
      msg = `${r.on ? "켰습니다" : "껐습니다"}: ${ruleText(r)}`;
    } else if (op === "remove") {
      const r = await removeDetachRule(db, user, id);
      msg = `지웠습니다: ${ruleText(r)}`;
    } else if (op === "reset") {
      await resetDetachRules(db, user);
      msg = `처음 규칙(앞펜더·뒤펜더·뒷범퍼·도어 세트·포터 앞범퍼·사이드미러·범퍼 작은 부품 ${DEFAULT_DETACH_RULES.length}개, 앱 기본 모두 켬)으로 되돌렸습니다`;
    } else if (op === "reset1") {
      const r = await resetOneRule(db, user, id);
      msg = `처음 값으로 되돌렸습니다: ${ruleText(r)}`;
    } else throw new Error("알 수 없는 요청입니다");
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}

/** 앱 기본 규칙 켜고 끄기(대표 2026-12-16) */
export async function builtinAction(form: FormData) {
  const user = await requireUser();
  const key = String(form.get("key") ?? "");
  let on = false;
  try {
    on = await toggleBuiltin(await getDb(), user, key);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  const b = BUILTIN_RULES.find((x) => x.key === key);
  redirect(noticeUrl(BACK, `${on ? "켰습니다" : "껐습니다"}: 앱 기본 ${b?.paint ?? ""} ${b?.when ?? ""} → ${b?.adds ?? ""}. 다음에 만드는 견적부터 씁니다`));
}

/** 좌우 램프 한 줄·한 값 켜고 끄기 */
export async function pairOnceAction(form: FormData) {
  const user = await requireUser();
  const on = form.get("on") === "on";
  try {
    await savePairOnce(await getDb(), user, on);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, on ? "좌우 램프 탈부착은 한쪽이든 양쪽이든 한 줄·한 값으로 넣습니다" : "좌우 램프 탈부착을 쪽마다 한 줄씩 넣습니다"));
}

/** 직원이 요청한 규칙 받아들이기·물리기(대표, 2026-12-07) */
export async function decideRuleAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    msg = await decideRuleRequest(await getDb(), user, String(form.get("id") ?? ""), form.get("ok") === "1");
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, msg));
}

/** 차종별 배운 줄 켜기·끄기·지우기(대표 2026-12-24) */
export async function learnedOpAction(form: FormData) {
  const user = await requireUser();
  const op = String(form.get("op") ?? "");
  const id = String(form.get("id") ?? "");
  let msg = "";
  try {
    const db = await getDb();
    if (op === "toggle") {
      const l = await toggleLearned(db, user, id);
      msg = `${l.on ? "켰습니다" : "껐습니다"}: ${learnedText(l)}`;
    } else if (op === "remove") {
      const l = await removeLearned(db, user, id);
      msg = `지웠습니다: ${learnedText(l)}. 같은 차종 견적에서 또 손으로 더하면 다시 배웁니다`;
    } else throw new Error("알 수 없는 요청입니다");
  } catch (e) {
    redirect(errorUrl(`${BACK}#learned`, userMessage(e)));
  }
  redirect(noticeUrl(`${BACK}#learned`, msg));
}
