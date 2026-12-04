// 매입처 원장 엑셀 받기(화면과 같은 조건·같은 칸)
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { AP_ENTRY_LABEL, AP_KIND, AP_VIEWS, apLedger, normApQuery } from "@/modules/money/ap-ledger";
import { seoulDate } from "@/modules/platform/time";
import { writeXlsx, type XCell } from "@/modules/platform/xlsx-write";
import { currentUser } from "../../_lib/session";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("로그인이 필요합니다", { status: 401 });
  if (!can(user, "expense.draft") && !can(user, "expense.pay")) return new Response("권한이 없습니다", { status: 403 });
  const today = seoulDate();
  const q = normApQuery(Object.fromEntries(new URL(req.url).searchParams), today);
  const r = await apLedger(await getDb(), q);
  const who = q.supplierId ? (r.suppliers[0]?.name ?? "") : "매입처 전체";
  const top: XCell[][] = [[`매입처 원장 · ${who}`], [`${q.from} ~ ${q.to} · ${AP_VIEWS[q.view]} · 뽑은 날 ${today}`], []];
  let rows: XCell[][];
  let widths: number[];
  if (q.view === "ledger") {
    rows = [["매입처", "날짜", "구분", "번호", "적요", "매입", "지급", "잔액"]];
    for (const b of r.blocks) {
      for (const e of b.entries) rows.push([b.name, e.on, AP_ENTRY_LABEL[e.kind], e.no ?? "", e.memo, e.buy || null, e.pay || null, e.balance]);
      rows.push([b.name, "", "합계", "", "", b.buy, b.pay, b.balance]);
    }
    widths = [18, 12, 6, 16, 32, 13, 13, 13];
  } else if (q.view === "items") {
    rows = [["매입처", "생긴 날", "원 전표", "계정", "계산서", "공급가", "부가세", "금액", "지급 기한", "지급 결의"]];
    for (const x of r.items) rows.push([x.supplierName, x.accruedOn, x.label, AP_KIND[x.kind] ?? x.kind, x.invoiceNo ?? "", x.supplyWon, x.vatWon, x.amountWon, x.dueOn, x.settleNo ?? (x.apBillId ? "청구서 대조함" : "결의 전")]);
    widths = [18, 12, 20, 12, 16, 12, 12, 12, 12, 16];
  } else {
    rows = [["매입처", "날짜", "지급 결의", "건수", "금액", "상태", "보낸 곳"]];
    for (const x of r.pays) rows.push([x.supplierName, x.on, x.docNo, x.count, x.amountWon, x.paid ? "지급함" : "결재·지급 전", x.paidTo ?? ""]);
    widths = [18, 12, 16, 6, 13, 12, 24];
  }
  const buf = writeXlsx([{ name: "매입처 원장", rows: [...top, ...rows], widths, header: true, headerRow: top.length }]);
  const name = `매입처원장_${who}_${q.from}_${q.to}.xlsx`;
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
    },
  });
}
