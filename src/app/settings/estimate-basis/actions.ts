"use server";
import { redirect } from "next/navigation";
import { UserError } from "@/modules/platform/errors";
import { applyBasisImport, dropBasisImport, stageBasisImport } from "@/modules/repair/estimate-basis-xlsx";
import { getDb } from "@/db/runtime";
import { CAT_WORD_ORDER, isCatStep } from "@/modules/repair/estimate-basis";
import { BODY_WORD_ORDER } from "@/modules/repair/body-map";
import { isResetWhich, resetBasis, revertBasis, saveBumperDetach, saveCalc, saveCatOrder, savePartOrder, saveWordSets } from "@/modules/repair/estimate-basis-store";
import { partnerTables } from "@/modules/repair/partner-rate";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/estimate-basis";
const ids = (form: FormData, k: string) =>
  String(form.get(k) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export async function savePartOrderAction(form: FormData) {
  const user = await requireUser();
  try {
    await savePartOrder(await getDb(), user, ids(form, "order"));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "부위 차례를 저장했습니다. 새로 채우는 진단과 견적 '번호순으로 정렬'부터 이 차례로 번호가 붙습니다(이미 고객에게 보낸 견적의 번호는 그대로)"));
}

export async function saveCatOrderAction(form: FormData) {
  const user = await requireUser();
  try {
    await saveCatOrder(await getDb(), user, ids(form, "cats").filter(isCatStep));
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(BACK, "같은 번호 안 차례를 저장했습니다. 새 견적과 '번호순으로 정렬'부터 이 차례로 놓입니다"));
}

export async function saveCalcAction(form: FormData) {
  const user = await requireUser();
  const s = (k: string) => String(form.get(k) ?? "");
  const back = `${BACK}?tab=calc`;
  try {
    await saveCalc(await getDb(), user, { spotPct: s("spotPct"), innerPct: s("innerPct"), moldingWords: s("moldingWords"), spoilerWords: s("spoilerWords"), notSmallWords: s("notSmallWords") });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "계산 비율을 저장했습니다. 다음에 만드는 견적(진단에 맞추기·단가 다시 계산 포함)부터 씁니다(이미 만든 견적 줄은 그대로)"));
}

/** 구분 낱말·차형 낱말(칸 이름 w_<키>) */
export async function saveWordsAction(form: FormData) {
  const user = await requireUser();
  const set = String(form.get("set") ?? "") === "bodyWords" ? "bodyWords" : "catWords";
  const keys: readonly string[] = set === "bodyWords" ? BODY_WORD_ORDER : CAT_WORD_ORDER;
  const back = `${BACK}?tab=words`;
  try {
    await saveWordSets(await getDb(), user, set, Object.fromEntries(keys.map((k) => [k, String(form.get(`w_${k}`) ?? "")])));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, set === "bodyWords" ? "차형 낱말을 저장했습니다. 차형을 고르지 않은 차는 이 낱말로 짐작합니다" : "구분 낱말을 저장했습니다. '항목 구분 다시 분류'의 제안부터 씁니다"));
}

/** 범퍼 탈부착도 범퍼 오버홀로(켜고 끄기·업체 고르기, 대표 2026-12-08) */
export async function saveBumperDetachAction(form: FormData) {
  const user = await requireUser();
  const back = `${BACK}?tab=words`;
  const on = form.getAll("on").includes("on");
  let msg = "";
  try {
    const db = await getDb();
    const tables = await partnerTables(db);
    const names = Object.fromEntries(tables.map((t) => [t.id, t.name]));
    const rates = form
      .getAll("rates")
      .map(String)
      .filter((id) => id in names);
    await saveBumperDetach(db, user, { on, rates }, names);
    msg = on ? `범퍼 탈부착을 범퍼 오버홀로 넣습니다(${rates.length ? rates.map((id) => names[id]).join("·") + " 견적만" : "모든 견적"}). 새로 만드는 견적부터 쓰고, 이미 만든 견적은 '항목 구분 다시 분류'에서 맞춥니다` : "범퍼 탈부착을 지금처럼 탈부착으로 넣습니다";
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function resetBasisAction(form: FormData) {
  const user = await requireUser();
  const w = String(form.get("which") ?? "");
  const which = isResetWhich(w) ? w : "all";
  try {
    await resetBasis(await getDb(), user, which);
  } catch (e) {
    redirect(errorUrl(BACK, userMessage(e)));
  }
  redirect(noticeUrl(which === "calc" ? `${BACK}?tab=calc` : which === "words" ? `${BACK}?tab=words` : BACK, "처음 값으로 돌렸습니다"));
}

export async function revertBasisAction(form: FormData) {
  const user = await requireUser();
  try {
    await revertBasis(await getDb(), user, String(form.get("at") ?? ""));
  } catch (e) {
    redirect(errorUrl(`${BACK}?tab=history`, userMessage(e)));
  }
  redirect(noticeUrl(`${BACK}?tab=history`, "그 바꿈 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)"));
}

/** 엑셀 올리기: 읽어서 미리 보기로(아직 적용 안 함) */
export async function stageBasisImportAction(form: FormData) {
  const user = await requireUser();
  let n = 0;
  try {
    const f = form.get("file");
    if (!(f instanceof File) || !f.size) throw new UserError("올릴 엑셀 파일을 골라 주세요");
    n = (await stageBasisImport(await getDb(), user, new Uint8Array(await f.arrayBuffer()), f.name)).length;
  } catch (e) {
    redirect(errorUrl(`${BACK}?tab=import`, userMessage(e)));
  }
  redirect(noticeUrl(`${BACK}?tab=import`, n ? `바뀐 것 ${n}가지를 찾았습니다. 아래에서 적용할 것을 고르고 '고른 것 적용'을 누르세요(아직 바뀌지 않았습니다)` : "지금 기준과 다른 것이 없습니다"));
}

export async function applyBasisImportAction(form: FormData) {
  const user = await requireUser();
  const db = await getDb();
  let n = 0;
  if (form.get("intent") === "drop") {
    await dropBasisImport(db, user).catch((e) => redirect(errorUrl(`${BACK}?tab=import`, userMessage(e))));
    redirect(noticeUrl(`${BACK}?tab=import`, "올린 엑셀을 버렸습니다(아무것도 바뀌지 않음)"));
  }
  try {
    n = await applyBasisImport(db, user, form.getAll("pick").map(String));
  } catch (e) {
    redirect(errorUrl(`${BACK}?tab=import`, userMessage(e)));
  }
  redirect(noticeUrl(`${BACK}?tab=history`, `${n}가지를 적용했습니다. 바꾼 이력에 남았습니다`));
}
