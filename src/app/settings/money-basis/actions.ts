"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { EVAL_ITEMS } from "@/modules/purchase/rules";
import { isMoneyPart, removeReceiptItem, resetMoneyBasis, revertMoneyBasis, saveBankWords, saveEvalItems, saveSmsWords, saveTradeWords, saveReceiptItem, toggleReceiptItem } from "@/modules/purchase/money-basis-store";
import { revertLedgerBasis, saveCustomerLedger, saveLedgerBasis } from "@/modules/money/ledger-basis-store";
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

export async function saveSmsWordsAction(form: FormData) {
  const user = await requireUser();
  await run("", async () => saveSmsWords(await getDb(), user, s(form, "side"), s(form, "words")), "저장했습니다. 다음에 받는 문자부터 이 낱말로 읽습니다. 읽지 못한 문자는 통장 연동 설정에서 '다시 읽기'를 누르세요", "#sms-words");
}

export async function saveTradeWordsAction(form: FormData) {
  const user = await requireUser();
  await run("kinds", async () => saveTradeWords(await getDb(), user, s(form, "side"), s(form, "words")), "저장했습니다. 다음에 거래보고 엑셀로 넣는 새 품목부터 이 낱말로 구분합니다");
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

// ── 거래처 청구(대표 2026-12-04)
export async function saveLedgerBasisAction(form: FormData) {
  const user = await requireUser();
  await run(
    "ledger",
    async () => saveLedgerBasis(await getDb(), user, { period: s(form, "period"), form: s(form, "form") as "app" | "techbay", autoIssue: s(form, "autoIssue") === "1", remindDays: Number(s(form, "remindDays").replace(/[^\d]/g, "") || "-1"), daySub: s(form, "daySub") === "1", payBy: s(form, "payBy") as "bill" | "ro", sendDay: Number(s(form, "sendDay").replace(/[^\d]/g, "") || "-1"), confirmBy: s(form, "confirmBy") as "trade" | "bill" | "off", confirmDays: Number(s(form, "confirmDays").replace(/[^\d]/g, "") || "-1"), confirmLinkDays: Number(s(form, "confirmLinkDays").replace(/[^\d]/g, "") || "-1"), ...(s(form, "invoiceWhen") ? { invoiceWhen: s(form, "invoiceWhen") as "confirm" | "issue", invoiceMark: s(form, "invoiceMark") as "auto" | "charge" | "receipt", invoiceLastDay: Number(s(form, "invoiceLastDay").replace(/[^\d]/g, "") || "-1") } : {}), ...(s(form, "apCheckSent") ? { apCheck: form.getAll("apCheck").map(String) } : {}) }),
    "거래처 청구 기본값을 저장했습니다. 다음에 모이는 청구서부터 씁니다",
  );
}

export async function saveLedgerCustomerAction(form: FormData) {
  const user = await requireUser();
  await run("ledger", async () => saveCustomerLedger(await getDb(), user, s(form, "customerId"), { billPeriod: s(form, "billPeriod"), tradeForm: s(form, "tradeForm"), payBy: s(form, "payBy"), confirmBy: s(form, "confirmBy") }), "업체 청구 기간·양식·수납·확인을 저장했습니다");
}

export async function revertLedgerAction(form: FormData) {
  const user = await requireUser();
  await run("ledger", async () => revertLedgerBasis(await getDb(), user, s(form, "at")), "그 바꿈을 되돌렸습니다(되돌린 것도 이력에 남습니다)");
}
