"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { EVAL_ITEMS } from "@/modules/purchase/rules";
import { isMoneyPart, removeReceiptItem, resetMoneyBasis, revertMoneyBasis, saveBankWords, saveEvalItems, saveReceiptItem, toggleReceiptItem } from "@/modules/purchase/money-basis-store";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BACK = "/settings/money-basis";
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** 저장하고 같은 탭으로 돌아간다 */
async function run(tab: string, fn: () => Promise<unknown>, done: string, anchor = "") {
  const back = tab ? `${BACK}?tab=${tab}` : BACK;
  try {
    await fn();
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, done) + anchor);
}

export async function saveBankWordsAction(form: FormData) {
  const user = await requireUser();
  const cls = s(form, "cls");
  await run("", async () => saveBankWords(await getDb(), user, cls, s(form, "words")), "저장했습니다. 다음 자동 짝 맞추기부터 이 낱말로 분류합니다(이미 분류한 거래는 그대로)", `#bank-${cls}`);
}

export async function saveReceiptAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key") || undefined;
  await run("receipt", async () => saveReceiptItem(await getDb(), user, { key, label: s(form, "label"), paint: s(form, "paint") === "1" }), key ? "검수 항목을 고쳤습니다. 다음 입고 검수부터 씁니다" : "검수 항목을 더했습니다. 다음 입고 검수부터 나옵니다");
}

export async function receiptRowAction(form: FormData) {
  const user = await requireUser();
  const key = s(form, "key");
  const intent = s(form, "intent");
  await run(
    "receipt",
    async () => {
      const db = await getDb();
      if (intent === "toggle") return toggleReceiptItem(db, user, key);
      if (intent === "remove") return removeReceiptItem(db, user, key);
    },
    intent === "remove" ? "검수 항목을 지웠습니다(이력에서 되돌릴 수 있음)" : "저장했습니다",
  );
}

export async function saveEvalAction(form: FormData) {
  const user = await requireUser();
  const input = Object.fromEntries(EVAL_ITEMS.map((i) => [i.key, { label: s(form, `label_${i.key}`), max: Number(s(form, `max_${i.key}`).replace(/[^\d.-]/g, "")) }]));
  await run("eval", async () => saveEvalItems(await getDb(), user, input), "평가 항목을 저장했습니다. 다음 평가부터 이 이름·배점을 씁니다(지난 평가 점수는 그대로)");
}

export async function resetMoneyAction(form: FormData) {
  const user = await requireUser();
  const w = s(form, "which");
  const tab = w === "receipt" ? "receipt" : w === "evalItems" ? "eval" : "";
  await run(
    tab,
    async () => {
      if (!isMoneyPart(w)) throw new Error("bad");
      return resetMoneyBasis(await getDb(), user, w);
    },
    "처음 값으로 돌렸습니다",
  );
}

export async function revertMoneyAction(form: FormData) {
  const user = await requireUser();
  await run("history", async () => revertMoneyBasis(await getDb(), user, s(form, "at")), "그 바꿈이 바꾼 것만 바로 전으로 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}
