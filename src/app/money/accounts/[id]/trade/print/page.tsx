// 거래명세서 인쇄(견적서·정비명세서 인쇄와 같은 모양): 위에 돌아가기·인쇄·PDF·엑셀 단추, 아래 양식만. 인쇄하면 양식만 나온다(A4 가로).
import Link from "next/link";
import { getDb } from "@/db/runtime";
import { can } from "@/modules/auth/permissions";
import { tradeStatement } from "@/modules/money/trade-statement";
import { tradeFileName } from "@/modules/money/trade-xlsx";
import { requireUser, userMessage } from "../../../../../_lib/session";
import { buttonClass, Empty, ErrorBox, PageTitle } from "../../../../../_ui";
import { PdfButton, PrintButton } from "../../../../../reports/print-button";
import { TradeSheet } from "../../../trade-sheet";

export default async function TradePrint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ st?: string | string[]; bill?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  if (!can(user, "money.view")) return <p className="text-sm text-[var(--muted)]">거래명세서는 상담원·공장장·회계 담당·대표가 봅니다.</p>;
  const db = await getDb();
  const picked = (Array.isArray(q.st) ? q.st : q.st ? [q.st] : []).filter(Boolean);
  let view;
  try {
    view = await tradeStatement(db, id, { billId: q.bill || null, statementIds: picked });
  } catch (e) {
    return <ErrorBox message={userMessage(e)} />;
  }
  const qs = new URLSearchParams();
  if (view.billId) qs.set("bill", view.billId);
  else for (const r of view.rows) qs.append("st", r.statementId);
  const query = qs.toString() ? `?${qs}` : "";
  return (
    <div>
      <div className="no-print mb-4 print:hidden">
        <PageTitle
          help="credit.tradePrint"
          sub={`${view.customer.name} · ${view.rows.length}대 · 합계 ${view.total.toLocaleString("ko-KR")}원 · 테크베이 양식(2026-12). A4 가로로 한 장에 10대씩 나옵니다.`}
          actions={
            <>
              <Link href={`/money/accounts/${id}/trade${query}`} className={buttonClass("secondary")}>
                거래명세서로 돌아가기
              </Link>
              {view.rows.length > 0 && (
                <>
                  <a href={`/api/trade-statement/${id}${query}`} className={buttonClass("secondary")}>
                    엑셀로 받기
                  </a>
                  <PdfButton fileName={tradeFileName(view).replace(/\.xlsx$/, "")} />
                  <PrintButton />
                </>
              )}
            </>
          }
        >
          거래명세서 인쇄{view.billNo ? ` ${view.billNo}` : ""}
        </PageTitle>
      </div>
      {view.rows.length ? <TradeSheet view={view} /> : <Empty>고른 차가 없습니다.</Empty>}
    </div>
  );
}
