"use server";
import { withLock } from "@/modules/platform/fresh";
import { expense, repairOrder } from "@/db/schema";
// 회계(STD-12) 화면의 서버 동작: 수납·취소 전표·독촉, 지출 결의·증빙·지급·취소, 일일·월 마감
import type { AssetPlan } from "@/modules/asset/service";
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
import { closeDay, decideMonth, prepareMonth } from "@/modules/money/close";
import {
  attachEvidence,
  cancelExpense,
  createExpense,
  payExpense,
  type Upload,
} from "@/modules/money/expense";
import {
  recordFollow,
  recordPayment,
  reversePayment,
} from "@/modules/money/receipts";
import { linkCreated } from "@/modules/bank/service";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../_lib/session";
import { josa } from "@/modules/platform/josa";

const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();
const num = (v: string) => (v === "" ? null : Number(v.replace(/[^\d-]/g, "")));
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

async function uploads(form: FormData): Promise<Upload[]> {
  const out: Upload[] = [];
  for (const v of form.getAll("files"))
    if (v instanceof File && v.size)
      out.push({ name: v.name, bytes: new Uint8Array(await v.arrayBuffer()) });
  return out;
}

/** 결의서 안의 대장 등록 줄(a{번호}_name …) */
function assetPlans(form: FormData): AssetPlan[] {
  const g = (k: string) => String(form.get(k) ?? "").trim();
  const idx = [...new Set([...form.keys()].map((k) => /^a(\d+)_name$/.exec(k)?.[1]).filter((x): x is string => !!x))].sort((a, b) => Number(a) - Number(b));
  return idx
    .map((i) => ({
      kind: (["equipment", "tool"].includes(g(`a${i}_kind`)) ? g(`a${i}_kind`) : "fixture") as AssetPlan["kind"],
      name: g(`a${i}_name`),
      cat: g(`a${i}_cat`),
      qty: Number(g(`a${i}_qty`).replace(/[^\d]/g, "")) || 0,
      unitWon: Number(g(`a${i}_unitWon`).replace(/[^\d]/g, "") || "x"),
      location: g(`a${i}_location`),
      managerId: g(`a${i}_managerId`),
      subManagerId: g(`a${i}_subManagerId`),
    }))
    .filter((p) => p.name);
}

