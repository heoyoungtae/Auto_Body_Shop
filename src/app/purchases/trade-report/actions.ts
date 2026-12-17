"use server";
// 거래보고로 지난 매입 넣기 화면의 서버 동작
import { redirect } from "next/navigation";
import { josa } from "@/modules/platform/josa";
import { getDb } from "@/db/runtime";
import { mergeItems } from "@/modules/purchase/item-merge";
import { commitTradeReport, storeTradeReport, type TradeChoice } from "@/modules/purchase/trade-report";
import { errorUrl, noticeUrl, requireUser, userMessage } from "../../_lib/session";

const BASE = "/purchases/trade-report";
const str = (form: FormData) => (k: string) => String(form.get(k) ?? "").trim();
const back = (path: string, supplierId: string) => `${BASE}?f=${encodeURIComponent(path)}${supplierId ? `&s=${encodeURIComponent(supplierId)}` : ""}`;

export async function readTradeAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const f = form.get("file");
  const file = f instanceof File && f.size > 0 ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null;
  let path = "";
  try {
    path = await storeTradeReport(user, file);
  } catch (e) {
    redirect(errorUrl(BASE, userMessage(e)));
  }
  redirect(back(path, s("supplierId")));
}

export async function commitTradeAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const path = s("path");
  const n = Number(s("n")) || 0;
  const choices: TradeChoice[] = Array.from({ length: n }, (_, i) => ({
    key: s(`k${i}`),
    itemId: s(`item${i}`),
    name: s(`name${i}`),
    kind: s(`kind${i}`),
    expCategory: s(`exp${i}`),
    trackMode: s(`track${i}`),
    unit: s(`unit${i}`),
    expiresOn: s(`expOn${i}`) || undefined,
    on: form.get(`on${i}`) === "1",
  }));
  let msg = "";
  try {
    const dayActions: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (k.startsWith("act_") && typeof v === "string") dayActions[k.slice(4)] = v;
    const r = await commitTradeReport(await getDb(), user, { path, supplierId: s("supplierId"), choices, dayActions });
    msg = [
      `새 품목 ${r.added}개 등록, 발주서 ${r.made.length}장(${r.made.join(", ")})을 그 날짜로 입고까지 넣었습니다`,
      r.paidNos.length ? `이미 지출 결의로 낸 ${r.paidNos.length}장은 낼 돈을 만들지 않았습니다(${r.paidNos.join(", ")})` : "",
      r.skippedDays.length ? `건너뛴 날짜 ${r.skippedDays.join(", ")}` : "",
      r.doneDays.length ? `이미 넣은 날짜 ${r.doneDays.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  } catch (e) {
    redirect(errorUrl(back(path, s("supplierId")), userMessage(e)));
  }
  redirect(noticeUrl("/purchases?f=done", msg));
}

/** 겹친 품목 합치기(대표 2026-12-18): 이 업체 품명과 짝이 맞은 우리 품목 여럿 → 고른 품목 하나로 */
export async function mergeTradeItemsAction(form: FormData) {
  const user = await requireUser();
  const s = str(form);
  const keep = s("keep");
  const drops = form.getAll("ids").map(String).filter((id) => id !== keep);
  let msg = "";
  try {
    const r = await mergeItems(await getDb(), user, keep, drops);
    const last = r.merged[r.merged.length - 1];
    msg = `${r.merged.join(", ")}${josa(last, "을")} ${r.keep}${josa(r.keep, "으로")} 합쳤습니다. 발주·견적·재고 기록은 모두 ${r.keep}${josa(r.keep, "으로")} 옮겼고, 합친 품목은 사용 중지했습니다`;
  } catch (e) {
    redirect(errorUrl(back(s("path"), s("supplierId")), userMessage(e)));
  }
  redirect(noticeUrl(back(s("path"), s("supplierId")), msg));
}
