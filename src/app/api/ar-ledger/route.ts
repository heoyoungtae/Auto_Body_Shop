// 매출처 원장 엑셀 받기(화면과 같은 조건·같은 칸)
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { arLedger, DRAFT_STATE_LABEL, KIND_LABEL, LEDGER_VIEWS, ledgerCarText, normLedgerQuery } from "@/modules/money/ar-ledger";
import { seoulDate } from "@/modules/platform/time";
import { writeXlsx, type XCell } from "@/modules/platform/xlsx-write";
import { currentUser } from "../../_lib/session";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  if (!can(user, "money.view")) return new Response("권한이 없습니다", { status: 403 });
  const today = seoulDate();
  const q = normLedgerQuery(Object.fromEntries(new URL(req.url).searchParams), today);
  const r = await arLedger(await getDb(), q);
  const who = q.customerId ? (r.customers[0]?.name ?? "") : "업체 전체";
  const top: XCell[][] = [[`매출처 원장 · ${who}`], [`${q.from} ~ ${q.to} · ${LEDGER_VIEWS[q.view]} · 뽑은 날 ${today}`], []];
  let rows: XCell[][];
  let widths: number[];
  if (q.view === "ledger") {
    rows = [["업체", "날짜", "구분", "번호", "적요", "부품비", "공임", "공급가액", "부가세", "합계", "입금", "잔액"]];
    for (const b of r.blocks) {
      for (const e of b.entries) rows.push([b.name, e.on, KIND_LABEL[e.kind], e.no ?? "", e.memo, e.kind === "sale" ? e.parts : null, e.kind === "sale" ? e.labor : null, e.supply || null, e.vat || null, e.sale || null, e.pay || null, e.kind === "bill" ? null : e.balance]);
      rows.push([b.name, "", "합계", "", ledgerCarText(b), b.parts, b.labor, b.supply, b.vat, b.sale, b.pay, b.balance]);
    }
    widths = [18, 12, 6, 16, 32, 12, 12, 13, 12, 13, 13, 13];
  } else if (q.view === "cars") {
    rows = [["업체", "출고일시", "차량번호", "차종", "수리 건", "거래명세서", "부품비", "공임", "공급가액", "부가세", "합계금액", "받음", "남음", "받을 날", "청구서"]];
    for (const l of r.cars) rows.push([l.customerName, l.deliveredAt, l.plateNo, l.carName, l.roNo, l.tradeDocNo ?? "", l.partsWon, l.laborWon, l.supplyWon, l.vatWon, l.totalWon, l.paid, l.remain, l.remain > 0 ? l.dueOn : "", l.billNo ?? "청구 전"]);
    widths = [18, 17, 12, 24, 15, 15, 12, 12, 12, 11, 12, 12, 12, 12, 15];
  } else if (q.view === "docs") {
    rows = [["업체", "출고일", "거래명세서", "대수", "부품비", "공임", "공급가액", "부가세", "합계", "청구서"]];
    for (const d of r.docs) rows.push([d.customerName, d.tradeOn, d.noText, d.count, d.partsWon, d.laborWon, d.supplyWon, d.vatWon, d.totalWon, d.billNo ?? "청구 전"]);
    widths = [18, 12, 16, 6, 12, 12, 13, 12, 13, 15];
  } else {
    rows = [["업체", "발행일", "번호", "청구 기간", "대수", "부품비", "공임", "공급가액", "부가세", "청구금액", "받음", "남음", "받을 날", "세금계산서", "상태"]];
    // 발행 전 임시 청구서 먼저(화면과 같게)
    for (const d of r.drafts) rows.push([d.customerName, d.state === "open" ? `${d.issueOn} 예정` : d.issueOn, "임시", `${d.from} ~ ${d.to}`, d.count, d.partsWon, d.laborWon, d.supplyWon, d.vatWon, d.totalWon, 0, d.totalWon, `${d.dueOn} 예정`, "", DRAFT_STATE_LABEL[d.state]]);
    for (const b of r.bills) rows.push([b.customerName, b.issuedOn, b.docNo, b.periodFrom && b.periodTo ? `${b.periodFrom} ~ ${b.periodTo}` : `${b.ym} 출고분`, b.count, b.cancelledAt ? null : b.partsWon, b.cancelledAt ? null : b.laborWon, b.supplyWon, b.vatWon, b.totalWon, b.paid, b.remain, b.dueOn, b.taxInvoiceNo ?? "", b.cancelledAt ? "취소" : b.remain <= 0 ? "다 받음" : "받을 돈 남음"]);
    // 합계(화면과 같게): 발행 전은 따로, 기간 합계는 발행한 것만·취소 뺌
    const tot = (xs: { count: number; partsWon: number; laborWon: number; supplyWon: number; vatWon: number; totalWon: number; paid: number; remain: number }[]) => (["count", "partsWon", "laborWon", "supplyWon", "vatWon", "totalWon", "paid", "remain"] as const).map((k) => xs.reduce((a, x) => a + x[k], 0));
    if (r.drafts.length) rows.push(["", "", `발행 전 합계 ${r.drafts.length}장`, "", ...tot(r.drafts.map((d) => ({ ...d, paid: 0, remain: d.totalWon })))]);
    const live = r.bills.filter((b) => !b.cancelledAt);
    rows.push(["", "", `기간 합계 ${live.length}장`, "", ...tot(live)]);
    widths = [18, 14, 15, 24, 6, 12, 12, 12, 11, 12, 12, 12, 14, 26, 12];
  }
  const buf = writeXlsx([{ name: "매출처 원장", rows: [...top, ...rows], widths, header: true, headerRow: top.length }]);
  const name = `매출처원장_${who}_${q.from}_${q.to}.xlsx`;
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
    },
  });
}