export async function paymentAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const roId = s("roId");
  // 청구·수납 화면에서 펼쳐 적었으면 그 화면으로 돌아간다(대표 2026-12-18 "모든 청구와 수납이 이곳에서")
  const back = s("back") === "/money" ? "/money" : `/money/ro/${roId}`;
  let msg = "";
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, repairOrder, roId, async (db) => {
      const intent = s("intent");
      if (intent === "pay") {
        const r = await recordPayment(db, user, roId, {
          method: s("method"),
          amountWon: num(s("amountWon")),
          receivedOn: s("receivedOn"),
          receiptKind: s("receiptKind"),
          receiptNo: s("receiptNo"),
          payerName: s("payerName"),
          note: s("note"),
        });
        msg = `${r.docNo} 수납을 적었습니다${r.remain > 0 ? `. 남은 금액 ${won(r.remain)}` : ". 다 받았습니다"}`;
        if (s("tx")) {
          await linkCreated(db, user, s("tx"), "payment", r.id, r.docNo);
          msg += ". 통장 입금과 이었습니다";
        }
      } else if (intent === "reverse") {
        msg = `취소 전표 ${((no) => no + josa(no, "을"))(await reversePayment(db, user, s("paymentId"), s("reason")))} 적었습니다`;
      } else if (intent === "follow") {
        await recordFollow(db, user, roId, {
          note: s("note"),
          promisedOn: s("promisedOn"),
        });
        msg = "독촉 기록을 남겼습니다";
      }
    });
  } catch (e) {
    redirect(errorUrl(s("tx") ? `${back}?tx=${encodeURIComponent(s("tx"))}` : back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function createExpenseAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  let id = "";
  let docNo = "";
  try {
    const r = await createExpense(await getDb(), user, {
      category: s("category"),
      supplierId: s("supplierId"),
      payeeName: s("payeeName"),
      sourceKind: s("sourceKind"),
      sourceId: s("sourceId"),
      purpose: s("purpose"),
      supplyWon: num(s("supplyWon")),
      vatWon: num(s("vatWon")),
      evidenceKind: s("evidenceKind"),
      evidenceNo: s("evidenceNo"),
      evidenceOn: s("evidenceOn"),
      dueOn: s("dueOn"),
      payMethod: s("payMethod"),
      files: await uploads(form),
      fromId: s("fromId") || undefined,
      payableIds: form.getAll("p").map(String).filter(Boolean),
      discountWon: num(s("discountWon")),
      discountNote: s("discountNote"),
      assets: assetPlans(form),
      repairTarget: s("repairTarget") || undefined,
      repairCapital: s("repairCapital") === "1",
      lease: s("lease") || undefined,
      leaseYm: s("leaseYm") || undefined,
      // 경조사 칸은 접대비(거래처)·복리후생(직원)에서만 보인다
      event:
        s("hasEvent") === "1" && (s("category") === "entertain" || s("category") === "welfare")
          ? { target: s("category") === "entertain" ? "client" : "staff", kind: s("eventKind"), name: s("eventName"), relation: s("eventRelation"), on: s("eventOn"), userId: s("eventUserId") || undefined }
          : undefined,
    });
    id = r.id;
    docNo = r.docNo;
    if (s("tx")) await linkCreated(await getDb(), user, s("tx"), "expense", id, docNo);
  } catch (e) {
    const q = new URLSearchParams();
    for (const k of ["src", "from", "lease", "tx"]) if (s(k)) q.set(k, s(k));
    for (const p of form.getAll("p")) q.append("p", String(p));
    redirect(
      errorUrl(`/money/expenses/new${q.size ? `?${q}` : ""}`, userMessage(e)),
    );
  }
  redirect(
    noticeUrl(
      `/money/expenses/${id}`,
      `${docNo}${josa(docNo, "을")} 결재에 올렸습니다. 승인되면 회계 담당이 지급합니다`,
    ),
  );
}

export async function expenseAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const id = s("id");
  const back = `/money/expenses/${id}`;
  let msg = "";
  try {
    const root = await getDb();
    // 같은 전표는 한 번에 한 사람씩(동시에 눌러도 한 번만 처리)
    await withLock(root, expense, id, async (db) => {
      const intent = s("intent");
      if (intent === "evidence") {
        await attachEvidence(db, user, id, {
          evidenceKind: s("evidenceKind"),
          evidenceNo: s("evidenceNo"),
          evidenceOn: s("evidenceOn"),
          files: await uploads(form),
        });
        msg = "증빙을 저장했습니다";
      } else if (intent === "pay") {
        await payExpense(db, user, id, { paidOn: s("paidOn"), note: s("note") });
        msg = "지급을 적었습니다";
      } else if (intent === "cancel") {
        await cancelExpense(db, user, id, s("reason"));
        msg = "결의를 취소했습니다";
      }
    });
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}

export async function closeDayAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const day = s("day");
  try {
    await closeDay(await getDb(), user, day, {
      cardTerminalWon: num(s("cardTerminalWon")),
      cashCountedWon: num(s("cashCountedWon")),
      note: s("note"),
    });
  } catch (e) {
    redirect(errorUrl(`/money/close?day=${day}`, userMessage(e)));
  }
  redirect(noticeUrl(`/money/close?day=${day}`, `${day} 일일 마감을 했습니다`));
}

export async function monthAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const ym = s("ym");
  const back = `/money/close/${ym}`;
  let msg = "";
  try {
    const db = await getDb();
    const intent = s("intent");
    if (intent === "prepare") {
      const r = await prepareMonth(db, user, ym, s("note"));
      msg = r === "self" ? "월 마감을 올리면서 승인했습니다(간소화: 본인 결재). 이 달 날짜로는 더 적지 않습니다" : "월 마감을 대표에게 올렸습니다";
    } else {
      await decideMonth(db, user, ym, intent === "approve", s("returnNote"));
      msg =
        intent === "approve"
          ? "월 마감을 승인했습니다. 이 달 날짜로는 더 적지 않습니다"
          : "돌려보냈습니다";
    }
  } catch (e) {
    redirect(errorUrl(back, userMessage(e)));
  }
  redirect(noticeUrl(back, msg));
}
