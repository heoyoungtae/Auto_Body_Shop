"use server";
// 거래보고로 지난 매입 넣기 화면의 서버 동작
import { redirect } from "next/navigation";
import { getDb } from "@/db/runtime";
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
  }));
  let msg = "";
  try {
    const r = await commitTradeReport(await getDb(), user, { path, supplierId: s("supplierId"), choices });
    msg = `새 품목 ${r.added}개 등록, 발주서 ${r.made.length}장(${r.made.join(", ")})을 그 날짜로 입고까지 넣었습니다${r.skippedDays.length ? ` · 이미 넣은 ${r.skippedDays.join(", ")}은 건너뜀` : ""}`;
  } catch (e) {
    redirect(errorUrl(back(path, s("supplierId")), userMessage(e)));
  }
  redirect(noticeUrl("/purchases?f=done", msg));
}
