"use server";
import { redirect } from "next/navigation";
import { UserError } from "@/modules/platform/errors";
import { applyBasisImport, dropBasisImport, stageBasisImport } from "@/modules/repair/estimate-basis-xlsx";
import { getDb } from "@/db/runtime";
import { CAT_WORD_ORDER, isCatStep } from "@/modules/repair/estimate-basis";
import { PART_GROUPS, RULE_METHODS } from "@/modules/repair/line-cat-rules";
import { BODY_WORD_ORDER } from "@/modules/repair/body-map";
import { isResetWhich, resetBasis, revertBasis, saveCalc, saveCatRule, saveCodeCats, saveCatOrder, savePartOrder, saveWordSets } from "@/modules/repair/estimate-basis-store";
import { partnerTables } from "@/modules/repair/partner-rate";
import { laborCatalog } from "@/modules/repair/labor-store";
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
    await saveCalc(await getDb(), user, { spotPct: s("spotPct"), innerPct: s("innerPct"), moldingWords: s("moldingWords"), spoilerWords: s("spoilerWords"), notSmallWords: s("notSmallWords"), bitWords: s("bitWords") });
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
  const back = `${BACK}?tab=${String(form.get("back") ?? "") === "cats" ? "cats" : "words"}`;
  try {
    await saveWordSets(await getDb(), user, set, Object.fromEntries(keys.map((k) => [k, String(form.get(`w_${k}`) ?? "")])));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, set === "bodyWords" ? "차형 낱말을 저장했습니다. 차형을 고르지 않은 차는 이 낱말로 짐작합니다" : "구분 낱말을 저장했습니다. '항목 구분 다시 분류'의 제안부터 씁니다"));
}

// ── 항목 구분 기준(대표 2026-12-08 "제안대로 진행") ──
const CATS = `${BACK}?tab=cats`;
const rateNames = async () => Object.fromEntries((await partnerTables(await getDb())).map((t) => [t.id, t.name]));

/** ① 규칙 한 줄 저장(더하기·고치기) */
export async function saveCatRuleAction(form: FormData) {
  const user = await requireUser();
  const all = (k: string) => form.getAll(k).map(String);
  // '모두'(대표 2026-12-08)면 비워 저장: 나중에 새 부위·업체가 생겨도 포함
  const some = (k: string, every: readonly string[]) => {
    const v = all(k).filter((x) => every.includes(x));
    return form.get(`${k}__all`) === "1" || (every.length > 0 && every.every((x) => v.includes(x))) ? [] : v;
  };
  try {
    const names = await rateNames();
    const id = String(form.get("id") ?? "").trim();
    await saveCatRule(
      await getDb(),
      user,
      {
        op: "save",
        rule: { id: id || undefined, on: all("on").includes("on"), name: String(form.get("name") ?? ""), kinds: all("kinds"), parts: some("parts", PART_GROUPS), methods: some("methods", Object.keys(RULE_METHODS)), scope: String(form.get("scope") ?? "any"), small: String(form.get("small") ?? "any"), cat: String(form.get("cat") ?? ""), rates: some("rates", Object.keys(names)) },
      },
      (x) => names[x] ?? "고른 업체",
    );
  } catch (e) {
    redirect(errorUrl(CATS, userMessage(e)));
  }
  redirect(noticeUrl(CATS, "항목 구분 규칙을 저장했습니다. 새로 만드는 견적과 '항목 구분 다시 분류' 제안부터 씁니다"));
}

/** ① 규칙 ▲▼·켜고 끄기·지우기 */
export async function catRuleOpAction(form: FormData) {
  const user = await requireUser();
  const op = String(form.get("op") ?? "");
  if (!["up", "down", "toggle", "delete"].includes(op)) redirect(errorUrl(CATS, "알 수 없는 동작입니다"));
  try {
    const names = await rateNames();
    await saveCatRule(await getDb(), user, { op: op as "up" | "down" | "toggle" | "delete", id: String(form.get("id") ?? "") }, (x) => names[x] ?? "고른 업체");
  } catch (e) {
    redirect(errorUrl(CATS, userMessage(e)));
  }
  redirect(noticeUrl(CATS, op === "delete" ? "규칙을 지웠습니다(바꾼 이력에서 되돌릴 수 있습니다)" : "규칙을 바꿨습니다"));
}

/** ② 공임 항목별 구분(칸 이름 c_<코드>) */
export async function saveCodeCatsAction(form: FormData) {
  const user = await requireUser();
  try {
    const db = await getDb();
    const defs = await laborCatalog(db);
    const input: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (k.startsWith("c_") && typeof v === "string") input[k.slice(2)] = v;
    await saveCodeCats(db, user, input, Object.fromEntries(defs.map((d) => [d.code, d.name])));
  } catch (e) {
    redirect(errorUrl(CATS, userMessage(e)));
  }
  redirect(noticeUrl(CATS, "공임 항목 구분을 저장했습니다. 새로 만드는 견적과 '항목 구분 다시 분류' 제안부터 씁니다"));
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
  redirect(noticeUrl(which === "calc" ? `${BACK}?tab=calc` : which === "words" ? `${BACK}?tab=words` : which === "cats" ? `${BACK}?tab=cats` : BACK, "처음 값으로 돌렸습니다"));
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

// ── 수리 방법(대표 2026-12-12 작업 체크 조합): 작업마다 켬·이름·색, 결정(외주 진단·수리 안 함) 켬·이름·색 ──
export async function saveMethodsAction(form: FormData) {
  const user = await requireUser();
  const back = `${BACK}?tab=methods`;
  const s = (k: string) => String(form.get(k) ?? "");
  const keys = form.getAll("keys").map(String);
  const wkeys = form.getAll("wkeys").map(String);
  try {
    const { saveMethods } = await import("@/modules/repair/method-store");
    await saveMethods(await getDb(), user, {
      edits: keys.map((k) => ({ key: k, name: s(`name_${k}`), color: s(`color_${k}`), on: form.get(`on_${k}`) === "on" })),
      works: wkeys.map((k) => ({ key: k, name: s(`wname_${k}`), color: s(`wcolor_${k}`), on: form.get(`won_${k}`) === "on" })),
      // 그림 색·모양(대표 2026-12-15)
      look: form.has("look_p_wait")
        ? {
            progress: { wait: s("look_p_wait"), doing: s("look_p_doing"), done: s("look_p_done"), skip: s("look_p_skip") },
            shapes: { full: s("look_s_full"), part: s("look_s_part"), decision: s("look_s_decision") },
            legend: { work: s("look_l_work"), progress: s("look_l_progress") },
            marks: { app: s("look_m_app"), rsc: s("look_m_rsc") },
            ink: { light: s("look_i_light"), mid: s("look_i_mid"), dark: s("look_i_dark") },
            hi: s("look_hi"),
          }
        : undefined,
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "수리 방법을 저장했습니다. 끈 작업은 진단의 '할 작업'에서 빠지고, 이미 넣은 진단 줄은 그대로 보입니다"));
}
