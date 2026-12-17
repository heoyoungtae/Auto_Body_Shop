"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { linkCreated } from "@/modules/bank/service";
import { deferBillLine, issueDraft, undeferBillLine } from "@/modules/money/bill-draft";
import { cancelBill, createBill, recordBillPayment, setBillInvoice, setBillSent } from "@/modules/money/credit";
import { seoulDate } from "@/modules/platform/time";
import { saveTradeHead, saveTradeWork } from "@/modules/money/trade-statement";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
/** 청구·수납 화면(/money)에서 보냈으면 그 화면으로 돌아간다(대표 2026-12-18 "모든 청구와 수납이 이곳에서"). 다른 주소로는 보내지 않는다 */
const deskBack = (f: FormData) => (str(f, "back") === "/money" ? "/money" : null);

/** 거래처 원장에서 고른 외상 출고 건으로 청구서 만들기 */
export async function createBillAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  let id: string;
  let msg: string;
  try {
    const r = await createBill(await getDb(), user, customerId, form.getAll("st").map(String), str(form, "note"));
    id = r.id;
    msg = `청구서 ${r.docNo}(${won(r.total)})를 만들었습니다. 받을 날 ${r.dueOn}`;
  } catch (e) {
    redirect(errorUrl(`/money/accounts/ledger?c=${customerId}`, userMessage(e)));
  }
  redirect(noticeUrl(`/money/accounts/bills/${id}`, msg));
}

/** 청구서 화면: 세금계산서 번호·입금 적기·취소 */
export async function billAction(form: FormData) {
  const user = await requireUser();
  const id = str(form, "billId");
  const back = deskBack(form) ?? `/money/accounts/bills/${id}`;
  let msg = "";
  let to = back;
  try {
    const db = await getDb();
    switch (str(form, "intent")) {
      case "sent":
        await setBillSent(db, user, id, str(form, "sentOn") || seoulDate());
        msg = "업체에 전달한 날을 적었습니다";
        break;
      case "invoice":
        await setBillInvoice(db, user, id, { no: str(form, "taxInvoiceNo"), on: str(form, "taxInvoiceOn") });
        msg = "세금계산서 번호를 적었습니다";
        break;
      case "pay": {
        const d = str(form, "amountWon").replace(/[^\d]/g, "");
        const r = await recordBillPayment(db, user, id, { amountWon: d ? Number(d) : null, receivedOn: str(form, "receivedOn"), method: str(form, "method"), payerName: str(form, "payerName"), note: str(form, "note") });
        // 통장 입금에서 열었으면 그 거래와 잇는다
        const tx = str(form, "tx");
        if (tx) await linkCreated(db, user, tx, "bill", id, r.billNo, new Date());
        msg = `입금을 적었습니다(입금 전표 ${r.vouchers.map((v) => v.docNo).join(", ")})${r.remain > 0 ? ` · 남은 ${won(r.remain)}` : " · 다 받았습니다"}`;
        break;
      }
      case "cancel": {
        await cancelBill(db, user, id, str(form, "reason"));
        msg = "청구서를 취소했습니다. 묶였던 출고 건은 다시 '청구 안 함'입니다";
        to = `/money/accounts/ledger?c=${str(form, "customerId")}`;
        break;
      }
      default:
        throw new Error("알 수 없는 동작입니다");
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(to, msg));
}

/** 거래명세서 화면으로 돌아갈 주소(고른 차·청구서 그대로). 다른 곳으로는 보내지 않는다 */
function tradeBack(form: FormData, customerId: string) {
  const b = str(form, "back");
  return b.startsWith(`/money/accounts/${customerId}/trade`) && !b.includes("//") ? b.replace(/[?&](error|notice)=[^&]*/g, "") : `/money/accounts/${customerId}/trade`;
}

/** 거래명세서 머리 칸(업체명·수신·구분)을 업체에 적어 두기 */
export async function tradeHeadAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  const back = tradeBack(form, customerId);
  try {
    await saveTradeHead(await getDb(), user, customerId, { from: str(form, "tradeFrom"), to: str(form, "tradeTo"), kind: str(form, "tradeKind") });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, "머리 칸을 적어 두었습니다. 다음부터 이 업체 거래명세서에 그대로 나옵니다"));
}

/** 거래명세서 작업내용 고치기(차마다). 비우면 테크베이 요청 글로 돌아간다 */
export async function tradeWorkAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  const back = tradeBack(form, customerId);
  let r = { changed: 0, revised: [] as string[] };
  try {
    const works = form.getAll("sid").map(String).map((sid) => ({ statementId: sid, text: String(form.get(`work_${sid}`) ?? "") }));
    r = await saveTradeWork(await getDb(), user, customerId, works, str(form, "reviseReason"));
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, r.changed ? `작업내용 ${r.changed}대를 고쳐 두었습니다${r.revised.length ? `. 고침본 ${r.revised.join(", ")} — 업체에 다시 주세요` : ""}` : "바뀐 작업내용이 없습니다"));
}

