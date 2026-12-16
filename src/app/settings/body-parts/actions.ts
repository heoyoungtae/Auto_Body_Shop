"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { saveSubParts } from "@/modules/repair/sub-parts";
import { settleNewPart } from "@/modules/repair/new-parts";
import { parseAliases, saveAliases, type NameAlias, type WordAlias } from "@/modules/repair/sub-names";
import { removeWord } from "@/modules/partner/techbay-check";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";
import { josa } from "@/modules/platform/josa";
import { UserError } from "@/modules/platform/errors";

export async function saveSubPartsAction(form: FormData) {
  const user = await requireUser();
  const part = String(form.get("part") ?? "");
  let msg = "";
  try {
    const r = await saveSubParts(await getDb(), user, part, String(form.get("subs") ?? ""));
    msg = r.list.length ? `${r.label}에 ${r.list.length}개를 더해 두었습니다. 진단 화면의 '세부 부위' 목록에 바로 나옵니다` : `${r.label}에 더한 세부 부위를 모두 뺐습니다(기본 목록만 남음)`;
  } catch (e) {
    redirect(errorUrl(`/settings/body-parts?part=${encodeURIComponent(part)}`, userMessage(e)));
  }
  redirect(noticeUrl("/settings/body-parts", msg));
}

/** 테크베이 작업 내용에서 기억한 말 지우기 */
export async function removeTbWordAction(form: FormData) {
  const user = await requireUser();
  const word = String(form.get("word") ?? "");
  const b = String(form.get("back") ?? "");
  const back = b.startsWith("/settings/") && !b.startsWith("//") ? b : "/settings/techbay?tab=words";
  try {
    await removeWord(await getDb(), user, word);
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, `'${word}'${josa(word, "을")} 지웠습니다. 다음 주문부터는 이 말을 따로 알아듣지 않습니다`));
}

/** 새로 적은 부위 정리(세부 부위로 올리기·합치기·적용 그만하기·되살리기) */
export async function settleNewPartAction(form: FormData) {
  const user = await requireUser();
  const g = (k: string) => String(form.get(k) ?? "");
  let msg = "";
  try {
    msg = await settleNewPart(await getDb(), user, { part: g("part"), name: g("name"), action: g("action"), target: g("target") });
  } catch (e) {
    redirect(errorUrl("/settings/body-parts#new-parts", userMessage(e)));
  }
  redirect(noticeUrl("/settings/body-parts#new-parts", msg));
}

/** 다른 말 → 표준 말 표 저장(세부 부위 이름·낱말) */
export async function saveAliasesAction(form: FormData) {
  const user = await requireUser();
  let msg = "";
  try {
    const n = parseAliases("names", String(form.get("names") ?? ""));
    const w = parseAliases("words", String(form.get("words") ?? ""));
    const problems = [...n.problems.map((p) => `세부 부위 이름 ${p}`), ...w.problems.map((p) => `낱말 ${p}`)];
    if (problems.length) throw new UserError(problems.slice(0, 3).join(" · "));
    await saveAliases(await getDb(), user, { names: n.rows as NameAlias[], words: w.rows as WordAlias[] });
    msg = `다른 말 표를 저장했습니다(세부 부위 이름 ${n.rows.length}줄 · 낱말 ${w.rows.length}줄). 다음에 적는 글부터 씁니다`;
  } catch (e) {
    redirect(errorUrl("/settings/body-parts#aliases", userMessage(e)));
  }
  redirect(noticeUrl("/settings/body-parts#aliases", msg));
}