/** 기간별 청구서 발행(번호·받을 날 확정) */
export async function issueDraftAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  let id: string;
  let msg: string;
  try {
    const db = await getDb();
    // 업체 확인을 다 받지 않았어도 발행은 막지 않고 알린다(대표 2026-12-04 "입력 도움은 알림만")
    const warn = await unconfirmedNote(db, customerId, str(form, "from"), str(form, "to"));
    const r = await issueDraft(db, user, customerId, str(form, "from"), str(form, "to"), str(form, "note"));
    id = r.id;
    msg = `청구서 ${r.docNo}(${won(r.total)})를 발행했습니다. 받을 날 ${r.dueOn}${warn}`;
  } catch (e) {
    redirect(errorUrl(deskBack(form) ?? `/money/accounts/ledger?c=${customerId}`, userMessage(e)));
  }
  redirect(noticeUrl(deskBack(form) ?? `/money/accounts/bills/${id}`, msg));
}

async function unconfirmedNote(db: Awaited<ReturnType<typeof getDb>>, customerId: string, from: string, to: string) {
  const { confirmRuleOf, confirmStatuses, isConfirmed } = await import("@/modules/money/ar-confirm");
  if ((await confirmRuleOf(db, customerId)).by !== "trade") return "";
  const { billDrafts } = await import("@/modules/money/bill-draft");
  const d = (await billDrafts(db, customerId)).drafts.find((x) => x.from === from && x.to === to);
  const docs = (d?.docs ?? []).filter((x) => x.id);
  const st = await confirmStatuses(db, "trade", docs.map((x) => x.id!));
  const bad = docs.filter((x) => !isConfirmed(st.get(x.id!)?.state ?? "none"));
  return bad.length ? ` · 업체 확인 안 된 거래명세서 ${bad.length}장(${bad.map((x) => x.docNo).join(", ")})이 들어 있습니다` : "";
}

/** 청구서에서 빼기(다음 기간으로) · 되돌리기 */
export async function deferLineAction(form: FormData) {
  const user = await requireUser();
  const customerId = str(form, "customerId");
  const back = `/money/accounts/ledger?c=${customerId}`;
  let msg: string;
  try {
    const db = await getDb();
    if (str(form, "intent") === "undo") {
      await undeferBillLine(db, user, str(form, "st"));
      msg = "넘긴 차를 출고일 청구 기간으로 되돌렸습니다";
    } else {
      const r = await deferBillLine(db, user, customerId, str(form, "st"), str(form, "reason"));
      msg = `${r.plateNo}${josa(r.plateNo, "을")} 다음 청구 기간(${r.on}부터)으로 넘겼습니다`;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 거래명세서를 업체에 준 날 적기(지금 판) */
export async function tradeDocSentAction(form: FormData) {
  const user = await requireUser();
  const docId = str(form, "docId");
  const back = `/money/accounts/trade-docs/${docId}`;
  let msg = "";
  try {
    const { markTradeDocSent } = await import("@/modules/money/trade-doc-confirm");
    const r = await markTradeDocSent(await getDb(), user, docId);
    msg = `${r.no}${josa(r.no, "을")} ${r.on}에 업체에 준 것으로 적었습니다`;
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

/** 업체 확인(대표 2026-12-05 확인 링크): 문자로 보내기 · 링크 만들기(카카오톡 공유) */
export async function confirmRequestAction(form: FormData) {
  const user = await requireUser();
  const kind = str(form, "kind") === "bill" ? "bill" : "trade";
  const docId = str(form, "docId");
  const back = kind === "bill" ? `/money/accounts/bills/${docId}` : `/money/accounts/trade-docs/${docId}`;
  const { makeConfirmLink, sendConfirmRequest } = await import("@/modules/money/ar-confirm");
  let to = back;
  try {
    const db = await getDb();
    if (str(form, "via") === "sms") {
      const r = await sendConfirmRequest(db, user, kind, docId, str(form, "to"), Number(str(form, "total")) || 0);
      to = noticeUrl(back, `${r.no} 확인 요청을 ${r.channel}${josa(r.channel, "으로")} 보냈습니다`);
    } else {
      const r = await makeConfirmLink(db, user, kind, docId);
      // 링크는 이 화면에 한 번만 보여 준다(주소에 담아 넘김). 카카오톡 등에 붙여 보내면 된다
      to = `${back}?share=${encodeURIComponent(r.token)}`;
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(to);
}
